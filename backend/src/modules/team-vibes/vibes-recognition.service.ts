import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  RecognitionCard,
  RecognitionCardDocument,
  ScoringPolicy,
  ScoringPolicyDocument,
  CARD_THEMES,
  THEME_META,
} from './team-vibes.schema';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { VibesPointService } from './vibes-point.service';
import { VibesBadgeService } from './vibes-badge.service';
import { AuthUser } from '../../common/constants';

const EDIT_WINDOW_HOURS = 24;
const SAME_PAIR_WEEKLY_LIMIT = 2; // anti-gaming: max 2 cards sender→recipient per 7 days
const COMMENT_HOURLY_LIMIT = 10;
const REACTION_HOURLY_LIMIT = 40;

/** Lightweight in-memory hourly rate limiter for social actions. */
function hourLimiter() {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (key: string, limit: number): boolean => {
    const now = Date.now();
    const b = buckets.get(key);
    if (!b || b.resetAt < now) {
      buckets.set(key, { count: 1, resetAt: now + 3600_000 });
      return true;
    }
    if (b.count >= limit) return false;
    b.count += 1;
    return true;
  };
}

@Injectable()
export class VibesRecognitionService {
  private allowComment = hourLimiter();
  private allowReaction = hourLimiter();

  constructor(
    @InjectModel(RecognitionCard.name) private cards: Model<RecognitionCardDocument>,
    @InjectModel(ScoringPolicy.name) private policies: Model<ScoringPolicyDocument>,
    private employees: EmployeesService,
    private points: VibesPointService,
    private badges: VibesBadgeService,
    private queue: EmailQueueService,
    private notify: NotificationService,
    private audit: AuditService,
  ) {}

  async getActivePolicy(): Promise<ScoringPolicyDocument> {
    let doc = await this.policies.findOne({ active: true }).sort({ version: -1 });
    if (!doc) doc = await this.policies.create({ version: 1, active: true });
    return doc;
  }

  async updatePolicy(weights: Record<string, number>, actor: AuthUser) {
    const current = await this.getActivePolicy();
    current.active = false;
    await current.save();
    const created = await this.policies.create({ version: current.version + 1, active: true, weights });
    await this.audit.log({
      actorId: actor.userId,
      action: 'VIBES.SCORING_POLICY_VERSION',
      entity: 'vibes_scoring_policies',
      entityId: String(created._id),
      before: current.weights,
      after: weights,
    });
    return created;
  }

  async createCard(user: AuthUser, dto: { recipientId: string; type: 'THANK_YOU' | 'GOOD_JOB'; theme: string; category?: string; message: string }) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    if (user.employeeId === dto.recipientId) {
      throw new BadRequestException('No self-recognition — celebrate a colleague instead! 🎉');
    }
    if (!CARD_THEMES.includes(dto.theme as any)) throw new BadRequestException('Unknown theme');
    if (dto.message.trim().length < 10) throw new BadRequestException('Write a meaningful message (min 10 chars)');
    const recipient = await this.employees.findById(dto.recipientId);
    const sender = await this.employees.findById(user.employeeId);
    if (recipient.status === 'EXITED') throw new BadRequestException('Recipient has exited');

    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (dto.type === 'GOOD_JOB') {
      // Good Job cards: only the recipient's manager or HR
      const isManager = String(recipient.managerId) === user.employeeId;
      if (!isManager && !isHR) {
        throw new ForbiddenException('Good Job cards can only be sent by the reporting manager or HR');
      }
    }

    // anti-gaming: rate-limit repeated recognition between the same pair
    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const pairCount = await this.cards.countDocuments({
      senderId: user.employeeId,
      recipientId: dto.recipientId,
      status: 'PUBLISHED',
      createdAt: { $gte: weekAgo },
    });
    if (pairCount >= SAME_PAIR_WEEKLY_LIMIT) {
      throw new BadRequestException(
        `You've already recognized ${recipient.fullName} twice this week — spread the love to other teammates!`,
      );
    }

    const card = await this.cards.create({
      senderId: user.employeeId,
      recipientId: dto.recipientId,
      type: dto.type,
      theme: dto.theme,
      category: dto.category,
      message: dto.message.trim(),
      status: 'PUBLISHED',
    });

    // deterministic points (idempotent) + badge checks
    const policy = await this.getActivePolicy();
    await this.points.awardForCard(String(card._id), dto, recipient, sender, isHR, policy);
    await this.badges.checkCardBadges(dto.recipientId);

    // celebration notifications (in-app + email via outbox, preferences respected)
    const meta = THEME_META[dto.theme];
    this.notify.broadcastAll('vibes', { id: String(card._id), sender: sender.fullName, recipient: recipient.fullName, theme: dto.theme });
    if (recipient.userId) {
      await this.queue.emit('vibes.card_received', String(card._id), [
        {
          kind: 'inApp',
          userId: recipient.userId,
          title: `${meta.emoji} ${sender.fullName} sent you ${meta.label}!`,
          message: dto.message.slice(0, 140),
          category: 'HR_UPDATES',
          actionUrl: `/team-vibes/post/${String(card._id)}`,
          relatedEntityType: 'vibes_card',
          relatedEntityId: String(card._id),
        },
        {
          kind: 'email',
          templateKey: 'policy_update',
          to: [{ email: recipient.officialEmail || recipient.personalEmail || '', userId: recipient.userId }],
          vars: {
            policyTitle: `${meta.emoji} ${sender.fullName} recognized you: ${meta.label}`,
            effectiveDate: dto.message.slice(0, 120),
            actionUrl: `${process.env.APP_PUBLIC_URL || 'http://localhost:5173'}/team-vibes/post/${String(card._id)}`,
          },
          relatedEntityType: 'vibes_card',
          relatedEntityId: String(card._id),
          category: 'HR_UPDATES',
        },
      ]);
    }
    await this.audit.log({
      actorId: user.userId,
      action: 'VIBES.CARD_CREATED',
      entity: 'vibes_cards',
      entityId: String(card._id),
      after: { type: dto.type, theme: dto.theme, recipient: dto.recipientId },
    });
    return this.hydrate(card);
  }

  /**
   * Chronological cursor-paginated feed (newest first, tie-break _id).
   * Cursor = base64(`${ISO createdAt}|${_id}`) over the { status, createdAt, _id }
   * compound index — no skip/limit, stable across inserts.
   */
  async feed(user: AuthUser, tab: string, limit = 10, category?: string, cursor?: string) {
    const q: any = { status: 'PUBLISHED' };
    if (tab === 'THANK_YOU') q.type = 'THANK_YOU';
    if (tab === 'GOOD_JOB') q.type = 'GOOD_JOB';
    if (tab === 'CELEBRATION') q.type = 'CELEBRATION';
    if (tab === 'MINE') q.recipientId = user.employeeId;
    if (tab === 'SENT') q.senderId = user.employeeId;
    if (category && category !== 'ALL') q.theme = category;
    if (tab === 'MY_TEAM') {
      const team = user.employeeId ? await this.employees.directReports(user.employeeId) : [];
      const ids = [user.employeeId, ...team.map((t: any) => String(t.id))].filter(Boolean);
      q.$or = [{ senderId: { $in: ids } }, { recipientId: { $in: ids } }];
    }
    if (cursor) {
      const decoded = Buffer.from(cursor, 'base64').toString('utf8').split('|');
      const since = new Date(decoded[0]);
      const sinceId = decoded[1];
      if (isNaN(since.getTime()) || !sinceId) throw new BadRequestException('Invalid cursor');
      q.$and = [
        ...(q.$or ? [{ $or: q.$or }] : []),
        { $or: [{ createdAt: { $lt: since } }, { createdAt: since, _id: { $lt: sinceId } }] },
      ];
      delete q.$or;
    }
    const fetchN = Math.min(25, limit) + 1; // +1 probe detects hasMore
    const rows = await this.cards.find(q).sort({ createdAt: -1, _id: -1 }).limit(fetchN).lean();
    const hasMore = rows.length === fetchN;
    const page = rows.slice(0, Math.min(25, limit));
    const hydrated = await this.hydrateMany(page);
    const last = page[page.length - 1] as any;
    const nextCursor =
      hasMore && last
        ? Buffer.from(`${new Date(last.createdAt).toISOString()}|${String(last._id)}`).toString('base64')
        : null;
    return { items: hydrated, nextCursor, hasMore };
  }

  /** System celebration post (birthday / anniversary / new joiner) — no points. */
  async publishCelebrationCard(dto: { recipientId: string; occasion: string; message: string; theme: string }) {
    return this.cards.create({
      senderId: 'SYSTEM',
      recipientId: dto.recipientId,
      type: 'CELEBRATION',
      theme: dto.theme,
      message: dto.message,
      occasion: dto.occasion,
      status: 'PUBLISHED',
    } as any);
  }

  /**
   * New-joiner welcome post (NEW_JOINER_WELCOME). Published only on explicit
   * activation + consent; idempotent via unique source id welcome:<employeeId>.
   */
  async publishWelcomePost(employee: any, deptName?: string) {
    const first = employee.fullName.split(' ')[0];
    const message =
      `Big welcome to ${first}, our newest ${employee.designation}${deptName ? ` in ${deptName}` : ''}! 🚀 ` +
      `Here's to fresh ideas, great teamwork, and some epic wins together. Drop a hello and make ${first} feel at home! 💙`;
    // idempotency: re-activating the same employee never duplicates the post
    const dup = await this.cards.findOne({ senderId: 'SYSTEM', recipientId: String(employee._id), occasion: 'NEW_JOINER' });
    if (dup) return null;
    const card = await this.cards.create({
      senderId: 'SYSTEM',
      recipientId: String(employee._id),
      type: 'CELEBRATION',
      theme: 'YOU_CRUSHED_IT',
      message,
      occasion: 'NEW_JOINER',
      status: 'PUBLISHED',
    } as any);
    this.notify.broadcastAll('vibes', { id: String(card._id), sender: 'Replaice Team', recipient: employee.fullName, theme: 'YOU_CRUSHED_IT' });
    // notify colleagues in-app (recent actives — company-wide feed event)
    const employees = await this.employees.list({ status: { $ne: 'EXITED' } }, 'userId fullName');
    await this.queue.emit(
      'welcome.post_published',
      String(card._id),
      employees
        .filter((e: any) => e.userId && String(e._id) !== String(employee._id))
        .slice(0, 50)
        .map((e: any) => ({
          kind: 'inApp' as const,
          userId: String(e.userId),
          title: 'New teammate unlocked! 🎉',
          message: `Say hello to ${first} — just joined as ${employee.designation}.`,
          category: 'HR_UPDATES',
          actionUrl: `/team-vibes/post/${String(card._id)}`,
          relatedEntityType: 'vibes_card',
          relatedEntityId: String(card._id),
        })),
    );
    return card;
  }

  /** Single published post for deep links — auth + published/moderation enforced. */
  async getPost(cardId: string) {
    const card = await this.cards.findOne({ _id: cardId, status: 'PUBLISHED' }).lean();
    if (!card) return null;
    const [hydrated] = await this.hydrateMany([card]);
    return hydrated;
  }

  async react(user: AuthUser, cardId: string, emoji: string) {
    if (!this.allowReaction(user.userId, REACTION_HOURLY_LIMIT)) {
      throw new BadRequestException('Slow down a moment — too many reactions this hour.');
    }
    const card = await this.cards.findById(cardId);
    if (!card || card.status !== 'PUBLISHED') throw new NotFoundException('Card not found');
    const existing = card.reactions.find((r) => r.userId === user.userId);
    let added = false;
    if (existing) {
      if (existing.emoji === emoji) {
        card.reactions = card.reactions.filter((r) => r.userId !== user.userId); // toggle off
      } else {
        existing.emoji = emoji;
        added = true;
      }
    } else {
      card.reactions.push({ userId: user.userId, emoji, at: new Date() });
      added = true;
    }
    await card.save();
    if (added) await this.notifyCardParticipants(card, user, `${emoji} reacted to a recognition you are part of`);
    return this.hydrate(card);
  }

  async comment(user: AuthUser, cardId: string, body: string) {
    if (!this.allowComment(user.userId, COMMENT_HOURLY_LIMIT)) {
      throw new BadRequestException('You have commented a lot this hour — take a breather!');
    }
    if (!body.trim()) throw new BadRequestException('Comment cannot be empty');
    const card = await this.cards.findById(cardId);
    if (!card || card.status !== 'PUBLISHED') throw new NotFoundException('Card not found');
    card.comments.push({ userId: user.userId, body: body.trim(), at: new Date() } as any);
    await card.save();
    await this.notifyCardParticipants(card, user, 'commented on a recognition you are part of', body.trim().slice(0, 80));
    return this.hydrate(card);
  }

  /** Edit own comment (author only). */
  async editComment(user: AuthUser, cardId: string, index: number, body: string) {
    const card = await this.cards.findById(cardId);
    if (!card) throw new NotFoundException('Card not found');
    const c: any = card.comments[index];
    if (!c) throw new NotFoundException('Comment not found');
    if (c.userId !== user.userId) throw new ForbiddenException('Not your comment');
    c.body = body.trim();
    c.editedAt = new Date();
    await card.save();
    return this.hydrate(card);
  }

  /** Hide a comment (own or HR) — soft state keeps the moderation audit trail. */
  async hideComment(user: AuthUser, cardId: string, index: number) {
    const card = await this.cards.findById(cardId);
    if (!card) throw new NotFoundException('Card not found');
    const c: any = card.comments[index];
    if (!c) throw new NotFoundException('Comment not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (c.userId !== user.userId && !isHR) throw new ForbiddenException('Not your comment');
    c.status = 'HIDDEN';
    c.hiddenBy = user.userId;
    c.hiddenAt = new Date();
    await card.save();
    await this.audit.log({
      actorId: user.userId,
      action: 'VIBES.COMMENT_HIDDEN',
      entity: 'vibes_cards',
      entityId: cardId,
      after: { index, author: c.userId },
    });
    return this.hydrate(card);
  }

  /** In-app notification to card sender + recipient, never the actor themself. */
  private async notifyCardParticipants(card: RecognitionCardDocument, actor: AuthUser, title: string, snippet?: string) {
    const [sender, recipient, actorEmp] = await Promise.all([
      this.employees.findById(String(card.senderId)).catch(() => null),
      this.employees.findById(String(card.recipientId)).catch(() => null),
      this.employees.findById(actor.employeeId || 'none').catch(() => null),
    ]);
    const actorName = actorEmp?.fullName || 'A colleague';
    const targets = [
      { emp: sender, role: 'sender' },
      { emp: recipient, role: 'recipient' },
    ].filter((t) => t.emp?.userId && String(t.emp!._id) !== actor.employeeId);
    if (!targets.length) return;
    await this.queue.emit(
      'recognition.card_activity',
      `${String(card._id)}:${actor.userId}:${Date.now()}`,
      targets.map((t) => ({
        kind: 'inApp' as const,
        userId: String(t.emp!.userId),
        title: `${actorName} ${title}`,
        message: snippet || 'Open Team Vibes to see the latest activity.',
        category: 'HR_UPDATES',
        actionUrl: `/team-vibes/post/${String(card._id)}`,
        relatedEntityType: 'vibes_card',
        relatedEntityId: String(card._id),
      })),
    );
  }

  /** Author edit within the configurable window, with revision history. */
  async editCard(user: AuthUser, cardId: string, message: string) {
    const card = await this.cards.findById(cardId);
    if (!card) throw new NotFoundException('Card not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (String(card.senderId) !== user.employeeId && !isHR) throw new ForbiddenException('Not your card');
    const ageH = (Date.now() - new Date((card as any).createdAt).getTime()) / 3600000;
    if (ageH > EDIT_WINDOW_HOURS && !isHR) {
      throw new BadRequestException(`Cards can only be edited within ${EDIT_WINDOW_HOURS}h`);
    }
    card.editHistory.push({ message: card.message, editedAt: new Date() });
    card.message = message.trim();
    await card.save();
    return this.hydrate(card);
  }

  /** HR moderation: moderated cards stop counting for points. */
  async moderate(user: AuthUser, cardId: string, decision: 'MODERATED' | 'PUBLISHED' | 'REJECTED', reason: string) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR) throw new ForbiddenException('HR only');
    if (reason.trim().length < 5) throw new BadRequestException('A moderation reason is required');
    const card = await this.cards.findById(cardId);
    if (!card) throw new NotFoundException('Card not found');
    card.status = decision;
    await card.save();
    await this.points.setCardValidity(String(card._id), decision === 'PUBLISHED');
    await this.audit.log({
      actorId: user.userId,
      action: 'VIBES.CARD_MODERATED',
      entity: 'vibes_cards',
      entityId: cardId,
      after: { decision, reason },
    });
    return this.hydrate(card);
  }

  async profile(employeeId: string) {
    const employee = await this.employees.findById(employeeId);
    const [received, badgeRows, pointSummary] = await Promise.all([
      this.cards
        .find({ recipientId: employeeId, status: 'PUBLISHED' })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      this.badges.forEmployee(employeeId),
      this.points.summary(employeeId),
    ]);
    return {
      employee: {
        id: String((employee as any)._id),
        fullName: employee.fullName,
        designation: employee.designation,
        departmentId: employee.departmentId,
        photoKey: employee.photoKey,
      },
      stats: pointSummary,
      badges: badgeRows,
      cards: await this.hydrateMany(received),
    };
  }

  // ---------- hydration ----------
  private async hydrateMany(rows: any[]) {
    const ids = new Set<string>();
    rows.forEach((r) => {
      ids.add(String(r.senderId));
      ids.add(String(r.recipientId));
      (r.comments || []).forEach((c: any) => c.userId && ids.add(String(c.userId)));
    });
    const emps = await this.employees.findByIds([...ids]);
    const uidToName = new Map<string, string>();
    for (const e of emps as any[]) {
      if (e.userId) uidToName.set(String(e.userId), e.fullName);
    }
    const find = (id: string) => emps.find((e: any) => String(e._id) === String(id));
    return rows.map((r) => {
      const isSystem = String(r.senderId) === 'SYSTEM';
      const s: any = find(String(r.senderId));
      const rc: any = find(String(r.recipientId));
      return {
        ...r,
        id: String(r._id),
        themeMeta: THEME_META[r.theme],
        publishedAt: r.publishedAt || r.createdAt,
        sender: isSystem
          ? { id: 'SYSTEM', fullName: 'Replaice Team', designation: 'Company celebration' }
          : { id: String(r.senderId), fullName: s?.fullName || '—', designation: s?.designation },
        recipient: { id: String(r.recipientId), fullName: rc?.fullName || '—', designation: rc?.designation },
        comments: (r.comments || []).map((c: any) => ({
          ...c,
          authorName: uidToName.get(String(c.userId)) || 'Colleague',
        })),
      };
    });
  }

  private hydrate(card: RecognitionCardDocument) {
    return this.hydrateMany([card.toObject()]);
  }
}

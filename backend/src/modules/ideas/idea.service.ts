import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Idea, IdeaDocument, QuarterlyIdeaAward, QuarterlyIdeaAwardDocument,
  IDEA_STATUSES,
} from './idea.schema';
import { EmployeesService } from '../employees/employees.service';
import { UsersService } from '../users/users.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/constants';

const isReviewer = (u: AuthUser) => u.roles.some((r) => ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));
const isDirector = (u: AuthUser) => u.roles.some((r) => ['SUPER_ADMIN', 'LEADERSHIP'].includes(r));

const WEIGHTS = { innovation: 0.25, businessValue: 0.30, feasibility: 0.20, impact: 0.15, presentation: 0.10 };

@Injectable()
export class IdeaService {
  constructor(
    @InjectModel(Idea.name) private ideas: Model<IdeaDocument>,
    @InjectModel(QuarterlyIdeaAward.name) private awards: Model<QuarterlyIdeaAwardDocument>,
    private employees: EmployeesService,
    private users: UsersService,
    private queue: EmailQueueService,
    private audit: AuditService,
  ) {}

  async create(user: AuthUser, dto: any, submit: boolean) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    if (dto.prototypeUrl && !/^https?:\/\//.test(dto.prototypeUrl)) {
      throw new BadRequestException('Prototype URL must start with http:// or https://');
    }
    const count = await this.ideas.countDocuments();
    const status = submit ? 'SUBMITTED' : 'DRAFT';
    const idea = await this.ideas.create({
      ...dto, employeeId: user.employeeId, status,
      ideaNumber: `IDE-${String(count + 1).padStart(4, '0')}`,
      statusHistory: [{ status, byId: user.userId, at: new Date() }],
    });
    if (submit) await this.notifyReviewers(idea, 'submitted');
    await this.audit.log({ actorId: user.userId, action: `IDEA.${status}`, entity: 'ideas', entityId: String(idea._id), after: { title: dto.title } });
    return idea;
  }

  /** Employees see only their own ideas; reviewers see all. */
  async list(user: AuthUser, filter: { status?: string; category?: string; mine?: boolean }) {
    const q: any = {};
    if (!isReviewer(user) || filter.mine) {
      q.employeeId = user.employeeId;
    }
    if (filter.status) q.status = filter.status;
    if (filter.category) q.category = filter.category;
    const rows = await this.ideas.find(q).sort({ createdAt: -1 }).limit(200).lean();
    const empIds = [...new Set(rows.map((r: any) => String(r.employeeId)))];
    const emps = await this.employees.findByIds(empIds);
    return rows.map((r: any) => ({
      ...r, id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
      // strip confidential details for non-owners
      ...(String(r.employeeId) !== user.employeeId && !isReviewer(user) ? {
        problemStatement: undefined, proposedSolution: undefined, businessValue: undefined,
        attachments: undefined, prototypeUrl: undefined, referenceUrls: undefined, feedback: undefined, rating: undefined,
      } : {}),
    }));
  }

  async get(user: AuthUser, id: string) {
    const idea = await this.ideas.findById(id).lean();
    if (!idea) throw new NotFoundException('Idea not found');
    if (String(idea.employeeId) !== user.employeeId && !isReviewer(user)) {
      throw new ForbiddenException('You can only view your own ideas');
    }
    const emp = await this.employees.findById(String(idea.employeeId)).catch(() => null);
    return { ...idea, id: String(idea._id), employeeName: emp?.fullName, employeePhotoKey: emp?.photoKey };
  }

  async update(user: AuthUser, id: string, dto: any) {
    const idea = await this.ideas.findById(id);
    if (!idea) throw new NotFoundException('Idea not found');
    if (String(idea.employeeId) !== user.employeeId) throw new ForbiddenException('Not your idea');
    if (!['DRAFT', 'CHANGES_REQUESTED'].includes(idea.status)) {
      throw new BadRequestException(`Cannot edit a ${idea.status} idea`);
    }
    const editable = ['title', 'problemStatement', 'proposedSolution', 'businessValue', 'category', 'relatedProject', 'attachments', 'prototypeUrl', 'referenceUrls'];
    const patch: any = {};
    for (const k of editable) if (dto[k] !== undefined) patch[k] = dto[k];
    Object.assign(idea, patch);
    await idea.save();
    return idea;
  }

  async transition(user: AuthUser, id: string, action: string, comment?: string) {
    if (!isReviewer(user)) throw new ForbiddenException('Reviewers only');
    const idea = await this.ideas.findById(id);
    if (!idea) throw new NotFoundException('Idea not found');
    const transitions: Record<string, { from: string[]; to: string }> = {
      REVIEW: { from: ['SUBMITTED', 'RESUBMITTED'], to: 'UNDER_REVIEW' },
      REQUEST_CHANGES: { from: ['UNDER_REVIEW'], to: 'CHANGES_REQUESTED' },
      APPROVE: { from: ['UNDER_REVIEW', 'SUBMITTED', 'RESUBMITTED'], to: 'APPROVED' },
      REJECT: { from: ['UNDER_REVIEW', 'SUBMITTED', 'RESUBMITTED'], to: 'REJECTED' },
      PLAN: { from: ['APPROVED'], to: 'PLANNED' },
      START: { from: ['PLANNED'], to: 'IN_PROGRESS' },
      COMPLETE: { from: ['IN_PROGRESS'], to: 'IMPLEMENTED' },
      HOLD: { from: ['PLANNED', 'IN_PROGRESS'], to: 'ON_HOLD' },
      CANCEL: { from: ['PLANNED', 'IN_PROGRESS', 'ON_HOLD', 'APPROVED'], to: 'CANCELLED' },
    };
    const t = transitions[action];
    if (!t) throw new BadRequestException(`Unknown action: ${action}`);
    if (!t.from.includes(idea.status)) throw new BadRequestException(`Cannot ${action} a ${idea.status} idea`);
    if (['REJECT', 'CANCEL'].includes(action) && (!comment || comment.length < 5)) {
      throw new BadRequestException('A reason is required for rejection/cancellation');
    }
    idea.status = t.to;
    idea.statusHistory.push({ status: t.to, byId: user.userId, comment, at: new Date() });
    if (action === 'REQUEST_CHANGES') {
      idea.requestedChanges = { byId: user.userId, comment: comment || '', at: new Date() };
    }
    await idea.save();
    // notify employee
    const emp = await this.employees.findById(String(idea.employeeId)).catch(() => null);
    if (emp?.userId) {
      const titles: Record<string, string> = {
        UNDER_REVIEW: '📋 Your idea is under review',
        CHANGES_REQUESTED: '✏️ Changes requested on your idea',
        APPROVED: '🎉 Your idea has been approved!',
        REJECTED: '❌ Your idea was not approved',
        IMPLEMENTED: '🚀 Your idea has been implemented!',
      };
      await this.queue.emit(`idea.${action.toLowerCase()}`, String(idea._id), [
        {
          kind: 'inApp', userId: emp.userId,
          title: titles[t.to] || `Idea ${t.to.toLowerCase()}`,
          message: idea.title + (comment ? ` — ${comment}` : ''),
          category: 'HR_UPDATES', actionUrl: '/ideas',
          relatedEntityType: 'idea', relatedEntityId: String(idea._id),
        },
      ]);
    }
    await this.audit.log({ actorId: user.userId, action: `IDEA.${action}`, entity: 'ideas', entityId: id, after: { status: t.to, comment } });
    return idea;
  }

  async addFeedback(user: AuthUser, id: string, comment: string) {
    if (!isReviewer(user)) throw new ForbiddenException('Reviewers only');
    const idea = await this.ideas.findById(id);
    if (!idea) throw new NotFoundException('Idea not found');
    idea.feedback.push({ byId: user.userId, comment, at: new Date() });
    await idea.save();
    return idea;
  }

  async rate(user: AuthUser, id: string, ratings: { innovation: number; businessValue: number; feasibility: number; impact: number; presentation: number }) {
    if (!isReviewer(user)) throw new ForbiddenException('Reviewers only');
    for (const v of Object.values(ratings)) {
      if (v < 1 || v > 5) throw new BadRequestException('Ratings must be 1–5');
    }
    const idea = await this.ideas.findById(id);
    if (!idea) throw new NotFoundException('Idea not found');
    const overall = Math.round(
      Object.entries(WEIGHTS).reduce((a, [k, w]) => a + (ratings as any)[k] * w, 0) * 10,
    ) / 10;
    idea.rating = { ...ratings, overall, ratedById: user.userId, ratedAt: new Date() };
    await idea.save();
    await this.audit.log({ actorId: user.userId, action: 'IDEA.RATED', entity: 'ideas', entityId: id, after: { overall } });
    return idea;
  }

  async setPlan(user: AuthUser, id: string, plan: { ownerId: string; startDate: string; targetDate: string; milestones?: any[] }) {
    if (!isReviewer(user)) throw new ForbiddenException('Reviewers only');
    const idea = await this.ideas.findById(id);
    if (!idea) throw new NotFoundException('Idea not found');
    idea.implementationPlan = { ...plan, milestones: (plan.milestones as any) || [], progress: 0 } as any;
    if (idea.status === 'APPROVED') {
      idea.status = 'PLANNED';
      idea.statusHistory.push({ status: 'PLANNED', byId: user.userId, at: new Date() });
    }
    await idea.save();
    return idea;
  }

  async resubmit(user: AuthUser, id: string) {
    const idea = await this.ideas.findById(id);
    if (!idea) throw new NotFoundException('Idea not found');
    if (String(idea.employeeId) !== user.employeeId) throw new ForbiddenException();
    if (idea.status !== 'CHANGES_REQUESTED') throw new BadRequestException('Not in changes-requested state');
    idea.status = 'RESUBMITTED';
    idea.statusHistory.push({ status: 'RESUBMITTED', byId: user.userId, at: new Date() });
    idea.requestedChanges = undefined;
    await idea.save();
    await this.notifyReviewers(idea, 'resubmitted');
    return idea;
  }

  // ---------- Team Vibes integration: leaderboard + quarterly awards ----------
  async leaderboard(period: 'month' | 'quarter' | 'year' = 'quarter') {
    const now = new Date();
    const from = period === 'month'
      ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      : period === 'quarter'
        ? new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1))
        : new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    // count only formally submitted ideas (not drafts), deduplicate resubmissions by employee+title
    const agg = await this.ideas.aggregate([
      { $match: { status: { $nin: ['DRAFT'] }, createdAt: { $gte: from } } },
      { $group: { _id: '$employeeId', submittedCount: { $sum: 1 } } },
      { $sort: { submittedCount: -1 } },
      { $limit: 10 },
    ]);
    const emps = await this.employees.findByIds(agg.map((a: any) => String(a._id)));
    return agg.map((a: any) => {
      const e: any = emps.find((x: any) => String(x._id) === String(a._id));
      return {
        employeeId: String(a._id),
        employeeName: e?.fullName || '—',
        photoKey: e?.photoKey,
        submittedCount: a.submittedCount,
      };
    });
  }

  async quarterlyWinners(year?: number, quarter?: number) {
    const y = year || new Date().getUTCFullYear();
    const q = quarter || Math.floor(new Date().getUTCMonth() / 3) + 1;
    return this.awards.find({ year: y, quarter: q }).sort({ rank: 1 }).lean();
  }

  async publishWinners(user: AuthUser, year: number, quarter: number, selections: [{ rank: number; ideaId: string }]) {
    if (!isDirector(user)) throw new ForbiddenException('Directors only');
    if ((selections as any[]).length !== 3) throw new BadRequestException('Exactly 3 winners required');
    const ranks: number[] = (selections as any[]).map((s) => Number(s.rank));
    if (new Set(ranks).size !== 3 || !ranks.every((r) => [1, 2, 3].includes(Number(r)))) {
      throw new BadRequestException('Ranks must be exactly 1, 2, and 3');
    }
    // clear existing for this quarter
    await this.awards.deleteMany({ year, quarter });
    for (const sel of selections) {
      const idea = await this.ideas.findById(sel.ideaId);
      if (!idea) throw new NotFoundException(`Idea ${sel.ideaId} not found`);
      const emp = await this.employees.findById(String(idea.employeeId)).catch(() => null);
      await this.awards.create({
        year, quarter, rank: sel.rank,
        ideaId: String(idea._id),
        employeeId: String(idea.employeeId),
        employeeName: emp?.fullName || '—',
        caption: sel.rank === 1 ? '🥇 Innovation Champion' : sel.rank === 2 ? '🥈 Runner-up' : '🥉 Third Place',
        publishedById: user.userId,
        publishedAt: new Date(),
      });
      if (emp?.userId) {
        await this.queue.emit('idea.award', `${sel.ideaId}:${year}Q${quarter}`, [
          { kind: 'inApp', userId: emp.userId, title: `🏆 Your idea won ${sel.rank === 1 ? '1st' : sel.rank === 2 ? '2nd' : '3rd'} place!`, message: `Q${quarter} ${year} Innovation Awards`, category: 'HR_UPDATES', actionUrl: '/team-vibes', relatedEntityType: 'idea', relatedEntityId: String(idea._id) },
        ]);
      }
    }
    await this.audit.log({ actorId: user.userId, action: 'IDEA.AWARDS_PUBLISHED', entity: 'quarterly_idea_awards', after: { year, quarter, selections } });
    return this.awards.find({ year, quarter }).sort({ rank: 1 }).lean();
  }

  async eligibleForAwards(year: number, quarter: number) {
    const qStart = new Date(Date.UTC(year, (quarter - 1) * 3, 1));
    const qEnd = new Date(Date.UTC(year, quarter * 3, 1));
    return this.ideas.find({
      status: { $in: ['APPROVED', 'PLANNED', 'IN_PROGRESS', 'IMPLEMENTED'] },
      createdAt: { $gte: qStart, $lt: qEnd },
    }).select('ideaNumber title category rating employeeId').lean();
  }

  async dashboardStats(user: AuthUser) {
    const isRev = isReviewer(user);
    const q: any = isRev ? {} : { employeeId: user.employeeId };
    const [byStatus, total] = await Promise.all([
      this.ideas.aggregate([{ $match: q }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      this.ideas.countDocuments(q),
    ]);
    const statusMap = Object.fromEntries(byStatus.map((s: any) => [s._id, s.count]));
    return {
      total,
      awaitingReview: (statusMap.SUBMITTED || 0) + (statusMap.RESUBMITTED || 0) + (statusMap.UNDER_REVIEW || 0),
      changesRequested: statusMap.CHANGES_REQUESTED || 0,
      approved: (statusMap.APPROVED || 0) + (statusMap.PLANNED || 0) + (statusMap.IN_PROGRESS || 0),
      implemented: statusMap.IMPLEMENTED || 0,
    };
  }

  /** Notify all Product Managers and Directors when an idea is submitted/resubmitted. */
  private async notifyReviewers(ideaDoc: any, action: string) {
    const reviewerUserIds = await this.users
      .findIdsByRoles(['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'])
      .catch(() => []);
    if (!reviewerUserIds.length) return;
    await this.queue.emit(
      `idea.${action}`,
      String(ideaDoc._id),
      reviewerUserIds.map((uid) => ({
        kind: 'inApp' as const,
        userId: String(uid),
        title: `💡 New idea ${action}: ${ideaDoc.title}`,
        message: `${ideaDoc.ideaNumber} — ${ideaDoc.category.replace(/_/g, ' ').toLowerCase()}`,
        category: 'APPROVALS' as const,
        actionUrl: '/ideas',
        relatedEntityType: 'idea',
        relatedEntityId: String(ideaDoc._id),
      })),
    );
  }
}

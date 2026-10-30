import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomUUID } from 'crypto';
import {
  Notification,
  NotificationDocument,
  NotificationPreference,
  NotificationPreferenceDocument,
  PREFERENCE_CATEGORIES,
} from './notification.schema';

const TYPE_TO_CATEGORY: Record<string, string> = {
  APPROVAL: 'APPROVALS',
  WARNING: 'HR_UPDATES',
  SUCCESS: 'REIMBURSEMENTS',
  INFO: 'HR_UPDATES',
  SECURITY: 'SECURITY',
};

export interface SseClient {
  userId: string;
  write: (event: string, data: any) => void;
}

/**
 * NotificationService v2 — in-app notifications with categories, archive,
 * per-user preferences, and a Server-Sent-Events fan-out for realtime delivery.
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private sseClients = new Map<string, Set<SseClient>>();

  constructor(
    @InjectModel(Notification.name) private notes: Model<NotificationDocument>,
    @InjectModel(NotificationPreference.name) private prefs: Model<NotificationPreferenceDocument>,
  ) {}

  // ---------- SSE ----------
  registerSse(client: SseClient): () => void {
    if (!this.sseClients.has(client.userId)) this.sseClients.set(client.userId, new Set());
    this.sseClients.get(client.userId)!.add(client);
    return () => {
      this.sseClients.get(client.userId)?.delete(client);
      if (!this.sseClients.get(client.userId)?.size) this.sseClients.delete(client.userId);
    };
  }

  /** Fan-out to every connected SSE client (company-wide events, e.g. new vibes post). */
  broadcastAll(event: string, payload: any) {
    const data = JSON.stringify(payload);
    for (const clients of this.sseClients.values()) {
      for (const c of clients) {
        try {
          c.write(event, data);
        } catch { /* cleaned up on close */ }
      }
    }
  }

  private broadcastSse(userId: string, payload: any) {
    const clients = this.sseClients.get(userId);
    if (!clients?.size) return;
    const data = JSON.stringify(payload);
    for (const c of clients) {
      try {
        c.write('notification', data);
      } catch {
        /* client will be cleaned up on close */
      }
    }
  }

  // ---------- creation ----------
  async pushRich(input: {
    userId: string;
    title: string;
    message: string;
    category?: string;
    type?: string;
    actionUrl?: string;
    priority?: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    dedupeKey?: string;
  }) {
    if (!input.userId) return null;
    try {
      const doc = await this.notes.create({
        recipientUserId: input.userId,
        title: input.title,
        message: input.message,
        type: input.type,
        category: input.category || TYPE_TO_CATEGORY[input.type || ''] || 'HR_UPDATES',
        actionUrl: input.actionUrl,
        priority: input.priority,
        relatedEntityType: input.relatedEntityType,
        relatedEntityId: input.relatedEntityId,
        dedupeKey: input.dedupeKey,
      });
      this.broadcastSse(input.userId, {
        id: String(doc._id),
        title: doc.title,
        message: doc.message,
        category: doc.category,
        actionUrl: doc.actionUrl,
        createdAt: (doc as any).createdAt,
      });
      return doc;
    } catch (e: any) {
      if (e?.code === 11000 && input.dedupeKey) return null; // duplicate suppressed
      throw e;
    }
  }

  /** Legacy positional signature kept so existing call sites compile. */
  async push(userId: string, title: string, body?: string, type = 'INFO', link?: string) {
    return this.pushRich({
      userId,
      title,
      message: body || '',
      type,
      actionUrl: link,
      category: TYPE_TO_CATEGORY[type] || 'HR_UPDATES',
    });
  }

  async pushMany(userIds: string[], title: string, body?: string, type = 'INFO', link?: string) {
    for (const userId of userIds) {
      await this.push(userId, title, body, type, link);
    }
  }

  // ---------- queries ----------
  async list(
    userId: string,
    opts: { filter?: 'all' | 'unread' | 'archived'; category?: string; q?: string; page?: number; limit?: number },
  ) {
    const page = Math.max(1, opts.page || 1);
    const limit = Math.min(100, opts.limit || 25);
    const q: any = { recipientUserId: userId };
    if (opts.filter === 'unread') q.readAt = { $exists: false };
    if (opts.filter === 'archived') q.archivedAt = { $exists: true };
    else q.archivedAt = { $exists: false };
    if (opts.category && opts.category !== 'ALL') q.category = opts.category;
    if (opts.q) {
      q.$or = [
        { title: { $regex: opts.q, $options: 'i' } },
        { message: { $regex: opts.q, $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      this.notes.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.notes.countDocuments(q),
    ]);
    return { items: items.map((i: any) => ({ ...i, id: String(i._id) })), total, page, limit };
  }

  async unreadCount(userId: string) {
    const count = await this.notes.countDocuments({
      recipientUserId: userId,
      readAt: { $exists: false },
      archivedAt: { $exists: false },
    });
    return { count };
  }

  async markRead(userId: string, id: string) {
    await this.notes.updateOne({ _id: id, recipientUserId: userId }, { $set: { readAt: new Date() } });
  }

  async markAllRead(userId: string) {
    await this.notes.updateMany(
      { recipientUserId: userId, readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
    );
  }

  async archive(userId: string, id: string) {
    await this.notes.updateOne(
      { _id: id, recipientUserId: userId },
      { $set: { archivedAt: new Date() } },
    );
  }

  // ---------- preferences ----------
  async getPreferences(userId: string) {
    const existing = await this.prefs.find({ userId }).lean();
    const byKey = new Map(existing.map((p: any) => [p.eventType, p]));
    return PREFERENCE_CATEGORIES.map((c) => ({
      eventType: c.key,
      label: c.label,
      mandatory: c.mandatory,
      emailEnabled: byKey.get(c.key)?.emailEnabled ?? true,
      inAppEnabled: byKey.get(c.key)?.inAppEnabled ?? true,
      digestPreference: byKey.get(c.key)?.digestPreference || 'INSTANT',
    }));
  }

  async updatePreferences(userId: string, entries: { eventType: string; emailEnabled?: boolean; inAppEnabled?: boolean }[]) {
    const allowed = new Map(PREFERENCE_CATEGORIES.map((c) => [c.key, c]));
    for (const e of entries) {
      const meta = allowed.get(e.eventType);
      if (!meta) continue;
      const patch: any = {};
      if (e.emailEnabled !== undefined) patch.emailEnabled = meta.mandatory ? true : e.emailEnabled;
      if (e.inAppEnabled !== undefined) patch.inAppEnabled = meta.mandatory ? true : e.inAppEnabled;
      await this.prefs.updateOne(
        { userId, eventType: e.eventType },
        { $set: { ...patch, digestPreference: 'INSTANT' } },
        { upsert: true },
      );
    }
    return this.getPreferences(userId);
  }

  /** Email opt-out check (mandatory categories always pass). */
  async emailAllowed(userId: string | undefined, category: string): Promise<boolean> {
    if (!userId) return true;
    const meta = PREFERENCE_CATEGORIES.find((c) => c.key === category);
    if (!meta || meta.mandatory) return true;
    const pref = await this.prefs.findOne({ userId, eventType: category }).lean();
    return pref ? pref.emailEnabled !== false : true;
  }
}

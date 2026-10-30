import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLog, AuditLogDocument } from './audit.schema';

@Injectable()
export class AuditService {
  constructor(@InjectModel(AuditLog.name) private model: Model<AuditLogDocument>) {}

  async log(entry: {
    actorId?: string;
    actorEmail?: string;
    action: string;
    entity: string;
    entityId?: string;
    before?: Record<string, any>;
    after?: Record<string, any>;
    ip?: string;
    userAgent?: string;
    meta?: Record<string, any>;
  }) {
    // Never block business flow on audit failure — log the error and move on.
    try {
      await this.model.create(entry);
    } catch (e) {
      console.error('audit-log-failed', entry.action, e);
    }
  }

  async query(filter: { entity?: string; entityId?: string; actorId?: string; actionPrefix?: string; limit?: number }) {
    const q: any = {};
    if (filter.entity) q.entity = filter.entity;
    if (filter.entityId) q.entityId = filter.entityId;
    if (filter.actorId) q.actorId = filter.actorId;
    if (filter.actionPrefix) q.action = { $regex: `^${filter.actionPrefix}` };
    return this.model.find(q).sort({ createdAt: -1 }).limit(filter.limit || 100).lean();
  }
}

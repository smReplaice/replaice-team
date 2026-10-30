import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { EmailDelivery, EmailDeliveryDocument } from './notification.schema';

/** Delivery audit trail — Beacon tokens and reset tokens never appear here. */
@Injectable()
export class NotificationAuditService {
  private readonly logger = new Logger(NotificationAuditService.name);

  constructor(
    @InjectModel(EmailDelivery.name) private deliveries: Model<EmailDeliveryDocument>,
    private audit: AuditService,
  ) {}

  async recordDelivery(patch: {
    recipientEmail: string;
    cc?: string[];
    subject?: string;
    templateKey?: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    idempotencyKey?: string;
    html?: string; // stored for retry only; never exposed via APIs
    status: string;
    beaconThreadUuid?: string;
    providerMessageId?: string;
    errorCode?: string;
    errorMessage?: string;
  }) {
    return this.deliveries.create({
      ...patch,
      cc: patch.cc || [],
      attemptCount: patch.status === 'ACCEPTED' || patch.status === 'SKIPPED' ? 1 : 0,
      lastAttemptAt: new Date(),
      sentAt: patch.status === 'ACCEPTED' ? new Date() : undefined,
    });
  }

  async auditEvent(actor: string | undefined, action: string, entity: string, entityId: string, after: Record<string, any>) {
    await this.audit.log({ actorId: actor, action, entity, entityId, after });
  }
}

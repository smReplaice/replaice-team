import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import { randomUUID } from 'crypto';
import {
  EmailDelivery,
  EmailDeliveryDocument,
  NotificationOutbox,
  NotificationOutboxDocument,
} from './notification.schema';
import { BeaconEmailProvider } from './beacon-email.provider';
import { EmailTemplateService } from './email-template.service';
import { NotificationService } from './notification.service';
import { NotificationAuditService } from './notification-audit.service';

const MAX_ATTEMPTS = 5;
const backoffMs = (attempts: number) =>
  Math.min(2 ** attempts * Number(process.env.NOTIFY_RETRY_BASE_MS || 30_000), 15 * 60_000);

export interface EmailAction {
  kind: 'email';
  templateKey: string;
  to: { email: string; userId?: string }[];
  cc?: string[];
  vars: Record<string, any>;
  attachments?: { filename: string; contentType: string; url: string }[];
  relatedEntityType?: string;
  relatedEntityId?: string;
  category?: string; // preference category (default HR_UPDATES)
}

export interface InAppAction {
  kind: 'inApp';
  userId: string;
  title: string;
  message: string;
  category?: string;
  type?: string;
  actionUrl?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
}

export type NotifyAction = EmailAction | InAppAction;

/**
 * Event-driven dispatch with a MongoDB transactional-outbox pattern:
 *  1. Business modules emit typed domain events (persisted before dispatch).
 *  2. A scheduler (or an immediate kick) processes due jobs.
 *  3. Emails go exclusively through BeaconEmailProvider with idempotency keys,
 *     exponential backoff, and permanent-failure classification.
 * No Redis/Docker — persistence and scheduling are all MongoDB + cron.
 */
@Injectable()
export class EmailQueueService implements OnModuleInit {
  private readonly logger = new Logger(EmailQueueService.name);
  private processing = false;

  constructor(
    @InjectModel(NotificationOutbox.name) private outbox: Model<NotificationOutboxDocument>,
    @InjectModel(EmailDelivery.name) private deliveries: Model<EmailDeliveryDocument>,
    private beacon: BeaconEmailProvider,
    private templates: EmailTemplateService,
    private notify: NotificationService,
    private auditTrail: NotificationAuditService,
  ) {}

  async onModuleInit() {
    await this.templates.ensureDefaults().catch((e) => this.logger.warn(`template seed: ${e}`));
  }

  /** Emit a domain event. Duplicate eventId is a no-op (idempotency at source). */
  async emit(
    eventType: string,
    aggregateId: string,
    actions: NotifyAction[],
    discriminator?: string,
  ): Promise<string> {
    const eventId = `${eventType}:${aggregateId}${discriminator ? `:${discriminator}` : ''}`;
    try {
      await this.outbox.create({
        eventId,
        eventType,
        aggregateId,
        payload: { actions },
        status: 'PENDING',
        nextAttemptAt: new Date(),
      });
    } catch (e: any) {
      if (e?.code === 11000) {
        return eventId; // already queued/processed — duplicate event suppressed
      }
      throw e;
    }
    // low-latency kick; scheduler remains the safety net
    void this.processDueJobs();
    return eventId;
  }

  @Cron('*/15 * * * * *')
  async processDueJobs() {
    if (this.processing) return;
    this.processing = true;
    try {
      const jobs = await this.outbox
        .find({ status: { $in: ['PENDING', 'RETRY'] }, nextAttemptAt: { $lte: new Date() } })
        .sort({ createdAt: 1 })
        .limit(25);
      for (const job of jobs) {
        await this.runJob(job);
      }
    } finally {
      this.processing = false;
    }
  }

  private async runJob(job: NotificationOutboxDocument) {
    job.status = 'PROCESSING';
    await job.save();
    try {
      const actions: NotifyAction[] = job.payload?.actions || [];
      for (let i = 0; i < actions.length; i++) {
        const action = actions[i];
        if (action.kind === 'inApp') {
          await this.doInApp(job, i, action);
        } else {
          await this.doEmail(job, i, action);
        }
      }
      job.status = 'PROCESSED';
      job.processedAt = new Date();
      await job.save();
    } catch (e: any) {
      job.attempts += 1;
      job.lastError = String(e?.message || e).slice(0, 300);
      if (job.attempts >= MAX_ATTEMPTS) {
        job.status = 'FAILED'; // dead-letter
      } else {
        job.status = 'RETRY';
        job.nextAttemptAt = new Date(Date.now() + backoffMs(job.attempts));
      }
      await job.save();
      this.logger.warn(`outbox ${job.eventId} attempt ${job.attempts} failed: ${job.lastError}`);
    }
  }

  private async doInApp(job: NotificationOutboxDocument, index: number, action: InAppAction) {
    await this.notify.pushRich({
      userId: action.userId,
      title: action.title,
      message: action.message,
      category: action.category,
      type: action.type,
      actionUrl: action.actionUrl,
      relatedEntityType: action.relatedEntityType,
      relatedEntityId: action.relatedEntityId,
      dedupeKey: `${job.eventId}#inapp${index}`,
    });
  }

  private async doEmail(job: NotificationOutboxDocument, index: number, action: EmailAction) {
    const category = action.category || 'HR_UPDATES';
    for (const recipient of action.to) {
      const email = recipient.email.toLowerCase().trim();
      const idempotencyKey = `${job.eventId}#email${index}#${email}`;

      // idempotency: never create/deliver the same email twice
      const existing = await this.deliveries.findOne({ idempotencyKey });
      if (existing && ['ACCEPTED', 'SKIPPED', 'SENDING'].includes(existing.status)) continue;

      // recipient preference opt-out (mandatory categories bypass)
      const allowed = await this.notify.emailAllowed(recipient.userId, category);
      if (!allowed) {
        await this.auditTrail.recordDelivery({
          recipientEmail: email,
          subject: action.vars?.subjectLine || action.templateKey,
          templateKey: action.templateKey,
          relatedEntityType: action.relatedEntityType,
          relatedEntityId: action.relatedEntityId,
          idempotencyKey,
          status: 'SKIPPED',
          errorMessage: 'RECIPIENT_PREFERENCE_DISABLED',
        });
        continue;
      }

      const result = await this.deliverAndTrack(action, email, idempotencyKey, job);
      // Permanent failures (auth / bad payload) must not loop; transient ones
      // bubble so the outbox job retries with exponential backoff.
      if (result?.status === 'FAILED_TRANSIENT') {
        throw new Error(result.error || 'BEACON_TRANSIENT_FAILURE');
      }
    }
  }

  /** Send via Beacon + persist a full delivery record (used for retries too). */
  async deliverAndTrack(
    action: EmailAction,
    email: string,
    idempotencyKey: string,
    context: { eventId?: string },
  ) {
    const rendered = await this.templates.renderEmail(action.templateKey, action.vars);
    const priorAttempts = await this.deliveries.countDocuments({ idempotencyKey });
    let delivery: EmailDeliveryDocument | null = await this.deliveries.findOneAndUpdate(
      { idempotencyKey },
      {
        $set: {
          recipientEmail: email,
          cc: action.cc || [],
          subject: rendered.subject,
          templateKey: action.templateKey,
          relatedEntityType: action.relatedEntityType,
          relatedEntityId: action.relatedEntityId,
          html: rendered.html, // retry payload; never returned by APIs
          status: 'SENDING',
          lastAttemptAt: new Date(),
        },
      },
      { upsert: true, new: true },
    );

    const result = await this.beacon.send({
      to: [email],
      cc: action.cc,
      subject: rendered.subject,
      html: rendered.html,
      attachments: action.attachments,
    });

    const attempts = Math.max(priorAttempts + 1, delivery?.attemptCount ? delivery.attemptCount + 1 : 1);
    await this.deliveries.updateOne(
      { idempotencyKey },
      {
        $set: {
          status: result.status,
          beaconThreadUuid: result.threadUuid,
          providerMessageId: result.providerMessageId,
          errorCode: result.error,
          errorMessage: result.error,
          attemptCount: attempts,
          lastAttemptAt: new Date(),
          sentAt: result.status === 'ACCEPTED' ? new Date() : undefined,
        },
      },
    );
    return result;
  }

  /** Retry failed/transient deliveries with exponential backoff (spec §7). */
  @Cron('*/30 * * * * *')
  async retryDeliveries() {
    const due = await this.deliveries
      .find({
        status: 'FAILED_TRANSIENT',
        attemptCount: { $lt: MAX_ATTEMPTS },
        $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: new Date() } }],
      })
      .limit(10);
    for (const d of due) {
      const nextAt = new Date(Date.now() + backoffMs(d.attemptCount));
      if (!d.html) {
        await this.deliveries.updateOne({ _id: d._id }, { $set: { status: 'FAILED', errorMessage: 'NO_RETRY_PAYLOAD' } });
        continue;
      }
      const result = await this.beacon.send({
        to: [d.recipientEmail],
        cc: d.cc,
        subject: d.subject || '',
        html: d.html,
      });
      await this.deliveries.updateOne(
        { _id: d._id },
        {
          $set: {
            status: result.status,
            beaconThreadUuid: result.threadUuid || d.beaconThreadUuid,
            providerMessageId: result.providerMessageId || d.providerMessageId,
            attemptCount: d.attemptCount + 1,
            lastAttemptAt: new Date(),
            sentAt: result.status === 'ACCEPTED' ? new Date() : undefined,
            errorCode: result.error,
            nextAttemptAt: result.status === 'FAILED_TRANSIENT' ? nextAt : undefined,
          },
        },
      );
      if (result.status === 'ACCEPTED') {
        this.logger.log(`delivery retry succeeded → ${d.recipientEmail} (${d.templateKey})`);
      }
    }
  }

  /** Admin: manual retry of any non-delivered email (skips idempotency guard deliberately). */
  async manualRetry(deliveryId: string) {
    const d = await this.deliveries.findById(deliveryId);
    if (!d) throw new Error('Delivery not found');
    if (['ACCEPTED'].includes(d.status)) throw new Error('Already accepted by Beacon');
    const result = await this.beacon.send({
      to: [d.recipientEmail],
      cc: d.cc,
      subject: d.subject || '',
      html: d.html || '',
    });
    await this.deliveries.updateOne(
      { _id: d._id },
      {
        $set: {
          status: result.status,
          beaconThreadUuid: result.threadUuid,
          providerMessageId: result.providerMessageId,
          attemptCount: d.attemptCount + 1,
          lastAttemptAt: new Date(),
          sentAt: result.status === 'ACCEPTED' ? new Date() : undefined,
          errorCode: result.error,
        },
      },
    );
    return { status: result.status, error: result.error };
  }

  /** Render + send a template immediately (used for admin "test send"). */
  async sendTest(templateKey: string, to: string, vars: Record<string, any>) {
    const rendered = await this.templates.renderEmail(templateKey, {
      employeeName: 'Test Recipient',
      ...vars,
    });
    const result = await this.beacon.send({ to: [to], subject: rendered.subject, html: rendered.html });
    await this.auditTrail.recordDelivery({
      recipientEmail: to,
      subject: rendered.subject,
      templateKey,
      status: result.status,
      beaconThreadUuid: result.threadUuid,
      errorCode: result.error,
      relatedEntityType: 'template_test',
    });
    return { status: result.status, error: result.error, previewHtml: rendered.html };
  }

  listDeliveries(filter: { status?: string; q?: string; page?: number; limit?: number }) {
    const page = Math.max(1, filter.page || 1);
    const limit = Math.min(100, filter.limit || 25);
    const q: any = {};
    if (filter.status) q.status = filter.status;
    if (filter.q) {
      q.$or = [
        { recipientEmail: { $regex: filter.q, $options: 'i' } },
        { subject: { $regex: filter.q, $options: 'i' } },
        { templateKey: { $regex: filter.q, $options: 'i' } },
      ];
    }
    return Promise.all([
      // html intentionally excluded — logs never leak reset links
      this.deliveries
        .find(q, { html: 0 })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.deliveries.countDocuments(q),
    ]).then(([items, total]) => ({
      items: items.map((i: any) => ({ ...i, id: String(i._id) })),
      total,
      page,
      limit,
    }));
  }
}

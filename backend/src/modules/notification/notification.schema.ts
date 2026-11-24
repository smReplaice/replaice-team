import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/**
 * Notification system schemas (spec §6):
 * Notification · NotificationPreference · EmailTemplate · EmailDelivery · NotificationOutbox
 */

export const NOTIFICATION_CATEGORIES = [
  'APPROVALS',
  'HR_UPDATES',
  'ATTENDANCE',
  'REIMBURSEMENTS',
  'LEAVE',
  'PERFORMANCE',
  'SECURITY',
  'TASKS',
] as const;

export const PREFERENCE_CATEGORIES: { key: string; label: string; mandatory: boolean }[] = [
  { key: 'ATTENDANCE', label: 'Attendance reminders', mandatory: false },
  { key: 'LEAVE', label: 'Leave updates', mandatory: false },
  { key: 'WFH', label: 'WFH updates', mandatory: false },
  { key: 'REIMBURSEMENTS', label: 'Reimbursement updates', mandatory: false },
  { key: 'PERFORMANCE', label: 'Performance updates', mandatory: false },
  { key: 'HR_UPDATES', label: 'Announcements & policies', mandatory: false },
  { key: 'HELPDESK', label: 'HR helpdesk', mandatory: false },
  // Security / employment / compliance notices cannot be disabled
  { key: 'SECURITY', label: 'Account & security', mandatory: true },
];

@Schema({ collection: 'notifications_v2', timestamps: true })
export class Notification {
  @Prop({ required: true, index: true }) recipientUserId: string;
  @Prop() type?: string; // e.g. leave.approved
  @Prop({ default: 'HR_UPDATES', enum: NOTIFICATION_CATEGORIES }) category: string;
  @Prop({ required: true }) title: string;
  @Prop({ required: true }) message: string;
  @Prop() relatedEntityType?: string;
  @Prop() relatedEntityId?: string;
  @Prop() actionUrl?: string;
  @Prop({ default: 'NORMAL', enum: ['LOW', 'NORMAL', 'HIGH'] }) priority: string;
  @Prop() readAt?: Date;
  @Prop() archivedAt?: Date;
  /** Unique per event — blocks duplicate in-app pushes on retries. */
  @Prop({ unique: true, sparse: true }) dedupeKey?: string;
}
export type NotificationDocument = HydratedDocument<Notification>;
export const NotificationSchema = SchemaFactory.createForClass(Notification);
NotificationSchema.index({ recipientUserId: 1, createdAt: -1 });
NotificationSchema.index({ recipientUserId: 1, readAt: 1 });

@Schema({ collection: 'notification_preferences', timestamps: true })
export class NotificationPreference {
  @Prop({ required: true, index: true }) userId: string;
  @Prop({ required: true }) eventType: string; // category key
  @Prop({ default: true }) emailEnabled: boolean;
  @Prop({ default: true }) inAppEnabled: boolean;
  @Prop({ default: 'INSTANT', enum: ['INSTANT', 'DAILY', 'WEEKLY', 'NONE'] }) digestPreference: string;
}
export type NotificationPreferenceDocument = HydratedDocument<NotificationPreference>;
export const NotificationPreferenceSchema = SchemaFactory.createForClass(NotificationPreference);
NotificationPreferenceSchema.index({ userId: 1, eventType: 1 }, { unique: true });

@Schema({ collection: 'email_templates', timestamps: true })
export class EmailTemplate {
  @Prop({ required: true, unique: true }) templateKey: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) subject: string;
  @Prop({ required: true }) html: string; // inner body; wrapped in branded layout at render
  @Prop({ type: [String], default: [] }) variables: string[];
  @Prop({ default: 1 }) version: number;
  @Prop({ default: true }) isActive: boolean;
  @Prop() updatedBy?: string;
}
export type EmailTemplateDocument = HydratedDocument<EmailTemplate>;
export const EmailTemplateSchema = SchemaFactory.createForClass(EmailTemplate);

export type EmailDeliveryStatus =
  | 'QUEUED'
  | 'SENDING'
  | 'ACCEPTED' // accepted by Beacon — NOT proof of delivery
  | 'SKIPPED' // not configured / allow-listed out / preference-off
  | 'FAILED' // permanent failure — do not retry
  | 'FAILED_TRANSIENT'; // retryable

@Schema({ collection: 'email_deliveries', timestamps: true })
export class EmailDelivery {
  @Prop({ required: true, index: true }) recipientEmail: string;
  @Prop({ type: [String], default: [] }) cc: string[];
  @Prop() subject?: string;
  @Prop({ index: true }) templateKey?: string;
  @Prop() relatedEntityType?: string;
  @Prop() relatedEntityId?: string;
  @Prop() beaconThreadUuid?: string;
  @Prop() providerMessageId?: string;
  @Prop({ required: true, default: 'QUEUED', enum: [...(['QUEUED','SENDING','ACCEPTED','SKIPPED','FAILED','FAILED_TRANSIENT'] as EmailDeliveryStatus[])] })
  status: EmailDeliveryStatus;
  @Prop({ default: 0 }) attemptCount: number;
  @Prop() lastAttemptAt?: Date;
  @Prop() sentAt?: Date;
  @Prop() errorCode?: string;
  @Prop() errorMessage?: string;
  /** Rendered HTML kept ONLY for automated retries — never exposed via any API. */
  @Prop() html?: string;
  @Prop() nextAttemptAt?: Date;
  /** Unique per (event, template, recipient) — idempotency against retries. */
  @Prop({ unique: true, sparse: true }) idempotencyKey?: string;
}
export type EmailDeliveryDocument = HydratedDocument<EmailDelivery>;
export const EmailDeliverySchema = SchemaFactory.createForClass(EmailDelivery);
EmailDeliverySchema.index({ status: 1, createdAt: -1 });

@Schema({ collection: 'notification_outbox', timestamps: true })
export class NotificationOutbox {
  /** Unique event id (eventType:aggregateId[:discriminator]) — duplicate emits are dropped. */
  @Prop({ required: true, unique: true }) eventId: string;
  @Prop({ required: true, index: true }) eventType: string;
  @Prop({ index: true }) aggregateId?: string;
  @Prop({ type: Object, required: true }) payload: Record<string, any>;
  @Prop({ default: 'PENDING', enum: ['PENDING', 'PROCESSING', 'PROCESSED', 'RETRY', 'FAILED'] }) status: string;
  @Prop({ default: 0 }) attempts: number;
  @Prop() nextAttemptAt?: Date;
  @Prop() lastError?: string;
  @Prop() processedAt?: Date;
}
export type NotificationOutboxDocument = HydratedDocument<NotificationOutbox>;
export const NotificationOutboxSchema = SchemaFactory.createForClass(NotificationOutbox);
NotificationOutboxSchema.index({ status: 1, nextAttemptAt: 1 });

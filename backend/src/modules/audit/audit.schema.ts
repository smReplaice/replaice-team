import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'audit_logs', timestamps: true })
export class AuditLog {
  @Prop({ index: true }) actorId?: string;
  @Prop() actorEmail?: string;
  @Prop({ required: true, index: true }) action: string; // e.g. ATTENDANCE.CHECK_IN
  @Prop({ index: true }) entity: string; // collection/table name
  @Prop({ index: true }) entityId?: string;
  @Prop({ type: Object }) before?: Record<string, any>;
  @Prop({ type: Object }) after?: Record<string, any>;
  @Prop() ip?: string;
  @Prop() userAgent?: string;
  @Prop({ type: Object }) meta?: Record<string, any>;
}
export type AuditLogDocument = HydratedDocument<AuditLog>;
export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);
AuditLogSchema.index({ entity: 1, entityId: 1, createdAt: -1 });

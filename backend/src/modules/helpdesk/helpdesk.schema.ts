import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'helpdesk_tickets', timestamps: true })
export class HelpdeskTicket {
  @Prop({ required: true, unique: true }) ticketNumber: string; // TK-0001
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({
    required: true,
    enum: ['DOCUMENT_REQUEST', 'POLICY_QUERY', 'ATTENDANCE_ISSUE', 'LEAVE_CLARIFICATION', 'REIMBURSEMENT_QUERY', 'PAYROLL_QUERY', 'GENERAL'],
  })
  category: string;
  @Prop({ required: true }) subject: string;
  @Prop({ required: true }) description: string;
  @Prop({ type: [{ storageKey: String, fileName: String }], default: [] })
  attachments: { storageKey?: string; fileName?: string }[];
  @Prop({ default: 'NORMAL', enum: ['LOW', 'NORMAL', 'HIGH'] }) priority: string;
  @Prop({ default: 'OPEN', enum: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] }) status: string;
  @Prop() assigneeUserId?: string;
  @Prop({ default: 48 }) slaHours: number;
  @Prop({ type: [{ byUserId: String, body: String, internal: Boolean, at: Date }], default: [] })
  comments: { byUserId?: string; body?: string; internal?: boolean; at?: Date }[];
  @Prop() resolvedAt?: Date;
  @Prop() closedAt?: Date;
  @Prop() escalatedAt?: Date;
}
export type HelpdeskTicketDocument = HydratedDocument<HelpdeskTicket>;
export const HelpdeskTicketSchema = SchemaFactory.createForClass(HelpdeskTicket);
HelpdeskTicketSchema.index({ status: 1, createdAt: 1 });

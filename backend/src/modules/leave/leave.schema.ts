import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'leave_types', timestamps: true })
export class LeaveType {
  @Prop({ required: true, unique: true }) code: string; // PL, CL, SL
  @Prop({ required: true }) name: string;
  @Prop({ default: 1.5 }) accrualPerMonth: number;
  @Prop({ default: 18 }) annualQuota: number;
  @Prop({ default: true }) paid: boolean;
  @Prop({ default: false }) allowHalfDay: boolean;
  @Prop({ default: true }) accrueDuringProbation: boolean;
  @Prop({ default: true }) usableDuringProbation: boolean;
  @Prop({ default: true }) requireManagerApproval: boolean;
  @Prop({ default: true }) requireHrApproval: boolean;
  @Prop({ default: false }) allowNegativeBalance: boolean;
  @Prop() colorHex?: string;
  @Prop({ default: true }) active: boolean;
}
export type LeaveTypeDocument = HydratedDocument<LeaveType>;
export const LeaveTypeSchema = SchemaFactory.createForClass(LeaveType);

export interface ApprovalAction {
  stage: 'MANAGER' | 'HR';
  byUserId?: string;
  byEmployeeId?: string;
  decision: 'APPROVED' | 'REJECTED';
  comment?: string;
  at?: Date;
}

@Schema({ collection: 'leave_requests', timestamps: true })
export class LeaveRequest {
  @Prop({ required: true }) employeeId: string;
  @Prop({ required: true }) leaveTypeId: string;
  @Prop({ required: true }) startDate: string; // YYYY-MM-DD
  @Prop({ required: true }) endDate: string;
  @Prop({ default: false }) halfDay: boolean;
  @Prop({ required: true }) days: number;
  @Prop({ required: true }) reason: string;
  @Prop() attachmentKey?: string;
  @Prop() backupContactId?: string;
  @Prop({
    default: 'PENDING_MANAGER',
    enum: ['PENDING_MANAGER', 'PENDING_HR', 'APPROVED', 'REJECTED', 'CANCELLED', 'WITHDRAWN'],
  })
  status: string;
  @Prop({ type: [{ stage: String, byUserId: String, byEmployeeId: String, decision: String, comment: String, at: Date }], default: [] })
  approvals: ApprovalAction[];
  @Prop() rejectionReason?: string;
}
export type LeaveRequestDocument = HydratedDocument<LeaveRequest>;
export const LeaveRequestSchema = SchemaFactory.createForClass(LeaveRequest);
LeaveRequestSchema.index({ employeeId: 1, status: 1 });
LeaveRequestSchema.index({ startDate: 1, endDate: 1 });

@Schema({ collection: 'leave_ledger', timestamps: true })
export class LeaveLedgerEntry {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) leaveTypeId: string;
  @Prop({ required: true }) date: string; // entry date (YYYY-MM-DD)
  @Prop({ required: true, enum: ['ACCRUAL', 'USED', 'REVERSAL', 'CARRY_FORWARD', 'EXPIRY', 'ADJUSTMENT'] })
  type: string;
  @Prop({ required: true }) days: number; // signed: +credit / -debit
  @Prop() note?: string;
  @Prop() refType?: string;
  @Prop() refId?: string;
  /** Idempotency key, e.g. "EMP-0001:PL:2026-01" for accrual. */
  @Prop({ unique: true, sparse: true }) uniqueRef?: string;
  @Prop() createdBy?: string;
}
export type LeaveLedgerEntryDocument = HydratedDocument<LeaveLedgerEntry>;
export const LeaveLedgerEntrySchema = SchemaFactory.createForClass(LeaveLedgerEntry);
LeaveLedgerEntrySchema.index({ employeeId: 1, leaveTypeId: 1 });

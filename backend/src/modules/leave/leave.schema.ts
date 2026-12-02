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
  // ---- comprehensive policy configuration ----
  @Prop() description?: string;
  /** MONTHLY (accrualPerMonth) | ANNUAL (annualQuota upfront) | ATTENDANCE_BASED (qualifying days). */
  @Prop({ default: 'MONTHLY', enum: ['MONTHLY', 'ANNUAL', 'ATTENDANCE_BASED'] }) accrualMethod: string;
  /** Attendance-based: one day accrued per N qualifying workdays (PL: 20). */
  @Prop({ default: 20 }) qualifyingDaysPerAccrualDay: number;
  @Prop({ default: 0 }) minAdvanceNoticeDays: number;
  /** Max separate leave occasions per calendar year (PL: 3). 0 = unlimited. */
  @Prop({ default: 0 }) maxOccasionsPerYear: number;
  /** Consecutive working days after which extra approval is required (PL: 5). */
  @Prop({ default: 0 }) consecutiveDaysRequiringReview: number;
  /** Consecutive sick days after which a medical certificate is mandatory (SL: 3). */
  @Prop({ default: 0 }) medicalCertificateAfterDays: number;
  @Prop({ default: 0 }) carryForwardLimit: number;
  @Prop({ default: false }) encashmentEligible: boolean;
  /** Legally protected leave (maternity, statutory ML…) — bypasses sandwich + notice restrictions. */
  @Prop({ default: false }) statutoryProtected: boolean;
  @Prop() effectiveDate?: string;
  @Prop({ default: 1 }) version: number;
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

/** Leave consumed before the HRMS existed — imported/reconciled by HR. */
@Schema({ collection: 'historical_leave_entries', timestamps: true })
export class HistoricalLeave {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) leaveTypeId: string;
  @Prop({ required: true }) startDate: string;
  @Prop({ required: true }) endDate: string;
  @Prop({ default: false }) halfDay: boolean;
  @Prop({ required: true }) days: number;
  @Prop({ default: true }) paid: boolean;
  @Prop() reason?: string;
  @Prop({ type: [String], default: [] }) documentKeys: string[];
  @Prop() hrRemarks?: string;
  @Prop() approvalReference?: string;
  @Prop({ default: 'ACTIVE', enum: ['ACTIVE', 'REVERSED'] }) status: string;
  @Prop({ type: Object }) reversal?: { reason: string; at: Date; byUserId: string };
  /** idempotency: one entry per employee+type+range */
  @Prop({ unique: true, sparse: true }) uniqueRef?: string;
  @Prop() createdBy?: string;
  @Prop() createdByName?: string;
}
export type HistoricalLeaveDocument = HydratedDocument<HistoricalLeave>;
export const HistoricalLeaveSchema = SchemaFactory.createForClass(HistoricalLeave);
HistoricalLeaveSchema.index({ employeeId: 1, status: 1 });

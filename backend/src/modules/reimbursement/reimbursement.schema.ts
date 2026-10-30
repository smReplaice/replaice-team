import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ collection: 'expense_categories', timestamps: true })
export class ExpenseCategory {
  @Prop({ required: true, unique: true }) code: string; // TRVL, MEAL, INET...
  @Prop({ required: true }) name: string;
  @Prop() description?: string;
  @Prop({ default: 0 }) perClaimLimit: number; // 0 = no limit
  @Prop({ default: 0 }) monthlyLimit: number;
  @Prop({ default: 0 }) annualLimit: number;
  @Prop({ default: true }) requiresInvoice: boolean;
  @Prop({ default: 365 }) maxAgeDays: number; // expense date cannot be older than this
  @Prop({ type: [String], default: [] }) applicableEmploymentTypes: string[]; // empty = all
  @Prop({ default: 'INR' }) currency: string;
  @Prop() taxTreatment?: string; // e.g. GST-eligible, tax-exempt
  @Prop({ default: true }) active: boolean;
}
export type ExpenseCategoryDocument = HydratedDocument<ExpenseCategory>;
export const ExpenseCategorySchema = SchemaFactory.createForClass(ExpenseCategory);

export const REIMBURSEMENT_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'PENDING_MANAGER',
  'MANAGER_REJECTED',
  'PENDING_HR',
  'HR_REJECTED',
  'APPROVED',
  'PAYMENT_SCHEDULED',
  'PAID',
  'CLARIFICATION',
  'CANCELLED',
] as const;

export interface ReimbursementAttachment {
  storageKey: string;
  fileName: string;
  mimeType: string;
  fileSize?: number;
  uploadedAt?: Date;
}

export interface ClaimApprovalEntry {
  stage: 'SUBMIT' | 'MANAGER' | 'HR' | 'CLARIFICATION' | 'FINANCE';
  byUserId?: string;
  byEmployeeId?: string;
  action: string; // APPROVED | REJECTED | CLARIFICATION | SUBMITTED | REVISION...
  comment?: string;
  amount?: number;
  at?: Date;
}

@Schema({ collection: 'reimbursement_claims', timestamps: true })
export class ReimbursementClaim {
  @Prop({ required: true, unique: true }) claimNumber: string; // RC-2026-0001
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) categoryId: string;
  @Prop({ required: true }) title: string;
  @Prop() reason?: string;
  @Prop({ required: true }) expenseDate: string; // YYYY-MM-DD
  @Prop() submittedAt?: Date;
  @Prop({ required: true, min: 0.01 }) claimedAmount: number;
  @Prop() approvedAmount?: number; // preserved separately from claimedAmount
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ default: 1 }) conversionRate: number; // to company currency, if multi-currency enabled
  @Prop() vendorName?: string;
  @Prop() invoiceNumber?: string;
  @Prop() projectId?: string;
  @Prop() departmentId?: string;
  @Prop() paymentMethod?: string;
  @Prop() notes?: string;
  @Prop({ required: true, enum: [...REIMBURSEMENT_STATUSES] }) status: string;
  @Prop({ type: [{ storageKey: String, fileName: String, mimeType: String, fileSize: Number, uploadedAt: Date }], default: [] })
  attachments: ReimbursementAttachment[];
  @Prop({ type: [{ stage: String, byUserId: String, byEmployeeId: String, action: String, comment: String, amount: Number, at: Date }], default: [] })
  approvals: ClaimApprovalEntry[];
  @Prop() duplicateWarning?: string;
  @Prop() policyVersionId?: string;
}
export type ReimbursementClaimDocument = HydratedDocument<ReimbursementClaim>;
export const ReimbursementClaimSchema = SchemaFactory.createForClass(ReimbursementClaim);
ReimbursementClaimSchema.index({ employeeId: 1, status: 1 });
ReimbursementClaimSchema.index({ vendorName: 1, invoiceNumber: 1 });
ReimbursementClaimSchema.index({ submittedAt: -1 });

@Schema({ collection: 'reimbursement_payments', timestamps: true })
export class ReimbursementPayment {
  @Prop({ required: true, index: true }) claimId: string;
  @Prop({ required: true }) amount: number;
  @Prop({ required: true }) currency: string;
  @Prop({ default: 'SCHEDULED', enum: ['SCHEDULED', 'PAID', 'FAILED'] }) paymentStatus: string;
  @Prop() scheduledDate?: string;
  @Prop() paymentDate?: string;
  @Prop() paymentReference?: string; // UTR / cheque / transfer ref
  @Prop() failureReason?: string;
  @Prop() processedBy?: string;
}
export type ReimbursementPaymentDocument = HydratedDocument<ReimbursementPayment>;
export const ReimbursementPaymentSchema = SchemaFactory.createForClass(ReimbursementPayment);

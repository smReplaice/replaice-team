import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'resignations', timestamps: true })
export class Resignation {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) resignationDate: string; // YYYY-MM-DD
  @Prop({ required: true }) proposedLastWorkingDay: string;
  @Prop({ required: true }) reason: string;
  @Prop() comments?: string;
  @Prop() attachmentKey?: string;
  @Prop({ default: 'PENDING', enum: ['PENDING', 'ACCEPTED', 'REJECTED'] }) status: string;
  @Prop({ type: Object }) managerAck?: {
    byUserId: string;
    comment?: string;
    handoverRequirements?: string;
    at: Date;
  };
  @Prop({ type: Object }) hrConfirm?: {
    byUserId: string;
    confirmedLastWorkingDay: string;
    noticePeriodDays: number;
    at: Date;
  };
  @Prop({ type: Object }) directorApproval?: {
    byUserId: string;
    approved: boolean;
    comment?: string;
    at: Date;
  };
  @Prop({ type: Object }) withdrawalRequest?: {
    reason: string;
    at: Date;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    decidedById?: string;
    decidedAt?: Date;
  };
  @Prop() noticePeriodDays?: number; // contractual notice period
  @Prop() noticeShortfallDays?: number;
}
export type ResignationDocument = HydratedDocument<Resignation>;
export const ResignationSchema = SchemaFactory.createForClass(Resignation);

export interface ExitTask {
  code: string;
  ownerRole: 'EMPLOYEE' | 'MANAGER' | 'IT' | 'HR' | 'FINANCE';
  ownerUserId?: string;
  title: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'DONE' | 'BLOCKED';
  completedAt?: Date;
  note?: string;
}

@Schema({ collection: 'offboarding_cases', timestamps: true })
export class OffboardingCase {
  @Prop({ required: true, unique: true }) caseNumber: string; // EXIT-2026-0001
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) resignationId: string;
  @Prop({ required: true }) confirmedLastWorkingDay: string;
  @Prop({ default: 'IN_PROGRESS', enum: ['IN_PROGRESS', 'SETTLED', 'COMPLETED'] }) status: string;
  @Prop({ type: [{ type: Object }], default: [] }) tasks: ExitTask[];
  @Prop({ type: Object }) settlement?: {
    leaveEncashmentDays?: number;
    pendingReimbursements?: number;
    recoveries?: number;
    netPayable?: number;
    notes?: string;
    settledAt?: Date;
    settledBy?: string;
  };
  @Prop() relievingDocKey?: string;
  @Prop() experienceDocKey?: string;
  @Prop() deactivatedAt?: Date;
}
export type OffboardingCaseDocument = HydratedDocument<OffboardingCase>;
export const OffboardingCaseSchema = SchemaFactory.createForClass(OffboardingCase);

export const EXIT_TASKS: { ownerRole: ExitTask['ownerRole']; code: string; title: string }[] = [
  { ownerRole: 'EMPLOYEE', code: 'KT', title: 'Complete knowledge transfer' },
  { ownerRole: 'EMPLOYEE', code: 'PROJECT_HANDOVER', title: 'Hand over projects' },
  { ownerRole: 'EMPLOYEE', code: 'EXPENSE_SUBMIT', title: 'Submit pending expenses' },
  { ownerRole: 'EMPLOYEE', code: 'ASSET_RETURN', title: 'Return assets' },
  { ownerRole: 'EMPLOYEE', code: 'EXIT_INTERVIEW', title: 'Attend exit interview' },
  { ownerRole: 'MANAGER', code: 'HANDOVER_VERIFY', title: 'Verify handover completeness' },
  { ownerRole: 'MANAGER', code: 'PROJECT_REASSIGN', title: 'Reassign projects' },
  { ownerRole: 'MANAGER', code: 'ACCESS_REVIEW', title: 'Review team access needs' },
  { ownerRole: 'MANAGER', code: 'FINAL_COMMENTS', title: 'Record final performance comments' },
  { ownerRole: 'IT', code: 'LAPTOP_COLLECT', title: 'Collect laptop and peripherals' },
  { ownerRole: 'IT', code: 'ACCESS_REMOVE', title: 'Remove application access' },
  { ownerRole: 'IT', code: 'EMAIL_DEACTIVATE', title: 'Deactivate email account' },
  { ownerRole: 'IT', code: 'CREDS_REVOKE', title: 'Revoke security credentials' },
  { ownerRole: 'HR', code: 'LEAVE_REVIEW', title: 'Review leave balance for encashment' },
  { ownerRole: 'HR', code: 'REIMB_REVIEW', title: 'Review pending reimbursements' },
  { ownerRole: 'HR', code: 'SETTLEMENT_CHECKLIST', title: 'Complete final settlement checklist' },
  { ownerRole: 'HR', code: 'RELIEVING_LETTER', title: 'Generate relieving letter' },
  { ownerRole: 'HR', code: 'EXPERIENCE_LETTER', title: 'Generate experience letter' },
  { ownerRole: 'FINANCE', code: 'REIMB_PAY', title: 'Pay pending reimbursements' },
  { ownerRole: 'FINANCE', code: 'SALARY_SETTLE', title: 'Complete salary settlement' },
  { ownerRole: 'FINANCE', code: 'RECOVERIES', title: 'Process recoveries / dues' },
  { ownerRole: 'FINANCE', code: 'SETTLE_CONFIRM', title: 'Confirm full and final settlement' },
];

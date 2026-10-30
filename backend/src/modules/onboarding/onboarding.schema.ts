import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const ONBOARDING_STATUSES = [
  'CREATED',
  'DOCS_PENDING',
  'BGV_IN_PROGRESS',
  'BGV_CLEARED',
  'LOI_SENT',
  'LOI_DECLINED',
  'LOI_ACCEPTED',
  'JOINING_DAY',
  'ACTIVATED',
  'WITHDRAWN',
] as const;

export const REQUIRED_DOC_CONFIG: Record<string, string[]> = {
  FULL_TIME: ['CV', 'IDENTITY_PROOF', 'ADDRESS_PROOF', 'EDUCATION_CERTIFICATES', 'PREVIOUS_EMPLOYMENT'],
  PART_TIME: ['CV', 'IDENTITY_PROOF', 'ADDRESS_PROOF'],
  CONTRACT: ['CV', 'IDENTITY_PROOF', 'ADDRESS_PROOF', 'PREVIOUS_EMPLOYMENT'],
  INTERN: ['CV', 'IDENTITY_PROOF', 'ADDRESS_PROOF', 'EDUCATION_CERTIFICATES'],
};

export interface OnboardingDocumentItem {
  type: string;
  storageKey?: string;
  fileName?: string;
  status: 'MISSING' | 'UPLOADED' | 'UNDER_REVIEW' | 'VERIFIED' | 'REJECTED';
  reviewedBy?: string;
  comment?: string;
  uploadedAt?: Date;
}

export interface BgvCheck {
  check: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'VERIFIED' | 'EXCEPTION' | 'FAILED';
  reviewerId?: string;
  comment?: string;
  evidenceKey?: string;
  at?: Date;
}

export interface OnboardingTask {
  code: string;
  assigneeRole: 'MANAGER' | 'IT' | 'HR' | 'EMPLOYEE';
  assigneeId?: string;
  title: string;
  description?: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'DONE';
  completedAt?: Date;
  note?: string;
}

export interface LoiRecord {
  templateId?: string;
  version?: number;
  token?: string;
  sentAt?: Date;
  expiresAt?: Date;
  acceptedAt?: Date;
  declinedAt?: Date;
  docKeyDocx?: string;
  docKeyPdf?: string;
}

@Schema({ collection: 'onboarding_cases', timestamps: true })
export class OnboardingCase {
  @Prop({ required: true, unique: true }) caseNumber: string; // OB-2026-0001
  @Prop({ required: true, unique: true }) referenceId: string; // ONB-REF-0001
  @Prop({ required: true }) candidateName: string;
  @Prop({ required: true, lowercase: true }) candidateEmail: string;
  @Prop() candidatePhone?: string;
  @Prop({ required: true }) designation: string;
  @Prop({ required: true }) departmentId: string;
  @Prop({ required: true }) managerId: string;
  @Prop({ required: true }) employmentType: string;
  @Prop({ required: true }) proposedCtc: number;
  @Prop({ required: true }) joiningDate: string; // YYYY-MM-DD
  @Prop({ required: true }) locationId: string;
  @Prop({ default: 6 }) probationMonths: number;
  @Prop() recruitmentNotes?: string;
  @Prop() project?: string; // product / project assignment
  @Prop({ required: true, enum: ONBOARDING_STATUSES }) status: string;
  @Prop({ type: [{ type: Object }], default: [] }) documents: OnboardingDocumentItem[];
  @Prop({ type: [{ type: Object }], default: [] }) bgvChecks: BgvCheck[];
  @Prop({ type: Object }) loi: LoiRecord;
  @Prop({ type: [{ type: Object }], default: [] }) tasks: OnboardingTask[];
  @Prop({ type: Object }) activation?: {
    employeeId?: string;
    userId?: string;
    activationLink?: string;
    activatedAt?: Date;
  };
}
export type OnboardingCaseDocument = HydratedDocument<OnboardingCase>;
export const OnboardingCaseSchema = SchemaFactory.createForClass(OnboardingCase);
OnboardingCaseSchema.index({ status: 1, joiningDate: 1 });

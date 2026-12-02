import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** Talent Acquisition schemas: Requisition · Candidate · Application · Interview · Offer */

export const REQ_STATES = [
  'DRAFT', 'SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'OPEN',
  'ON_HOLD', 'FILLED', 'CLOSED', 'REJECTED', 'CANCELLED',
] as const;

export const APP_STAGES = [
  'SOURCED', 'APPLIED', 'SCREENING', 'SHORTLISTED', 'INTERVIEW_SCHEDULED',
  'INTERVIEW_IN_PROGRESS', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER_APPROVAL',
  'OFFER_SENT', 'OFFER_ACCEPTED', 'DOCUMENT_COLLECTION', 'PRE_ONBOARDING', 'JOINED',
] as const;
export const APP_TERMINAL = ['REJECTED', 'WITHDRAWN', 'OFFER_DECLINED', 'NO_SHOW'] as const;

@Schema({ collection: 'requisitions', timestamps: true })
export class Requisition {
  @Prop({ required: true, unique: true }) requisitionNumber: string; // REQ-2026-0001
  @Prop({ required: true }) jobTitle: string;
  @Prop({ required: true }) departmentId: string;
  @Prop({ required: true }) hiringManagerId: string; // employee id
  @Prop({ required: true }) requestedById: string;
  @Prop({ default: 1 }) positions: number;
  @Prop({ default: 'FULL_TIME' }) employmentType: string;
  @Prop() workLocation?: string;
  @Prop({ default: 'ON_SITE', enum: ['ON_SITE', 'HYBRID', 'REMOTE'] }) workMode: string;
  @Prop() expectedJoiningDate?: string;
  @Prop({ default: 'MEDIUM', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] }) priority: string;
  @Prop({ enum: ['REPLACEMENT', 'EXPANSION', 'PROJECT', 'OTHER'] }) hiringReason?: string;
  @Prop() replacementEmployeeId?: string;
  @Prop() project?: string;
  @Prop() businessJustification?: string;
  @Prop({ type: [String], default: [] }) requiredSkills: string[];
  @Prop({ type: [String], default: [] }) preferredSkills: string[];
  @Prop() minExperienceYears?: number;
  @Prop() maxExperienceYears?: number;
  @Prop() educationRequirements?: string;
  @Prop() responsibilities?: string;
  @Prop({ type: Object }) salaryRange?: { min?: number; max?: number; currency?: string };
  @Prop() budgetOwner?: string;
  @Prop() budgetApprovalStatus?: string;
  @Prop() jobDescriptionText?: string;
  @Prop() jdStorageKey?: string;
  /** Stage-gated interview plan configured at requisition time. */
  @Prop({
    type: [{
      roundNumber: Number,
      roundName: String,
      interviewerEmployeeId: String,
      criteria: { type: [String], default: [] },
      mandatory: { type: Boolean, default: true },
      durationMinutes: { type: Number, default: 45 },
    }],
    default: [],
  })
  interviewPlan: {
    roundNumber?: number;
    roundName?: string;
    interviewerEmployeeId?: string;
    criteria?: string[];
    mandatory?: boolean;
    durationMinutes?: number;
  }[];
  @Prop({ required: true, enum: REQ_STATES }) status: string;
  @Prop({ type: [{ byId: String, action: String, comment: String, at: Date }], default: [] })
  approvalHistory: { byId?: string; action?: string; comment?: string; at?: Date }[];
  @Prop() recruiterId?: string;
  @Prop() filledAt?: Date;
}
export type RequisitionDocument = HydratedDocument<Requisition>;
export const RequisitionSchema = SchemaFactory.createForClass(Requisition);
RequisitionSchema.index({ status: 1, createdAt: -1 });

@Schema({ collection: 'candidates', timestamps: true })
export class Candidate {
  @Prop({ required: true }) fullName: string;
  @Prop({ required: true, lowercase: true }) email: string;
  @Prop() phone?: string;
  @Prop() location?: string;
  @Prop() currentDesignation?: string;
  @Prop() currentCompany?: string;
  @Prop() totalExperienceYears?: number;
  @Prop({ type: [String], default: [] }) skills: string[];
  @Prop() education?: string;
  @Prop() certifications?: string;
  @Prop({ type: [{ fileName: String, storageKey: String, uploadedAt: Date, parsedAt: Date, parseSource: String }], default: [] })
  resumeVersions: { fileName?: string; storageKey?: string; uploadedAt?: Date; parsedAt?: Date; parseSource?: string }[];
  @Prop({ type: [{ sourceType: String, sourceName: String, referrerEmployeeId: String, at: Date, notes: String }], default: [] })
  sourceHistory: any[];
  @Prop({ default: 'PENDING', enum: ['PENDING', 'GRANTED', 'DECLINED'] }) consentStatus: string;
  @Prop() availability?: string;
  @Prop({ type: [String], default: [] }) recruiterNotes: string[];
  @Prop() lastContactedAt?: Date;
  @Prop() anonymizedAt?: Date;
  // ---- talent intelligence extensions ----
  @Prop() currentCtc?: number; // annual, candidate currency
  @Prop() expectedCtc?: number; // annual, candidate currency
  @Prop({ default: 'INR' }) ctcCurrency?: string;
  @Prop() noticePeriodDays?: number;
  @Prop({ type: [{ company: String, designation: String, startDate: String, endDate: String, description: String }], default: [] })
  employmentHistory: { company?: string; designation?: string; startDate?: string; endDate?: string; description?: string }[];
  @Prop({ type: [{ degree: String, institution: String, graduationYear: String }], default: [] })
  educationHistory: { degree?: string; institution?: string; graduationYear?: string }[];
  @Prop({ type: Object }) links?: { linkedin?: string; github?: string; portfolio?: string };
  @Prop({ type: [String], default: [] }) tags: string[];
  @Prop({ default: false, index: true }) bookmarked: boolean;
  @Prop({ default: 'ACTIVE', enum: ['ACTIVE', 'PASSIVE', 'ON_HOLD', 'ARCHIVED'] }) talentStatus: string;
  @Prop() aiSummary?: string; // AI-generated profile digest from resume
  @Prop() parsedAt?: Date;
  @Prop({ type: [{ byUserId: String, byName: String, text: String, at: Date }], default: [] })
  notes: { byUserId?: string; byName?: string; text: string; at?: Date }[];
}
export type CandidateDocument = HydratedDocument<Candidate>;
export const CandidateSchema = SchemaFactory.createForClass(Candidate);
CandidateSchema.index({ email: 1 }, { unique: true });
CandidateSchema.index({ 'skills': 1 });
CandidateSchema.index({ bookmarked: 1, updatedAt: -1 });
CandidateSchema.index({ tags: 1 });

/** HR-curated named lists of candidates for future requirements. */
@Schema({ collection: 'talent_collections', timestamps: true })
export class TalentCollection {
  @Prop({ required: true }) name: string;
  @Prop() description?: string;
  @Prop({ type: [String], default: [] }) candidateIds: string[];
  @Prop() createdByUserId?: string;
  @Prop() createdBy?: string;
}
export type TalentCollectionDocument = HydratedDocument<TalentCollection>;
export const TalentCollectionSchema = SchemaFactory.createForClass(TalentCollection);
TalentCollectionSchema.index({ name: 1 });

@Schema({ collection: 'candidate_applications', timestamps: true })
export class CandidateApplication {
  @Prop({ required: true, index: true }) requisitionId: string;
  @Prop({ required: true, index: true }) candidateId: string;
  @Prop({ required: true, enum: [...APP_STAGES, ...APP_TERMINAL] }) currentStage: string;
  @Prop() recruiterId?: string;
  @Prop({ type: [{ stage: String, enteredAt: Date, exitedAt: Date, byId: String, note: String }], default: [] })
  stageHistory: any[];
  @Prop() rejectionReason?: string;
  @Prop() evaluationSummary?: string;
  @Prop() convertedEmployeeId?: string;
  @Prop() convertedOnboardingCaseId?: string;
}
export type CandidateApplicationDocument = HydratedDocument<CandidateApplication>;
export const CandidateApplicationSchema = SchemaFactory.createForClass(CandidateApplication);
CandidateApplicationSchema.index({ requisitionId: 1, candidateId: 1 }, { unique: true });
CandidateApplicationSchema.index({ requisitionId: 1, currentStage: 1 });

@Schema({ collection: 'interviews', timestamps: true })
export class Interview {
  @Prop({ required: true, index: true }) applicationId: string;
  @Prop({ required: true }) roundNumber: number;
  @Prop({ required: true }) roundName: string; // e.g. Technical Interview
  @Prop({ required: true }) interviewerEmployeeId: string;
  @Prop({ required: true }) scheduledAt: Date;
  @Prop({ default: 'Asia/Kolkata' }) timezone: string;
  @Prop({ default: 'ONLINE', enum: ['ONLINE', 'IN_PERSON'] }) mode: string;
  @Prop() meetingLinkOrLocation?: string;
  @Prop() instructions?: string;
  @Prop({ default: 'SCHEDULED', enum: ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'FEEDBACK_PENDING'] }) status: string;
  @Prop({ type: Object }) feedback?: {
    technicalSkills?: number;
    problemSolving?: number;
    communication?: number;
    relevantExperience?: number;
    roleCompetency?: number;
    strengths?: string;
    concerns?: string;
    recommendation?: 'STRONG_HIRE' | 'HIRE' | 'HOLD' | 'NO_HIRE';
    comments?: string;
    submittedAt?: Date;
  };
  @Prop() decision?: string;
}
export type InterviewDocument = HydratedDocument<Interview>;
export const InterviewSchema = SchemaFactory.createForClass(Interview);
InterviewSchema.index({ applicationId: 1, roundNumber: 1 });
InterviewSchema.index({ interviewerEmployeeId: 1, scheduledAt: 1 });

@Schema({ collection: 'offers', timestamps: true })
export class Offer {
  @Prop({ required: true, index: true }) applicationId: string;
  @Prop({ required: true }) version: number;
  @Prop() annualCtc?: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop() designation?: string;
  @Prop() joiningDate?: string;
  @Prop() workLocation?: string;
  @Prop({ default: 'PENDING_APPROVAL', enum: ['PENDING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED'] }) status: string;
  @Prop() expiresOn?: string;
  @Prop({ type: [{ byId: String, action: String, comment: String, at: Date }], default: [] })
  history: any[];
  @Prop() letterStorageKey?: string;
}
export type OfferDocument = HydratedDocument<Offer>;
export const OfferSchema = SchemaFactory.createForClass(Offer);
OfferSchema.index({ applicationId: 1, version: -1 });

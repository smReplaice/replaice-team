import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** Replaice Learn — Training Programs, Versions, Slides, Assignments, Progress */

export const TRAINING_CATEGORIES = [
  'COMPANY_INDUCTION', 'INFORMATION_SECURITY', 'DATA_PRIVACY', 'TECHNICAL_SKILLS',
  'PRODUCT_TRAINING', 'ENGINEERING_PRACTICES', 'HR_POLICIES', 'LEADERSHIP',
  'COMPLIANCE', 'SOFT_SKILLS', 'OTHER',
] as const;

@Schema({ collection: 'training_programs', timestamps: true })
export class TrainingProgram {
  @Prop({ required: true, unique: true }) trainingCode: string; // TRN-0001
  @Prop({ required: true }) title: string;
  @Prop() description?: string;
  @Prop({ required: true, enum: TRAINING_CATEGORIES }) category: string;
  @Prop() departmentId?: string;
  @Prop() trainingOwnerId?: string; // employee id
  @Prop() createdByUserId?: string;
  @Prop({ default: false }) mandatory: boolean;
  @Prop() estimatedMinutes?: number;
  @Prop() objectives?: string;
  @Prop({ type: [String], default: [] }) targetAudience: string[];
  @Prop() coverImageKey?: string;
  @Prop({ default: 'DRAFT', enum: ['DRAFT', 'PROCESSING', 'READY', 'PUBLISHED', 'ARCHIVED', 'FAILED'] }) status: string;
  @Prop({ default: 0 }) currentVersion: number;
  @Prop({ default: 0 }) minViewSecondsPerSlide: number; // 0 = none
  /** Video-based training (alternative to PPT slides). */
  @Prop({ default: 'SLIDES', enum: ['SLIDES', 'VIDEO'] }) contentType: string;
  @Prop() videoUrl?: string; // YouTube URL
  /** Required cumulative watch seconds before the video training can complete. */
  @Prop({ default: 0 }) videoMinWatchSeconds: number;
  @Prop({ default: true }) requireAcknowledgment: boolean;
  @Prop({ default: false }) enableCertificate: boolean;
  @Prop({ type: Object }) assessmentConfig?: {
    enabled: boolean;
    passingScore?: number; // percentage
    maxAttempts?: number;
    questions?: AssessmentQuestion[];
  };
}

export interface AssessmentQuestion {
  id: string;
  question: string;
  type: 'SINGLE_CHOICE' | 'TRUE_FALSE' | 'MULTIPLE_ANSWER';
  options: string[];
  correctAnswerIndexes: number[];
}
export type TrainingProgramDocument = HydratedDocument<TrainingProgram>;
export const TrainingProgramSchema = SchemaFactory.createForClass(TrainingProgram);
TrainingProgramSchema.index({ status: 1, category: 1 });

@Schema({ collection: 'training_versions', timestamps: true })
export class TrainingVersion {
  @Prop({ required: true, index: true }) trainingId: string;
  @Prop({ required: true }) version: number;
  @Prop({ default: 0 }) totalSlides: number;
  @Prop() originalFileKey?: string; // PPTX in S3
  @Prop() originalFileName?: string;
  @Prop({ default: 'PROCESSING', enum: ['PROCESSING', 'READY', 'FAILED'] }) status: string;
  @Prop() processingError?: string;
  @Prop() publishedAt?: Date;
}
export type TrainingVersionDocument = HydratedDocument<TrainingVersion>;
export const TrainingVersionSchema = SchemaFactory.createForClass(TrainingVersion);
TrainingVersionSchema.index({ trainingId: 1, version: -1 });

@Schema({ collection: 'training_slides', timestamps: true })
export class TrainingSlide {
  @Prop({ required: true }) trainingVersionId: string;
  @Prop({ required: true }) slideNumber: number;
  @Prop({ required: true }) assetKey?: string; // full-size PNG in S3
  @Prop() thumbnailKey?: string;
  @Prop() notes?: string;
  @Prop({ default: 0 }) minViewSeconds?: number;
  @Prop({ default: 'READY', enum: ['READY', 'FAILED'] }) processingStatus: string;
}
export type TrainingSlideDocument = HydratedDocument<TrainingSlide>;
export const TrainingSlideSchema = SchemaFactory.createForClass(TrainingSlide);
TrainingSlideSchema.index({ trainingVersionId: 1, slideNumber: 1 }, { unique: true });

@Schema({ collection: 'training_assignments', timestamps: true })
export class TrainingAssignment {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true, index: true }) trainingId: string;
  @Prop({ required: true }) trainingVersionId: string; // pinned version
  @Prop({ required: true }) assignedByUserId: string;
  @Prop() dueDate?: string;
  @Prop({ default: false }) mandatory: boolean;
  @Prop({ default: 'NORMAL', enum: ['LOW', 'NORMAL', 'HIGH'] }) priority: string;
  @Prop({ default: 'ACTIVE', enum: ['ACTIVE', 'CANCELLED', 'EXEMPTED'] }) status: string;
  @Prop() exemptReason?: string;
}
export type TrainingAssignmentDocument = HydratedDocument<TrainingAssignment>;
export const TrainingAssignmentSchema = SchemaFactory.createForClass(TrainingAssignment);
TrainingAssignmentSchema.index({ employeeId: 1, trainingId: 1 }, { unique: true });
TrainingAssignmentSchema.index({ dueDate: 1, status: 1 });

@Schema({ collection: 'training_progress', timestamps: true })
export class TrainingProgress {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) trainingId: string;
  @Prop({ required: true }) trainingVersionId: string;
  @Prop({ required: true, unique: true }) assignmentId: string;
  @Prop({ default: 0 }) highestCompletedSlide: number; // server-enforced sequencing anchor
  @Prop({ default: 0 }) totalSlides: number;
  @Prop({ type: [Number], default: [] }) completedSlides: number[];
  @Prop({ default: 0 }) completionPercentage: number; // backend-calculated
  @Prop({ default: 'NOT_STARTED', enum: ['NOT_STARTED', 'IN_PROGRESS', 'PENDING_COMPLETION', 'COMPLETED'] }) status: string;
  @Prop() startedAt?: Date;
  @Prop() lastActivityAt?: Date;
  @Prop() completedAt?: Date;
  @Prop() totalViewSeconds?: number;
  @Prop() acknowledgedAt?: Date;
  @Prop({ default: 0 }) videoWatchedSeconds: number;
  @Prop({ default: 0 }) videoPositionSeconds: number;
  @Prop() assessmentScore?: number;
  @Prop() assessmentAttempts?: number;
  @Prop() certificateId?: string;
}
export type TrainingProgressDocument = HydratedDocument<TrainingProgress>;
export const TrainingProgressSchema = SchemaFactory.createForClass(TrainingProgress);
TrainingProgressSchema.index({ employeeId: 1, trainingId: 1 }, { unique: true });
TrainingProgressSchema.index({ employeeId: 1, status: 1 });

@Schema({ collection: 'training_certificates', timestamps: true })
export class TrainingCertificate {
  @Prop({ required: true, unique: true }) certificateId: string; // CERT-2026-0001
  @Prop({ required: true }) employeeId: string;
  @Prop({ required: true }) trainingId: string;
  @Prop({ required: true }) trainingVersionId: string;
  @Prop({ required: true }) trainingTitle: string;
  @Prop() pdfKey?: string;
  @Prop() completedAt?: Date;
}
export type TrainingCertificateDocument = HydratedDocument<TrainingCertificate>;
export const TrainingCertificateSchema = SchemaFactory.createForClass(TrainingCertificate);

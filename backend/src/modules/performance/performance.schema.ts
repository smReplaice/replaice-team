import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const DEFAULT_CATEGORIES = [
  { name: 'Quality of Work', weight: 25 },
  { name: 'Delivery and Timeliness', weight: 25 },
  { name: 'Technical / Role Competency', weight: 20 },
  { name: 'Collaboration', weight: 15 },
  { name: 'Ownership', weight: 15 },
];

@Schema({ collection: 'performance_cycles', timestamps: true })
export class PerformanceCycle {
  @Prop({ required: true }) name: string;
  @Prop({ required: true, enum: ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'ANNUAL', 'PROBATION'] }) type: string;
  @Prop({ required: true }) startDate: string;
  @Prop({ required: true }) endDate: string;
  @Prop({ default: 'ACTIVE', enum: ['DRAFT', 'ACTIVE', 'CLOSED'] }) status: string;
  @Prop({ type: [{ name: String, weight: Number }], default: DEFAULT_CATEGORIES })
  categories: { name: string; weight: number }[];
}
export type PerformanceCycleDocument = HydratedDocument<PerformanceCycle>;
export const PerformanceCycleSchema = SchemaFactory.createForClass(PerformanceCycle);

@Schema({ collection: 'performance_goals', timestamps: true })
export class PerformanceGoal {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop() cycleId?: string;
  @Prop({ required: true }) title: string;
  @Prop() description?: string;
  @Prop({ default: 0 }) weight: number; // optional weighting %
  @Prop({ default: 0, min: 0, max: 100 }) progress: number;
  @Prop({ default: 'ACTIVE', enum: ['ACTIVE', 'COMPLETED', 'CANCELLED'] }) status: string;
  @Prop({ required: true }) createdBy: string;
  @Prop({ type: [{ note: String, progress: Number, at: Date, byId: String }], default: [] })
  updates: { note?: string; progress?: number; at?: Date; byId?: string }[];
  @Prop() acknowledgedAt?: Date;
}
export type PerformanceGoalDocument = HydratedDocument<PerformanceGoal>;
export const PerformanceGoalSchema = SchemaFactory.createForClass(PerformanceGoal);

export interface CategoryScore {
  name: string;
  weight: number;
  score?: number; // 1–5
}

@Schema({ collection: 'performance_assessments', timestamps: true })
export class PerformanceAssessment {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) cycleId: string;
  @Prop() managerId?: string;
  @Prop({
    default: 'GOAL_SETTING',
    enum: ['GOAL_SETTING', 'SELF_ASSESSMENT', 'MANAGER_REVIEW', 'HR_REVIEW', 'PUBLISHED', 'ACKNOWLEDGED'],
  })
  status: string;
  @Prop({ type: [{ name: String, weight: Number, score: Number }], default: [] })
  scores: CategoryScore[];
  @Prop() weightedScore?: number;
  @Prop({ type: Object }) selfAssessment?: { text: string; submittedAt: Date };
  @Prop({ type: Object }) managerFeedback?: {
    summary?: string;
    strengths?: string;
    improvements?: string;
    recommendations?: string;
    submittedAt: Date;
    byUserId?: string;
  };
  @Prop() publishedAt?: Date;
  @Prop() acknowledgedAt?: Date;
}
export type PerformanceAssessmentDocument = HydratedDocument<PerformanceAssessment>;
export const PerformanceAssessmentSchema = SchemaFactory.createForClass(PerformanceAssessment);
PerformanceAssessmentSchema.index({ cycleId: 1, employeeId: 1 }, { unique: true });

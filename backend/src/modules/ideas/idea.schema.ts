import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const IDEA_STATUSES = [
  'DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'RESUBMITTED',
  'APPROVED', 'REJECTED', 'PLANNED', 'IN_PROGRESS', 'IMPLEMENTED', 'ON_HOLD', 'CANCELLED',
] as const;

export const IDEA_CATEGORIES = [
  'AI_ML', 'PRODUCT_INNOVATION', 'PROCESS_IMPROVEMENT', 'AUTOMATION',
  'CUSTOMER_EXPERIENCE', 'COST_OPTIMIZATION', 'OTHER',
] as const;

@Schema({ collection: 'ideas', timestamps: true })
export class Idea {
  @Prop({ required: true, unique: true }) ideaNumber: string;
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) title: string;
  @Prop({ required: true }) problemStatement: string;
  @Prop({ required: true }) proposedSolution: string;
  @Prop({ required: true }) businessValue: string;
  @Prop({ required: true, enum: IDEA_CATEGORIES }) category: string;
  @Prop() relatedProject?: string;
  @Prop({ type: [{ storageKey: String, fileName: String, mimeType: String, uploadedAt: Date }], default: [] })
  attachments: { storageKey?: string; fileName?: string; mimeType?: string; uploadedAt?: Date }[];
  @Prop() prototypeUrl?: string;
  @Prop({ type: [String], default: [] }) referenceUrls: string[];
  @Prop({ required: true, enum: IDEA_STATUSES }) status: string;
  @Prop({ type: [{ status: String, byId: String, comment: String, at: Date }], default: [] })
  statusHistory: { status?: string; byId?: string; comment?: string; at?: Date }[];
  @Prop({ type: [{ byId: String, comment: String, at: Date }], default: [] })
  feedback: { byId?: string; comment?: string; at?: Date }[];
  @Prop({ type: Object }) rating?: {
    innovation?: number; businessValue?: number; feasibility?: number;
    impact?: number; presentation?: number; overall?: number; ratedById?: string; ratedAt?: Date;
  };
  @Prop({ type: Object }) implementationPlan?: {
    ownerId?: string; startDate?: string; targetDate?: string;
    milestones?: [{ name: string; targetDate: string; status: string }];
    progress?: number;
  };
  @Prop({ type: Object }) requestedChanges?: { byId: string; comment: string; at: Date };
}
export type IdeaDocument = HydratedDocument<Idea>;
export const IdeaSchema = SchemaFactory.createForClass(Idea);
IdeaSchema.index({ employeeId: 1, createdAt: -1 });
IdeaSchema.index({ status: 1, category: 1 });

@Schema({ collection: 'quarterly_idea_awards', timestamps: true })
export class QuarterlyIdeaAward {
  @Prop({ required: true }) year: number;
  @Prop({ required: true }) quarter: number;
  @Prop({ required: true }) rank: number;
  @Prop({ required: true }) ideaId: string;
  @Prop({ required: true }) employeeId: string;
  @Prop({ required: true }) employeeName: string;
  @Prop() caption?: string;
  @Prop() publishedById?: string;
  @Prop() publishedAt?: Date;
}
export type QuarterlyIdeaAwardDocument = HydratedDocument<QuarterlyIdeaAward>;
export const QuarterlyIdeaAwardSchema = SchemaFactory.createForClass(QuarterlyIdeaAward);
QuarterlyIdeaAwardSchema.index({ year: 1, quarter: 1, rank: 1 }, { unique: true });

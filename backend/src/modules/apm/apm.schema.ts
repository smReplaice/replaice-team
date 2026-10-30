import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** APM (Plane) work-performance integration schemas — all in MongoDB; APM Postgres is strictly read-only. */

@Schema({ collection: 'apm_employee_mappings', timestamps: true })
export class ApmEmployeeMapping {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) apmUserId: string;
  @Prop({ required: true, lowercase: true }) apmEmail: string;
  @Prop({ default: 'MATCHED', enum: ['MATCHED', 'UNMATCHED', 'CONFLICT', 'MANUAL'] }) mappingStatus: string;
  @Prop() verifiedAt?: Date;
  @Prop() verifiedBy?: string;
}
export type ApmEmployeeMappingDocument = HydratedDocument<ApmEmployeeMapping>;
export const ApmEmployeeMappingSchema = SchemaFactory.createForClass(ApmEmployeeMapping);
ApmEmployeeMappingSchema.index({ employeeId: 1 }, { unique: true });
ApmEmployeeMappingSchema.index({ apmUserId: 1 }, { unique: true, sparse: true });

@Schema({ collection: 'apm_work_item_snapshots', timestamps: true })
export class ApmWorkItemSnapshot {
  @Prop({ required: true, unique: true }) apmWorkItemId: string;
  @Prop() workItemNumber?: number;
  @Prop() workItemIdentifier?: string; // e.g. ENG-142
  @Prop({ required: true }) subject: string;
  @Prop() apmProjectId?: string;
  @Prop() projectName?: string;
  @Prop() projectIdentifier?: string;
  @Prop({ type: [String], default: [] }) assignedApmUserIds: string[];
  @Prop({ type: [String], default: [] }) mappedEmployeeIds: string[];
  @Prop() statusName?: string;
  @Prop({ enum: ['BACKLOG', 'UNSTARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'UNKNOWN'] }) statusGroup?: string;
  @Prop() priority?: string;
  @Prop() startDate?: string;
  @Prop() dueDate?: string;
  @Prop() completedAt?: Date; // verifiable completion timestamp from APM
  @Prop() apmCreatedAt?: Date;
  @Prop() apmUpdatedAt?: Date; // drives incremental sync
  @Prop() reopenedCount?: number;
  @Prop() archived?: boolean;
  @Prop() taskUrl?: string;
}
export type ApmWorkItemSnapshotDocument = HydratedDocument<ApmWorkItemSnapshot>;
export const ApmWorkItemSnapshotSchema = SchemaFactory.createForClass(ApmWorkItemSnapshot);
ApmWorkItemSnapshotSchema.index({ mappedEmployeeIds: 1, statusGroup: 1 });
ApmWorkItemSnapshotSchema.index({ apmUpdatedAt: -1 });
ApmWorkItemSnapshotSchema.index({ apmProjectId: 1 });

@Schema({ collection: 'apm_sync_checkpoints', timestamps: true })
export class ApmSyncCheckpoint {
  @Prop({ required: true, unique: true }) syncKey: string; // 'work-items'
  @Prop() lastSyncAt?: Date;
  @Prop() lastSuccessfulSyncAt?: Date;
  @Prop() itemsSynced?: number;
  @Prop() lastError?: string;
  @Prop({ default: 'NEVER_RUN', enum: ['NEVER_RUN', 'RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED'] }) lastRunStatus: string;
  @Prop() schemaVerified?: boolean;
  @Prop({ type: Object }) schemaReport?: any;
}
export type ApmSyncCheckpointDocument = HydratedDocument<ApmSyncCheckpoint>;
export const ApmSyncCheckpointSchema = SchemaFactory.createForClass(ApmSyncCheckpoint);

@Schema({ collection: 'apm_task_feedback', timestamps: true })
export class TaskPerformanceFeedback {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) workItemId: string;
  @Prop() workItemIdentifier?: string;
  @Prop() workItemSubject?: string;
  @Prop() projectName?: string;
  @Prop() reviewPeriod?: string; // YYYY-MM
  @Prop({ type: Object }) ratings?: {
    quality?: number;       // 1–5, human judgement only
    timeliness?: number;
    technicalExecution?: number;
    ownership?: number;
    collaboration?: number;
  };
  @Prop() comments?: string;          // overall comments
  @Prop() improvementSuggestions?: string; // areas for improvement
  @Prop() positiveRecognition?: string;    // what went well
  @Prop() reviewerEmployeeId?: string;     // PM who gave the feedback
  @Prop() reviewerName?: string;
  @Prop() reviewPeriodStart?: string;      // YYYY-MM-DD
  @Prop() reviewPeriodEnd?: string;
  @Prop({ default: 'DRAFT', enum: ['DRAFT', 'SUBMITTED', 'PUBLISHED'] }) status: string;
  @Prop() submittedByUserId?: string;
  @Prop() submittedAt?: Date;
  @Prop() publishedAt?: Date;
  @Prop({ type: [{ editedBy: String, editedAt: Date, changes: Object }] })
  revisionHistory: { editedBy?: string; editedAt?: Date; changes?: any }[];
}
export type TaskPerformanceFeedbackDocument = HydratedDocument<TaskPerformanceFeedback>;
export const TaskPerformanceFeedbackSchema = SchemaFactory.createForClass(TaskPerformanceFeedback);
TaskPerformanceFeedbackSchema.index({ employeeId: 1, workItemId: 1 }, { unique: true });
TaskPerformanceFeedbackSchema.index({ status: 1 });

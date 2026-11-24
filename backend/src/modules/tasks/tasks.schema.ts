import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/**
 * Granular task-planner RBAC. Effective permissions for a user =
 * union of their ROLE config rows and USER override rows, with USER
 * revocations subtracted. SUPER_ADMIN always has everything.
 * Stored in DB (never hardcoded per person) so HR can reconfigure
 * Directors / Product Managers / Line Managers at will.
 */
@Schema({ collection: 'task_permissions', timestamps: true })
export class TaskPermissionConfig {
  @Prop({ required: true, enum: ['ROLE', 'USER'] }) kind: 'ROLE' | 'USER';
  @Prop({ index: true }) role?: string; // when kind=ROLE
  @Prop({ index: true }) userId?: string; // when kind=USER
  @Prop({ type: [String], default: [] }) permissions: string[];
  @Prop({ type: [String], default: [] }) revoked: string[]; // USER rows only
  @Prop({ default: 'NONE', enum: ['NONE', 'REPORTS', 'ALL'] }) assignScope: string;
  @Prop() note?: string;
}
export type TaskPermissionConfigDocument = HydratedDocument<TaskPermissionConfig>;
export const TaskPermissionConfigSchema = SchemaFactory.createForClass(TaskPermissionConfig);
TaskPermissionConfigSchema.index({ kind: 1, role: 1, userId: 1 }, { unique: true });

@Schema({ collection: 'daily_tasks', timestamps: true })
export class DailyTask {
  @Prop({ required: true, index: true }) employeeId: string; // assignee
  @Prop({ required: true }) title: string;
  @Prop() description?: string;
  @Prop() project?: string;
  @Prop() category?: string;
  @Prop({ required: true, index: true }) plannedDate: string; // YYYY-MM-DD (IST)
  @Prop() dueDate?: string; // original due date, YYYY-MM-DD
  @Prop() dueTime?: string; // HH:mm
  @Prop({ default: 'SELF', enum: ['SELF', 'MANAGER', 'ADHOC', 'CARRIED_FORWARD', 'APM'] }) source: string;
  @Prop({ default: 'MEDIUM', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] }) priority: string;
  @Prop({ default: 'NOT_STARTED', enum: ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'ON_HOLD', 'CANCELLED'] })
  status: string;
  @Prop({ default: 0, min: 0, max: 100 }) progress: number;
  @Prop({ type: [{ text: String, done: Boolean }], default: [] }) checklist: { text: string; done: boolean }[];
  @Prop() apmWorkItemId?: string;
  @Prop() apmWorkItemIdentifier?: string;
  @Prop({ type: [{ filename: String, url: String, uploadedBy: String }], default: [] })
  attachments: { filename: string; url: string; uploadedBy?: string }[];
  @Prop() instructions?: string;
  @Prop() estimatedEffortHours?: number;
  @Prop({ default: 0 }) carryForwardCount: number;
  @Prop({ type: [{ byUserId: String, byName: String, text: String, at: Date }], default: [] })
  comments: { byUserId?: string; byName?: string; text: string; at?: Date }[];
  @Prop() blockedReason?: string;
  @Prop() reopenReason?: string;
  @Prop() completionNote?: string;
  @Prop() completedAt?: Date;
  @Prop() completedByUserId?: string;
  @Prop() completedByName?: string;
  @Prop({ index: true }) assignedByUserId?: string;
  @Prop() assignedByName?: string;
  @Prop() originalEmployeeId?: string; // before reassignment
  /** full audit trail — every management override lands here */
  @Prop({
    type: [{ at: Date, byUserId: String, byName: String, action: String, detail: String }],
    default: [],
  })
  audit: { at?: Date; byUserId?: string; byName?: string; action: string; detail?: string }[];
}
export type DailyTaskDocument = HydratedDocument<DailyTask>;
export const DailyTaskSchema = SchemaFactory.createForClass(DailyTask);
DailyTaskSchema.index({ employeeId: 1, plannedDate: 1 });
DailyTaskSchema.index({ status: 1 });

@Schema({ collection: 'task_eod_updates', timestamps: true })
export class TaskEodUpdate {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) date: string; // YYYY-MM-DD
  @Prop() summary?: string;
  @Prop() blockers?: string;
  @Prop({ default: 0 }) carryForwardCount: number;
  @Prop({ type: Object }) stats?: Record<string, number>;
  @Prop() submittedByUserId?: string;
}
export type TaskEodUpdateDocument = HydratedDocument<TaskEodUpdate>;
export const TaskEodUpdateSchema = SchemaFactory.createForClass(TaskEodUpdate);
TaskEodUpdateSchema.index({ employeeId: 1, date: 1 }, { unique: true });

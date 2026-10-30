import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** Daily Work Intelligence Agent — snapshots, briefings, comments, reports */

@Schema({ collection: 'daily_employee_briefings', timestamps: true })
export class DailyBriefing {
  @Prop({ required: true }) employeeId: string;
  @Prop({ required: true }) localDate: string; // YYYY-MM-DD
  @Prop({ required: true }) summary: string;
  @Prop({ default: 'AI' }) summarySource: 'AI' | 'FALLBACK';
  @Prop({ type: Object }) stats: {
    dueToday: number;
    upcoming: number;
    overdue: number;
    completedThisMonth: number;
  };
  @Prop({ type: [{ type: Object }], default: [] })
  highlights: any[];
  @Prop() dismissedAt?: Date;
  @Prop() emailedAt?: Date;
}
export type DailyBriefingDocument = HydratedDocument<DailyBriefing>;
export const DailyBriefingSchema = SchemaFactory.createForClass(DailyBriefing);
DailyBriefingSchema.index({ employeeId: 1, localDate: 1 }, { unique: true });

@Schema({ collection: 'daily_task_snapshots', timestamps: true })
export class DailyTaskSnapshot {
  @Prop({ required: true }) employeeId: string;
  @Prop({ required: true }) snapshotDate: string;
  @Prop({ required: true }) apmWorkItemId: string;
  @Prop() identifier?: string;
  @Prop() subject?: string;
  @Prop() project?: string;
  @Prop() statusGroup?: string;
  @Prop() dueDate?: string;
  @Prop() classification: string; // DUE_TODAY | UPCOMING | OVERDUE | COMPLETED_ON_TIME | COMPLETED_LATE | NO_DUE_DATE
  @Prop() daysOverdue?: number;
  @Prop() completedAt?: Date;
}
export type DailyTaskSnapshotDocument = HydratedDocument<DailyTaskSnapshot>;
export const DailyTaskSnapshotSchema = SchemaFactory.createForClass(DailyTaskSnapshot);
DailyTaskSnapshotSchema.index({ employeeId: 1, snapshotDate: 1 });

@Schema({ collection: 'monthly_delivery_reports', timestamps: true })
export class MonthlyDeliveryReport {
  @Prop({ required: true }) employeeId: string;
  @Prop({ required: true }) period: string; // YYYY-MM
  @Prop({ type: Object }) metrics: {
    totalAssigned: number;
    completed: number;
    completedOnTime: number;
    completedLate: number;
    openOverdue: number;
    deadlineAdherencePct: number | null;
  };
  @Prop({ type: Object }) byProject: Record<string, { assigned: number; completed: number; onTime: number; overdue: number }>;
  @Prop() aiSummary?: string;
  @Prop({ type: [String], default: [] }) managerComments: string[];
  @Prop() generatedAt?: Date;
}
export type MonthlyDeliveryReportDocument = HydratedDocument<MonthlyDeliveryReport>;
export const MonthlyDeliveryReportSchema = SchemaFactory.createForClass(MonthlyDeliveryReport);
MonthlyDeliveryReportSchema.index({ employeeId: 1, period: 1 }, { unique: true });

@Schema({ collection: 'agent_execution_logs', timestamps: true })
export class AgentExecutionLog {
  @Prop({ required: true }) runDate: string;
  @Prop({ required: true }) agentType: string; // DAILY_BRIEFING | MONTHLY_REPORT
  @Prop({ default: 'RUNNING', enum: ['RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED'] }) status: string;
  @Prop() employeesProcessed?: number;
  @Prop() briefingsGenerated?: number;
  @Prop() notificationsSent?: number;
  @Prop() lastError?: string;
  @Prop() startedAt?: Date;
  @Prop() completedAt?: Date;
}
export type AgentExecutionLogDocument = HydratedDocument<AgentExecutionLog>;
export const AgentExecutionLogSchema = SchemaFactory.createForClass(AgentExecutionLog);

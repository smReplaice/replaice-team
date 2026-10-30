import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ApmEmployeeMapping, ApmEmployeeMappingSchema,
  ApmWorkItemSnapshot, ApmWorkItemSnapshotSchema,
  ApmSyncCheckpoint, ApmSyncCheckpointSchema,
  TaskPerformanceFeedback, TaskPerformanceFeedbackSchema,
} from './apm.schema';
import { ApmPgAdapter } from './apm-pg.adapter';
import {
  DailyBriefing, DailyBriefingSchema,
  DailyTaskSnapshot, DailyTaskSnapshotSchema,
  MonthlyDeliveryReport, MonthlyDeliveryReportSchema,
  AgentExecutionLog, AgentExecutionLogSchema,
} from './agent.schema';
import { AgentService } from './agent.service';
import { ApmService } from './apm.service';
import { ApmController } from './apm.controller';
import { EmployeesModule } from '../employees/employees.module';
import { UsersModule } from '../users/users.module';
import { Department, DepartmentSchema } from '../departments/organization.schema';
import { PerformanceGoal, PerformanceGoalSchema, PerformanceAssessment, PerformanceAssessmentSchema } from '../performance/performance.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ApmEmployeeMapping.name, schema: ApmEmployeeMappingSchema },
      { name: ApmWorkItemSnapshot.name, schema: ApmWorkItemSnapshotSchema },
      { name: ApmSyncCheckpoint.name, schema: ApmSyncCheckpointSchema },
      { name: TaskPerformanceFeedback.name, schema: TaskPerformanceFeedbackSchema },
      { name: Department.name, schema: DepartmentSchema },
      { name: PerformanceGoal.name, schema: PerformanceGoalSchema },
      { name: PerformanceAssessment.name, schema: PerformanceAssessmentSchema },
      { name: DailyBriefing.name, schema: DailyBriefingSchema },
      { name: DailyTaskSnapshot.name, schema: DailyTaskSnapshotSchema },
      { name: MonthlyDeliveryReport.name, schema: MonthlyDeliveryReportSchema },
      { name: AgentExecutionLog.name, schema: AgentExecutionLogSchema },
    ]),
    EmployeesModule,
    UsersModule,
  ],
  providers: [ApmPgAdapter, ApmService, AgentService],
  controllers: [ApmController],
  exports: [ApmService, AgentService],
})
export class ApmPerformanceIntegrationModule {}

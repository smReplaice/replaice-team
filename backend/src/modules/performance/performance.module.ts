import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  PerformanceAssessment,
  PerformanceAssessmentSchema,
  PerformanceCycle,
  PerformanceCycleSchema,
  PerformanceGoal,
  PerformanceGoalSchema,
} from './performance.schema';
import { PerformanceService } from './performance.service';
import { PerformanceController } from './performance.controller';
import { EmployeesModule } from '../employees/employees.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PerformanceCycle.name, schema: PerformanceCycleSchema },
      { name: PerformanceGoal.name, schema: PerformanceGoalSchema },
      { name: PerformanceAssessment.name, schema: PerformanceAssessmentSchema },
    ]),
    EmployeesModule,
  ],
  providers: [PerformanceService],
  controllers: [PerformanceController],
  exports: [PerformanceService],
})
export class PerformanceModule {}

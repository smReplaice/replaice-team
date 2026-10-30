import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  TrainingProgram, TrainingProgramSchema,
  TrainingVersion, TrainingVersionSchema,
  TrainingSlide, TrainingSlideSchema,
  TrainingAssignment, TrainingAssignmentSchema,
  TrainingProgress, TrainingProgressSchema,
  TrainingCertificate, TrainingCertificateSchema,
} from './learning.schema';
import { LearningService } from './learning.service';
import { LearningController } from './learning.controller';
import { EmployeesModule } from '../employees/employees.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TrainingProgram.name, schema: TrainingProgramSchema },
      { name: TrainingVersion.name, schema: TrainingVersionSchema },
      { name: TrainingSlide.name, schema: TrainingSlideSchema },
      { name: TrainingAssignment.name, schema: TrainingAssignmentSchema },
      { name: TrainingProgress.name, schema: TrainingProgressSchema },
      { name: TrainingCertificate.name, schema: TrainingCertificateSchema },
    ]),
    EmployeesModule,
    UsersModule,
  ],
  providers: [LearningService],
  controllers: [LearningController],
  exports: [LearningService],
})
export class LearningModule {}

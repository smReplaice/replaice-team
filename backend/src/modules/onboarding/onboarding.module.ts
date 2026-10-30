import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OnboardingCase, OnboardingCaseSchema } from './onboarding.schema';
import { OnboardingService } from './onboarding.service';
import { OnboardingController, CandidateOnboardingController } from './onboarding.controller';
import { EmployeesModule } from '../employees/employees.module';
import { DepartmentsModule } from '../departments/departments.module';
import { DocumentsModule } from '../documents/documents.module';
import { UsersModule } from '../users/users.module';
import { TeamVibesModule } from '../team-vibes/team-vibes.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: OnboardingCase.name, schema: OnboardingCaseSchema }]),
    EmployeesModule,
    DepartmentsModule,
    DocumentsModule,
    UsersModule,
    TeamVibesModule,
  ],
  providers: [OnboardingService],
  controllers: [OnboardingController, CandidateOnboardingController],
  exports: [OnboardingService],
})
export class OnboardingModule {}

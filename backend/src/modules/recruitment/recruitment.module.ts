import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Candidate,
  CandidateApplication,
  CandidateApplicationSchema,
  CandidateSchema,
  Interview,
  InterviewSchema,
  Offer,
  OfferSchema,
  Requisition,
  RequisitionSchema,
  TalentCollection,
  TalentCollectionSchema,
} from './recruitment.schema';
import { RecruitmentService } from './recruitment.service';
import { RecruitmentController } from './recruitment.controller';
import { EmployeesModule } from '../employees/employees.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Requisition.name, schema: RequisitionSchema },
      { name: Candidate.name, schema: CandidateSchema },
      { name: CandidateApplication.name, schema: CandidateApplicationSchema },
      { name: Interview.name, schema: InterviewSchema },
      { name: Offer.name, schema: OfferSchema },
      { name: TalentCollection.name, schema: TalentCollectionSchema },
    ]),
    EmployeesModule,
    OnboardingModule,
    UsersModule,
  ],
  providers: [RecruitmentService],
  controllers: [RecruitmentController],
  exports: [RecruitmentService],
})
export class RecruitmentModule {}

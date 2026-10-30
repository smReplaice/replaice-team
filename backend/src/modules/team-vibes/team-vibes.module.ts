import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AchievementBadge,
  AchievementBadgeSchema,
  EmployeeBadge,
  EmployeeBadgeSchema,
  LeaderboardEntry,
  LeaderboardEntrySchema,
  LeaderboardPeriod,
  LeaderboardPeriodSchema,
  LeaderboardSnapshot,
  LeaderboardSnapshotSchema,
  RecognitionCard,
  RecognitionCardSchema,
  RecognitionPointEvent,
  RecognitionPointEventSchema,
  ScoringPolicy,
  ScoringPolicySchema,
  TeamChallenge,
  TeamChallengeSchema,
  TeamChallengeParticipation,
  TeamChallengeParticipationSchema,
} from './team-vibes.schema';
import { DailyGreeting, DailyGreetingSchema, EmployeeCelebrationPreferences, EmployeeCelebrationPreferencesSchema } from './daily-greeting.schema';
import { LeaveRequest, LeaveRequestSchema } from '../leave/leave.schema';
import { Employee, EmployeeSchema } from '../employees/employee.schema';
import { PerformanceGoal, PerformanceGoalSchema } from '../performance/performance.schema';
import { LeaveType, LeaveTypeSchema } from '../leave/leave.schema';
import { VibesRecognitionService } from './vibes-recognition.service';
import { VibesPointService } from './vibes-point.service';
import { VibesBadgeService } from './vibes-badge.service';
import { VibesLeaderboardService } from './vibes-leaderboard.service';
import { VibesChallengeService } from './vibes-challenge.service';
import { VibesAiService } from './vibes-ai.service';
import { GreetingContextService } from './greeting-context.service';
import { DailyGreetingAgent } from './daily-greeting-agent';
import { DailyGreetingService } from './daily-greeting.service';
import { DailyMotivationService, DailyMotivation, DailyMotivationSchema } from './daily-motivation.service';
import { TeamVibesController } from './team-vibes.controller';
import { EmployeesModule } from '../employees/employees.module';
import { DepartmentsModule } from '../departments/departments.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RecognitionCard.name, schema: RecognitionCardSchema },
      { name: ScoringPolicy.name, schema: ScoringPolicySchema },
      { name: RecognitionPointEvent.name, schema: RecognitionPointEventSchema },
      { name: LeaderboardPeriod.name, schema: LeaderboardPeriodSchema },
      { name: LeaderboardEntry.name, schema: LeaderboardEntrySchema },
      { name: LeaderboardSnapshot.name, schema: LeaderboardSnapshotSchema },
      { name: AchievementBadge.name, schema: AchievementBadgeSchema },
      { name: EmployeeBadge.name, schema: EmployeeBadgeSchema },
      { name: TeamChallenge.name, schema: TeamChallengeSchema },
      { name: TeamChallengeParticipation.name, schema: TeamChallengeParticipationSchema },
      { name: DailyGreeting.name, schema: DailyGreetingSchema },
      { name: DailyMotivation.name, schema: DailyMotivationSchema },
      { name: EmployeeCelebrationPreferences.name, schema: EmployeeCelebrationPreferencesSchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
      { name: Employee.name, schema: EmployeeSchema },
      { name: PerformanceGoal.name, schema: PerformanceGoalSchema },
      { name: LeaveType.name, schema: LeaveTypeSchema },
    ]),
    EmployeesModule,
    DepartmentsModule,
  ],
  providers: [
    VibesRecognitionService,
    VibesPointService,
    VibesBadgeService,
    VibesLeaderboardService,
    VibesChallengeService,
    VibesAiService,
    GreetingContextService,
    DailyGreetingAgent,
    DailyGreetingService,
    DailyMotivationService,
  ],
  controllers: [TeamVibesController],
  exports: [VibesRecognitionService, VibesLeaderboardService, GreetingContextService],
})
export class TeamVibesModule {}

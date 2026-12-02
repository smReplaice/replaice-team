import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import configuration from './config/configuration';

import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { DepartmentsModule } from './modules/departments/departments.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { LeaveModule } from './modules/leave/leave.module';
import { WfhModule } from './modules/wfh/wfh.module';
import { ReimbursementModule } from './modules/reimbursement/reimbursement.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { OffboardingModule } from './modules/offboarding/offboarding.module';
import { PerformanceModule } from './modules/performance/performance.module';
import { PolicyModule } from './modules/policy/policy.module';
import { AnnouncementModule } from './modules/announcement/announcement.module';
import { HelpdeskModule } from './modules/helpdesk/helpdesk.module';
import { NotificationModule } from './modules/notification/notification.module';
import { AuditModule } from './modules/audit/audit.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { ReportsModule } from './modules/reports/reports.module';
import { HolidaysModule } from './modules/holidays/holidays.module';
import { TeamVibesModule } from './modules/team-vibes/team-vibes.module';
import { RecruitmentModule } from './modules/recruitment/recruitment.module';
import { LearningModule } from './modules/learning/learning.module';
import { ApmPerformanceIntegrationModule } from './modules/apm/apm.module';
import { AssetModule } from './modules/assets/asset.module';
import { ProbationModule } from './modules/probation/probation.module';
import { IdeaModule } from './modules/ideas/idea.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { PayslipsModule } from './modules/payslips/payslips.module';

const uri = (process.env.MONGODB_URI || '').replace(/\/[^/?]+(\?|$)/, `/${process.env.DB_NAME || 'replaice-team-db'}$1`);

@Module({
  imports: [
    ConfigModule.forRoot({ load: [configuration], isGlobal: true }),
    ScheduleModule.forRoot(),
    MongooseModule.forRoot(uri),
    AuthModule,
    UsersModule,
    EmployeesModule,
    DepartmentsModule,
    AttendanceModule,
    LeaveModule,
    WfhModule,
    ReimbursementModule,
    OnboardingModule,
    OffboardingModule,
    PerformanceModule,
    PolicyModule,
    AnnouncementModule,
    HelpdeskModule,
    NotificationModule,
    AuditModule,
    UploadsModule,
    DocumentsModule,
    ReportsModule,
    HolidaysModule,
    TeamVibesModule,
    RecruitmentModule,
    LearningModule,
    ApmPerformanceIntegrationModule,
    AssetModule,
    ProbationModule,
    IdeaModule,
    TasksModule,
    PayslipsModule,
  ],
})
export class AppModule {}

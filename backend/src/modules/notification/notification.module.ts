import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { JwtModule } from '@nestjs/jwt';
import {
  EmailDelivery,
  EmailDeliverySchema,
  EmailTemplate,
  EmailTemplateSchema,
  Notification,
  NotificationSchema,
  NotificationOutbox,
  NotificationOutboxSchema,
  NotificationPreference,
  NotificationPreferenceSchema,
} from './notification.schema';
import { NotificationService } from './notification.service';
import { NotificationController } from './notification.controller';
import { BeaconEmailProvider } from './beacon-email.provider';
import { EmailTemplateService } from './email-template.service';
import { EmailQueueService } from './email-queue.service';
import { NotificationAuditService } from './notification-audit.service';
import { EmailAdminController } from './email-admin.controller';
import { BeaconWebhookController } from './beacon-webhook.controller';
import { NotificationScheduler } from './notification-scheduler';
import { Employee, EmployeeSchema } from '../employees/employee.schema';
import { OnboardingCase, OnboardingCaseSchema } from '../onboarding/onboarding.schema';
import { LeaveRequest, LeaveRequestSchema } from '../leave/leave.schema';
import { WfhRequest, WfhRequestSchema } from '../wfh/wfh.schema';
import { ReimbursementClaim, ReimbursementClaimSchema } from '../reimbursement/reimbursement.schema';
import { AttendanceSession, AttendanceSessionSchema } from '../attendance/attendance.schema';
import { UsersModule } from '../users/users.module';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Notification.name, schema: NotificationSchema },
      { name: NotificationPreference.name, schema: NotificationPreferenceSchema },
      { name: EmailTemplate.name, schema: EmailTemplateSchema },
      { name: EmailDelivery.name, schema: EmailDeliverySchema },
      { name: NotificationOutbox.name, schema: NotificationOutboxSchema },
      { name: Employee.name, schema: EmployeeSchema },
      { name: OnboardingCase.name, schema: OnboardingCaseSchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
      { name: WfhRequest.name, schema: WfhRequestSchema },
      { name: ReimbursementClaim.name, schema: ReimbursementClaimSchema },
      { name: AttendanceSession.name, schema: AttendanceSessionSchema },
    ]),
    UsersModule,
    JwtModule.register({ secret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret' }),
  ],
  providers: [
    NotificationService,
    BeaconEmailProvider,
    EmailTemplateService,
    EmailQueueService,
    NotificationAuditService,
    NotificationScheduler,
  ],
  controllers: [NotificationController, EmailAdminController, BeaconWebhookController],
  exports: [NotificationService, EmailQueueService, BeaconEmailProvider, EmailTemplateService],
})
export class NotificationModule {}

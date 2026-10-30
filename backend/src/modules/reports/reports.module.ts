import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Employee, EmployeeSchema } from '../employees/employee.schema';
import { LeaveLedgerEntry, LeaveLedgerEntrySchema, LeaveRequest, LeaveRequestSchema } from '../leave/leave.schema';
import { AttendanceSession, AttendanceSessionSchema } from '../attendance/attendance.schema';
import { ReimbursementClaim, ReimbursementClaimSchema } from '../reimbursement/reimbursement.schema';
import { OnboardingCase, OnboardingCaseSchema } from '../onboarding/onboarding.schema';
import { OffboardingCase, OffboardingCaseSchema } from '../offboarding/offboarding.schema';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';
import { DashboardController } from './dashboard.controller';
import { EmployeesModule } from '../employees/employees.module';
import { DepartmentsModule } from '../departments/departments.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { LeaveModule } from '../leave/leave.module';
import { WfhModule } from '../wfh/wfh.module';
import { WfhRequest, WfhRequestSchema } from '../wfh/wfh.schema';
import { ReimbursementModule } from '../reimbursement/reimbursement.module';
import { AnnouncementModule } from '../announcement/announcement.module';
import { PerformanceModule } from '../performance/performance.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Employee.name, schema: EmployeeSchema },
      { name: LeaveLedgerEntry.name, schema: LeaveLedgerEntrySchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
      { name: WfhRequest.name, schema: WfhRequestSchema },
      { name: AttendanceSession.name, schema: AttendanceSessionSchema },
      { name: ReimbursementClaim.name, schema: ReimbursementClaimSchema },
      { name: OnboardingCase.name, schema: OnboardingCaseSchema },
      { name: OffboardingCase.name, schema: OffboardingCaseSchema },
    ]),
    EmployeesModule,
    DepartmentsModule,
    AttendanceModule,
    LeaveModule,
    WfhModule,
    ReimbursementModule,
    AnnouncementModule,
    PerformanceModule,
  ],
  providers: [ReportsService],
  controllers: [ReportsController, DashboardController],
  exports: [ReportsService],
})
export class ReportsModule {}

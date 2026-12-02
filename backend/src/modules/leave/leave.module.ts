import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  LeaveLedgerEntry,
  LeaveLedgerEntrySchema,
  LeaveRequest,
  LeaveRequestSchema,
  LeaveType,
  LeaveTypeSchema,
  HistoricalLeave,
  HistoricalLeaveSchema,
} from './leave.schema';
import { LeaveService } from './leave.service';
import { LeaveController } from './leave.controller';
import {
  LeavePolicyConfig, LeavePolicyConfigSchema,
  SandwichLeaveRecord, SandwichLeaveRecordSchema,
  ResignationRef, ResignationRefSchema,
} from './leave-policy.schema';
import { AttendanceSession, AttendanceSessionSchema } from '../attendance/attendance.schema';
import { WfhRequest, WfhRequestSchema } from '../wfh/wfh.schema';
import { SandwichLeaveService } from './sandwich-leave.service';
import { EarnedLeaveEligibilityService } from './earned-leave-eligibility.service';
import { EmployeesModule } from '../employees/employees.module';
import { HolidaysModule } from '../holidays/holidays.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: LeaveType.name, schema: LeaveTypeSchema },
      { name: HistoricalLeave.name, schema: HistoricalLeaveSchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
      { name: LeaveLedgerEntry.name, schema: LeaveLedgerEntrySchema },
      { name: LeavePolicyConfig.name, schema: LeavePolicyConfigSchema },
      { name: SandwichLeaveRecord.name, schema: SandwichLeaveRecordSchema },
      { name: ResignationRef.name, schema: ResignationRefSchema },
      { name: AttendanceSession.name, schema: AttendanceSessionSchema },
      { name: WfhRequest.name, schema: WfhRequestSchema },
    ]),
    EmployeesModule,
    HolidaysModule,
  ],
  providers: [LeaveService, SandwichLeaveService, EarnedLeaveEligibilityService],
  controllers: [LeaveController],
  exports: [LeaveService, SandwichLeaveService, EarnedLeaveEligibilityService],
})
export class LeaveModule {}

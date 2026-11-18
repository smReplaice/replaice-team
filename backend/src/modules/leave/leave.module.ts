import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  LeaveLedgerEntry,
  LeaveLedgerEntrySchema,
  LeaveRequest,
  LeaveRequestSchema,
  LeaveType,
  LeaveTypeSchema,
} from './leave.schema';
import { LeaveService } from './leave.service';
import { LeaveController } from './leave.controller';
import {
  LeavePolicyConfig, LeavePolicyConfigSchema,
  SandwichLeaveRecord, SandwichLeaveRecordSchema,
} from './leave-policy.schema';
import { SandwichLeaveService } from './sandwich-leave.service';
import { EarnedLeaveEligibilityService } from './earned-leave-eligibility.service';
import { EmployeesModule } from '../employees/employees.module';
import { HolidaysModule } from '../holidays/holidays.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: LeaveType.name, schema: LeaveTypeSchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
      { name: LeaveLedgerEntry.name, schema: LeaveLedgerEntrySchema },
      { name: LeavePolicyConfig.name, schema: LeavePolicyConfigSchema },
      { name: SandwichLeaveRecord.name, schema: SandwichLeaveRecordSchema },
    ]),
    EmployeesModule,
    HolidaysModule,
  ],
  providers: [LeaveService, SandwichLeaveService, EarnedLeaveEligibilityService],
  controllers: [LeaveController],
  exports: [LeaveService, SandwichLeaveService, EarnedLeaveEligibilityService],
})
export class LeaveModule {}

import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WfhPolicy, WfhPolicySchema, WfhRequest, WfhRequestSchema } from './wfh.schema';
import { WfhService } from './wfh.service';
import { WfhController } from './wfh.controller';
import { EmployeesModule } from '../employees/employees.module';
import { HolidaysModule } from '../holidays/holidays.module';
import { LeaveRequest, LeaveRequestSchema } from '../leave/leave.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: WfhPolicy.name, schema: WfhPolicySchema },
      { name: WfhRequest.name, schema: WfhRequestSchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
    ]),
    EmployeesModule,
    HolidaysModule,
  ],
  providers: [WfhService],
  controllers: [WfhController],
  exports: [WfhService],
})
export class WfhModule {}

import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AttendancePolicy,
  AttendancePolicySchema,
  AttendanceRegularization,
  AttendanceRegularizationSchema,
  AttendanceSession,
  AttendanceSessionSchema,
} from './attendance.schema';
import { AttendanceService } from './attendance.service';
import { AttendanceController } from './attendance.controller';
import { HolidaysModule } from '../holidays/holidays.module';
import { DepartmentsModule } from '../departments/departments.module';
import { EmployeesModule } from '../employees/employees.module';
import { WfhModule } from '../wfh/wfh.module';
import { LeaveModule } from '../leave/leave.module';
import { WfhRequest, WfhRequestSchema } from '../wfh/wfh.schema';
import { LeaveRequest, LeaveRequestSchema } from '../leave/leave.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AttendancePolicy.name, schema: AttendancePolicySchema },
      { name: AttendanceSession.name, schema: AttendanceSessionSchema },
      { name: AttendanceRegularization.name, schema: AttendanceRegularizationSchema },
      { name: WfhRequest.name, schema: WfhRequestSchema },
      { name: LeaveRequest.name, schema: LeaveRequestSchema },
    ]),
    HolidaysModule,
    DepartmentsModule,
    EmployeesModule,
    forwardRef(() => WfhModule),
    forwardRef(() => LeaveModule),
  ],
  providers: [AttendanceService],
  controllers: [AttendanceController],
  exports: [AttendanceService],
})
export class AttendanceModule {}

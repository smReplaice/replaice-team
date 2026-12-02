import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Payslip, PayslipSchema, PayslipAccessGrant, PayslipAccessGrantSchema } from './payslips.schema';
import { Employee, EmployeeSchema } from '../employees/employee.schema';
import { NotificationModule } from '../notification/notification.module';
import { AuditModule } from '../audit/audit.module';
import { PayslipsService } from './payslips.service';
import { PayslipsController } from './payslips.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Payslip.name, schema: PayslipSchema },
      { name: PayslipAccessGrant.name, schema: PayslipAccessGrantSchema },
      { name: Employee.name, schema: EmployeeSchema },
    ]),
    NotificationModule,
    AuditModule,
  ],
  providers: [PayslipsService],
  controllers: [PayslipsController],
  exports: [PayslipsService],
})
export class PayslipsModule {}

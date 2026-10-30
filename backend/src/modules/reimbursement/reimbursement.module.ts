import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ExpenseCategory,
  ExpenseCategorySchema,
  ReimbursementClaim,
  ReimbursementClaimSchema,
  ReimbursementPayment,
  ReimbursementPaymentSchema,
} from './reimbursement.schema';
import { ReimbursementService } from './reimbursement.service';
import { ReimbursementController } from './reimbursement.controller';
import { EmployeesModule } from '../employees/employees.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ExpenseCategory.name, schema: ExpenseCategorySchema },
      { name: ReimbursementClaim.name, schema: ReimbursementClaimSchema },
      { name: ReimbursementPayment.name, schema: ReimbursementPaymentSchema },
    ]),
    EmployeesModule,
    UsersModule,
  ],
  providers: [ReimbursementService],
  controllers: [ReimbursementController],
  exports: [ReimbursementService],
})
export class ReimbursementModule {}

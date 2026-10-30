import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  PolicyAcknowledgement,
  PolicyAcknowledgementSchema,
  PolicyDocument,
  PolicyDocumentSchema,
} from './policy.schema';
import { PolicyService } from './policy.service';
import { PolicyController } from './policy.controller';
import { EmployeesModule } from '../employees/employees.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PolicyDocument.name, schema: PolicyDocumentSchema },
      { name: PolicyAcknowledgement.name, schema: PolicyAcknowledgementSchema },
    ]),
    EmployeesModule,
  ],
  providers: [PolicyService],
  controllers: [PolicyController],
  exports: [PolicyService],
})
export class PolicyModule {}

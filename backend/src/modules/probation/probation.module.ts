import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProbationPolicy, ProbationPolicySchema, ProbationRecord, ProbationRecordSchema } from './probation.schema';
import { ProbationService } from './probation.service';
import { ProbationController } from './probation.controller';
import { EmployeesModule } from '../employees/employees.module';
import { DocumentsModule } from '../documents/documents.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ProbationPolicy.name, schema: ProbationPolicySchema },
      { name: ProbationRecord.name, schema: ProbationRecordSchema },
    ]),
    EmployeesModule,
    DocumentsModule,
  ],
  providers: [ProbationService],
  controllers: [ProbationController],
  exports: [ProbationService],
})
export class ProbationModule {}

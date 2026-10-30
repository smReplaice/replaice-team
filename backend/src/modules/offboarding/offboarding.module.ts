import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  OffboardingCase,
  OffboardingCaseSchema,
  Resignation,
  ResignationSchema,
} from './offboarding.schema';
import { OffboardingService } from './offboarding.service';
import { OffboardingController } from './offboarding.controller';
import { EmployeesModule } from '../employees/employees.module';
import { DocumentsModule } from '../documents/documents.module';
import { UsersModule } from '../users/users.module';
import { AssetModule } from '../assets/asset.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Resignation.name, schema: ResignationSchema },
      { name: OffboardingCase.name, schema: OffboardingCaseSchema },
    ]),
    EmployeesModule,
    DocumentsModule,
    UsersModule,
    AssetModule,
  ],
  providers: [OffboardingService],
  controllers: [OffboardingController],
  exports: [OffboardingService],
})
export class OffboardingModule {}

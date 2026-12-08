import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  DocumentTemplate,
  DocumentTemplateSchema,
  GeneratedDocument,
  GeneratedDocumentSchema,
} from './document.schema';
import { Employee, EmployeeSchema } from '../employees/employee.schema';
import { NotificationModule } from '../notification/notification.module';
import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DocumentTemplate.name, schema: DocumentTemplateSchema },
      { name: GeneratedDocument.name, schema: GeneratedDocumentSchema },
      { name: Employee.name, schema: EmployeeSchema },
    ]),
    NotificationModule,
  ],
  providers: [DocumentsService],
  controllers: [DocumentsController],
  exports: [DocumentsService],
})
export class DocumentsModule {}

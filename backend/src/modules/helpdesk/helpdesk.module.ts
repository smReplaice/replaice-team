import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { HelpdeskTicket, HelpdeskTicketSchema } from './helpdesk.schema';
import { HelpdeskService } from './helpdesk.service';
import { HelpdeskController } from './helpdesk.controller';
import { EmployeesModule } from '../employees/employees.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: HelpdeskTicket.name, schema: HelpdeskTicketSchema }]),
    EmployeesModule,
    UsersModule,
  ],
  providers: [HelpdeskService],
  controllers: [HelpdeskController],
  exports: [HelpdeskService],
})
export class HelpdeskModule {}

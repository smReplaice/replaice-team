import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Announcement,
  AnnouncementSchema,
  AnnouncementRead,
  AnnouncementReadSchema,
} from './announcement.schema';
import { AnnouncementService } from './announcement.service';
import { AnnouncementController } from './announcement.controller';
import { EmployeesModule } from '../employees/employees.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Announcement.name, schema: AnnouncementSchema },
      { name: AnnouncementRead.name, schema: AnnouncementReadSchema },
    ]),
    EmployeesModule,
  ],
  providers: [AnnouncementService],
  controllers: [AnnouncementController],
  exports: [AnnouncementService],
})
export class AnnouncementModule {}

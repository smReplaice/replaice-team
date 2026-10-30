import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { HolidayCalendar, HolidayCalendarSchema } from './holiday.schema';
import { HolidaysService } from './holidays.service';
import { HolidaysController } from './holidays.controller';

@Module({
  imports: [MongooseModule.forFeature([{ name: HolidayCalendar.name, schema: HolidayCalendarSchema }])],
  providers: [HolidaysService],
  controllers: [HolidaysController],
  exports: [HolidaysService],
})
export class HolidaysModule {}

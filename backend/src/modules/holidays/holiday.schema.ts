import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export interface HolidayItem {
  date: string; // YYYY-MM-DD
  name: string;
  optional?: boolean;
}

@Schema({ collection: 'holiday_calendars', timestamps: true })
export class HolidayCalendar {
  @Prop({ required: true, unique: true }) year: number;
  @Prop({ type: [{ date: String, name: String, optional: Boolean }], default: [] })
  holidays: HolidayItem[];
}
export type HolidayCalendarDocument = HydratedDocument<HolidayCalendar>;
export const HolidayCalendarSchema = SchemaFactory.createForClass(HolidayCalendar);

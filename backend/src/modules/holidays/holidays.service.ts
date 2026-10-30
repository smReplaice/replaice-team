import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { HolidayCalendar, HolidayCalendarDocument } from './holiday.schema';

@Injectable()
export class HolidaysService {
  constructor(@InjectModel(HolidayCalendar.name) private model: Model<HolidayCalendarDocument>) {}

  async list(year?: number): Promise<any[]> {
    const y = year || new Date().getUTCFullYear();
    const cal = await this.model.findOne({ year: y });
    return (cal?.holidays || []).sort((a, b) => a.date.localeCompare(b.date));
  }

  async listYears() {
    const cals = await this.model.find().select('year').lean();
    return cals.map((c) => c.year);
  }

  async isHoliday(dateKey: string): Promise<{ name: string; optional: boolean } | null> {
    const year = Number(dateKey.slice(0, 4));
    const cal = await this.model.findOne({ year });
    const hit = cal?.holidays.find((h) => h.date === dateKey);
    return hit ? { name: hit.name, optional: !!hit.optional } : null;
  }

  async holidayMap(year: number): Promise<Map<string, string>> {
    const cal = await this.model.findOne({ year });
    return new Map((cal?.holidays || []).filter((h) => !h.optional).map((h) => [h.date, h.name]));
  }

  async upsert(year: number, holidays: { date: string; name: string; optional?: boolean }[]) {
    const sorted = holidays.sort((a, b) => a.date.localeCompare(b.date));
    const cal = await this.model.findOneAndUpdate(
      { year },
      { $set: { holidays: sorted } },
      { new: true, upsert: true },
    );
    if (!cal) throw new NotFoundException('Calendar upsert failed');
    return cal;
  }
}

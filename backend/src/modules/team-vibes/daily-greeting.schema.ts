import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'daily_greetings', timestamps: true })
export class DailyGreeting {
  @Prop({ required: true }) employeeId: string;
  @Prop({ required: true }) localDate: string; // YYYY-MM-DD in employee tz
  @Prop({ default: 'Asia/Kolkata' }) timezone: string;
  @Prop() headline?: string;
  @Prop() message?: string;
  @Prop() occasion?: string; // BIRTHDAY | ANNIVERSARY | FIRST_MONTH | FIRST_WEEK | RECOGNITION | GOAL_COMPLETED | WELCOME_BACK | HOLIDAY | FRIDAY | MONDAY | REGULAR
  @Prop() tone?: string;
  @Prop() emoji?: string;
  @Prop() model?: string;
  @Prop({ default: 1 }) contextVersion: number;
  @Prop({ default: 'PENDING', enum: ['PENDING', 'GENERATING', 'READY', 'FAILED'] }) generationStatus: string;
}
export type DailyGreetingDocument = HydratedDocument<DailyGreeting>;
export const DailyGreetingSchema = SchemaFactory.createForClass(DailyGreeting);
// one greeting per employee per local day — atomic upsert target
DailyGreetingSchema.index({ employeeId: 1, localDate: 1 }, { unique: true });

@Schema({ collection: 'employee_celebration_preferences', timestamps: true })
export class EmployeeCelebrationPreferences {
  @Prop({ required: true, unique: true }) employeeId: string;
  @Prop({ default: true }) showBirthdayGreeting: boolean;
  @Prop({ default: true }) shareBirthdayWithTeam: boolean;
  @Prop({ default: true }) showWorkAnniversary: boolean;
  @Prop({ default: true }) shareWorkAnniversaryWithTeam: boolean;
  @Prop({ default: true }) enableReturnFromLeaveGreeting: boolean;
  /** Sick-leave-specific greetings require explicit opt-in; reason never exposed. */
  @Prop({ default: false }) enableSickLeaveReturnGreeting: boolean;
  @Prop({ default: 'COMPANY_WIDE', enum: ['COMPANY_WIDE', 'MANAGER_ONLY', 'PRIVATE'] }) recognitionVisibilityPreference: string;
  /** New-joiner welcome post consent — default OFF until explicitly granted. */
  @Prop({ default: false }) shareWelcomePost: boolean;
}
export type EmployeeCelebrationPreferencesDocument = HydratedDocument<EmployeeCelebrationPreferences>;
export const EmployeeCelebrationPreferencesSchema = SchemaFactory.createForClass(EmployeeCelebrationPreferences);

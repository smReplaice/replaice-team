import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** Configurable leave policy — sandwich rules, tenure tiers, EL restrictions. */
@Schema({ collection: 'leave_policy_configs', timestamps: true })
export class LeavePolicyConfig {
  @Prop({ default: true }) sandwichEnabled: boolean;
  @Prop() sandwichEffectiveDate?: string;
  /** Leave type codes subject to sandwich deduction. */
  @Prop({ type: [String], default: ['PL'] }) sandwichApplicableTypes: string[];
  /** Leave type codes exempt from sandwich deduction. */
  @Prop({ type: [String], default: ['SL', 'CL'] }) sandwichExemptTypes: string[];
  @Prop({ default: false }) sandwichAllowMixedElLwp: boolean;
  /** Weekly-off day numbers (0=Sun, 6=Sat). */
  @Prop({ type: [Number], default: [0, 6] }) weeklyOffDays: number[];

  /** EL accrual during probation. */
  @Prop({ default: 1.25 }) probationElAccrualPerMonth: number;
  @Prop({ default: false }) probationElAvailable: boolean;
  /** EL accrual after confirmation. */
  @Prop({ default: 1.5 }) confirmedElAccrualPerMonth: number;

  /** Tier 2: confirmed < 12 months. */
  @Prop({ default: 5 }) tier2MaxElDaysPerApplication: number;
  @Prop({ default: 14 }) tier2MinNoticeDays: number;

  /** Tier 3: 12+ months. */
  @Prop({ default: 7 }) tier3MinNoticeDays: number;
  @Prop({ default: 30 }) tier3MaxConsecutiveElDays: number;

  /** Insufficient balance behavior: REJECT | CONVERT_LWP | ALLOW_NEGATIVE. */
  @Prop({ default: 'REJECT', enum: ['REJECT', 'CONVERT_LWP', 'ALLOW_NEGATIVE'] }) insufficientBalanceBehavior: string;
  /** HR override requires mandatory justification. */
  @Prop({ default: true }) hrOverrideRequiresReason: boolean;
  @Prop({ default: 12 }) tenureTier2Months: number;

  @Prop({ default: 1 }) version: number;
}
export type LeavePolicyConfigDocument = HydratedDocument<LeavePolicyConfig>;
export const LeavePolicyConfigSchema = SchemaFactory.createForClass(LeavePolicyConfig);

/** Record of sandwich days deducted per leave request. */
@Schema({ collection: 'sandwich_leave_records', timestamps: true })
export class SandwichLeaveRecord {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) leaveRequestId: string;
  /** The original working day leave dates that triggered the sandwich. */
  @Prop({ type: [String] }) triggerDates: string[];
  /** The intervening non-working dates counted as leave. */
  @Prop({ type: [String] }) sandwichDates: string[];
  @Prop({ required: true }) totalDeductionDays: number;
  @Prop({ default: 'ACTIVE', enum: ['ACTIVE', 'REVERSED'] }) status: string;
  @Prop({ type: Object }) reversal?: { reason: string; at: Date; byUserId: string };
}
export type SandwichLeaveRecordDocument = HydratedDocument<SandwichLeaveRecord>;
export const SandwichLeaveRecordSchema = SchemaFactory.createForClass(SandwichLeaveRecord);

/** Read-only view of the offboarding module's resignation state (leave restrictions). */
@Schema({ collection: 'resignations' })
export class ResignationRef {
  @Prop({ index: true }) employeeId: string;
  @Prop() status?: string;
  @Prop() lastWorkingDay?: string;
}
export type ResignationRefDocument = HydratedDocument<ResignationRef>;
export const ResignationRefSchema = SchemaFactory.createForClass(ResignationRef);

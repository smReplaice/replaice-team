import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** Probation & Confirmation Management */

@Schema({ collection: 'probation_policies', timestamps: true })
export class ProbationPolicy {
  @Prop({ required: true }) name: string; // "Standard 6-month"
  @Prop({ required: true }) durationMonths: number;
  @Prop({ type: [{ dayOffset: Number, name: String, reviewers: [String] }], default: [] })
  checkpoints: { dayOffset: number; name: string; reviewers: string[] }[]; // e.g. { dayOffset: 30, name: 'Mid-Probation', reviewers: ['MANAGER'] }
  @Prop({ type: [String] }) applicableDepartments?: string[]; // empty = all
  @Prop({ type: [String] }) applicableEmploymentTypes?: string[];
  @Prop({ default: true }) active: boolean;
}
export type ProbationPolicyDocument = HydratedDocument<ProbationPolicy>;
export const ProbationPolicySchema = SchemaFactory.createForClass(ProbationPolicy);

@Schema({ collection: 'probation_records', timestamps: true })
export class ProbationRecord {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) policyId: string;
  @Prop() policyName?: string;
  @Prop({ required: true }) startDate: string;
  @Prop({ required: true }) endDate: string;
  @Prop({ default: 'ON_PROBATION', enum: ['ON_PROBATION', 'CONFIRMED', 'EXTENDED', 'SEPARATION_INITIATED'] }) status: string;
  @Prop() confirmedAt?: Date;
  @Prop() extendedToDate?: string;
  @Prop() extensionReason?: string;
  @Prop({ type: [{ type: Object }], default: [] })
  checkpointRecords: any[];
  @Prop() overrideReason?: string; // if employee-specific override from default policy
  @Prop({ type: Object }) finalDecision?: {
    decision: string; // CONFIRM | EXTEND | ADDITIONAL_REVIEW | SEPARATION
    decidedById?: string; decidedAt?: Date; reason?: string;
    extensionMonths?: number; newEndDate?: string;
  };
}
export type ProbationRecordDocument = HydratedDocument<ProbationRecord>;
export const ProbationRecordSchema = SchemaFactory.createForClass(ProbationRecord);
ProbationRecordSchema.index({ employeeId: 1 }, { unique: true });
ProbationRecordSchema.index({ endDate: 1, status: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'policy_documents', timestamps: true })
export class PolicyDocument {
  @Prop({ required: true }) title: string;
  @Prop({
    required: true,
    enum: [
      'EMPLOYEE_HANDBOOK',
      'LEAVE_POLICY',
      'WFH_POLICY',
      'ATTENDANCE_POLICY',
      'REIMBURSEMENT_POLICY',
      'CODE_OF_CONDUCT',
      'INFORMATION_SECURITY',
      'DATA_PRIVACY',
      'TRAVEL_POLICY',
      'OTHER',
    ],
  })
  category: string;
  @Prop({ required: true, default: 1 }) version: number;
  @Prop({ required: true }) effectiveDate: string;
  @Prop({ required: true }) storageKey: string;
  @Prop() summary?: string;
  @Prop({ default: true }) requiresAcknowledgement: boolean;
  @Prop({ type: [String], default: [] }) targetRoles: string[]; // empty = all
  @Prop({ default: 'PUBLISHED', enum: ['PUBLISHED', 'ARCHIVED'] }) status: string;
}
export type PolicyDocumentDocument = HydratedDocument<PolicyDocument>;
export const PolicyDocumentSchema = SchemaFactory.createForClass(PolicyDocument);

@Schema({ collection: 'policy_acknowledgements', timestamps: true })
export class PolicyAcknowledgement {
  @Prop({ required: true }) policyId: string;
  @Prop({ required: true }) version: number;
  @Prop({ required: true }) employeeId: string;
  @Prop() acknowledgedAt?: Date;
}
export type PolicyAcknowledgementDocument = HydratedDocument<PolicyAcknowledgement>;
export const PolicyAcknowledgementSchema = SchemaFactory.createForClass(PolicyAcknowledgement);
PolicyAcknowledgementSchema.index({ policyId: 1, employeeId: 1 }, { unique: true });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'wfh_policies', timestamps: true })
export class WfhPolicy {
  @Prop({ default: 15 }) annualDays: number;
  @Prop({ default: 3 }) maxConsecutiveWorkingDays: number;
  @Prop({ default: true }) managerApprovalRequired: boolean;
  @Prop({ default: true }) prorateByJoiningMonth: boolean;
  @Prop({ default: true }) noOverlapWithLeave: boolean;
  @Prop({ default: 2026 }) effectiveYear: number;
}
export type WfhPolicyDocument = HydratedDocument<WfhPolicy>;
export const WfhPolicySchema = SchemaFactory.createForClass(WfhPolicy);

@Schema({ collection: 'wfh_requests', timestamps: true })
export class WfhRequest {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) startDate: string; // YYYY-MM-DD
  @Prop({ required: true }) endDate: string;
  @Prop({ required: true }) reason: string;
  @Prop({ required: true }) days: number; // working days count
  @Prop({ default: 'PENDING', enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'WITHDRAWN'] })
  status: string;
  @Prop({ type: [{ byUserId: String, byEmployeeId: String, decision: String, comment: String, at: Date }], default: [] })
  approvals: {
    byUserId?: string;
    byEmployeeId?: string;
    decision?: string;
    comment?: string;
    at?: Date;
  }[];
  @Prop() rejectionReason?: string;
}
export type WfhRequestDocument = HydratedDocument<WfhRequest>;
export const WfhRequestSchema = SchemaFactory.createForClass(WfhRequest);
WfhRequestSchema.index({ employeeId: 1, status: 1 });

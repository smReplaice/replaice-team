import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/**
 * Payslip documents — one ACTIVE published payslip per employee per salary
 * month; every replacement keeps prior versions (SUPERSEDED) with reasons.
 * PDFs live in private S3 storage and are only reachable via short-lived
 * signed URLs issued after authorization.
 */
@Schema({ collection: 'payslips', timestamps: true })
export class Payslip {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop() employeeCode?: string;
  @Prop({ required: true }) year: number;
  @Prop({ required: true }) month: number; // 1-12
  @Prop({ required: true }) periodKey: string; // YYYY-MM — convenience for period queries
  @Prop({ required: true }) fileName: string;
  @Prop({ required: true }) storageKey: string;
  @Prop() fileSize?: number;
  @Prop({ default: 1 }) version: number;
  @Prop({ default: 'DRAFT', enum: ['DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'SUPERSEDED'] }) status: string;
  @Prop({ type: [String], default: [] }) scanFlags: string[]; // validation notes
  @Prop() justification?: string; // mandatory on replace/unpublish
  @Prop() replacesPayslipId?: string;
  @Prop() uploadedByUserId?: string;
  @Prop() uploadedByName?: string;
  @Prop() publishedAt?: Date;
  @Prop() publishedByUserId?: string;
  @Prop() publishedByName?: string;
  @Prop({ type: Object }) unpublished?: { reason: string; at: Date; byUserId: string };
}
export type PayslipDocument = HydratedDocument<Payslip>;
export const PayslipSchema = SchemaFactory.createForClass(Payslip);
PayslipSchema.index({ employeeId: 1, year: 1, month: 1, status: 1 });
PayslipSchema.index({ employeeId: 1, year: 1, month: 1, version: -1 });
/** one record per employee + payroll period + document version — concurrent duplicate uploads collide here */
PayslipSchema.index({ employeeId: 1, year: 1, month: 1, version: 1 }, { unique: true });
PayslipSchema.index({ periodKey: 1, status: 1 });

/** Explicit payslip-management authorization — SUPER_ADMINs manage this list;
 *  role alone (HR_ADMIN / LEADERSHIP) does NOT grant payslip access. */
@Schema({ collection: 'payslip_access_grants', timestamps: true })
export class PayslipAccessGrant {
  @Prop({ type: [String], default: [] }) authorizedEmployeeIds: string[];
  @Prop() updatedByUserId?: string;
  @Prop() updatedByName?: string;
}
export type PayslipAccessGrantDocument = HydratedDocument<PayslipAccessGrant>;
export const PayslipAccessGrantSchema = SchemaFactory.createForClass(PayslipAccessGrant);

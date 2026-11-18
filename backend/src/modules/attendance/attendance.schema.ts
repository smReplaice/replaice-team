import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ collection: 'attendance_policies', timestamps: true })
export class AttendancePolicy {
  @Prop({ default: '09:30' }) shiftStart: string; // HH:mm local
  @Prop({ default: 30 }) graceMinutes: number; // late within grace → LATE_GRACE
  @Prop({ default: 60 }) halfDayAfterMinutes: number; // later than this → HALF_DAY
  @Prop({ default: 480 }) minHoursFullDay: number; // minutes; below → half day
  @Prop({ type: [Number], default: [1, 2, 3, 4, 5] }) workweek: number[]; // 0=Sun
  @Prop({ default: true }) wfhRequiresApproval: boolean;
  @Prop({ default: true }) autoHalfDayBelowMinHours: boolean;
  @Prop({ default: false }) autoDeductLeaveOnHalfDay: boolean;
  @Prop({ type: Object, default: {} }) meta: Record<string, any>;
}
export type AttendancePolicyDocument = HydratedDocument<AttendancePolicy>;
export const AttendancePolicySchema = SchemaFactory.createForClass(AttendancePolicy);

export type AttendanceStatus =
  | 'ON_TIME'
  | 'LATE_GRACE'
  | 'HALF_DAY'
  | 'REGULARIZED'
  | 'MISSING_CHECKOUT';

export interface SessionOriginal {
  checkInAt?: Date;
  checkOutAt?: Date;
  status?: string;
  workMode?: string;
}

@Schema({ collection: 'attendance_sessions', timestamps: true })
export class AttendanceSession {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) date: string; // YYYY-MM-DD (Asia/Kolkata)
  @Prop({ required: true }) workMode: 'OFFICE' | 'WFH' | 'FIELD';
  @Prop() locationId?: string;
  @Prop({ required: true }) checkInAt: Date;
  @Prop() checkOutAt?: Date;
  @Prop() checkInIp?: string;
  @Prop() checkoutIp?: string;
  @Prop() lateMinutes: number;
  @Prop({ default: 'ON_TIME' }) status: AttendanceStatus;
  @Prop() minutesWorked?: number;
  @Prop({ default: 'SELF' }) source: 'SELF' | 'HR_OVERRIDE';
  @Prop({ default: false }) regularized: boolean;
  @Prop({ type: Object }) original?: SessionOriginal;
  @Prop() note?: string;
  /** GPS geofencing validation evidence (office check-in). */
  @Prop({ type: Object }) gpsEvidence?: {
    officeId?: string;
    distanceMeters?: number;
    reportedAccuracy?: number;
    withinGeofence?: boolean;
    accuracyAdequate?: boolean;
    reason?: string;
    mode?: string;
  };
}
export type AttendanceSessionDocument = HydratedDocument<AttendanceSession>;
export const AttendanceSessionSchema = SchemaFactory.createForClass(AttendanceSession);
AttendanceSessionSchema.index({ employeeId: 1, date: 1 }, { unique: true });

@Schema({ collection: 'attendance_regularizations', timestamps: true })
export class AttendanceRegularization {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) sessionId: string;
  @Prop({ required: true }) date: string;
  @Prop({
    required: true,
    enum: [
      'LATE_CORRECTION',
      'MISSING_CHECK_IN',
      'MISSING_CHECK_OUT',
      'WRONG_HALF_DAY',
      'WRONG_LOCATION',
      'TECHNICAL',
    ],
  })
  type: string;
  @Prop({ required: true }) reason: string;
  @Prop({ default: 'PENDING' }) status: 'PENDING' | 'APPROVED' | 'REJECTED';
  @Prop({ type: Object }) corrections: {
    checkInAt?: Date;
    checkOutAt?: Date;
    workMode?: string;
    status?: string;
  };
  @Prop() decidedBy?: string;
  @Prop() decidedAt?: Date;
  @Prop() comment?: string;
  @Prop({ type: [{ byId: String, body: String, at: Date }], default: [] })
  comments: { byId?: string; body?: string; at?: Date }[];
}
export type AttendanceRegularizationDocument = HydratedDocument<AttendanceRegularization>;
export const AttendanceRegularizationSchema = SchemaFactory.createForClass(AttendanceRegularization);
AttendanceRegularizationSchema.index({ employeeId: 1, status: 1 });

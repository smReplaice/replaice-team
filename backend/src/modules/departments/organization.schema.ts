import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'departments', timestamps: true })
export class Department {
  @Prop({ required: true, unique: true }) code: string; // ENG, PROD, QA, DES, HR, OPS, FIN
  @Prop({ required: true }) name: string;
  @Prop() description?: string;
  @Prop() headEmployeeId?: string;
}
export type DepartmentDocument = HydratedDocument<Department>;
export const DepartmentSchema = SchemaFactory.createForClass(Department);

@Schema({ collection: 'office_locations', timestamps: true })
export class OfficeLocation {
  @Prop({ required: true, unique: true }) code: string;
  @Prop({ required: true }) name: string;
  @Prop() city?: string;
  @Prop() timezone?: string;
  @Prop({ default: true }) active: boolean;
  /** Approved public IP / CIDR ranges (legacy, kept for reference). */
  @Prop({ type: [String], default: [] }) ipRanges: string[];

  /** GPS Geofencing */
  @Prop() latitude?: number;
  @Prop() longitude?: number;
  @Prop({ default: 150 }) allowedRadiusMeters: number;
  /** Deprecated single threshold — superseded by preferred/max pair (kept for older deployments). */
  @Prop({ default: 75 }) accuracyThresholdMeters: number;
  /** Fixes at least this accurate are trusted at face value inside the standard radius. */
  @Prop({ default: 100 }) preferredAccuracyMeters: number;
  /** Fixes reported with accuracy above this are rejected outright (POOR_GPS_ACCURACY). */
  @Prop({ default: 250 }) maxAccuracyMeters: number;
  @Prop({ default: false }) geofenceEnabled: boolean;
  @Prop({ default: false }) monitoringMode: boolean; // log but don't block
}
export type OfficeLocationDocument = HydratedDocument<OfficeLocation>;
export const OfficeLocationSchema = SchemaFactory.createForClass(OfficeLocation);

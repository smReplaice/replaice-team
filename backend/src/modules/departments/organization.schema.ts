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
  /** Approved public IP / CIDR ranges for office attendance check-in. */
  @Prop({ type: [String], default: [] }) ipRanges: string[];
}
export type OfficeLocationDocument = HydratedDocument<OfficeLocation>;
export const OfficeLocationSchema = SchemaFactory.createForClass(OfficeLocation);

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongoSchema } from 'mongoose';

export interface Address {
  line1?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
}

export interface EmergencyContact {
  name?: string;
  relation?: string;
  phone?: string;
}

export interface WorkLocationInfo {
  name?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  country?: string;
  postalCode?: string;
}

export interface ConfidentialInfo {
  annualCtc?: number;
  bankName?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  panNumber?: string;
  uanNumber?: string;
  fatherName?: string;
  differentlyAbled?: string;
}

export interface ProfileChangeRequest {
  _id?: Types.ObjectId;
  fields: Record<string, any>;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requestedAt: Date;
  decidedAt?: Date;
  decidedBy?: string;
  comment?: string;
}

/** Subdocument schema so entries get their own _id (enables .id() lookups). */
const ProfileChangeRequestSchema = new MongoSchema(
  {
    fields: { type: MongoSchema.Types.Mixed, required: true },
    reason: { type: String, required: true },
    status: { type: String, default: 'PENDING' },
    requestedAt: { type: Date, default: Date.now },
    decidedAt: { type: Date },
    decidedBy: { type: String },
    comment: { type: String },
  },
  { _id: true },
);

@Schema({ collection: 'employees', timestamps: true })
export class Employee {
  @Prop({ required: true, unique: true })
  employeeCode: string; // EMP-0001

  @Prop() userId?: string;

  // Personal
  @Prop({ required: true }) fullName: string;
  @Prop() preferredName?: string;
  @Prop({ lowercase: true }) personalEmail?: string;
  @Prop() mobile?: string;
  @Prop() dob?: Date;
  @Prop({ type: Object }) address?: Address;
  @Prop({ type: Object }) emergencyContact?: EmergencyContact;
  @Prop() photoKey?: string;
  @Prop() gender?: string;
  @Prop({ type: Object }) workLocation?: WorkLocationInfo;

  // Employment
  @Prop({ lowercase: true, unique: true, sparse: true }) officialEmail?: string;
  @Prop() departmentId?: string;
  @Prop() designation?: string;
  @Prop({ default: 'FULL_TIME' })
  employmentType: 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
  @Prop({ required: true }) joiningDate: Date;
  @Prop({ default: 6 }) probationMonths: number;
  @Prop() probationEndDate?: Date;
  @Prop() confirmationDate?: Date;
  @Prop() managerId?: string;
  @Prop() secondaryManagerId?: string;
  @Prop() locationId?: string;
  @Prop({ default: 'PROBATION' })
  status: 'PROBATION' | 'CONFIRMED' | 'NOTICE_PERIOD' | 'EXITED';
  /** Org-chart leadership classification (DIRECTOR, …) — display-level only. */
  @Prop() leadershipLevel?: string;

  // Confidential — stripped for unauthorized roles by EmployeesService.serialize()
  @Prop({ type: Object, default: {} }) confidential: ConfidentialInfo;

  @Prop() lastWorkingDate?: Date;

  @Prop({ type: [ProfileChangeRequestSchema], default: [] })
  profileChangeRequests: ProfileChangeRequest[];

  @Prop({ default: false }) archived: boolean;

  @Prop({ type: Date }) exitedAt?: Date;
  @Prop() exitDate?: string; // actual last working day
  @Prop() exitType?: 'RESIGNATION' | 'TERMINATION' | 'RETIREMENT' | 'ABSCONDED' | 'CONTRACT_END';
  @Prop() exitReason?: string;
  @Prop() clearanceStatus?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
}
export type EmployeeDocument = HydratedDocument<Employee>;
export const EmployeeSchema = SchemaFactory.createForClass(Employee);

EmployeeSchema.index({ departmentId: 1 });
EmployeeSchema.index({ managerId: 1 });
EmployeeSchema.index({ status: 1 });

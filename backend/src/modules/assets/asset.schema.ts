import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** IT Asset Management — laptops, monitors, licenses, peripherals */

@Schema({ collection: 'assets', timestamps: true })
export class Asset {
  @Prop({ required: true, unique: true }) assetTag: string; // AST-0001
  @Prop({ required: true, enum: ['LAPTOP', 'MONITOR', 'SOFTWARE_LICENSE', 'PHONE', 'TABLET', 'PERIPHERAL', 'FURNITURE', 'OTHER'] }) type: string;
  @Prop({ required: true }) name: string; // "MacBook Pro 14 M3"
  @Prop() model?: string;
  @Prop() serialNumber?: string;
  @Prop() manufacturer?: string;
  @Prop({ type: Object }) specifications?: Record<string, any>;
  @Prop() purchaseDate?: string;
  @Prop() warrantyExpiry?: string;
  @Prop() purchaseCost?: number;
  @Prop() currency?: string;
  @Prop() vendor?: string;
  @Prop() licenseKey?: string; // for SOFTWARE_LICENSE
  @Prop() licenseExpiry?: string;
  @Prop() licenseSeats?: number;
  @Prop({ default: 'IN_STOCK', enum: ['IN_STOCK', 'ASSIGNED', 'RETURNED', 'RETIRED', 'REPAIR', 'LOST'] }) status: string;
  @Prop() assignedToEmployeeId?: string;
  @Prop() assignedAt?: Date;
  @Prop() returnedAt?: Date;
  @Prop() returnCondition?: string;
  @Prop() notes?: string;
}
export type AssetDocument = HydratedDocument<Asset>;
export const AssetSchema = SchemaFactory.createForClass(Asset);
AssetSchema.index({ status: 1, type: 1 });
AssetSchema.index({ assignedToEmployeeId: 1 });

@Schema({ collection: 'asset_handovers', timestamps: true })
export class AssetHandover {
  @Prop({ required: true, index: true }) assetId: string;
  @Prop({ required: true }) employeeId: string;
  @Prop({ required: true, enum: ['ASSIGN', 'RETURN', 'RE_ASSIGN', 'RETIRE'] }) action: string;
  @Prop({ required: true }) performedByUserId: string;
  @Prop() condition?: string;
  @Prop() notes?: string;
  @Prop() acknowledgedByEmployeeId?: string;
  @Prop() acknowledgedAt?: Date;
  @Prop() signatureName?: string; // employee types their name as digital acknowledgment
}
export type AssetHandoverDocument = HydratedDocument<AssetHandover>;
export const AssetHandoverSchema = SchemaFactory.createForClass(AssetHandover);
AssetHandoverSchema.index({ employeeId: 1, createdAt: -1 });

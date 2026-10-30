import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true, select: false })
  passwordHash: string;

  @Prop({ required: true })
  name: string;

  @Prop({ type: [String], default: ['EMPLOYEE'] })
  roles: string[];

  /** ObjectId string of the linked Employee record, once activated. */
  @Prop() employeeId?: string;

  @Prop({ default: 'INVITED' })
  status: 'INVITED' | 'ACTIVE' | 'DISABLED';

  @Prop({ select: false }) activationToken?: string;
  @Prop({ select: false }) resetTokenExpiresAt?: Date;
  @Prop({ select: false }) refreshTokenHash?: string;

  @Prop({ type: Object, default: {} })
  preferences: Record<string, any>;
}
export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.index({ employeeId: 1 });

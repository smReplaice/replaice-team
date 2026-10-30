import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { User, UserDocument } from './user.schema';

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function randomToken(): string {
  return randomBytes(24).toString('hex');
}

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private model: Model<UserDocument>) {}

  async findByEmail(email: string): Promise<UserDocument | null> {
    return this.model.findOne({ email: email.toLowerCase().trim() }).select('+passwordHash');
  }

  async findById(id: string): Promise<UserDocument | null> {
    return this.model.findById(id).select('+activationToken');
  }

  async findByIdWithHash(id: string): Promise<UserDocument | null> {
    return this.model.findById(id).select('+refreshTokenHash');
  }

  async findByActivationToken(token: string): Promise<UserDocument | null> {
    return this.model.findOne({ activationToken: token });
  }

  async create(data: Partial<User> & { password?: string }): Promise<UserDocument> {
    const { password, ...rest } = data;
    const user = new this.model({
      ...rest,
      email: (rest.email || '').toLowerCase().trim(),
      passwordHash: password ? await bcrypt.hash(password, 10) : undefined,
    });
    return user.save();
  }

  async setPassword(userId: string, password: string): Promise<void> {
    this.model
      .updateOne({ _id: userId }, { passwordHash: await bcrypt.hash(password, 10) })
      .exec()
      .catch(() => undefined);
  }

  async update(userId: string, patch: Record<string, any>): Promise<UserDocument> {
    const user = await this.model.findByIdAndUpdate(userId, { $set: patch }, { new: true });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async comparePassword(user: UserDocument, password: string): Promise<boolean> {
    return bcrypt.compare(password, user.passwordHash);
  }

  /** userId+email pairs for role queues (HR/Finance notification fan-out). */
  async findEmailsByRoles(roles: string[]): Promise<{ userId: string; email: string }[]> {
    const rows = await this.model.find({ roles: { $in: roles }, status: { $ne: 'DISABLED' } }).select('_id email');
    return rows.map((r) => ({ userId: String(r._id), email: r.email }));
  }

  /** User ids holding any of the given roles — used for role-queue notifications. */
  async findIdsByRoles(roles: string[]): Promise<string[]> {
    const rows = await this.model.find({ roles: { $in: roles }, status: { $ne: 'DISABLED' } }).select('_id');
    return rows.map((r) => String(r._id));
  }
}

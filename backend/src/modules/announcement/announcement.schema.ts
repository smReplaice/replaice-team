import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ collection: 'announcements', timestamps: true })
export class Announcement {
  @Prop({ required: true }) title: string;
  @Prop({ required: true }) body: string;
  @Prop({ default: 'NORMAL', enum: ['LOW', 'NORMAL', 'HIGH'] }) priority: string;
  @Prop({ type: [String], default: [] }) targetRoles: string[]; // empty = all
  @Prop() publishAt?: Date;
  @Prop() expiresAt?: Date;
  @Prop({ default: false }) requireReadReceipt: boolean;
  @Prop({ type: [{ storageKey: String, fileName: String }], default: [] })
  attachments: { storageKey?: string; fileName?: string }[];
  @Prop() createdBy?: string;
  @Prop({ type: Object }) emailedAt?: Date;
}
export type AnnouncementDocument = HydratedDocument<Announcement>;
export const AnnouncementSchema = SchemaFactory.createForClass(Announcement);

@Schema({ collection: 'announcement_reads', timestamps: true })
export class AnnouncementRead {
  @Prop({ required: true }) announcementId: string;
  @Prop({ required: true }) userId: string;
  @Prop() readAt?: Date;
}
export type AnnouncementReadDocument = HydratedDocument<AnnouncementRead>;
export const AnnouncementReadSchema = SchemaFactory.createForClass(AnnouncementRead);
AnnouncementReadSchema.index({ announcementId: 1, userId: 1 }, { unique: true });

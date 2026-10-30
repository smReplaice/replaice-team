import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Announcement,
  AnnouncementDocument,
  AnnouncementRead,
  AnnouncementReadDocument,
} from './announcement.schema';
import { AuthUser } from '../../common/constants';
import { NotificationService } from '../notification/notification.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { EmployeesService } from '../employees/employees.service';

@Injectable()
export class AnnouncementService {
  constructor(
    @InjectModel(Announcement.name) private model: Model<AnnouncementDocument>,
    @InjectModel(AnnouncementRead.name) private reads: Model<AnnouncementReadDocument>,
    private notify: NotificationService,
    private employees: EmployeesService,
    private queue: EmailQueueService,
  ) {}

  /** Active announcements for this user, with read state. */
  async listFor(user: AuthUser) {
    const now = new Date();
    const all = await this.model
      .find({
        $and: [
          { $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: now } }] },
          { $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }] },
        ],
      })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    const visible = all.filter(
      (a: any) => !a.targetRoles?.length || (user.roles as string[]).some((ur: string) => a.targetRoles.includes(ur)),
    );
    const reads = await this.reads.find({ userId: user.userId }).lean();
    return visible.map((a: any) => ({
      ...a,
      id: String(a._id),
      read: !!reads.find((r: any) => String(r.announcementId) === String(a._id)),
    }));
  }

  async create(user: AuthUser, dto: Partial<Announcement>) {
    const created = await this.model.create({ ...dto, createdBy: user.userId });
    // in-app notification to matching employees
    const emps = await this.employees.list({ status: { $ne: 'EXITED' } });
    const targets = emps.filter((e: any) => e.userId);
    await this.notify.pushMany(
      targets.map((t: any) => String(t.userId)),
      `📢 ${created.title}`,
      created.body.slice(0, 140),
      created.priority === 'HIGH' ? 'WARNING' : 'INFO',
      '/announcements',
    );
    // Email only for important (HIGH) announcements; in-app for everything
    if (created.priority === 'HIGH') {
      await this.queue.emit(
        'policy.important_announcement',
        String((created as any)._id),
        targets
          .filter((t: any) => t.officialEmail || t.personalEmail)
          .map((t: any) => ({
            kind: 'email' as const,
            templateKey: 'policy_update',
            to: [{ email: t.officialEmail || t.personalEmail, userId: t.userId ? String(t.userId) : undefined }],
            vars: {
              policyTitle: created.title,
              effectiveDate: new Date().toISOString().slice(0, 10),
              actionUrl: `${process.env.APP_PUBLIC_URL || 'http://localhost:5173'}/announcements`,
            },
            relatedEntityType: 'announcement',
            relatedEntityId: String((created as any)._id),
            category: 'HR_UPDATES',
          })),
      );
    }
    return created;
  }

  async markRead(user: AuthUser, announcementId: string) {
    await this.reads.updateOne(
      { announcementId, userId: user.userId },
      { $set: { readAt: new Date() } },
      { upsert: true },
    );
    return { success: true };
  }

  /** HR read receipts for announcements that require them. */
  async receipts(announcementId: string) {
    const ann = await this.model.findById(announcementId);
    if (!ann) throw new NotFoundException('Announcement not found');
    const reads = await this.reads.find({ announcementId }).lean();
    const employees = await this.employees.list({ status: { $ne: 'EXITED' } }, 'fullName');
    return employees.map((e: any) => ({
      employeeId: String(e._id),
      fullName: e.fullName,
      readAt: reads.find((r: any) => String(r.userId) === String(e.userId))?.readAt || null,
    }));
  }
}

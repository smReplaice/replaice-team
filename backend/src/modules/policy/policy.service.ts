import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  PolicyAcknowledgement,
  PolicyAcknowledgementDocument,
  PolicyDocument,
  PolicyDocumentDocument,
} from './policy.schema';
import { AuthUser } from '../../common/constants';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { NotificationService } from '../notification/notification.service';

@Injectable()
export class PolicyService {
  constructor(
    @InjectModel(PolicyDocument.name) private docs: Model<PolicyDocumentDocument>,
    @InjectModel(PolicyAcknowledgement.name) private acks: Model<PolicyAcknowledgementDocument>,
    private employees: EmployeesService,
    private queue: EmailQueueService,
    private notify: NotificationService,
  ) {}

  /** Published policies visible to this user (audience-filtered) with their ack state. */
  async listFor(user: AuthUser) {
    const policies = await this.docs.find({ status: 'PUBLISHED' }).sort({ title: 1 }).lean();
    const visible = policies.filter(
      (p: any) => !p.targetRoles?.length || (user.roles as string[]).some((ur: string) => p.targetRoles.includes(ur)),
    );
    const acks = user.employeeId
      ? await this.acks.find({ employeeId: user.employeeId }).lean()
      : [];
    return visible.map((p: any) => {
      const ack = acks.find((a: any) => String(a.policyId) === String(p._id));
      return {
        ...p,
        id: String(p._id),
        acknowledged: !!ack,
        acknowledgedVersion: ack?.version,
        acknowledgementCurrent: ack?.version === p.version,
      };
    });
  }

  async create(dto: Partial<PolicyDocument>) {
    const latest = await this.docs.findOne({ title: dto.title }).sort({ version: -1 });
    const created = await this.docs.create({ ...dto, version: (latest?.version || 0) + 1 });
    await this.notifyPolicyUpdate(String((created as any)._id), created);
    return created;
  }

  /** Policy published/updated → in-app notification to every employee until read;
   *  email via Beacon only when acknowledgement is required. */
  private async notifyPolicyUpdate(policyId: string, policy: any) {
    const employees = await this.employees.list({ status: { $ne: 'EXITED' } });
    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    await this.queue.emit('policy.updated', policyId,
      employees
        .filter((e: any) => e.userId)
        .map((e: any) => ({
          kind: 'inApp' as const,
          userId: String(e.userId),
          title: `📋 New company policy: ${policy.title}`,
          message: `Effective ${policy.effectiveDate}${policy.requiresAcknowledgement ? ' — acknowledgement required' : ''}`,
          category: 'HR_UPDATES',
          actionUrl: `/policies?focus=${policyId}`,
          relatedEntityType: 'policy',
          relatedEntityId: policyId,
        })),
    );
    if (policy.requiresAcknowledgement) {
      await this.queue.emit('policy.updated_email', policyId,
        employees
          .filter((e: any) => (e.officialEmail || e.personalEmail) && e.userId)
          .map((e: any) => ({
            kind: 'email' as const,
            templateKey: 'policy_update',
            to: [{ email: e.officialEmail || e.personalEmail, userId: String(e.userId) }],
            vars: {
              policyTitle: policy.title,
              effectiveDate: policy.effectiveDate,
              actionUrl: `${appUrl}/policies?focus=${policyId}`,
            },
            relatedEntityType: 'policy',
            relatedEntityId: policyId,
            category: 'HR_UPDATES',
          })),
      );
    }
  }

  /** New version: archives the old doc, publishes a new one (versioned, never overwritten). */
  async newVersion(id: string, patch: Partial<PolicyDocument>) {
    const doc = await this.docs.findById(id);
    if (!doc) throw new NotFoundException('Policy not found');
    doc.status = 'ARCHIVED';
    await doc.save();
    const created = await this.docs.create({
      title: patch.title || doc.title,
      category: patch.category || doc.category,
      version: doc.version + 1,
      effectiveDate: patch.effectiveDate || doc.effectiveDate,
      storageKey: patch.storageKey || doc.storageKey,
      summary: patch.summary || doc.summary,
      requiresAcknowledgement: patch.requiresAcknowledgement ?? doc.requiresAcknowledgement,
      targetRoles: patch.targetRoles || doc.targetRoles,
      status: 'PUBLISHED',
    });
    await this.notifyPolicyUpdate(String((created as any)._id), created);
    return created;
  }

  async archive(id: string) {
    const doc = await this.docs.findByIdAndUpdate(id, { status: 'ARCHIVED' }, { new: true });
    if (!doc) throw new NotFoundException('Policy not found');
    return doc;
  }

  async acknowledge(user: AuthUser, policyId: string) {
    if (!user.employeeId) throw new BadRequestException('No employee profile');
    const policy = await this.docs.findById(policyId);
    if (!policy || policy.status !== 'PUBLISHED') throw new NotFoundException('Policy not available');
    await this.acks.updateOne(
      { policyId, employeeId: user.employeeId },
      { $set: { version: policy.version, acknowledgedAt: new Date() } },
      { upsert: true },
    );
    return { success: true, version: policy.version };
  }

  /** HR: acknowledgement status per employee for a policy (or all pending). */
  async acknowledgementReport(policyId?: string) {
    const policies = policyId
      ? await this.docs.find({ _id: policyId })
      : await this.docs.find({ status: 'PUBLISHED', requiresAcknowledgement: true });
    const employees = await this.employees.list({ status: { $ne: 'EXITED' } }, 'fullName employeeCode');
    const acks = await this.acks.find({
      policyId: { $in: policies.map((p) => String(p._id)) },
    }).lean();
    return policies.map((p: any) => {
      const policyAcks = acks.filter((a: any) => String(a.policyId) === String(p._id) && a.version === p.version);
      return {
        policyId: String(p._id),
        title: p.title,
        version: p.version,
        total: employees.length,
        acknowledged: policyAcks.length,
        pending: employees.filter(
          (e: any) => !policyAcks.find((a: any) => String(a.employeeId) === String(e._id)),
        ).map((e: any) => ({ id: String(e._id), fullName: e.fullName, employeeCode: e.employeeCode })),
      };
    });
  }
}

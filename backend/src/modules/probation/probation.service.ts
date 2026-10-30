import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import {
  ProbationPolicy, ProbationPolicyDocument,
  ProbationRecord, ProbationRecordDocument,
} from './probation.schema';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuditService } from '../audit/audit.service';
import { DocumentsService } from '../documents/documents.service';
import { AuthUser } from '../../common/constants';

const isHRorDir = (u: AuthUser) => u.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));

@Injectable()
export class ProbationService {
  constructor(
    @InjectModel(ProbationPolicy.name) private policies: Model<ProbationPolicyDocument>,
    @InjectModel(ProbationRecord.name) private records: Model<ProbationRecordDocument>,
    private employees: EmployeesService,
    private queue: EmailQueueService,
    private audit: AuditService,
    private documents: DocumentsService,
  ) {}

  // ---------- policies ----------
  async createPolicy(user: AuthUser, dto: any) {
    if (!isHRorDir(user)) throw new ForbiddenException('HR/directors only');
    const doc = await this.policies.create(dto);
    await this.audit.log({ actorId: user.userId, action: 'PROBATION.POLICY_CREATED', entity: 'probation_policies', entityId: String(doc._id), after: { name: dto.name } });
    return doc;
  }

  async listPolicies() {
    return this.policies.find({ active: true }).lean();
  }

  // ---------- records ----------
  async assignPolicy(user: AuthUser, employeeId: string, policyId: string, overrideReason?: string) {
    if (!isHRorDir(user)) throw new ForbiddenException();
    const [emp, policy] = await Promise.all([
      this.employees.findById(employeeId),
      this.policies.findById(policyId),
    ]);
    if (!emp || !policy) throw new NotFoundException('Employee or policy not found');

    const existing = await this.records.findOne({ employeeId });
    if (existing) throw new BadRequestException('Employee already has a probation record');

    const start = new Date(emp.joiningDate).toISOString().slice(0, 10);
    const [y, m, d] = start.split('-').map(Number);
    const end = new Date(Date.UTC(y, m - 1 + policy.durationMonths, d)).toISOString().slice(0, 10);
    const checkpoints = (policy.checkpoints || []).map((cp: any) => {
      const dueDate = new Date(Date.UTC(y, m - 1, d + cp.dayOffset)).toISOString().slice(0, 10);
      return { ...cp, dueDate, status: 'PENDING' };
    });

    const record = await this.records.create({
      employeeId, policyId, policyName: policy.name,
      startDate: start, endDate: end,
      status: 'ON_PROBATION',
      checkpointRecords: checkpoints,
      overrideReason,
    });
    await this.audit.log({ actorId: user.userId, action: 'PROBATION.ASSIGNED', entity: 'probation_records', entityId: String(record._id), after: { policyId, endDate: end } });
    return record;
  }

  async myProbation(user: AuthUser) {
    if (!user.employeeId) return null;
    const record = await this.records.findOne({ employeeId: user.employeeId }).lean();
    if (!record) return null;
    return { ...record, id: String(record._id) };
  }

  async listRecords(user: AuthUser, filter?: { status?: string }) {
    const q: any = filter?.status ? { status: filter.status } : {};
    if (!isHRorDir(user) && user.roles.includes('MANAGER') && user.employeeId) {
      const team = await this.employees.subtree(user.employeeId);
      q.employeeId = { $in: [user.employeeId, ...team] };
    }
    const rows = await this.records.find(q).sort({ endDate: 1 }).lean();
    const emps = await this.employees.findByIds([...new Set(rows.map((r: any) => String(r.employeeId)))]);
    return rows.map((r: any) => ({
      ...r, id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
      designation: emps.find((e: any) => String(e._id) === String(r.employeeId))?.designation,
      departmentId: emps.find((e: any) => String(e._id) === String(r.employeeId))?.departmentId,
    }));
  }

  async completeCheckpoint(user: AuthUser, employeeId: string, checkpointIndex: number, dto: {
    rating?: number; comments?: string; recommendation?: string;
  }) {
    const record = await this.records.findOne({ employeeId });
    if (!record) throw new NotFoundException('Probation record not found');
    // manager of employee or HR
    const emp = await this.employees.findById(employeeId);
    if (!isHRorDir(user) && String(emp?.managerId) !== user.employeeId) {
      throw new ForbiddenException('Only the reporting manager or HR can complete checkpoints');
    }
    const cp = record.checkpointRecords[checkpointIndex];
    if (!cp) throw new NotFoundException('Checkpoint not found');
    if (cp.status === 'DONE') throw new BadRequestException('Already completed');
    if (dto.rating && (dto.rating < 1 || dto.rating > 5)) throw new BadRequestException('Rating must be 1–5');
    cp.status = 'DONE';
    cp.rating = dto.rating;
    cp.comments = dto.comments;
    cp.recommendation = dto.recommendation;
    cp.completedById = user.userId;
    cp.completedAt = new Date();
    await record.save();
    await this.audit.log({ actorId: user.userId, action: 'PROBATION.CHECKPOINT_COMPLETED', entity: 'probation_records', entityId: String(record._id), after: { checkpointIndex, rating: dto.rating } });
    return record;
  }

  async finalDecision(user: AuthUser, employeeId: string, dto: {
    decision: 'CONFIRM' | 'EXTEND' | 'ADDITIONAL_REVIEW' | 'SEPARATION';
    reason: string;
    extensionMonths?: number;
  }) {
    if (!isHRorDir(user)) throw new ForbiddenException('HR/directors only');
    const record = await this.records.findOne({ employeeId });
    if (!record) throw new NotFoundException('Probation record not found');
    if (record.finalDecision) throw new BadRequestException('Decision already made');
    if (dto.reason.trim().length < 5) throw new BadRequestException('Reason is mandatory');

    if (dto.decision === 'CONFIRM') {
      record.status = 'CONFIRMED';
      record.confirmedAt = new Date();
      // update employee status
      await this.employees.update(employeeId, { status: 'CONFIRMED', confirmationDate: new Date() });
      // generate confirmation letter
      const emp = await this.employees.findById(employeeId);
      const data = {
        employee_name: emp.fullName, employee_code: emp.employeeCode,
        designation: emp.designation, department: '',
        confirmation_date: new Date().toISOString().slice(0, 10),
        issue_date: new Date().toISOString().slice(0, 10),
      };
      const letter = await this.documents.generate({ type: 'CONFIRMATION_LETTER', data, employeeId, context: emp.employeeCode }).catch(() => null);
      record.finalDecision = { decision: 'CONFIRM', decidedById: user.userId, decidedAt: new Date(), reason: dto.reason };
      // notify employee
      if (emp.userId) {
        await this.queue.emit('probation.confirmed', String(record._id), [
          { kind: 'inApp', userId: emp.userId, title: '🎉 Probation confirmed!', message: 'Welcome to the confirmed team.', category: 'HR_UPDATES', actionUrl: '/performance', relatedEntityType: 'probation', relatedEntityId: String(record._id) },
        ]);
      }
    } else if (dto.decision === 'EXTEND') {
      if (!dto.extensionMonths || dto.extensionMonths < 1) throw new BadRequestException('Extension months required');
      const [y, m, d] = record.endDate.split('-').map(Number);
      const newEnd = new Date(Date.UTC(y, m - 1 + dto.extensionMonths, d)).toISOString().slice(0, 10);
      record.status = 'EXTENDED';
      record.extendedToDate = newEnd;
      record.extensionReason = dto.reason;
      record.finalDecision = { decision: 'EXTEND', decidedById: user.userId, decidedAt: new Date(), reason: dto.reason, extensionMonths: dto.extensionMonths, newEndDate: newEnd };
      // add extension checkpoint
      const cp = record.checkpointRecords[record.checkpointRecords.length - 1];
      record.checkpointRecords.push({
        dayOffset: (cp?.dayOffset || 90) + dto.extensionMonths * 30,
        name: 'Extension Review',
        reviewers: ['MANAGER', 'HR'],
        dueDate: newEnd,
        status: 'PENDING',
      });
    } else {
      record.finalDecision = { decision: dto.decision, decidedById: user.userId, decidedAt: new Date(), reason: dto.reason };
      if (dto.decision === 'SEPARATION') record.status = 'SEPARATION_INITIATED';
    }
    await record.save();
    await this.audit.log({ actorId: user.userId, action: `PROBATION.${dto.decision}`, entity: 'probation_records', entityId: String(record._id), after: dto });
    return record;
  }

  /** Daily cron: create checkpoint reminders (7d, 3d, 1d before due) */
  @Cron('30 0 * * *')
  async checkpointReminders() {
    const today = new Date().toISOString().slice(0, 10);
    const records = await this.records.find({ status: { $in: ['ON_PROBATION', 'EXTENDED'] } }).lean();
    for (const r of records as any[]) {
      for (const cp of r.checkpointRecords || []) {
        if (cp.status !== 'PENDING' || !cp.dueDate) continue;
        const daysUntil = Math.round((new Date(cp.dueDate).getTime() - new Date(today).getTime()) / 86400000);
        if ([7, 3, 1, 0].includes(daysUntil)) {
          const emp = await this.employees.findById(r.employeeId).catch(() => null);
          const targets = new Set<string>();
          if (emp?.managerId) {
            const mgr = await this.employees.findById(emp.managerId).catch(() => null);
            if (mgr?.userId) targets.add(mgr.userId);
          }
          // notify manager + HR
          const emp2 = await this.employees.findById(r.employeeId).catch(() => null);
          if (emp2?.managerId) {
            const mgr = await this.employees.findById(emp2.managerId).catch(() => null);
            if (mgr?.userId) targets.add(mgr.userId);
          }
          if (targets.size > 0) {
            await this.queue.emit(`probation.reminder_${daysUntil}d`, `${r.employeeId}:${cp.name}:${today}`,
              [...targets].map((uid) => ({
                kind: 'inApp', userId: uid,
                title: `📋 Probation checkpoint due in ${daysUntil === 0 ? 'today' : daysUntil + ' day(s)'}`,
                message: `${cp.name} for ${emp?.fullName || 'employee'}`,
                category: 'APPROVALS', actionUrl: '/team',
                relatedEntityType: 'probation', relatedEntityId: String(r._id),
              })),
            );
          }
        }
      }
    }
  }
}

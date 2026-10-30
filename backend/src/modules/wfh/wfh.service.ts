import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { WfhPolicy, WfhPolicyDocument, WfhRequest, WfhRequestDocument } from './wfh.schema';
import { EmployeesService } from '../employees/employees.service';
import { HolidaysService } from '../holidays/holidays.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/constants';
import { workingDaysBetween } from '../../common/utils';

@Injectable()
export class WfhService {
  constructor(
    @InjectModel(WfhPolicy.name) private policies: Model<WfhPolicyDocument>,
    @InjectModel(WfhRequest.name) private requests: Model<WfhRequestDocument>,
    private employees: EmployeesService,
    private holidays: HolidaysService,
    private queue: EmailQueueService,
    private audit: AuditService,
    @InjectModel('LeaveRequest') private leaveModel: Model<any>,
  ) {}

  async getPolicy() {
    let doc = await this.policies.findOne({
      effectiveYear: new Date().getUTCFullYear(),
    });
    if (!doc) doc = await this.policies.create({ effectiveYear: new Date().getUTCFullYear() });
    return doc;
  }

  async updatePolicy(patch: Partial<WfhPolicy>) {
    const doc = await this.getPolicy();
    Object.assign(doc, patch);
    await doc.save();
    return doc;
  }

  private async workingDays(startKey: string, endKey: string): Promise<string[]> {
    const start = new Date(`${startKey}T00:00:00Z`);
    const end = new Date(`${endKey}T00:00:00Z`);
    if (end < start) throw new BadRequestException('End date before start date');
    const holidayMap = await this.holidays.holidayMap(start.getUTCFullYear());
    return workingDaysBetween(start, end)
      .map((d) => d.toISOString().slice(0, 10))
      .filter((k) => !holidayMap.has(k));
  }

  private async wfhDaySet(employeeId: string): Promise<Set<string>> {
    const rows = await this.requests.find({
      employeeId,
      status: { $in: ['PENDING', 'APPROVED'] },
    });
    const set = new Set<string>();
    for (const r of rows) {
      const days = await this.workingDays(r.startDate, r.endDate);
      days.forEach((d) => set.add(d));
    }
    return set;
  }

  async summary(employeeId?: string) {
    if (!employeeId) {
      return { annualEntitlement: 0, used: 0, pending: 0, remaining: 0, maxConsecutiveWorkingDays: 3 };
    }
    const policy = await this.getPolicy();
    const year = String(new Date().getUTCFullYear());
    const rows = await this.requests.find({
      employeeId,
      createdAt: { $gte: new Date(`${year}-01-01T00:00:00Z`) },
    });
    const counts: { pending: number; approved: number } = { pending: 0, approved: 0 };
    for (const r of rows) {
      const days = (await this.workingDays(r.startDate, r.endDate)).length;
      if (r.status === 'PENDING') counts.pending += days;
      if (r.status === 'APPROVED') counts.approved += days;
    }
    const employee = await this.employees.findById(employeeId).catch(() => null);
    let entitlement = policy.annualDays;
    if (policy.prorateByJoiningMonth && employee?.joiningDate) {
      const j = new Date(employee.joiningDate);
      if (j.getUTCFullYear() === Number(year)) {
        const monthsEmployed = 12 - j.getUTCMonth();
        entitlement = Math.round((policy.annualDays * monthsEmployed) / 12);
      }
    }
    return {
      annualEntitlement: entitlement,
      used: counts.approved,
      pending: counts.pending,
      remaining: Math.max(0, entitlement - counts.approved - counts.pending),
      maxConsecutiveWorkingDays: policy.maxConsecutiveWorkingDays,
    };
  }

  async createRequest(user: AuthUser, dto: { startDate: string; endDate: string; reason: string }) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    const policy = await this.getPolicy();
    const days = await this.workingDays(dto.startDate, dto.endDate);
    if (!days.length) throw new BadRequestException('Selected range has no working days');

    // Overlap with own leave (spec §9.1)
    if (policy.noOverlapWithLeave) {
      const leaveOverlap = await this.leaveModel.findOne({
        employeeId: user.employeeId,
        status: { $in: ['PENDING_MANAGER', 'PENDING_HR', 'APPROVED'] },
        startDate: { $lte: dto.endDate },
        endDate: { $gte: dto.startDate },
      });
      if (leaveOverlap) throw new BadRequestException('Range overlaps an existing leave request');
    }
    const wfhOverlap = await this.requests.findOne({
      employeeId: user.employeeId,
      status: { $in: ['PENDING', 'APPROVED'] },
      startDate: { $lte: dto.endDate },
      endDate: { $gte: dto.startDate },
    });
    if (wfhOverlap) throw new BadRequestException('You already have a WFH request for these dates');

    // Entitlement check
    const sum = await this.summary(user.employeeId);
    if (sum.used + sum.pending + days.length > sum.annualEntitlement) {
      throw new BadRequestException(
        `WFH entitlement exceeded: used ${sum.used} + pending ${sum.pending} + requested ${days.length} > ${sum.annualEntitlement}`,
      );
    }

    // Consecutive-day rule: merge with existing pending/approved WFH days, then find longest run
    const daySet = await this.wfhDaySet(user.employeeId);
    days.forEach((d) => daySet.add(d));
    const all = [...daySet].sort();
    let longest = 1;
    let run = 1;
    for (let i = 1; i < all.length; i++) {
      const gap =
        (new Date(`${all[i]}T00:00:00Z`).getTime() - new Date(`${all[i - 1]}T00:00:00Z`).getTime()) /
        86400000;
      const nextWorking = await this.workingDays(all[i - 1], all[i]);
      // consecutive if adjacent calendar days that are both working days (weekends/holidays break runs)
      if (gap === 1 || (nextWorking.length === 0 && gap <= 4)) run++;
      else run = 1;
      longest = Math.max(longest, run);
    }
    if (longest > policy.maxConsecutiveWorkingDays) {
      throw new BadRequestException(
        `Maximum ${policy.maxConsecutiveWorkingDays} consecutive WFH working days allowed (this would create ${longest})`,
      );
    }

    const req = await this.requests.create({
      employeeId: user.employeeId,
      startDate: dto.startDate,
      endDate: dto.endDate,
      reason: dto.reason,
      days: days.length,
      status: policy.managerApprovalRequired ? 'PENDING' : 'APPROVED',
    });
    const employee = await this.employees.findById(user.employeeId);
    if (req.status === 'PENDING' && employee?.managerId) {
      const manager = await this.employees.findById(employee.managerId);
      const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
      if (manager) {
        await this.queue.emit('wfh.submitted', String(req._id), [
          ...(manager.userId
            ? [{
                kind: 'inApp' as const,
                userId: manager.userId,
                title: 'New WFH request awaiting approval',
                message: `${employee.fullName}: ${days.length} day(s) from ${dto.startDate} — ${dto.reason}`,
                category: 'APPROVALS',
                actionUrl: '/approvals',
                relatedEntityType: 'wfh_request',
                relatedEntityId: String(req._id),
              }]
            : []),
          {
            kind: 'email',
            templateKey: 'leave_request',
            to: [{ email: manager.officialEmail || '', userId: manager.userId }],
            vars: {
              employeeName: employee.fullName,
              managerName: manager.fullName,
              requestType: 'Work From Home',
              startDate: req.startDate,
              endDate: req.endDate,
              days: String(req.days),
              reason: req.reason,
              actionUrl: `${appUrl}/approvals`,
            },
            relatedEntityType: 'wfh_request',
            relatedEntityId: String(req._id),
            category: 'WFH',
          },
        ]);
      }
    }
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'WFH.REQUEST_CREATED',
      entity: 'wfh_requests',
      entityId: String(req._id),
      after: { days: days.length, from: dto.startDate, to: dto.endDate },
    });
    return req;
  }

  async listRequests(user: AuthUser, scope: 'mine' | 'team' | 'all') {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const filter: any = {};
    if (scope === 'mine' || (!isHR && scope === 'all')) filter.employeeId = user.employeeId;
    else if (scope === 'team' && user.employeeId) {
      const team = await this.employees.subtree(user.employeeId);
      filter.employeeId = { $in: [user.employeeId, ...team] };
    }
    const rows = await this.requests.find(filter).sort({ createdAt: -1 }).limit(300).lean();
    const empIds = [...new Set(rows.map((r: any) => String(r.employeeId)))];
    const emps = await this.employees.findByIds(empIds);
    return rows.map((r: any) => ({
      ...r,
      id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
    }));
  }

  async decide(user: AuthUser, requestId: string, approve: boolean, comment?: string, override = false) {
    const req = await this.requests.findById(requestId);
    if (!req) throw new NotFoundException('Request not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const employee = await this.employees.findById(req.employeeId);
    if (user.employeeId === String(req.employeeId)) {
      throw new BadRequestException('You cannot approve your own request');
    }
    if (req.status !== 'PENDING') throw new BadRequestException(`Request is ${req.status}`);
    if (!override) {
      const isManager = String(employee?.managerId) === user.employeeId;
      if (!isManager && !isHR) throw new ForbiddenException('Only the reporting manager or HR can decide');
    } else if (!isHR) {
      throw new ForbiddenException('Only HR can override');
    }
    req.status = approve ? 'APPROVED' : 'REJECTED';
    if (!approve) req.rejectionReason = comment;
    req.approvals.push({
      byUserId: user.userId,
      byEmployeeId: user.employeeId,
      decision: approve ? 'APPROVED' : 'REJECTED',
      comment,
      at: new Date(),
    });
    await req.save();
    if (employee?.userId) {
      const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
      await this.queue.emit(
        approve ? 'wfh.approved' : 'wfh.rejected',
        String(req._id),
        [
          {
            kind: 'inApp',
            userId: employee.userId,
            title: `WFH request ${req.status.toLowerCase()}`,
            message: `${req.startDate} → ${req.endDate}${comment ? ` — ${comment}` : ''}`,
            category: 'WFH',
            actionUrl: '/wfh',
            relatedEntityType: 'wfh_request',
            relatedEntityId: String(req._id),
          },
          ...(approve
            ? [{
                kind: 'email' as const,
                templateKey: 'wfh_approval',
                to: [{ email: employee.officialEmail || employee.personalEmail || '', userId: employee.userId }],
                vars: {
                  employeeName: employee.fullName,
                  startDate: req.startDate,
                  endDate: req.endDate,
                  days: String(req.days),
                  comment: comment ? `Manager's note: ${comment}` : '',
                  actionUrl: `${appUrl}/wfh`,
                },
                relatedEntityType: 'wfh_request',
                relatedEntityId: String(req._id),
                category: 'WFH',
              }]
            : []),
        ],
      );
    }
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: override ? 'WFH.HR_OVERRIDE' : approve ? 'WFH.APPROVED' : 'WFH.REJECTED',
      entity: 'wfh_requests',
      entityId: String(req._id),
      after: { status: req.status, comment },
    });
    return req;
  }

  async cancel(user: AuthUser, requestId: string) {
    const req = await this.requests.findById(requestId);
    if (!req) throw new NotFoundException('Request not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (String(req.employeeId) !== user.employeeId && !isHR) {
      throw new ForbiddenException('Only the requester or HR can cancel');
    }
    if (!['PENDING', 'APPROVED'].includes(req.status)) {
      throw new BadRequestException(`Cannot cancel a ${req.status} request`);
    }
    req.status = user.employeeId === String(req.employeeId) ? 'WITHDRAWN' : 'CANCELLED';
    await req.save();
    return req;
  }

  /** Approved-WFH day map for a team/date range — used by attendance + calendar views. */
  async approvedWfhMap(employeeIds: string[], from: string, to: string) {
    const rows = await this.requests
      .find({ employeeId: { $in: employeeIds }, status: 'APPROVED', startDate: { $lte: to }, endDate: { $gte: from } })
      .lean();
    const map = new Map<string, string[]>(); // date -> employeeIds
    for (const r of rows as any[]) {
      const days = await this.workingDays(r.startDate, r.endDate);
      for (const d of days) {
        if (d < from || d > to) continue;
        map.set(d, [...(map.get(d) || []), String(r.employeeId)]);
      }
    }
    return map;
  }
}

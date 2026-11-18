import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { SandwichLeaveService } from './sandwich-leave.service';
import { EarnedLeaveEligibilityService } from './earned-leave-eligibility.service';
import { Model, Types } from 'mongoose';
import {
  LeaveLedgerEntry,
  LeaveLedgerEntryDocument,
  LeaveRequest,
  LeaveRequestDocument,
  LeaveType,
  LeaveTypeDocument,
} from './leave.schema';
import { EmployeesService } from '../employees/employees.service';
import { HolidaysService } from '../holidays/holidays.service';
import { NotificationService } from '../notification/notification.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/constants';
import { workingDaysBetween } from '../../common/utils';

@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);

  constructor(
    @InjectModel(LeaveType.name) private types: Model<LeaveTypeDocument>,
    @InjectModel(LeaveRequest.name) private requests: Model<LeaveRequestDocument>,
    @InjectModel(LeaveLedgerEntry.name) private ledger: Model<LeaveLedgerEntryDocument>,
    private employees: EmployeesService,
    private holidays: HolidaysService,
    private queue: EmailQueueService,
    private audit: AuditService,
    private sandwichSvc: SandwichLeaveService,
    private eligibilitySvc: EarnedLeaveEligibilityService,
  ) {}

  // ---------- Types & policy ----------
  async listTypes() {
    const rows = await this.types.find({ active: true }).lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id) }));
  }

  createType(data: Partial<LeaveType>) {
    return this.types.create(data);
  }

  async updateType(id: string, patch: Partial<LeaveType>) {
    const doc = await this.types.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!doc) throw new NotFoundException('Leave type not found');
    return doc;
  }

  // ---------- Balances ----------
  async balance(employeeId?: string) {
    if (!employeeId) return [];
    const types = await this.types.find({ active: true }).lean();
    const entries = await this.ledger.find({ employeeId }).lean();
    const pending = await this.requests.find({
      employeeId,
      status: { $in: ['PENDING_MANAGER', 'PENDING_HR'] },
    });
    return types.map((t: any) => {
      const relevant = entries.filter((e) => String(e.leaveTypeId) === String(t._id));
      const accrued = relevant.filter((e) => e.days > 0).reduce((a, e) => a + e.days, 0);
      const used = Math.abs(relevant.filter((e) => e.days < 0).reduce((a, e) => a + e.days, 0));
      const pendingDays = pending
        .filter((p) => String(p.leaveTypeId) === String(t._id))
        .reduce((a, p) => a + p.days, 0);
      return {
        leaveTypeId: String(t._id),
        code: t.code,
        name: t.name,
        annualQuota: t.annualQuota,
        allowHalfDay: t.allowHalfDay,
        accrued: Math.round(accrued * 100) / 100,
        used: Math.round(used * 100) / 100,
        pending: Math.round(pendingDays * 100) / 100,
        available: Math.round((accrued - used - pendingDays) * 100) / 100,
      };
    });
  }

  async allBalances() {
    const emps = await this.employees.list({ status: { $ne: 'EXITED' } }, 'fullName employeeCode departmentId');
    return Promise.all(
      emps.map(async (e: any) => ({
        employee: { id: String(e._id), fullName: e.fullName, employeeCode: e.employeeCode, departmentId: e.departmentId },
        balances: await this.balance(String(e._id)),
      })),
    );
  }

  // ---------- Requests ----------
  private async computeDays(startKey: string, endKey: string, halfDay: boolean): Promise<number> {
    if (halfDay) return 0.5;
    const start = new Date(`${startKey}T00:00:00Z`);
    const end = new Date(`${endKey}T00:00:00Z`);
    if (end < start) throw new BadRequestException('End date before start date');
    const days = workingDaysBetween(start, end);
    const year = Number(startKey.slice(0, 4));
    const holidayMap = await this.holidays.holidayMap(year);
    const working = days.filter((d) => !holidayMap.has(d.toISOString().slice(0, 10)));
    return Math.max(0.5, working.length);
  }

  async createRequest(
    user: AuthUser,
    dto: {
      leaveTypeId: string;
      startDate: string;
      endDate: string;
      halfDay?: boolean;
      reason: string;
      attachmentKey?: string;
      backupContactId?: string;
      hrOverrideReason?: string;
    },
  ) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    if (!Types.ObjectId.isValid(dto.leaveTypeId)) throw new BadRequestException('Invalid leave type');
    const type = await this.types.findById(dto.leaveTypeId);
    if (!type) throw new NotFoundException('Leave type not found');

    const employee = await this.employees.findById(user.employeeId);
    if (employee.status === 'PROBATION' && !type.usableDuringProbation) {
      throw new BadRequestException(`${type.name} cannot be used during probation`);
    }
    if (dto.halfDay && !type.allowHalfDay) {
      throw new BadRequestException(`${type.name} does not allow half-day requests`);
    }
    const days = await this.computeDays(dto.startDate, dto.endDate, !!dto.halfDay);
    if (days <= 0) throw new BadRequestException('Selected range has no working days');

    // Overlap check
    const overlap = await this.requests.findOne({
      employeeId: user.employeeId,
      status: { $in: ['PENDING_MANAGER', 'PENDING_HR', 'APPROVED'] },
      startDate: { $lte: dto.endDate },
      endDate: { $gte: dto.startDate },
    });
    if (overlap) throw new BadRequestException('You already have a leave request overlapping these dates');

    // Tenure/probation eligibility check
    const isHr = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const eligibilityResult = await this.eligibilitySvc.validateLeaveRequest({
      employeeId: user.employeeId,
      leaveTypeCode: type.code,
      startDate: dto.startDate,
      daysRequested: days,
      isHrOverride: isHr && !!dto.hrOverrideReason,
      overrideReason: dto.hrOverrideReason,
    });
    if (!eligibilityResult.valid) {
      throw new BadRequestException(eligibilityResult.message || 'Leave not permitted');
    }

    // Sandwich leave analysis
    const holidayMap = await this.holidays.holidayMap(Number(dto.startDate.slice(0, 4)));
    const existingReqs = await this.requests.find({ employeeId: user.employeeId, status: 'APPROVED' }).lean();
    const sandwichAnalysis = await this.sandwichSvc.analyzeSandwich({
      employeeId: user.employeeId,
      leaveTypeCode: type.code,
      startDate: dto.startDate,
      endDate: dto.endDate,
      holidays: holidayMap,
      existingApprovedLeaves: [],  // Sandwich analysis uses only dates from approved requests
    });
    const totalDeduction = days + (sandwichAnalysis.applicable ? sandwichAnalysis.totalDeductionDays : 0);

    // Balance check (positive available) — use total deduction including sandwich
    const bal = (await this.balance(user.employeeId)).find(
      (b) => b.leaveTypeId === String(type._id),
    );
    if (!type.allowNegativeBalance && bal && bal.available < totalDeduction) {
      // Check LWP conversion policy
      const policy = await this.sandwichSvc.getPolicy();
      if (policy.insufficientBalanceBehavior === 'CONVERT_LWP' && bal.available >= days) {
        // Allow with insufficient for sandwich — HR review
        // Continue without blocking
      } else {
        throw new BadRequestException(
          `Insufficient ${type.name} balance: requested ${totalDeduction} (incl. ${sandwichAnalysis.totalDeductionDays} sandwich day(s)), available ${bal.available}`,
        );
      }
    }

    const status = type.requireManagerApproval ? 'PENDING_MANAGER' : type.requireHrApproval ? 'PENDING_HR' : 'APPROVED';
    const req = await this.requests.create({ ...dto, employeeId: user.employeeId, days, status });
    if (status === 'APPROVED') {
      await this.postApprovalLedger(req, user.userId);
    } else {
      await this.notifyNextApprover(req, employee, 'leave');
    }
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'LEAVE.REQUEST_CREATED',
      entity: 'leave_requests',
      entityId: String(req._id),
      after: { type: type.code, days, from: dto.startDate, to: dto.endDate },
    });
    return req;
  }

  async listRequests(user: AuthUser, scope: 'mine' | 'team' | 'all', status?: string) {
    const filter: any = status ? { status } : {};
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (scope === 'mine' || (!isHR && scope === 'all')) {
      filter.employeeId = user.employeeId;
    } else if (scope === 'team' && user.employeeId) {
      const team = await this.employees.subtree(user.employeeId);
      filter.employeeId = { $in: [user.employeeId, ...team] };
    }
    const rows = await this.requests.find(filter).sort({ createdAt: -1 }).limit(300).lean();
    return this.annotateRows(rows);
  }

  private async annotateRows(rows: any[]) {
    const empIds = [...new Set(rows.map((r) => String(r.employeeId)))];
    const typeIds = [...new Set(rows.map((r) => String(r.leaveTypeId)))];
    const emps = await this.employees.findByIds(empIds);
    const types = await this.types.find({ _id: { $in: typeIds } });
    return rows.map((r) => ({
      ...r,
      id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
      leaveTypeName: types.find((t: any) => String(t._id) === String(r.leaveTypeId))?.name,
      leaveTypeCode: types.find((t: any) => String(t._id) === String(r.leaveTypeId))?.code,
    }));
  }

  async decide(user: AuthUser, requestId: string, approve: boolean, comment?: string) {
    const req = await this.requests.findById(requestId);
    if (!req) throw new NotFoundException('Request not found');
    const employee = await this.employees.findById(req.employeeId);
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');

    // No self-approval (spec §4.3)
    if (user.employeeId === String(req.employeeId)) {
      throw new BadRequestException('You cannot approve your own request');
    }
    if (req.status === 'PENDING_MANAGER') {
      const isManager = String(employee?.managerId) === user.employeeId;
      if (!isManager && !isHR) throw new ForbiddenException('Only the reporting manager or HR can approve');
      req.approvals.push({ stage: 'MANAGER', byUserId: user.userId, decision: approve ? 'APPROVED' : 'REJECTED', comment, at: new Date() });
      const type = await this.types.findById(req.leaveTypeId);
      if (!approve) {
        req.status = 'REJECTED';
        req.rejectionReason = comment;
      } else if (type?.requireHrApproval && !isHR) {
        req.status = 'PENDING_HR';
      } else if (!approve === false && type && !type.requireHrApproval) {
        req.status = 'APPROVED';
      } else if (type?.requireHrApproval && isHR) {
        // HR acting at manager stage fast-tracks to HR stage approval
        req.approvals.push({ stage: 'HR', byUserId: user.userId, decision: 'APPROVED', comment, at: new Date() });
        req.status = 'APPROVED';
      } else {
        req.status = 'APPROVED';
      }
    } else if (req.status === 'PENDING_HR') {
      if (!isHR) throw new ForbiddenException('Only HR can complete this stage');
      req.approvals.push({ stage: 'HR', byUserId: user.userId, decision: approve ? 'APPROVED' : 'REJECTED', comment, at: new Date() });
      req.status = approve ? 'APPROVED' : 'REJECTED';
      if (!approve) req.rejectionReason = comment;
    } else {
      throw new BadRequestException(`Request is ${req.status}, no action possible`);
    }

    if (req.status === 'APPROVED') {
      await this.postApprovalLedger(req, user.userId);
    }
    await req.save();

    if (employee?.userId) {
      const typeName = (await this.types.findById(req.leaveTypeId))?.name || 'Leave';
      const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
      const approved = req.status === 'APPROVED';
      await this.queue.emit(
        approved ? 'leave.approved' : 'leave.rejected',
        String(req._id),
        [
          {
            kind: 'inApp',
            userId: employee.userId,
            title: `Leave request ${req.status.toLowerCase().replace('_', ' ')}`,
            message: `${req.days} day(s) from ${req.startDate}${comment ? ` — ${comment}` : ''}`,
            category: 'LEAVE',
            actionUrl: '/leave',
            relatedEntityType: 'leave_request',
            relatedEntityId: String(req._id),
          },
          {
            kind: 'email',
            templateKey: approved ? 'leave_approval' : 'leave_rejection',
            to: [{ email: employee.officialEmail || employee.personalEmail || '', userId: employee.userId }],
            vars: {
              employeeName: employee.fullName,
              requestType: typeName,
              startDate: req.startDate,
              endDate: req.endDate,
              days: String(req.days),
              comment: comment ? `Manager's note: ${comment}` : '',
              actionUrl: `${appUrl}/leave`,
            },
            relatedEntityType: 'leave_request',
            relatedEntityId: String(req._id),
            category: 'LEAVE',
          },
        ],
      );
    }
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: approve ? 'LEAVE.APPROVED' : 'LEAVE.REJECTED',
      entity: 'leave_requests',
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
    if (!['PENDING_MANAGER', 'PENDING_HR', 'APPROVED'].includes(req.status)) {
      throw new BadRequestException(`Cannot cancel a ${req.status} request`);
    }
    const wasApproved = req.status === 'APPROVED';
    req.status = user.employeeId === String(req.employeeId) ? 'WITHDRAWN' : 'CANCELLED';
    await req.save();
    if (wasApproved) {
      await this.ledger.create({
        employeeId: req.employeeId,
        leaveTypeId: req.leaveTypeId,
        date: new Date().toISOString().slice(0, 10),
        type: 'REVERSAL',
        days: req.days,
        refType: 'leave_request',
        refId: String(req._id),
        uniqueRef: `${req._id}:REVERSAL:${Date.now()}`,
        note: 'Reversal on cancellation',
        createdBy: user.userId,
      });
    }
    return req;
  }

  private async postApprovalLedger(req: LeaveRequestDocument, userId: string) {
    await this.ledger.create({
      employeeId: req.employeeId,
      leaveTypeId: req.leaveTypeId,
      date: new Date().toISOString().slice(0, 10),
      type: 'USED',
      days: -req.days,
      refType: 'leave_request',
      refId: String(req._id),
      uniqueRef: `${req._id}:USED`,
      createdBy: userId,
    });
  }

  private async notifyNextApprover(req: LeaveRequestDocument, employee: any, kind: string) {
    if (!employee?.managerId) return;
    const manager = await this.employees.findById(employee.managerId);
    if (!manager) return;
    const typeName = (await this.types.findById(req.leaveTypeId))?.name || 'Leave';
    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    await this.queue.emit('leave.submitted', String(req._id), [
      ...(manager.userId
        ? [{
            kind: 'inApp' as const,
            userId: manager.userId,
            title: `New ${kind} request awaiting approval`,
            message: `${employee.fullName}: ${req.days} day(s) starting ${req.startDate} — ${req.reason}`,
            category: 'APPROVALS',
            actionUrl: '/approvals',
            relatedEntityType: 'leave_request',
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
          requestType: typeName,
          startDate: req.startDate,
          endDate: req.endDate,
          days: String(req.days),
          reason: req.reason,
          actionUrl: `${appUrl}/approvals`,
        },
        relatedEntityType: 'leave_request',
        relatedEntityId: String(req._id),
        category: 'LEAVE',
      },
    ]);
  }

  // ---------- Accrual (spec §8.1: 1.5 days per completed month) ----------
  async runAccrual(period: string, actorUserId?: string): Promise<{ credited: number; skipped: number }> {
    // period = YYYY-MM; credits employees who completed that calendar month.
    const periodStart = new Date(`${period}-01T00:00:00Z`);
    const nextMonth = new Date(periodStart);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const activeEmployees = await this.employees.list({ status: { $ne: 'EXITED' } });
    const types = await this.types.find({ active: true, accrualPerMonth: { $gt: 0 } }).lean();
    let credited = 0;
    let skipped = 0;

    for (const emp of activeEmployees as any[]) {
      const joined = new Date(emp.joiningDate);
      if (joined > periodStart) {
        skipped++;
        continue; // joined after the accrual month began
      }
      let days = 0;
      for (const t of types as any[]) {
        const duringProbation =
          emp.status === 'PROBATION' || new Date(emp.probationEndDate || 0) > periodStart;
        if (duringProbation && !t.accrueDuringProbation) continue;
        // Prorate joining month: fraction of the month employed before/during joining month.
        let amount = t.accrualPerMonth;
        if (joined >= periodStart && joined < nextMonth) {
          const daysInMonth = (nextMonth.getTime() - periodStart.getTime()) / 86400000;
          const employedDays = (nextMonth.getTime() - joined.getTime()) / 86400000;
          amount = Math.round((amount * employedDays) / daysInMonth * 100) / 100;
        }
        if (amount <= 0) continue;
        const uniqueRef = `${String(emp._id)}:${t.code}:${period}`;
        const existing = await this.ledger.findOne({ uniqueRef });
        if (existing) {
          skipped++;
          continue; // idempotent
        }
        await this.ledger.create({
          employeeId: String(emp._id),
          leaveTypeId: String(t._id),
          date: `${period}-01`,
          type: 'ACCRUAL',
          days: amount,
          uniqueRef,
          note: `Monthly accrual ${period}`,
          createdBy: actorUserId || 'system',
        });
        days += amount;
        credited++;
      }
    }
    this.logger.log(`Accrual ${period}: credited=${credited} skipped=${skipped}`);
    return { credited, skipped };
  }

  /** Carry-forward on Jan 1: cap balances and expire the excess. */
  async runCarryForward(year: number, maxCarry = 15): Promise<number> {
    const types = await this.types.find({ active: true }).lean();
    const emps = await this.employees.list({ status: { $ne: 'EXITED' } });
    let moved = 0;
    for (const t of types as any[]) {
      for (const e of emps as any[]) {
        const bal = (await this.balance(String(e._id))).find((b) => b.leaveTypeId === String(t._id));
        if (!bal || bal.available <= maxCarry) continue;
        const excess = Math.round((bal.available - maxCarry) * 100) / 100;
        await this.ledger.create({
          employeeId: String(e._id),
          leaveTypeId: String(t._id),
          date: `${year}-01-01`,
          type: 'EXPIRY',
          days: -excess,
          uniqueRef: `${String(e._id)}:${t.code}:EXPIRY:${year}`,
          note: `Carry-forward cap ${maxCarry} days`,
          createdBy: 'system',
        });
        moved++;
      }
    }
    return moved;
  }

  /** Cron: on the 1st of each month, accrue the previous month. Idempotent. */
  async monthlyAccrualCron() {
    const now = new Date();
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const period = prev.toISOString().slice(0, 7);
    await this.runAccrual(period, 'cron');
  }
}

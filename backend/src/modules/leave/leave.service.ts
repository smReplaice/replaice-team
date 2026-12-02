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
import { ResignationRef, ResignationRefDocument } from './leave-policy.schema';
import { AttendanceSession, AttendanceSessionDocument } from '../attendance/attendance.schema';
import { HistoricalLeave, HistoricalLeaveDocument } from './leave.schema';
import { WfhRequest, WfhRequestDocument } from '../wfh/wfh.schema';
import { Cron } from '@nestjs/schedule';

@Injectable()
export class LeaveService {
  private readonly logger = new Logger(LeaveService.name);

  constructor(
    @InjectModel(LeaveType.name) private types: Model<LeaveTypeDocument>,
    @InjectModel(LeaveRequest.name) private requests: Model<LeaveRequestDocument>,
    @InjectModel(LeaveLedgerEntry.name) private ledger: Model<LeaveLedgerEntryDocument>,
    @InjectModel(ResignationRef.name) private resignations: Model<ResignationRefDocument>,
    @InjectModel(AttendanceSession.name) private attendanceSessions: Model<AttendanceSessionDocument>,
    @InjectModel(HistoricalLeave.name) private historical: Model<HistoricalLeaveDocument>,
    @InjectModel(WfhRequest.name) private wfhRequests: Model<WfhRequestDocument>,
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

    const isHr0 = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const overriding = isHr0 && !!dto.hrOverrideReason;

    // ---- centralized validation engine (configurable per leave type) ----
    if (!type.statutoryProtected && !overriding) {
      // advance notice
      if (type.minAdvanceNoticeDays > 0) {
        const lead = Math.round((new Date(dto.startDate).getTime() - Date.now()) / 86400000);
        if (lead < type.minAdvanceNoticeDays) {
          throw new BadRequestException(
            `${type.name} requires ${type.minAdvanceNoticeDays} days' advance notice (you have ${Math.max(0, lead)}). For emergencies, ask HR to file an exception.`,
          );
        }
      }
      // occasions per calendar year
      if (type.maxOccasionsPerYear > 0) {
        const yr = dto.startDate.slice(0, 4);
        const occasions = await this.requests.countDocuments({
          employeeId: user.employeeId, leaveTypeId: dto.leaveTypeId,
          status: { $in: ['PENDING_MANAGER', 'PENDING_HR', 'APPROVED'] },
          startDate: { $gte: `${yr}-01-01`, $lte: `${yr}-12-31` },
        });
        if (occasions >= type.maxOccasionsPerYear) {
          throw new BadRequestException(
            `${type.name} is normally limited to ${type.maxOccasionsPerYear} occasions per year (you have used ${occasions}). HR may approve an exception.`,
          );
        }
      }
      // medical certificate for extended consecutive sick leave
      if (type.medicalCertificateAfterDays > 0 && days >= type.medicalCertificateAfterDays && !dto.attachmentKey) {
        throw new BadRequestException(
          `${type.name} for ${days}+ consecutive days requires a medical certificate — attach it or contact HR for a reasonable exception.`,
        );
      }
    }
    // notice-period / last working day restrictions
    const resignation = await this.resignations.findOne({
      employeeId: user.employeeId,
      status: { $nin: ['WITHDRAWN', 'REJECTED', 'CANCELLED'] },
    }).sort({ createdAt: -1 });
    if (resignation?.lastWorkingDay) {
      if (dto.endDate > resignation.lastWorkingDay) {
        throw new BadRequestException(`Leave cannot extend beyond your last working day (${resignation.lastWorkingDay})`);
      }
      if (!type.statutoryProtected && !overriding && ['PL', 'CL'].includes(type.code)) {
        throw new BadRequestException(
          'Discretionary leave is restricted while serving notice. Statutory and sick leave remain available; HR + Director approval is required for exceptional planned leave.',
        );
      }
    }
    // consecutive-duration review flag
    const needsExtraReview = type.consecutiveDaysRequiringReview > 0 && days > type.consecutiveDaysRequiringReview;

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
      existingApprovedLeaves: existingReqs.map((r: any) => ({ startDate: String(r.startDate), endDate: String(r.endDate), leaveTypeCode: String(r.leaveTypeId), status: 'APPROVED' })),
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

    let status = type.requireManagerApproval ? 'PENDING_MANAGER' : type.requireHrApproval ? 'PENDING_HR' : 'APPROVED';
    if (needsExtraReview && status === 'PENDING_MANAGER') status = 'PENDING_HR'; // long PL needs HR review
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
  async runCarryForward(year: number, maxCarryOverride?: number): Promise<number> {
    let moved = 0;
    const typesAll = await this.types.find({ active: true }).lean();
    for (const t of typesAll as any[]) {
      const maxCarry = maxCarryOverride ?? (t.carryForwardLimit ?? (t.code === 'PL' ? 45 : t.code === 'SL' ? 0 : 15));
      const emps = await this.employees.list({ status: { $ne: 'EXITED' } });
      for (const e of emps as any[]) {
        const bal = (await this.balance(String(e._id))).find((b) => b.leaveTypeId === String(t._id));
        if (!bal || bal.available <= maxCarry) continue;
        const excess = Math.round((bal.available - maxCarry) * 100) / 100;
        await this.ledger.create({
          employeeId: String(e._id), leaveTypeId: String(t._id), date: `${year}-01-01`, type: 'EXPIRY',
          days: -excess, uniqueRef: `${String(e._id)}:${t.code}:EXPIRY:${year}`,
          note: `Carry-forward cap ${maxCarry} days (policy: ${t.name})`, createdBy: 'system',
        });
        moved++;
      }
    }
    return moved;
  }

  /** Attendance-based accrual (PL: 1 day per 20 qualifying workdays). Idempotent, remainder-preserving. */
  async runAttendanceAccrual(actorUserId = 'system'): Promise<{ credited: number; skipped: number }> {
    const types = await this.types.find({ active: true, accrualMethod: 'ATTENDANCE_BASED' }).lean();
    if (!types.length) return { credited: 0, skipped: 0 };
    const emps = await this.employees.list({ status: { $ne: 'EXITED' } });
    let credited = 0; let skipped = 0;
    const today = new Date().toISOString().slice(0, 10);
    for (const t of types as any[]) {
      const per = t.qualifyingDaysPerAccrualDay || 20;
      for (const emp of emps as any[]) {
        const empId = String(emp._id);
        const joined = String((emp as any).joiningDate || '').slice(0, 10);
        if (!joined || joined > today) { skipped++; continue; }
        // qualifying days = attendance sessions with a check-in that is not inside approved leave,
        // plus approved WFH days, from joining to today
        const approvedLeaveDays = new Set<string>();
        const leaves = await this.requests.find({ employeeId: empId, status: 'APPROVED' }).lean();
        for (const lr of leaves as any[]) {
          for (let d = lr.startDate; d <= lr.endDate; ) { approvedLeaveDays.add(d); const dt = new Date(d + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + 1); d = dt.toISOString().slice(0, 10); }
        }
        const sessions = await this.attendanceSessions.find({ employeeId: empId }).lean();
        const wfhDays = await this.wfhRequests.find({ employeeId: empId, status: 'APPROVED' }).lean();
        const wfhDates = new Set<string>();
        for (const w of wfhDays as any[]) {
          for (let d = String(w.startDate); d <= String(w.endDate); ) {
            if (!approvedLeaveDays.has(d)) wfhDates.add(d);
            const dt = new Date(d + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + 1); d = dt.toISOString().slice(0, 10);
          }
        }
        const qualifying =
          sessions.filter((s: any) => s.checkInAt && !approvedLeaveDays.has(String(s.date).slice(0, 10))).length + wfhDates.size;
        const dueDays = Math.floor(qualifying / per); // fractional remainder carries forward implicitly
        const prior = await this.ledger.find({ employeeId: empId, leaveTypeId: String(t._id), refType: 'ATT_ACCRUAL' }).lean();
        const creditedSoFar = prior.reduce((sum: number, e: any) => sum + e.days, 0);
        const toCredit = Math.round((dueDays - creditedSoFar) * 100) / 100;
        if (toCredit <= 0) { skipped++; continue; }
        const uniqueRef = `${empId}:${t.code}:ATT:${dueDays}`;
        if (await this.ledger.findOne({ uniqueRef })) { skipped++; continue; } // idempotent
        await this.ledger.create({
          employeeId: empId, leaveTypeId: String(t._id), date: today, type: 'ACCRUAL',
          days: toCredit, uniqueRef, refType: 'ATT_ACCRUAL',
          note: `Attendance-based accrual: ${qualifying} qualifying days ÷ ${per} (remainder preserved)`,
          createdBy: actorUserId,
        });
        credited++;
      }
    }
    this.logger.log(`Attendance accrual: credited=${credited} skipped=${skipped}`);
    return { credited, skipped };
  }

  /** Daily idempotent attendance-based accrual sweep. */
  @Cron('0 2 * * *')
  async attendanceAccrualCron() {
    await this.runAttendanceAccrual('cron').catch((e) => this.logger.warn(`attendance accrual: ${e.message}`));
  }

  /** Full transaction ledger for the balance dashboard. */
  async ledgerFor(user: AuthUser, employeeId?: string) {
    const target = (employeeId && employeeId !== user.employeeId ? employeeId : user.employeeId) || '';
    if (target !== user.employeeId) {
      const allowed = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN') || user.roles.includes('LEADERSHIP');
      if (!allowed) throw new ForbiddenException('HR/Director access required');
    }
    const rows = await this.ledger.find({ employeeId: target }).sort({ date: 1, createdAt: 1 }).lean();
    const typesById = new Map((await this.types.find().lean()).map((t: any) => [String(t._id), t.code]));
    let running = 0;
    return rows.map((r: any) => {
      running += r.days;
      return { ...r, id: String(r._id), leaveTypeCode: typesById.get(String(r.leaveTypeId)) || '—', runningBalance: Math.round(running * 100) / 100 };
    });
  }

  /** Enriched balance dashboard summary for one employee. */
  async balanceDashboard(user: AuthUser, employeeId?: string) {
    const target = (employeeId && employeeId !== user.employeeId ? employeeId : user.employeeId) || '';
    if (target !== user.employeeId && !(user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN') || user.roles.includes('LEADERSHIP'))) {
      throw new ForbiddenException('HR/Director access required');
    }
    const emp: any = await this.employees.findById(target);
    const balances = await this.balance(target);
    const pending = await this.requests.countDocuments({ employeeId: target, status: { $in: ['PENDING_MANAGER', 'PENDING_HR'] } });
    const resignation = await this.resignations.findOne({ employeeId: target, status: { $nin: ['WITHDRAWN', 'REJECTED', 'CANCELLED'] } }).sort({ createdAt: -1 }).lean();
    // qualifying workdays + next attendance-based accrual ETA
    const sessions = await this.attendanceSessions.find({ employeeId: target, checkInAt: { $ne: null } }).lean();
    const leaves = await this.requests.find({ employeeId: target, status: 'APPROVED' }).lean();
    const leaveDays = new Set<string>();
    for (const lr of leaves as any[]) {
      for (let d = lr.startDate; d <= lr.endDate; ) { leaveDays.add(d); const dt = new Date(d + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + 1); d = dt.toISOString().slice(0, 10); }
    }
    let qualifyingDays = sessions.filter((sn: any) => !leaveDays.has(String(sn.date).slice(0, 10))).length;
    const wfh = await this.wfhRequests.find({ employeeId: target, status: 'APPROVED' }).lean();
    for (const w of wfh as any[]) {
      for (let d = String(w.startDate); d <= String(w.endDate); ) { if (!leaveDays.has(d)) qualifyingDays++; leaveDays.add(d); const dt = new Date(d + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + 1); d = dt.toISOString().slice(0, 10); }
    }
    const plType: any = await this.types.findOne({ code: 'PL' }).lean();
    const per = plType?.qualifyingDaysPerAccrualDay || 20;
    const projectedNextDays = per - (qualifyingDays % per);
    return {
      employee: { id: target, name: emp?.fullName, joiningDate: emp?.joiningDate, status: emp?.status },
      serviceMonths: emp?.joiningDate ? Math.floor((Date.now() - new Date(emp.joiningDate).getTime()) / (30.44 * 86400000)) : 0,
      qualifyingWorkdays: qualifyingDays,
      plAccrual: { qualifyingDaysPerDay: per, daysToNextAccrual: projectedNextDays, projectedDaysThisMonth: Math.floor(qualifyingDays / per) },
      balances,
      pendingRequests: pending,
      resignation: resignation ? { status: resignation.status, lastWorkingDay: resignation.lastWorkingDay } : null,
    };
  }

  // ---------------- historical leave regularization ----------------

  /** Parse an uploaded xlsx/csv into candidate rows. */
  private parseHistoricalFile(buffer: Buffer, mime: string): any[] {
    const text = mime.includes('csv') || mime.includes('text/')
      ? buffer.toString('utf8')
      : null;
    if (text != null) {
      const parseCsvLine = (line: string): string[] => {
        const out: string[] = [];
        let cur = '';
        let inQ = false;
        for (const ch of line) {
          if (ch === '"') inQ = !inQ;
          else if (ch === ',' && !inQ) { out.push(cur.trim()); cur = ''; }
          else cur += ch;
        }
        out.push(cur.trim());
        return out;
      };
      const [head, ...lines] = text.split(/\r?\n/).filter((l) => l.trim());
      const CANON: Record<string, string> = {
        employeecode: 'employeeCode', code: 'employeeCode', employeeemail: 'employeeEmail', email: 'employeeEmail',
        leavetypecode: 'leaveTypeCode', leavetype: 'leaveTypeCode', type: 'leaveTypeCode',
        startdate: 'startDate', from: 'startDate', enddate: 'endDate', to: 'endDate',
        days: 'days', leavedays: 'days', halfday: 'halfDay', paid: 'paid',
        reason: 'reason', hrremarks: 'hrRemarks', approvalreference: 'approvalReference',
        documentkeys: 'documentKeys', documents: 'documentKeys',
      };
      const cols = parseCsvLine(head).map((h) => CANON[h.trim().toLowerCase().replace(/^\uFEFF/, '')] || h.trim());
      return lines.map((line) => {
        const vals = parseCsvLine(line);
        return Object.fromEntries(cols.map((c, i) => [c, vals[i] ?? '']));
      });
    }
    const XLSX = require('xlsx');
    const wb = XLSX.read(buffer, { type: 'buffer' });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  }

  /** Row shape: employeeCode|employeeEmail, leaveTypeCode, startDate, endDate, days, halfDay, paid, reason, hrRemarks, approvalReference */
  async previewHistorical(user: AuthUser, rowsRaw: any[], actorName?: string) {
    const isHrU = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHrU && !user.roles.includes('LEADERSHIP')) throw new ForbiddenException('HR/Director only');
    const types = await this.types.find().lean();
    const typeByCode = new Map(types.map((t: any) => [String(t.code).toUpperCase(), t]));
    const employees = await this.employees.list({ status: { $exists: true } });
    const rows: any[] = [];
    for (const raw of rowsRaw.slice(0, 500)) {
      const code = String(raw.employeeCode || raw.code || '').trim();
      const email = String(raw.employeeEmail || raw.email || '').trim().toLowerCase();
      const emp = (employees as any[]).find(
        (e) => (code && String(e.employeeCode).toUpperCase() === code.toUpperCase()) ||
          (email && String(e.officialEmail || e.personalEmail || '').toLowerCase() === email),
      );
      const typeCode = String(raw.leaveTypeCode || raw.type || raw.leaveType || '').trim().toUpperCase();
      const type = typeByCode.get(typeCode);
      const start = String(raw.startDate || raw.from || '').slice(0, 10);
      const end = String(raw.endDate || raw.to || raw.start || raw.startDate || '').slice(0, 10) || start;
      let days = Number(raw.days || raw.leaveDays || 0);
      const halfDay = String(raw.halfDay || '').toLowerCase() === 'true' || raw.halfDay === true || String(raw.halfDay) === '0.5';
      if (!days && halfDay) days = 0.5;
      const paid = String(raw.paid ?? 'true').toLowerCase() !== 'false';

      const row: any = { raw, employeeId: null, employeeName: null, leaveTypeId: null, start, end, days, halfDay, paid, status: 'VALID', issues: [] };
      if (!emp) { row.status = 'ERROR'; row.issues.push('Employee not found (match by employeeCode or employeeEmail)'); }
      else { row.employeeId = String(emp._id); row.employeeName = emp.fullName; }
      if (!type) { row.status = 'ERROR'; row.issues.push(`Unknown leave type "${typeCode}"`); }
      else row.leaveTypeId = String(type._id);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) { row.status = 'ERROR'; row.issues.push('Invalid date format (use YYYY-MM-DD)'); }
      if (!days || days <= 0) { row.status = 'ERROR'; row.issues.push('Days must be > 0'); }
      if (row.status === 'VALID') {
        const uniqueRef = `${row.employeeId}:${typeCode}:${start}:${end}`;
        row.uniqueRef = uniqueRef;
        if (await this.historical.findOne({ uniqueRef })) { row.status = 'DUPLICATE'; row.issues.push('Already imported historically'); }
        else {
          // reconcile: same employee+type overlapping an HRMS request → already recorded
          const overlap = await this.requests.findOne({
            employeeId: row.employeeId, status: { $in: ['APPROVED'] },
            startDate: { $lte: end }, endDate: { $gte: start },
          });
          if (overlap) { row.status = 'DUPLICATE_IN_HRMS'; row.issues.push('Overlaps an approved HRMS leave request — not deducted twice'); }
        }
      }
      rows.push(row);
    }
    // projected balances for valid rows
    const byEmp = new Map<string, number[]>();
    rows.filter((r) => r.status === 'VALID').forEach((r) => byEmp.set(r.employeeId, [...(byEmp.get(r.employeeId) || []), r.leaveTypeId]));
    const projections: any[] = [];
    for (const [empId, typeIds] of byEmp) {
      const balances = await this.balance(empId);
      projections.push({
        employeeId: empId,
        employeeName: rows.find((r) => r.employeeId === empId)?.employeeName,
        before: balances.map((b: any) => ({ code: b.code, available: b.available })),
      });
    }
    return {
      total: rows.length,
      valid: rows.filter((r) => r.status === 'VALID').length,
      duplicates: rows.filter((r) => r.status.startsWith('DUPLICATE')).length,
      errors: rows.filter((r) => r.status === 'ERROR').length,
      rows,
      projections,
    };
  }

  async confirmHistorical(user: AuthUser, rows: any[]) {
    const isHrU = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHrU && !user.roles.includes('LEADERSHIP')) throw new ForbiddenException('HR/Director only');
    const revalidated = await this.previewHistorical(user, rows.map((r) => r.raw));
    const valid = revalidated.rows.filter((r: any) => r.status === 'VALID');
    let imported = 0;
    for (const r of valid) {
      const raw = r.raw;
      try {
        await this.historical.create({
          employeeId: r.employeeId, leaveTypeId: r.leaveTypeId, startDate: r.start, endDate: r.end,
          halfDay: r.halfDay, days: r.days, paid: r.paid,
          reason: raw.reason || 'Historical leave (pre-HRMS)',
          documentKeys: String(raw.documentKeys || raw.documents || '').split(/[;,]/).map((x: string) => x.trim()).filter(Boolean),
          hrRemarks: raw.hrRemarks || '', approvalReference: raw.approvalReference || '',
          uniqueRef: r.uniqueRef, createdBy: user.userId, createdByName: user.name,
        });
        await this.ledger.create({
          employeeId: r.employeeId, leaveTypeId: r.leaveTypeId,
          date: r.start, type: 'USED', days: -r.days,
          uniqueRef: `HIST:${r.uniqueRef}`, refType: 'HISTORICAL',
          note: `Historical leave ${r.start}→${r.end} (${r.paid ? 'paid' : 'unpaid'})${raw.hrRemarks ? ` — ${raw.hrRemarks}` : ''}`,
          createdBy: user.userId,
        });
        imported++;
      } catch (e: any) {
        if (e?.code !== 11000) throw e; // duplicates silently skipped (idempotent)
      }
    }
    await this.audit.log({
      actorId: user.userId, action: 'LEAVE.HISTORICAL_IMPORTED', entity: 'historical_leave_entries',
      entityId: 'bulk', after: { imported, submitted: rows.length },
    });
    return { imported, skipped: rows.length - imported };
  }

  async listHistorical(user: AuthUser, employeeId?: string) {
    const isHrU = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHrU && !user.roles.includes('LEADERSHIP')) throw new ForbiddenException('HR/Director only');
    const q = employeeId ? { employeeId } : {};
    const rows = await this.historical.find(q).sort({ createdAt: -1 }).limit(500).lean();
    const types = await this.types.find().lean();
    const emps = await this.employees.list({ status: { $exists: true } });
    return rows.map((r: any) => ({
      ...r, id: String(r._id),
      leaveTypeCode: types.find((t: any) => String(t._id) === String(r.leaveTypeId))?.code,
      employeeName: (emps as any[]).find((e) => String(e._id) === String(r.employeeId))?.fullName,
    }));
  }

  /** Reverse a historical entry with mandatory justification. */
  async reverseHistorical(user: AuthUser, id: string, reason: string) {
    const isHrU = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHrU && !user.roles.includes('LEADERSHIP')) throw new ForbiddenException('HR/Director only');
    if (!reason?.trim() || reason.trim().length < 5) throw new BadRequestException('A justification is required to reverse a historical entry');
    const doc = await this.historical.findById(id);
    if (!doc) throw new NotFoundException('Historical entry not found');
    if (doc.status === 'REVERSED') throw new BadRequestException('Entry already reversed');
    doc.status = 'REVERSED';
    doc.reversal = { reason: reason.trim(), at: new Date(), byUserId: user.userId };
    await doc.save();
    await this.ledger.create({
      employeeId: doc.employeeId, leaveTypeId: doc.leaveTypeId, date: new Date().toISOString().slice(0, 10),
      type: 'REVERSAL', days: doc.days, uniqueRef: `HISTREV:${id}:${Date.now()}`,
      note: `Historical entry reversed: ${reason.trim()}`,
      createdBy: user.userId,
    });
    await this.audit.log({
      actorId: user.userId, action: 'LEAVE.HISTORICAL_REVERSED', entity: 'historical_leave_entries',
      entityId: id, after: { reason },
    });
    return { reversed: true };
  }

  /** Upload + preview in one step (file → rows → preview). */
  async previewHistoricalFile(user: AuthUser, file: Express.Multer.File) {
    const isHrU = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHrU && !user.roles.includes('LEADERSHIP')) throw new ForbiddenException('HR/Director only');
    if (!file) throw new BadRequestException('No file uploaded');
    const rows = this.parseHistoricalFile(file.buffer, file.mimetype);
    if (!rows.length) throw new BadRequestException('No data rows found in file');
    return this.previewHistorical(user, rows);
  }

  /** Full & final leave encashment projection (resignation-aware). */
  async encashment(user: AuthUser, employeeId: string) {
    const isHrU = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHrU && !user.roles.includes('LEADERSHIP')) throw new ForbiddenException('HR/Director only');
    const emp: any = await this.employees.findById(employeeId);
    if (!emp) throw new NotFoundException('Employee not found');
    const balances = await this.balance(employeeId);
    const pl = balances.find((b: any) => b.code === 'PL');
    const plType = await this.types.findOne({ code: 'PL' }).lean();
    const encashableDays = plType?.encashmentEligible === false ? 0 : Math.max(0, Math.min(pl?.available ?? 0, plType?.carryForwardLimit ?? 45));
    const annualCtc = Number((emp as any).annualCtc || 0);
    const perDay = annualCtc ? Math.round((annualCtc / 365) * 100) / 100 : 0;
    const resignation = await this.resignations.findOne({
      employeeId, status: { $nin: ['WITHDRAWN', 'REJECTED', 'CANCELLED'] },
    }).sort({ createdAt: -1 }).lean();
    return {
      employee: { id: employeeId, name: emp.fullName, annualCtc, lastWorkingDay: resignation?.lastWorkingDay || null },
      earnedLeaveBalance: pl?.available ?? 0,
      encashableDays,
      perDayRate: perDay,
      projectedEncashment: Math.round(encashableDays * perDay * 100) / 100,
      note: 'Encashment is capped at the PL carry-forward limit on a 365-day basis; final settlement may be adjusted per employment terms and statutory rules.',
      resignationActive: !!resignation,
    };
  }

  /** Seed statutory + policy leave types (idempotent). */
  async ensureDefaultTypes() {
    const seeds = [
      { code: 'PL', name: 'Privilege Leave', accrualMethod: 'ATTENDANCE_BASED', qualifyingDaysPerAccrualDay: 20, paid: true, minAdvanceNoticeDays: 10, maxOccasionsPerYear: 3, consecutiveDaysRequiringReview: 5, carryForwardLimit: 45, allowNegativeBalance: false, encashmentEligible: true, description: '1 day per 20 qualifying days worked. 10-day notice, 3 occasions/year, >5 consecutive days needs HR review, 45-day carry-forward.' },
      { code: 'SL', name: 'Sick & Personal Leave', accrualMethod: 'ANNUAL', annualQuota: 12, paid: true, medicalCertificateAfterDays: 3, carryForwardLimit: 0, allowHalfDay: true, description: '12 paid days per 12 months of continuous service. Certificate for 3+ consecutive days. No carry-forward.' },
      { code: 'ML', name: 'Menstrual Leave', accrualMethod: 'MONTHLY', accrualPerMonth: 1, annualQuota: 12, paid: true, statutoryProtected: true, allowHalfDay: true, carryForwardLimit: 0, description: 'One paid day per month (Karnataka). No carry-forward, no medical certificate, confidential.' },
      { code: 'LWP', name: 'Leave Without Pay', accrualMethod: 'ANNUAL', annualQuota: 0, paid: false, requireHrApproval: true, description: 'Unpaid leave via approval workflow after paid entitlements are considered.' },
      { code: 'MAT', name: 'Maternity Leave', accrualMethod: 'ANNUAL', annualQuota: 182, paid: true, statutoryProtected: true, requireHrApproval: true, description: 'Statutory maternity — configured separately, legally protected.' },
    ];
    for (const seed of seeds) {
      await this.types.updateOne({ code: seed.code }, { $setOnInsert: { ...seed, active: true } }, { upsert: true });
    }
  }

  async onModuleInit() {
    await this.ensureDefaultTypes().catch((e) => this.logger.warn(`type seed: ${e.message}`));
  }

  /** Cron: on the 1st of each month, accrue the previous month. Idempotent. */
  async monthlyAccrualCron() {
    const now = new Date();
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const period = prev.toISOString().slice(0, 7);
    await this.runAccrual(period, 'cron');
  }
}

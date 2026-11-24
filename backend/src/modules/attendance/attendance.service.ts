import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AttendancePolicy,
  AttendancePolicyDocument,
  AttendanceRegularization,
  AttendanceRegularizationDocument,
  AttendanceSession,
  AttendanceSessionDocument,
} from './attendance.schema';
import { evalCheckIn, evalDay, minutesBetween } from './attendance-policy.engine';
import { HolidaysService } from '../holidays/holidays.service';
import { DepartmentsService } from '../departments/departments.service';
import { EmployeesService } from '../employees/employees.service';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notification/notification.service';
import { AuthUser } from '../../common/constants';
import { ipInAnyRange, normalizeIp, workingDaysBetween } from '../../common/utils';
import { validateGeofence } from '../../common/geo.util';
import { Model as MongooseModel } from 'mongoose';

export function istDateKey(d: Date = new Date()): string {
  return new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

@Injectable()
export class AttendanceService {
  constructor(
    @InjectModel(AttendancePolicy.name) private policyModel: Model<AttendancePolicyDocument>,
    @InjectModel(AttendanceSession.name) private sessions: Model<AttendanceSessionDocument>,
    @InjectModel(AttendanceRegularization.name)
    private regs: Model<AttendanceRegularizationDocument>,
    private holidays: HolidaysService,
    private org: DepartmentsService,
    private employees: EmployeesService,
    private audit: AuditService,
    private notify: NotificationService,
    @InjectModel('WfhRequest') private wfhModel: MongooseModel<any>,
    @InjectModel('LeaveRequest') private leaveModel: MongooseModel<any>,
  ) {}

  async getPolicy(): Promise<AttendancePolicyDocument> {
    let doc = await this.policyModel.findOne();
    if (!doc) doc = await this.policyModel.create({});
    return doc;
  }

  async updatePolicy(patch: Partial<AttendancePolicy>) {
    const doc = await this.getPolicy();
    Object.assign(doc, patch);
    await doc.save();
    return doc;
  }

  async isWorkingDay(dateKey: string): Promise<boolean> {
    const policy = await this.getPolicy();
    const day = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
    if (!(policy.workweek || []).includes(day)) return false;
    const holiday = await this.holidays.isHoliday(dateKey);
    if (holiday && !holiday.optional) return false;
    return true;
  }

  async checkIn(user: AuthUser, body: { workMode: 'OFFICE' | 'WFH' | 'FIELD'; note?: string; latitude?: number; longitude?: number; gpsAccuracy?: number }, req: any) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile linked');
    const dateKey = istDateKey();
    const policy = await this.getPolicy();
    if (!(await this.isWorkingDay(dateKey))) {
      throw new BadRequestException('Today is not a working day (weekend or holiday)');
    }
    const existing = await this.sessions.findOne({ employeeId: user.employeeId, date: dateKey });
    if (existing && !existing.checkOutAt) {
      throw new BadRequestException('Already checked in — check out first');
    }
    if (existing?.checkOutAt) {
      throw new BadRequestException('Attendance already recorded for today');
    }

    const clientIp = normalizeIp(req?.ips?.[0] || req?.ip || '');
    const workMode = body.workMode || 'OFFICE';
    const sessionEvidence: any = {};

    // GPS Geofencing for OFFICE mode
    if (workMode === 'OFFICE') {
      const locations = await this.org.listLocations();
      const geoOffice = locations.find((l: any) => l.geofenceEnabled && l.latitude && l.longitude);
      if (geoOffice) {
        const result = validateGeofence(
          { latitude: body.latitude, longitude: body.longitude, accuracy: body.gpsAccuracy },
          {
            latitude: geoOffice.latitude,
            longitude: geoOffice.longitude,
            allowedRadiusMeters: geoOffice.allowedRadiusMeters,
            accuracyThresholdMeters: geoOffice.accuracyThresholdMeters,
            preferredAccuracyMeters: geoOffice.preferredAccuracyMeters,
            maxAccuracyMeters: geoOffice.maxAccuracyMeters,
          },
        );
        // Store geofence evidence regardless of outcome
        (sessionEvidence as any).gpsValidation = {
          officeId: String(geoOffice._id),
          distanceMeters: result.distanceMeters,
          reportedAccuracy: body.gpsAccuracy ?? null,
          withinGeofence: result.withinGeofence,
          accuracyAdequate: result.accuracyAdequate,
          reason: result.reason || 'OK',
          mode: geoOffice.monitoringMode ? 'MONITORING' : 'ENFORCED',
        };

        if (!result.valid && !geoOffice.monitoringMode) {
          if (result.reason === 'OUTSIDE_GEOFENCE') {
            throw new BadRequestException(
              'You do not appear to be at the office. Check-in is only available from the office. Please try again from the office, use WFH (requires approval), or contact HR for assistance.',
            );
          }
          if (result.reason === 'POOR_GPS_ACCURACY') {
            throw new BadRequestException(
              'We could not determine your location accurately. Please try again near a window or outdoors, or contact HR for assistance.',
            );
          }
          throw new BadRequestException(
            'Unable to verify your location. Please enable location services and retry, or contact HR for regularization.',
          );
        }
      }
      // Legacy: fall back to IP check if no geofence is configured
      else {
        const officeRanges = (await this.org.allOfficeRanges()).flatMap((l) => l.ranges);
        if (officeRanges.length > 0 && !ipInAnyRange(clientIp, officeRanges)) {
          throw new BadRequestException(
            `Location verification unavailable and network (${clientIp || 'unknown'}) is not an approved office range. Contact HR.`,
          );
        }
      }
    }

    // WFH mode: require approved WFH request
    if (workMode === 'WFH' && policy.wfhRequiresApproval) {
      const approved = await this.wfhModel.findOne({
        employeeId: user.employeeId,
        status: 'APPROVED',
        startDate: { $lte: dateKey },
        endDate: { $gte: dateKey },
      });
      if (!approved) {
        throw new BadRequestException(
          'No approved WFH request for today. Request WFH first or check in from the office.',
        );
      }
    }

    const now = new Date();
    const { status, lateMinutes } = evalCheckIn(now, policy);
    const session = await this.sessions.create({
      employeeId: user.employeeId,
      date: dateKey,
      workMode,
      checkInAt: now,
      checkInIp: clientIp,
      lateMinutes,
      status,
      note: body.note,
      ...(sessionEvidence.gpsValidation ? { gpsEvidence: sessionEvidence.gpsValidation } : {}),
    });
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'ATTENDANCE.CHECK_IN',
      entity: 'attendance_sessions',
      entityId: String(session._id),
      after: { date: dateKey, workMode, status, lateMinutes, ip: clientIp },
      ip: clientIp,
    });
    return session;
  }

  async checkOut(user: AuthUser, req: any) {
    const dateKey = istDateKey();
    const session = await this.sessions.findOne({
      employeeId: user.employeeId,
      date: dateKey,
      checkOutAt: { $exists: false },
    });
    if (!session) throw new BadRequestException('No active check-in to check out from');
    const policy = await this.getPolicy();
    const now = new Date();
    const clientIp = normalizeIp(req?.ips?.[0] || req?.ip || '');
    const day = evalDay(session.checkInAt, now, policy);
    session.checkOutAt = now;
    session.checkoutIp = clientIp;
    session.minutesWorked = day.minutesWorked ?? undefined;
    if (session.status !== 'REGULARIZED') session.status = day.status as any;
    await session.save();
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'ATTENDANCE.CHECK_OUT',
      entity: 'attendance_sessions',
      entityId: String(session._id),
      after: { minutesWorked: day.minutesWorked, status: day.status },
      ip: clientIp,
    });
    return session;
  }

  async today(user: AuthUser) {
    const dateKey = istDateKey();
    const session = await this.sessions.findOne({ employeeId: user.employeeId, date: dateKey });
    const holiday = await this.holidays.isHoliday(dateKey);
    const policy = await this.getPolicy();
    return {
      date: dateKey,
      isWorkingDay: await this.isWorkingDay(dateKey),
      holiday,
      shift: policy,
      session,
    };
  }

  private async annotateLeaveDays(employeeId: string, dates: string[]): Promise<Set<string>> {
    if (!dates.length) return new Set();
    const leaves = await this.leaveModel.find({
      employeeId,
      status: 'APPROVED',
      startDate: { $lte: dates[dates.length - 1] },
      endDate: { $gte: dates[0] },
    });
    const set = new Set<string>();
    for (const lv of leaves) {
      const start = new Date(`${lv.startDate}T00:00:00Z`);
      const end = new Date(`${lv.endDate}T00:00:00Z`);
      workingDaysBetween(start, end).forEach((d) => {
        const key = d.toISOString().slice(0, 10);
        if (dates.includes(key)) set.add(key);
      });
    }
    return set;
  }

  async history(user: AuthUser, from: string, to: string, employeeId?: string) {
    const empId = employeeId || user.employeeId!;
    if (empId !== user.employeeId) {
      await this.employees.assertCanView(user, empId);
    }
    const sessions = await this.sessions
      .find({ employeeId: empId, date: { $gte: from, $lte: to } })
      .sort({ date: 1 })
      .lean();
    const policy = await this.getPolicy();
    const start = new Date(`${from}T00:00:00Z`);
    const end = new Date(`${to}T00:00:00Z`);
    const workdays = workingDaysBetween(start, end, policy.workweek || [1, 2, 3, 4, 5]);
    const workdayKeys = workdays.map((d) => d.toISOString().slice(0, 10));
    const holidayMap = await this.holidays.holidayMap(Number(from.slice(0, 4)));
    const leaveDays = await this.annotateLeaveDays(empId, workdayKeys);

    const byDate = new Map(sessions.map((s) => [s.date, s]));
    const days = workdayKeys.map((key) => {
      const s: any = byDate.get(key);
      let dayType = 'WORKDAY';
      let status: string | null = null;
      if (holidayMap.has(key)) dayType = 'HOLIDAY';
      else if (leaveDays.has(key)) dayType = 'LEAVE';
      if (s) {
        status = s.status;
        if (status !== 'REGULARIZED' && s.checkOutAt === undefined) {
          const derived = evalDay(new Date(s.checkInAt), undefined, policy);
          status = derived.status;
        }
      }
      return {
        date: key,
        dayType,
        status,
        checkInAt: s?.checkInAt || null,
        checkOutAt: s?.checkOutAt || null,
        minutesWorked: s?.minutesWorked ?? null,
        lateMinutes: s?.lateMinutes ?? 0,
        workMode: s?.workMode || null,
        regularized: !!s?.regularized,
      };
    });

    const present = days.filter((d) => d.status && d.dayType === 'WORKDAY');
    const halfDays = present.filter((d) => d.status === 'HALF_DAY').length;
    const late = present.filter((d) => d.status === 'LATE_GRACE' || d.lateMinutes > 0).length;
    const missing = present.filter((d) => d.status === 'MISSING_CHECKOUT').length;
    const withHours = present.filter((d) => d.minutesWorked != null);
    const avgMinutes =
      withHours.length > 0
        ? Math.round(withHours.reduce((a, d) => a + (d.minutesWorked || 0), 0) / withHours.length)
        : 0;
    const avgCheckInMin = present.length
      ? Math.round(present.reduce((a, d) => a + (d.lateMinutes || 0), 0) / present.length)
      : 0;
    const workdayCount = days.filter((d) => d.dayType === 'WORKDAY').length;
    const attendancePct =
      workdayCount > 0
        ? Math.round(((present.length - halfDays * 0.5) / workdayCount) * 1000) / 10
        : 0;

    return {
      days,
      stats: {
        workingDays: workdayCount,
        presentDays: present.length,
        halfDays,
        lateArrivals: late,
        missingCheckout: missing,
        avgMinutesWorked: avgMinutes,
        avgLateMinutes: avgCheckInMin,
        attendancePercentage: attendancePct,
      },
    };
  }

  async teamAttendance(managerId: string, dateKey: string) {
    const team = await this.employees.directReports(managerId);
    const sessions = await this.sessions
      .find({ employeeId: { $in: team.map((t: any) => String(t._id)) }, date: dateKey })
      .lean();
    const byEmp = new Map(sessions.map((s: any) => [String(s.employeeId), s]));
    return team.map((t: any) => ({
      employee: { id: String(t._id), fullName: t.fullName, designation: t.designation },
      session: byEmp.get(String(t._id)) || null,
    }));
  }

  async dayOverview(dateKey: string) {
    const actives = await this.employees.list({ status: { $ne: 'EXITED' } });
    const sessions = await this.sessions.find({ date: dateKey }).lean();
    const byEmp = new Map(sessions.map((s: any) => [String(s.employeeId), s]));
    return actives.map((e: any) => ({
      employee: {
        id: String(e._id),
        fullName: e.fullName,
        designation: e.designation,
        departmentId: e.departmentId,
      },
      session: byEmp.get(String(e._id)) || null,
    }));
  }

  async createRegularization(user: AuthUser, dto: {
    sessionId?: string;
    date: string;
    type: string;
    reason: string;
    corrections?: { checkInAt?: string; checkOutAt?: string; workMode?: string };
  }) {
    const session = await this.sessions.findOne({
      employeeId: user.employeeId,
      date: dto.date,
    });
    if (!session && dto.type !== 'MISSING_CHECK_IN' && dto.type !== 'TECHNICAL') {
      throw new BadRequestException('No attendance session for that date');
    }
    const reg = await this.regs.create({
      employeeId: user.employeeId,
      sessionId: session ? String(session._id) : dto.sessionId,
      date: dto.date,
      type: dto.type,
      reason: dto.reason,
      corrections: dto.corrections || {},
      status: 'PENDING',
    });
    const emp = await this.employees.findById(user.employeeId!);
    if (emp?.managerId) {
      const managerUser = await this.employees.findById(emp.managerId);
      // notify manager user via employee → userId link
      if (managerUser?.userId) {
        await this.notify.push(
          managerUser.userId,
          'Attendance regularization request',
          `${emp.fullName} requested regularization for ${dto.date} (${dto.type})`,
          'APPROVAL',
          '/approvals',
        );
      }
    }
    return reg;
  }

  async listRegularizations(user: AuthUser, status?: string) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const filter: any = status ? { status } : {};
    if (!isHR) {
      // Managers see their team's requests; employees see their own
      if (user.roles.includes('MANAGER') && user.employeeId) {
        const team = await this.employees.directReports(user.employeeId);
        filter.employeeId = { $in: [user.employeeId, ...team.map((t: any) => String(t._id))] };
      } else {
        filter.employeeId = user.employeeId!;
      }
    }
    return this.regs.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  async decideRegularization(
    user: AuthUser,
    regId: string,
    decision: 'APPROVED' | 'REJECTED' | 'CLARIFY',
    comment?: string,
  ) {
    const reg = await this.regs.findById(regId);
    if (!reg) throw new NotFoundException('Regularization not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR) {
      const emp = await this.employees.findById(reg.employeeId);
      if (String(emp?.managerId) !== user.employeeId) {
        throw new ForbiddenException('Only the reporting manager or HR can decide');
      }
    }
    if (reg.status !== 'PENDING') throw new BadRequestException('Already decided');

    if (decision === 'CLARIFY') {
      reg.comments.push({ byId: user.userId, body: comment || '', at: new Date() });
      await reg.save();
      return reg;
    }
    reg.status = decision;
    reg.decidedBy = user.userId;
    reg.decidedAt = new Date();
    reg.comment = comment;

    if (decision === 'APPROVED') {
      const policy = await this.getPolicy();
      const session = reg.sessionId
        ? await this.sessions.findById(reg.sessionId)
        : null;
      const checkIn = reg.corrections?.checkInAt
        ? new Date(reg.corrections.checkInAt)
        : session?.checkInAt || new Date(`${reg.date}T04:00:00Z`);
      const checkOut = reg.corrections?.checkOutAt
        ? new Date(reg.corrections.checkOutAt)
        : session?.checkOutAt;
      const evaluated = evalDay(checkIn, checkOut, policy);
      const patch: any = {
        regularized: true,
        original: session
          ? {
              checkInAt: session.checkInAt,
              checkOutAt: session.checkOutAt,
              status: session.status,
              workMode: session.workMode,
            }
          : undefined,
        status: reg.corrections?.status || 'REGULARIZED',
        checkInAt: checkIn,
      };
      if (reg.corrections?.workMode) patch.workMode = reg.corrections.workMode;
      if (checkOut) {
        patch.checkOutAt = checkOut;
        patch.minutesWorked = minutesBetween(checkIn, checkOut);
      }
      await this.sessions.findOneAndUpdate(
        { employeeId: reg.employeeId, date: reg.date },
        { $set: patch },
        { upsert: true, new: true },
      );
    }
    await reg.save();

    const emp = await this.employees.findById(reg.employeeId);
    if (emp?.userId) {
      await this.notify.push(
        emp.userId,
        `Regularization ${decision.toLowerCase()}`,
        `${reg.date}: ${comment || 'no comment'}`,
        decision === 'APPROVED' ? 'SUCCESS' : 'WARNING',
        '/attendance',
      );
    }
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: `ATTENDANCE.REGULARIZATION_${decision}`,
      entity: 'attendance_regularizations',
      entityId: String(reg._id),
      before: { status: 'PENDING' },
      after: { status: decision, comment },
    });
    return reg;
  }

  /** HR manual override with mandatory reason (spec §7.5). */
  async override(
    user: AuthUser,
    employeeId: string,
    dateKey: string,
    patch: { checkInAt?: string; checkOutAt?: string; workMode?: string; status?: string },
    reason: string,
  ) {
    if (!reason || reason.trim().length < 5) {
      throw new BadRequestException('A reason of at least 5 characters is required for overrides');
    }
    const policy = await this.getPolicy();
    const checkIn = patch.checkInAt ? new Date(patch.checkInAt) : undefined;
    const existing = await this.sessions.findOne({ employeeId, date: dateKey });
    const finalIn = checkIn || existing?.checkInAt;
    const checkOut = patch.checkOutAt ? new Date(patch.checkOutAt) : existing?.checkOutAt;
    const evaluated = finalIn ? evalDay(finalIn, checkOut, policy) : null;
    const set: any = {
      source: 'HR_OVERRIDE',
      regularized: !!existing,
      original: existing
        ? {
            checkInAt: existing.checkInAt,
            checkOutAt: existing.checkOutAt,
            status: existing.status,
            workMode: existing.workMode,
          }
        : undefined,
      note: `HR override: ${reason}`,
    };
    if (finalIn) set.checkInAt = finalIn;
    if (checkOut) {
      set.checkOutAt = checkOut;
      set.minutesWorked = finalIn ? minutesBetween(finalIn, checkOut) : undefined;
    }
    if (patch.workMode) set.workMode = patch.workMode;
    set.status = patch.status || evaluated?.status || 'REGULARIZED';
    const session = await this.sessions.findOneAndUpdate(
      { employeeId, date: dateKey },
      { $set: set },
      { upsert: true, new: true },
    );
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'ATTENDANCE.HR_OVERRIDE',
      entity: 'attendance_sessions',
      entityId: String(session._id),
      before: existing ? { status: existing.status, checkInAt: existing.checkInAt } : undefined,
      after: { ...patch, reason },
    });
    return session;
  }
}

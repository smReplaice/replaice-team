import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import { EmailQueueService } from './email-queue.service';
import { Employee, EmployeeDocument } from '../employees/employee.schema';
import { OnboardingCase, OnboardingCaseDocument } from '../onboarding/onboarding.schema';
import { LeaveRequest, LeaveRequestDocument } from '../leave/leave.schema';
import { WfhRequest, WfhRequestDocument } from '../wfh/wfh.schema';
import { ReimbursementClaim, ReimbursementClaimDocument } from '../reimbursement/reimbursement.schema';
import { AttendanceSession, AttendanceSessionDocument } from '../attendance/attendance.schema';
import { UsersService } from '../users/users.service';

const dateKey = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return dateKey(d);
};

/**
 * Scheduled communications (spec §3): joining reminders, overdue approval
 * SLA reminders, attendance exception notices. All dispatched through the
 * outbox so they are idempotent (date-stamped event ids) and audited.
 */
@Injectable()
export class NotificationScheduler {
  private readonly logger = new Logger(NotificationScheduler.name);

  constructor(
    private queue: EmailQueueService,
    private users: UsersService,
    @InjectModel(Employee.name) private employees: Model<EmployeeDocument>,
    @InjectModel(OnboardingCase.name) private onboarding: Model<OnboardingCaseDocument>,
    @InjectModel(LeaveRequest.name) private leave: Model<LeaveRequestDocument>,
    @InjectModel(WfhRequest.name) private wfh: Model<WfhRequestDocument>,
    @InjectModel(ReimbursementClaim.name) private claims: Model<ReimbursementClaimDocument>,
    @InjectModel(AttendanceSession.name) private sessions: Model<AttendanceSessionDocument>,
  ) {}

  /** Joining reminders: 7 days → email HR + manager; 3 days → in-app only. */
  @Cron('0 * * * *')
  async joiningReminders() {
    const targets: { inDays: number; email: boolean }[] = [
      { inDays: 7, email: true },
      { inDays: 3, email: false },
    ];
    for (const t of targets) {
      const joiningDate = addDays(t.inDays);
      const cases = await this.onboarding.find({
        joiningDate,
        status: { $in: ['LOI_ACCEPTED', 'JOINING_DAY', 'BGV_CLEARED', 'LOI_SENT'] },
      });
      for (const c of cases) {
        const manager = c.managerId ? await this.employees.findById(c.managerId).catch(() => null) : null;
        const hrUsers = t.email ? await this.users.findEmailsByRoles(['HR_ADMIN', 'SUPER_ADMIN']) : [];
        const recipients = [
          ...(manager?.userId
            ? [{
                kind: 'inApp' as const,
                userId: manager.userId,
                title: `Joining in ${t.inDays} days — ${c.candidateName}`,
                message: `${c.designation} joins on ${c.joiningDate}. Complete provisioning tasks.`,
                category: 'HR_UPDATES',
                actionUrl: '/onboarding',
                relatedEntityType: 'onboarding_case',
                relatedEntityId: String(c._id),
              }]
            : []),
          ...(t.email
            ? [{
                kind: 'email' as const,
                templateKey: 'joining_instructions',
                to: hrUsers.map((u) => ({ email: u.email, userId: u.userId })),
                vars: {
                  candidateName: c.candidateName,
                  designation: c.designation,
                  joiningDate: c.joiningDate,
                  managerName: manager?.fullName || '—',
                },
                relatedEntityType: 'onboarding_case',
                relatedEntityId: String(c._id),
                category: 'HR_UPDATES',
              }]
            : []),
        ];
        if (recipients.length) {
          await this.queue.emit('employee.joining_soon', String(c._id), recipients, `${t.inDays}d-${dateKey(new Date())}`);
        }
      }
    }
  }

  /** Overdue approvals: leave / WFH / reimbursements pending > 48h. */
  @Cron('30 * * * *')
  async approvalSlaReminders() {
    const cutoff = new Date(Date.now() - 48 * 3600_000);
    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';

    const lateLeave = await this.leave.find({ status: 'PENDING_MANAGER', createdAt: { $lt: cutoff } }).limit(50);
    for (const r of lateLeave) {
      const emp = await this.employees.findById(r.employeeId).catch(() => null);
      const mgr = emp?.managerId ? await this.employees.findById(emp.managerId).catch(() => null) : null;
      if (mgr?.userId) {
        await this.queue.emit('leave.sla_reminder', String(r._id), [
          {
            kind: 'inApp',
            userId: mgr.userId,
            title: 'Approval overdue 48h+',
            message: `${emp?.fullName || 'Employee'}'s leave request (${r.startDate} → ${r.endDate}) needs your decision`,
            category: 'APPROVALS',
            actionUrl: '/approvals',
            relatedEntityType: 'leave_request',
            relatedEntityId: String(r._id),
          },
        ], dateKey(new Date()));
      }
    }

    const lateWfh = await this.wfh.find({ status: 'PENDING', createdAt: { $lt: cutoff } }).limit(50);
    for (const r of lateWfh) {
      const emp = await this.employees.findById(r.employeeId).catch(() => null);
      const mgr = emp?.managerId ? await this.employees.findById(emp.managerId).catch(() => null) : null;
      if (mgr?.userId) {
        await this.queue.emit('wfh.sla_reminder', String(r._id), [
          {
            kind: 'inApp',
            userId: mgr.userId,
            title: 'Approval overdue 48h+',
            message: `${emp?.fullName || 'Employee'}'s WFH request (${r.startDate} → ${r.endDate}) needs your decision`,
            category: 'APPROVALS',
            actionUrl: '/approvals',
            relatedEntityType: 'wfh_request',
            relatedEntityId: String(r._id),
          },
        ], dateKey(new Date()));
      }
    }

    const lateClaims = await this.claims.find({ status: 'PENDING_MANAGER', createdAt: { $lt: cutoff } }).limit(50);
    for (const c of lateClaims) {
      const emp = await this.employees.findById(c.employeeId).catch(() => null);
      const mgr = emp?.managerId ? await this.employees.findById(emp.managerId).catch(() => null) : null;
      if (mgr?.userId) {
        await this.queue.emit('reimbursement.sla_reminder', String(c._id), [
          {
            kind: 'inApp',
            userId: mgr.userId,
            title: 'Expense approval overdue 48h+',
            message: `${emp?.fullName || 'Employee'}'s claim ${c.claimNumber} (₹${c.claimedAmount}) awaits your review`,
            category: 'REIMBURSEMENTS',
            actionUrl: `${appUrl}/approvals`,
            relatedEntityType: 'reimbursement_claim',
            relatedEntityId: String(c._id),
          },
        ], dateKey(new Date()));
      }
    }
  }

  /** Attendance exceptions for yesterday: missing checkout notices (in-app only). */
  @Cron('0 18 * * *')
  async attendanceExceptions() {
    const yesterday = addDays(-1);
    const broken = await this.sessions.find({ date: yesterday, checkOutAt: { $exists: false } }).limit(200);
    for (const s of broken) {
      const emp = await this.employees.findById(s.employeeId).catch(() => null);
      if (emp?.userId) {
        await this.queue.emit('attendance.missing_checkout', String(s._id), [
          {
            kind: 'inApp',
            userId: emp.userId,
            title: 'Missing check-out yesterday',
            message: 'Your attendance shows a check-in without a check-out — file a regularization to correct it.',
            category: 'ATTENDANCE',
            actionUrl: '/attendance',
            relatedEntityType: 'attendance_session',
            relatedEntityId: String(s._id),
          },
        ], dateKey(new Date()));
      }
    }
  }
}

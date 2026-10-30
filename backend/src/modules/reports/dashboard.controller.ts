import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AttendanceService } from '../attendance/attendance.service';
import { LeaveService } from '../leave/leave.service';
import { WfhService } from '../wfh/wfh.service';
import { ReimbursementService } from '../reimbursement/reimbursement.service';
import { AnnouncementService } from '../announcement/announcement.service';
import { PerformanceService } from '../performance/performance.service';
import { EmployeesService } from '../employees/employees.service';
import { LeaveRequest, LeaveRequestDocument } from '../leave/leave.schema';
import { WfhRequest, WfhRequestDocument } from '../wfh/wfh.schema';

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private attendance: AttendanceService,
    private leave: LeaveService,
    private wfh: WfhService,
    private reimbursements: ReimbursementService,
    private announcements: AnnouncementService,
    private performance: PerformanceService,
    private employees: EmployeesService,
    @InjectModel(LeaveRequest.name) private leaveRequests: Model<LeaveRequestDocument>,
    @InjectModel(WfhRequest.name) private wfhRequests: Model<WfhRequestDocument>,
  ) {}

  /** One call to power the personalized employee dashboard (spec §6). */
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    if (!user.employeeId) {
      return { profile: null, note: 'No employee profile linked to this account' };
    }
    const now = new Date();
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10);
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
      .toISOString()
      .slice(0, 10);

    const employee = await this.employees.findById(user.employeeId);
    const manager = employee.managerId ? await this.employees.findById(employee.managerId) : null;
    const [today, monthAttendance, leaveBalances, wfhSummary, reimbursementStats, announcements, perf, approvals] =
      await Promise.all([
        this.attendance.today(user),
        this.attendance.history(user, first, last),
        this.leave.balance(user.employeeId),
        this.wfh.summary(user.employeeId),
        this.reimbursements.stats(user),
        this.announcements.listFor(user),
        this.performance.myDashboard(user),
        this.pendingApprovalsFor(user),
      ]);

    // Birthdays and work anniversaries this month (company feed, §6.6)
    const mm = now.toISOString().slice(5, 7);
    const team = await this.employees.list({ status: { $ne: 'EXITED' } }, 'fullName dob joiningDate');
    const birthdays = (team as any[])
      .filter((t) => t.dob && new Date(t.dob).toISOString().slice(5, 7) === mm)
      .map((t) => ({ name: t.fullName, day: new Date(t.dob).toISOString().slice(8, 10) }));
    const anniversaries = (team as any[])
      .filter((t) => new Date(t.joiningDate).toISOString().slice(5, 7) === mm)
      .map((t) => ({
        name: t.fullName,
        day: new Date(t.joiningDate).toISOString().slice(8, 10),
        years: now.getUTCFullYear() - new Date(t.joiningDate).getUTCFullYear(),
      }));

    return {
      profile: {
        name: employee.fullName,
        employeeCode: employee.employeeCode,
        designation: employee.designation,
        status: employee.status,
        managerName: manager?.fullName || null,
        photoKey: employee.photoKey || null,
      },
      attendance: {
        today: today.session,
        isWorkingDay: today.isWorkingDay,
        holiday: today.holiday,
        shift: today.shift,
        stats: monthAttendance.stats,
        days: monthAttendance.days,
      },
      leave: leaveBalances,
      wfh: wfhSummary,
      reimbursements: reimbursementStats,
      announcements: announcements.slice(0, 5),
      performance: perf,
      approvals,
      celebration: { birthdays, anniversaries },
    };
  }

  /** Pending approval counts for manager+ users (leave, WFH, reimbursements). */
  private async pendingApprovalsFor(user: AuthUser) {
    if (
      !user.roles.includes('MANAGER') &&
      !user.roles.includes('HR_ADMIN') &&
      !user.roles.includes('SUPER_ADMIN')
    ) {
      return null;
    }
    const teamIds = user.employeeId ? await this.employees.subtree(user.employeeId) : [];
    const [leaveCount, wfhCount, reimbRows] = await Promise.all([
      this.leaveRequests.countDocuments({ employeeId: { $in: teamIds }, status: 'PENDING_MANAGER' }),
      this.wfhRequests.countDocuments({ employeeId: { $in: teamIds }, status: 'PENDING' }),
      this.reimbursements.listClaims(user, 'pending-manager'),
    ]);
    const reimbCount = reimbRows.length;
    return {
      leave: leaveCount,
      wfh: wfhCount,
      reimbursements: reimbCount,
      total: leaveCount + wfhCount + reimbCount,
    };
  }
}

import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Employee, EmployeeDocument } from '../employees/employee.schema';
import { LeaveLedgerEntry, LeaveLedgerEntryDocument } from '../leave/leave.schema';
import { AttendanceSession, AttendanceSessionDocument } from '../attendance/attendance.schema';
import { ReimbursementClaim, ReimbursementClaimDocument } from '../reimbursement/reimbursement.schema';
import { OnboardingCase, OnboardingCaseDocument } from '../onboarding/onboarding.schema';
import { OffboardingCase, OffboardingCaseDocument } from '../offboarding/offboarding.schema';
import { DepartmentsService } from '../departments/departments.service';
import { AuthUser } from '../../common/constants';
import { toCsv } from './csv';

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Employee.name) private employeesModel: Model<EmployeeDocument>,
    @InjectModel(LeaveLedgerEntry.name) private ledger: Model<LeaveLedgerEntryDocument>,
    @InjectModel(AttendanceSession.name) private sessions: Model<AttendanceSessionDocument>,
    @InjectModel(ReimbursementClaim.name) private claims: Model<ReimbursementClaimDocument>,
    @InjectModel(OnboardingCase.name) private onboarding: Model<OnboardingCaseDocument>,
    @InjectModel(OffboardingCase.name) private offboarding: Model<OffboardingCaseDocument>,
    private departments: DepartmentsService,
  ) {}

  private assertHRorLeadership(user: AuthUser) {
    const ok = ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP', 'FINANCE'].some((r) => (user.roles as string[]).includes(r));
    if (!ok) throw new ForbiddenException('HR, Leadership or Finance only');
  }

  async headcount() {
    const [byDept, byStatus, joinersByMonth, departments, exitsByMonth] = await Promise.all([
      this.employeesModel.aggregate([
        { $match: { status: { $ne: 'EXITED' } } },
        { $group: { _id: '$departmentId', count: { $sum: 1 } } },
      ]),
      this.employeesModel.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      this.employeesModel.aggregate([
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$joiningDate' } }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      this.departments.listDepartments(),
      this.employeesModel.aggregate([
        { $match: { status: 'EXITED' } },
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$exitedAt' } }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
    ]);
    const activeTotal = byStatus.filter((s: any) => s._id !== 'EXITED').reduce((a: any, s: any) => a + s.count, 0);
    const exitedTotal = byStatus.find((s: any) => s._id === 'EXITED')?.count || 0;
    return {
      byDept: byDept.map((d) => ({
        department: departments.find((x: any) => String(x._id) === String(d._id))?.name || d._id,
        count: d.count,
      })),
      byStatus,
      joinersByMonth,
      exitsByMonth,
      total: activeTotal,
      servingNotice: byStatus.find((s: any) => s._id === 'NOTICE_PERIOD')?.count || 0,
      exitedTotal,
      attritionRate: activeTotal > 0 ? Math.round((exitedTotal / (activeTotal + exitedTotal)) * 1000) / 10 : 0,
    };
  }

  async leaveUtilization() {
    return this.ledger.aggregate([
      {
        $group: {
          _id: { type: '$type', leaveTypeId: '$leaveTypeId' },
          days: { $sum: '$days' },
          entries: { $sum: 1 },
        },
      },
      { $sort: { '_id.type': 1 } },
    ]);
  }

  async attendanceSummary(from: string, to: string) {
    const [byStatus, byMode, lateByEmployee] = await Promise.all([
      this.sessions.aggregate([
        { $match: { date: { $gte: from, $lte: to } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      this.sessions.aggregate([
        { $match: { date: { $gte: from, $lte: to } } },
        { $group: { _id: '$workMode', count: { $sum: 1 }, avgMinutes: { $avg: '$minutesWorked' } } },
      ]),
      this.sessions.aggregate([
        { $match: { date: { $gte: from, $lte: to }, lateMinutes: { $gt: 0 } } },
        { $group: { _id: '$employeeId', lateCount: { $sum: 1 }, avgLate: { $avg: '$lateMinutes' } } },
        { $sort: { lateCount: -1 } },
        { $limit: 20 },
      ]),
    ]);
    return { range: { from, to }, byStatus, byMode, lateByEmployee };
  }

  async reimbursements(from?: string, to?: string) {
    const match: any = {};
    if (from || to) {
      match.expenseDate = {};
      if (from) match.expenseDate.$gte = from;
      if (to) match.expenseDate.$lte = to;
    }
    const [byStatus, byMonth] = await Promise.all([
      this.claims.aggregate([
        { $match: match },
        { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$claimedAmount' } } },
      ]),
      this.claims.aggregate([
        { $match: match },
        {
          $group: {
            _id: { $substr: ['$expenseDate', 0, 7] },
            count: { $sum: 1 },
            amount: { $sum: '$claimedAmount' },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);
    return { byStatus, byMonth };
  }

  async lifecycle() {
    const [onboardingByStatus, exits] = await Promise.all([
      this.onboarding.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      this.offboarding.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);
    return { onboardingByStatus, exits };
  }

  async export(user: AuthUser, report: string): Promise<{ csv: string; filename: string }> {
    this.assertHRorLeadership(user);
    switch (report) {
      case 'employees': {
        const rows = await this.employeesModel
          .find({})
          .select('employeeCode fullName designation employmentType status joiningDate')
          .lean();
        return {
          csv: toCsv(
            rows.map((r: any) => ({
              code: r.employeeCode,
              name: r.fullName,
              designation: r.designation,
              employmentType: r.employmentType,
              status: r.status,
              joiningDate: r.joiningDate ? new Date(r.joiningDate).toISOString().slice(0, 10) : '',
            })),
          ),
          filename: 'employees.csv',
        };
      }
      case 'attendance': {
        const rows = await this.sessions.find({}).limit(5000).lean();
        return {
          csv: toCsv(
            rows.map((r: any) => ({
              date: r.date,
              employeeId: r.employeeId,
              workMode: r.workMode,
              status: r.status,
              lateMinutes: r.lateMinutes ?? 0,
              minutesWorked: r.minutesWorked ?? '',
            })),
          ),
          filename: 'attendance.csv',
        };
      }
      case 'reimbursements': {
        const rows = await this.claims.find({}).limit(5000).lean();
        return {
          csv: toCsv(
            rows.map((r: any) => ({
              claimNumber: r.claimNumber,
              employeeId: r.employeeId,
              title: r.title,
              expenseDate: r.expenseDate,
              claimedAmount: r.claimedAmount,
              approvedAmount: r.approvedAmount ?? '',
              status: r.status,
            })),
          ),
          filename: 'reimbursements.csv',
        };
      }
      default:
        throw new ForbiddenException(`Unknown report: ${report}`);
    }
  }
}

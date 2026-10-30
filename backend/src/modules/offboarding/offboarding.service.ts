import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  EXIT_TASKS,
  OffboardingCase,
  OffboardingCaseDocument,
  Resignation,
  ResignationDocument,
} from './offboarding.schema';
import { assertTransition } from '../../common/state-machine';
import { EmployeesService } from '../employees/employees.service';
import { DocumentsService } from '../documents/documents.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { S3Service } from '../uploads/s3.service';
import { AssetService } from '../assets/asset.service';
import { AuthUser } from '../../common/constants';

const DEFAULT_NOTICE_DAYS = 60;

@Injectable()
export class OffboardingService {
  constructor(
    @InjectModel(Resignation.name) private resignations: Model<ResignationDocument>,
    @InjectModel(OffboardingCase.name) private cases: Model<OffboardingCaseDocument>,
    private employees: EmployeesService,
    private documents: DocumentsService,
    private notify: NotificationService,
    private queue: EmailQueueService,
    private s3: S3Service,
    private assets: AssetService,
    private audit: AuditService,
    private users: UsersService,
  ) {}

  async submitResignation(
    user: AuthUser,
    dto: { resignationDate: string; proposedLastWorkingDay: string; reason: string; comments?: string; attachmentKey?: string },
  ) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    const employee = await this.employees.findById(user.employeeId);
    if (employee.status === 'EXITED') throw new BadRequestException('Already exited');
    const existing = await this.resignations.findOne({ employeeId: user.employeeId, status: { $in: ['PENDING', 'ACCEPTED'] } });
    if (existing) throw new BadRequestException('An active resignation already exists');
    const res = await this.resignations.create({ ...dto, employeeId: user.employeeId, status: 'PENDING' });
    if (employee.managerId) {
      const manager = await this.employees.findById(employee.managerId);
      if (manager?.userId) {
        await this.queue.emit('employee.resignation_submitted', String(res._id), [
          {
            kind: 'inApp',
            userId: manager.userId,
            title: 'Resignation submitted',
            message: `${employee.fullName} proposed LWD ${dto.proposedLastWorkingDay}`,
            category: 'HR_UPDATES',
            actionUrl: '/approvals',
            relatedEntityType: 'resignation',
            relatedEntityId: String(res._id),
          },
        ]);
      }
    }
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'OFFBOARDING.RESIGNATION_SUBMITTED',
      entity: 'resignations',
      entityId: String(res._id),
      after: { proposedLastWorkingDay: dto.proposedLastWorkingDay },
    });
    return res;
  }

  async listResignations(user: AuthUser) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const q: any = {};
    if (!isHR) {
      if (user.roles.includes('MANAGER') && user.employeeId) {
        const team = await this.employees.subtree(user.employeeId);
        q.employeeId = { $in: [user.employeeId, ...team] };
      } else {
        q.employeeId = user.employeeId;
      }
    }
    const rows = await this.resignations.find(q).sort({ createdAt: -1 }).lean();
    const emps = await this.employees.findByIds([...new Set(rows.map((r: any) => String(r.employeeId)))]);
    return rows.map((r: any) => ({
      ...r,
      id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
    }));
  }

  async managerAck(
    user: AuthUser,
    resignationId: string,
    dto: { comment?: string; handoverRequirements?: string },
  ) {
    const res = await this.resignations.findById(resignationId);
    if (!res) throw new NotFoundException('Resignation not found');
    const employee = await this.employees.findById(res.employeeId);
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR && String(employee?.managerId) !== user.employeeId) {
      throw new ForbiddenException('Only the reporting manager or HR can acknowledge');
    }
    if (res.status !== 'PENDING') throw new BadRequestException('Already acknowledged');
    res.status = 'ACCEPTED'; // manager acknowledgement accepts the resignation
    res.managerAck = {
      byUserId: user.userId,
      comment: dto.comment,
      handoverRequirements: dto.handoverRequirements,
      at: new Date(),
    };
    await res.save();
    const hrIds = await this.users.findIdsByRoles(['HR_ADMIN', 'SUPER_ADMIN']);
    await this.notify.pushMany(
      hrIds,
      'Resignation acknowledged — HR confirmation needed',
      `${employee.fullName}: confirm final working date`,
      'APPROVAL',
      '/offboarding',
    );
    return res;
  }

  async hrConfirm(
    user: AuthUser,
    resignationId: string,
    dto: { confirmedLastWorkingDay: string; noticePeriodDays?: number },
  ) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR) throw new ForbiddenException('HR only');
    const res = await this.resignations.findById(resignationId);
    if (!res) throw new NotFoundException('Resignation not found');
    if (res.status !== 'ACCEPTED') throw new BadRequestException('Manager acknowledgement pending');

    // Notice-period validation (default policy: 60 days)
    const resDate = new Date(`${res.resignationDate}T00:00:00Z`);
    const lwd = new Date(`${dto.confirmedLastWorkingDay}T00:00:00Z`);
    const noticeDays = dto.noticePeriodDays ?? DEFAULT_NOTICE_DAYS;
    const actualDays = Math.round((lwd.getTime() - resDate.getTime()) / 86400000);
    if (actualDays < noticeDays - 30) {
      throw new BadRequestException(
        `Confirmed LWD gives ${actualDays} days notice; policy requires ${noticeDays} (shortfall > 30 days needs explicit waiver approval)`,
      );
    }
    res.hrConfirm = {
      byUserId: user.userId,
      confirmedLastWorkingDay: dto.confirmedLastWorkingDay,
      noticePeriodDays: noticeDays,
      at: new Date(),
    };
    await res.save();

    const employee = await this.employees.findById(res.employeeId);
    await this.employees.update(res.employeeId, { status: 'NOTICE_PERIOD', lastWorkingDate: lwd });

    const year = new Date().getUTCFullYear();
    const count = await this.cases.countDocuments({ caseNumber: { $regex: `^EXIT-${year}` } });
    const managerUserId = employee?.managerId
      ? (await this.employees.findById(employee.managerId))?.userId
      : undefined;
    const exitingUser = employee?.userId;
    const created = await this.cases.create({
      caseNumber: `EXIT-${year}-${String(count + 1).padStart(4, '0')}`,
      employeeId: res.employeeId,
      resignationId: String(res._id),
      confirmedLastWorkingDay: dto.confirmedLastWorkingDay,
      status: 'IN_PROGRESS',
      tasks: EXIT_TASKS.map((t) => ({
        ...t,
        status: 'PENDING',
        ownerUserId:
          t.ownerRole === 'EMPLOYEE' ? exitingUser : t.ownerRole === 'MANAGER' ? managerUserId : undefined,
      })),
    });
    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    await this.queue.emit('resignation.hr_confirmed', String(res._id), [
      ...(employee.userId
        ? [{
            kind: 'inApp' as const,
            userId: employee.userId,
            title: 'Last working day confirmed',
            message: `Your last working day is ${dto.confirmedLastWorkingDay}. Exit checklist has been shared.`,
            category: 'HR_UPDATES',
            actionUrl: '/offboarding',
            relatedEntityType: 'resignation',
            relatedEntityId: String(res._id),
          },
          {
            kind: 'email' as const,
            templateKey: 'resignation_acknowledgement',
            to: [{ email: employee.officialEmail || employee.personalEmail || '', userId: employee.userId }],
            vars: {
              employeeName: employee.fullName,
              lastWorkingDay: dto.confirmedLastWorkingDay,
              managerName: (await this.employees.findById(employee.managerId || ''))?.fullName || 'your manager',
            },
            relatedEntityType: 'resignation',
            relatedEntityId: String(res._id),
            category: 'HR_UPDATES',
          }]
        : []),
    ]);
    await this.notify.pushMany(
      await this.users.findIdsByRoles(['HR_ADMIN', 'SUPER_ADMIN']),
      'Offboarding case created',
      `${employee.fullName} — LWD ${dto.confirmedLastWorkingDay}`,
      'INFO',
      '/offboarding',
    );
    await this.audit.log({
      actorId: user.userId,
      action: 'OFFBOARDING.HR_CONFIRMED',
      entity: 'resignations',
      entityId: String(res._id),
      after: { confirmedLastWorkingDay: dto.confirmedLastWorkingDay },
    });
    return created;
  }

  /** Offboarding dashboard stats. */
  async dashboard() {
    const [resignations, cases] = await Promise.all([
      this.resignations.find({ status: { $in: ['PENDING', 'ACCEPTED'] } }).lean(),
      this.cases.find().lean(),
    ]);
    const empIds = [...new Set([...resignations.map((r: any) => String(r.employeeId)), ...cases.map((c: any) => String(c.employeeId))])];
    const emps = empIds.length ? await this.employees.findByIds(empIds) : [];
    const today = new Date().toISOString().slice(0, 10);
    return {
      pendingApprovals: resignations.filter((r: any) => r.status === 'PENDING').length,
      servingNotice: cases.filter((c: any) => c.status === 'IN_PROGRESS' && c.confirmedLastWorkingDay > today).length,
      upcomingLwd: cases.filter((c: any) => {
        if (c.status !== 'IN_PROGRESS') return false;
        const days = Math.round((new Date(c.confirmedLastWorkingDay).getTime() - new Date(today).getTime()) / 86400000);
        return days >= 0 && days <= 14;
      }).length,
      pendingClearance: cases.filter((c: any) =>
        c.status === 'IN_PROGRESS' && (c.tasks || []).some((t: any) => t.status !== 'DONE'),
      ).length,
      settlementPending: cases.filter((c: any) => c.status === 'IN_PROGRESS' && !c.settlement).length,
      completed: cases.filter((c: any) => c.status === 'COMPLETED').length,
      recent: [...resignations.map((r: any) => ({
        type: 'RESIGNATION',
        id: String(r._id),
        employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
        departmentId: emps.find((e: any) => String(e._id) === String(r.employeeId))?.departmentId,
        managerId: emps.find((e: any) => String(e._id) === String(r.employeeId))?.managerId,
        resignationDate: r.resignationDate,
        proposedLwd: r.proposedLastWorkingDay,
        confirmedLwd: r.hrConfirm?.confirmedLastWorkingDay,
        status: r.status,
        approvalStage: r.managerAck ? (r.hrConfirm ? (r.directorApproval ? 'DIRECTOR_APPROVED' : 'DIRECTOR_PENDING') : 'HR_PENDING') : 'MANAGER_PENDING',
      })), ...cases.map((c: any) => ({
        type: 'OFFBOARDING_CASE',
        id: String(c._id),
        caseNumber: c.caseNumber,
        employeeName: emps.find((e: any) => String(e._id) === String(c.employeeId))?.fullName,
        departmentId: emps.find((e: any) => String(e._id) === String(c.employeeId))?.departmentId,
        managerId: emps.find((e: any) => String(e._id) === String(c.employeeId))?.managerId,
        confirmedLwd: c.confirmedLastWorkingDay,
        status: c.status,
        tasksDone: (c.tasks || []).filter((t: any) => t.status === 'DONE').length,
        tasksTotal: (c.tasks || []).length,
        settlementDone: !!c.settlement,
      }))].slice(0, 20),
    };
  }

  /** Employee self-view of their resignation + offboarding. */
  async myOffboarding(user: AuthUser) {
    if (!user.employeeId) return null;
    const resignation = await this.resignations
      .findOne({ employeeId: user.employeeId, status: { $in: ['PENDING', 'ACCEPTED'] } })
      .lean();
    const offboardingCase = await this.cases.findOne({ employeeId: user.employeeId, status: { $ne: 'COMPLETED' } }).lean();
    const emp = await this.employees.findById(user.employeeId).catch(() => null);
    // notice period from employment terms (default 60 days)
    const noticeDays = 60;
    const joiningDate = emp?.joiningDate ? new Date(emp.joiningDate) : null;
    const proposedLwd = resignation?.proposedLastWorkingDay;
    let shortfall = 0;
    if (resignation?.resignationDate && proposedLwd) {
      const notice = Math.round((new Date(proposedLwd).getTime() - new Date(resignation.resignationDate).getTime()) / 86400000);
      shortfall = Math.max(0, noticeDays - notice);
    }
    return {
      resignation: resignation ? { ...resignation, id: String(resignation._id) } : null,
      offboardingCase: offboardingCase ? { ...offboardingCase, id: String(offboardingCase._id) } : null,
      noticePeriodDays: noticeDays,
      noticeShortfallDays: shortfall,
      managerName: emp?.managerId ? (await this.employees.findById(emp.managerId).catch(() => null))?.fullName : null,
    };
  }

  /** Director final approval on a resignation. */
  async directorApprove(user: AuthUser, resignationId: string, approve: boolean, comment?: string) {
    const isDirector = user.roles.includes('SUPER_ADMIN') || user.roles.includes('LEADERSHIP');
    if (!isDirector) throw new ForbiddenException('Directors only');
    const res = await this.resignations.findById(resignationId);
    if (!res) throw new NotFoundException('Resignation not found');
    if (!res.hrConfirm) throw new BadRequestException('HR confirmation must happen before director approval');
    res.directorApproval = {
      byUserId: user.userId,
      approved: approve,
      comment,
      at: new Date(),
    };
    if (approve) {
      res.status = 'ACCEPTED';
      // create the offboarding case with tasks (reuses hrConfirm's creation logic)
      const employee = await this.employees.findById(res.employeeId);
      const year = new Date().getUTCFullYear();
      const count = await this.cases.countDocuments({ caseNumber: { $regex: `^EXIT-${year}` } });
      const managerUserId = employee?.managerId
        ? (await this.employees.findById(employee.managerId))?.userId
        : undefined;
      const exitingUser = employee?.userId;
      const created = await this.cases.create({
        caseNumber: `EXIT-${year}-${String(count + 1).padStart(4, '0')}`,
        employeeId: res.employeeId,
        resignationId: String(res._id),
        confirmedLastWorkingDay: res.hrConfirm.confirmedLastWorkingDay,
        status: 'IN_PROGRESS',
        tasks: EXIT_TASKS.map((t) => ({
          ...t,
          status: 'PENDING',
          ownerUserId:
            t.ownerRole === 'EMPLOYEE' ? exitingUser : t.ownerRole === 'MANAGER' ? managerUserId : undefined,
        })),
      });
      // add asset-return tasks
      const assigned = await this.assets.list({ assignedTo: res.employeeId }).catch(() => []);
      for (const asset of assigned) {
        await this.cases.updateOne(
          { _id: created._id },
          { $push: { tasks: { ownerRole: 'IT', code: `ASSET_RETURN_${asset.assetTag}`, title: `Collect ${asset.name} (${asset.assetTag})`, status: 'PENDING' } } },
        );
      }
    } else {
      res.status = 'REJECTED';
    }
    await res.save();
    // notify employee
    const emp = await this.employees.findById(res.employeeId).catch(() => null);
    if (emp?.userId) {
      await this.notify.push(emp.userId,
        `Resignation ${approve ? 'approved' : 'rejected'} by director`,
        approve ? 'Offboarding process initiated' : comment || '',
        approve ? 'SUCCESS' : 'WARNING', '/offboarding/my');
    }
    return res;
  }

  /** Employee withdraws their resignation (before HR confirmation). */
  async withdraw(user: AuthUser, resignationId: string, reason: string) {
    const res = await this.resignations.findById(resignationId);
    if (!res) throw new NotFoundException('Resignation not found');
    if (String(res.employeeId) !== user.employeeId) throw new ForbiddenException();
    if (res.hrConfirm) throw new BadRequestException('Cannot withdraw after HR confirmation');
    res.withdrawalRequest = { reason, at: new Date(), status: 'PENDING' };
    await res.save();
    return res;
  }

  /** Populate asset-return tasks when creating an offboarding case. */
  private async addAssetTasks(caseDoc: any) {
    const assigned = await this.assets.list({ assignedTo: String(caseDoc.employeeId) }).catch(() => []);
    for (const asset of assigned) {
      caseDoc.tasks.push({
        ownerRole: 'IT',
        code: `ASSET_RETURN_${asset.assetTag}`,
        title: `Collect ${asset.name} (${asset.assetTag})`,
        status: 'PENDING',
      });
    }
    return caseDoc;
  }

  async listCases() {
    const rows = await this.cases.find().sort({ createdAt: -1 }).lean();
    const emps = await this.employees.findByIds([...new Set(rows.map((r: any) => String(r.employeeId)))]);
    return rows.map((r: any) => ({
      ...r,
      id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
      designation: emps.find((e: any) => String(e._id) === String(r.employeeId))?.designation,
    }));
  }

  async getCase(id: string) {
    const doc = await this.cases.findById(id);
    if (!doc) throw new NotFoundException('Case not found');
    return doc;
  }

  async completeTask(user: AuthUser, caseId: string, taskCode: string, note?: string) {
    const doc = await this.getCase(caseId);
    const task = doc.tasks.find((t) => t.code === taskCode);
    if (!task) throw new NotFoundException('Task not found');
    if (task.status === 'DONE') throw new BadRequestException('Task already done');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR && task.ownerUserId && task.ownerUserId !== user.userId) {
      throw new ForbiddenException('This task belongs to someone else');
    }
    task.status = 'DONE';
    task.completedAt = new Date();
    task.note = note;
    await doc.save();
    await this.audit.log({
      actorId: user.userId,
      action: 'OFFBOARDING.TASK_COMPLETED',
      entity: 'offboarding_cases',
      entityId: caseId,
      after: { taskCode },
    });
    return doc;
  }

  async settle(
    user: AuthUser,
    caseId: string,
    dto: { leaveEncashmentDays?: number; pendingReimbursements?: number; recoveries?: number; notes?: string },
  ) {
    const isHRorFin =
      user.roles.includes('HR_ADMIN') ||
      user.roles.includes('SUPER_ADMIN') ||
      user.roles.includes('FINANCE');
    if (!isHRorFin) throw new ForbiddenException('HR or Finance only');
    const doc = await this.getCase(caseId);
    assertTransition('offboarding', doc.status, 'SETTLED');
    const encash = dto.leaveEncashmentDays || 0;
    const reimb = dto.pendingReimbursements || 0;
    const recov = dto.recoveries || 0;
    const dailyCtc = 0; // salary math intentionally left to payroll; settlement records structure only
    doc.settlement = {
      leaveEncashmentDays: encash,
      pendingReimbursements: reimb,
      recoveries: recov,
      netPayable: reimb - recov,
      notes: dto.notes,
      settledAt: new Date(),
      settledBy: user.userId,
    };
    doc.status = 'SETTLED';
    await doc.save();
    await this.audit.log({
      actorId: user.userId,
      action: 'OFFBOARDING.SETTLED',
      entity: 'offboarding_cases',
      entityId: caseId,
      after: doc.settlement,
    });
    return doc;
  }

  /** Generate exit letters and deactivate the employee. */
  async deactivate(user: AuthUser, caseId: string) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR) throw new ForbiddenException('HR only');
    const doc = await this.getCase(caseId);
    if (doc.status !== 'SETTLED') throw new BadRequestException('Settlement must be recorded first');
    assertTransition('offboarding', doc.status, 'COMPLETED');
    const employee = await this.employees.findById(doc.employeeId);
    const data = {
      employee_name: employee.fullName,
      employee_code: employee.employeeCode,
      designation: employee.designation,
      department: '',
      joining_date: new Date(employee.joiningDate).toISOString().slice(0, 10),
      last_working_date: doc.confirmedLastWorkingDay,
      issue_date: new Date().toISOString().slice(0, 10),
    };
    const relieving = await this.documents.generate({
      type: 'RELIEVING_LETTER',
      data,
      employeeId: doc.employeeId,
      caseId,
      context: doc.caseNumber,
    });
    const experience = await this.documents.generate({
      type: 'EXPERIENCE_LETTER',
      data,
      employeeId: doc.employeeId,
      caseId,
      context: doc.caseNumber,
    });
    doc.relievingDocKey = relieving.pdfKey;
    doc.experienceDocKey = experience.pdfKey;
    doc.status = 'COMPLETED';
    doc.deactivatedAt = new Date();
    await doc.save();

    // Deactivate access but PRESERVE history (spec §15.5)
    // Reassign direct reports to the exiting employee's manager before deactivation
    const exitingEmp = await this.employees.findById(doc.employeeId).catch(() => null);
    if (exitingEmp?.managerId) {
      const reports = await this.employees.directReports(doc.employeeId).catch(() => []);
      for (const report of reports as any[]) {
        await this.employees.update(String(report._id), { managerId: String(exitingEmp.managerId) }).catch(() => undefined);
      }
    }
    await this.employees.update(doc.employeeId, {
      status: 'EXITED',
      archived: false,
      exitedAt: new Date(),
      exitDate: doc.confirmedLastWorkingDay,
      exitType: 'RESIGNATION',
      exitReason: 'Resignation accepted',
      clearanceStatus: doc.settlement ? 'COMPLETED' : 'IN_PROGRESS',
    });
    if (employee.userId) {
      await this.users.update(employee.userId, { status: 'DISABLED', refreshTokenHash: '' });
    }
    const relievingPdfUrl = await this.s3.presignDownload(relieving.pdfKey, 3600).catch(() => undefined);
    const experiencePdfUrl = await this.s3.presignDownload(experience.pdfKey, 3600).catch(() => undefined);
    if (employee.userId) {
      await this.queue.emit('relieving_letter.available', String(doc._id), [
        {
          kind: 'inApp',
          userId: employee.userId,
          title: 'Relieving & experience letters ready',
          message: 'Your exit documents are attached to the email we just sent.',
          category: 'HR_UPDATES',
          relatedEntityType: 'offboarding_case',
          relatedEntityId: String(doc._id),
        },
        {
          kind: 'email',
          templateKey: 'relieving_letter_available',
          to: [{ email: employee.personalEmail || employee.officialEmail || '', userId: employee.userId }],
          vars: {
            employeeName: employee.fullName,
            lastWorkingDay: doc.confirmedLastWorkingDay,
          },
          attachments: [
            ...(relievingPdfUrl ? [{ filename: 'relieving-letter.pdf', contentType: 'application/pdf', url: relievingPdfUrl }] : []),
            ...(experiencePdfUrl ? [{ filename: 'experience-letter.pdf', contentType: 'application/pdf', url: experiencePdfUrl }] : []),
          ],
          relatedEntityType: 'offboarding_case',
          relatedEntityId: String(doc._id),
          category: 'HR_UPDATES',
        },
      ]);
    }
    await this.audit.log({
      actorId: user.userId,
      action: 'OFFBOARDING.DEACTIVATED',
      entity: 'offboarding_cases',
      entityId: caseId,
      after: { employeeId: doc.employeeId, userId: employee.userId },
    });
    return { case: doc, relieving, experience };
  }
}

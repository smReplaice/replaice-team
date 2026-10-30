import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import {
  ApmEmployeeMapping, ApmEmployeeMappingDocument,
  ApmWorkItemSnapshot, ApmWorkItemSnapshotDocument,
  ApmSyncCheckpoint, ApmSyncCheckpointDocument,
  TaskPerformanceFeedback, TaskPerformanceFeedbackDocument,
} from './apm.schema';
import { ApmPgAdapter } from './apm-pg.adapter';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/constants';
import { Department, DepartmentDocument } from '../departments/organization.schema';

const isHRorDir = (u: AuthUser) => u.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));

@Injectable()
export class ApmService {
  private readonly logger = new Logger(ApmService.name);
  private syncing = false;

  constructor(
    @InjectModel(ApmEmployeeMapping.name) private mappings: Model<ApmEmployeeMappingDocument>,
    @InjectModel(ApmWorkItemSnapshot.name) private items: Model<ApmWorkItemSnapshotDocument>,
    @InjectModel(ApmSyncCheckpoint.name) private checkpoints: Model<ApmSyncCheckpointDocument>,
    @InjectModel(TaskPerformanceFeedback.name) private feedback: Model<TaskPerformanceFeedbackDocument>,
    @InjectModel('PerformanceGoal') private goals: Model<any>,
    @InjectModel('PerformanceAssessment') private assessModel: Model<any>,
    @InjectModel(Department.name) private deptModel: Model<DepartmentDocument>,
    private pg: ApmPgAdapter,
    private employees: EmployeesService,
    private queue: EmailQueueService,
    private audit: AuditService,
  ) {}

  // ---------- integration status ----------
  async status() {
    const checkpoint = await this.checkpoints.findOne({ syncKey: 'work-items' }).lean();
    const mappingCounts = await this.mappings.aggregate([{ $group: { _id: '$mappingStatus', count: { $sum: 1 } } }]);
    const itemCount = await this.items.countDocuments();
    return {
      configured: this.pg.configured,
      connected: this.pg.configured ? await this.pg.testConnection().catch(() => false) : false,
      schemaVerified: checkpoint?.schemaVerified || false,
      schemaReport: checkpoint?.schemaReport || null,
      lastSyncAt: checkpoint?.lastSyncAt || null,
      lastRunStatus: checkpoint?.lastRunStatus || 'NEVER_RUN',
      lastError: checkpoint?.lastError || null,
      itemsSynced: itemCount,
      mappingCounts,
    };
  }

  // ---------- schema discovery (spec §2) ----------
  async verifySchema() {
    const report = await this.pg.discoverSchema();
    await this.checkpoints.updateOne(
      { syncKey: 'schema' },
      { $set: { schemaVerified: report.verified, schemaReport: report.report, updatedAt: new Date() } },
      { upsert: true },
    );
    return report;
  }

  // ---------- employee mapping (spec §3) ----------
  async syncMappings(user?: AuthUser) {
    const apmUsers = await this.pg.fetchUsers();
    const hrEmployees = await this.employees.list({ status: { $ne: 'EXITED' } });
    const byEmail = new Map(
      hrEmployees
        .filter((e: any) => e.officialEmail)
        .map((e: any) => [String(e.officialEmail).toLowerCase().trim(), e]),
    );
    let matched = 0;
    for (const apm of apmUsers) {
      const email = String(apm.email).toLowerCase().trim();
      const emp = byEmail.get(email);
      if (emp) {
        await this.mappings.updateOne(
          { employeeId: String(emp._id) },
          {
            $set: {
              apmUserId: apm.id,
              apmEmail: email,
              mappingStatus: 'MATCHED',
              ...(user ? { verifiedAt: new Date(), verifiedBy: user.userId } : {}),
            },
          },
          { upsert: true },
        );
        matched++;
      }
    }
    await this.audit.log({
      actorId: user?.userId,
      action: 'APM.MAPPING_SYNC',
      entity: 'apm_employee_mappings',
      after: { apmUsers: apmUsers.length, matched },
    });
    return { apmUsers: apmUsers.length, matched };
  }

  async listMappings() {
    const rows = await this.mappings.find().lean();
    const emps = await this.employees.findByIds([...new Set(rows.map((r: any) => String(r.employeeId)))]);
    return rows.map((r: any) => ({
      ...r, id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
      officialEmail: emps.find((e: any) => String(e._id) === String(r.employeeId))?.officialEmail,
    }));
  }

  async updateMapping(user: AuthUser, id: string, patch: { apmUserId?: string; mappingStatus?: string }) {
    const doc = await this.mappings.findByIdAndUpdate(id, {
      $set: { ...patch, verifiedAt: new Date(), verifiedBy: user.userId },
    }, { new: true });
    await this.audit.log({
      actorId: user.userId, action: 'APM.MAPPING_UPDATED', entity: 'apm_employee_mappings',
      entityId: id, after: patch,
    });
    return doc;
  }

  // ---------- work item sync (spec §4) ----------
  @Cron('*/15 * * * *')
  async cronSync() {
    if (process.env.APM_SYNC_ENABLED === 'false' || !this.pg.configured) return;
    await this.syncWorkItems().catch((e) => this.logger.warn(`cron sync failed: ${e.message}`));
  }

  async syncWorkItems(user?: AuthUser): Promise<{ synced: number; status: string; error?: string }> {
    if (!this.pg.configured) throw new BadRequestException('APM_DATABASE_URL not configured');
    if (this.syncing) return { synced: 0, status: 'ALREADY_RUNNING' };
    this.syncing = true;
    try {
      // ensure mappings are fresh
      await this.syncMappings(user);
      let checkpoint = await this.checkpoints.findOne({ syncKey: 'work-items' });
      if (!checkpoint) {
        checkpoint = await this.checkpoints.create({ syncKey: 'work-items', lastRunStatus: 'NEVER_RUN' });
      }
      if (checkpoint.lastRunStatus === 'RUNNING' && checkpoint.lastSyncAt && Date.now() - new Date(checkpoint.lastSyncAt).getTime() < 10 * 60_000) {
        return { synced: 0, status: 'ALREADY_RUNNING' };
      }
      checkpoint.lastRunStatus = 'RUNNING';
      checkpoint.lastSyncAt = new Date();
      await checkpoint.save();

      // schema verification on first run
      if (!checkpoint.schemaVerified) {
        const schema = await this.pg.discoverSchema();
        checkpoint.schemaVerified = schema.verified;
        checkpoint.schemaReport = schema.report;
        if (!schema.verified) {
          checkpoint.lastRunStatus = 'FAILED';
          checkpoint.lastError = `Schema verification failed: missing ${schema.missing.join('; ')}`;
          await checkpoint.save();
          throw new BadRequestException(checkpoint.lastError);
        }
      }

      const mappingByApmId = new Map(
        (await this.mappings.find({ mappingStatus: { $in: ['MATCHED', 'MANUAL'] } }).lean())
          .map((m: any) => [String(m.apmUserId), String(m.employeeId)]),
      );
      const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';

      let total = 0;
      let lastBatchMaxUpdatedAt: Date | undefined = checkpoint.lastSuccessfulSyncAt;
      // bounded loop — incremental + backfill in batches
      for (let page = 0; page < 20; page++) {
        const batch = await this.pg.fetchWorkItems(lastBatchMaxUpdatedAt, 2000);
        if (!batch.length) break;
        for (const row of batch) {
          const mapped = (row.assignee_ids || []).map((aid: string) => mappingByApmId.get(aid)).filter(Boolean);
          const identifier = row.project_identifier ? `${row.project_identifier}-${row.number}` : String(row.number);
          await this.items.updateOne(
            { apmWorkItemId: row.id },
            {
              $set: {
                workItemNumber: row.number,
                workItemIdentifier: identifier,
                subject: row.subject,
                apmProjectId: row.project_id,
                projectName: row.project_name,
                projectIdentifier: row.project_identifier,
                assignedApmUserIds: row.assignee_ids || [],
                mappedEmployeeIds: mapped,
                statusName: row.status_name,
                statusGroup: (row.status_group || 'UNKNOWN').toUpperCase(),
                priority: row.priority,
                startDate: row.start_date || undefined,
                dueDate: row.due_date || undefined,
                completedAt: row.completed_at ? new Date(row.completed_at) : undefined,
                apmCreatedAt: row.apm_created_at,
                apmUpdatedAt: row.apm_updated_at,
                reopenedCount: row.reopened_count || 0,
                archived: false,
                taskUrl: row.project_identifier && row.number
                  ? `https://apm.replaice.co/${row.project_identifier}/issues/${row.number}`
                  : undefined,
              },
            },
            { upsert: true },
          );
          total++;
        }
        if (batch.length < 2000) break;
        lastBatchMaxUpdatedAt = new Date(batch[batch.length - 1].apm_updated_at);
      }

      checkpoint.lastSuccessfulSyncAt = new Date();
      checkpoint.lastRunStatus = 'SUCCESS';
      checkpoint.itemsSynced = total;
      checkpoint.lastError = undefined;
      await checkpoint.save();
      this.logger.log(`APM sync: ${total} work items processed`);
      return { synced: total, status: 'SUCCESS' };
    } catch (e: any) {
      await this.checkpoints.updateOne(
        { syncKey: 'work-items' },
        { $set: { lastRunStatus: 'FAILED', lastError: String(e?.message || e).slice(0, 400) } },
      );
      throw e;
    } finally {
      this.syncing = false;
    }
  }

  // ---------- employee endpoints (spec §6/7) ----------
  async myTasks(user: AuthUser) {
    if (!user.employeeId) return { tasks: [], summary: null, lastSyncAt: null, stale: false };
    const checkpoint = await this.checkpoints.findOne({ syncKey: 'work-items' }).lean();
    const tasks = await this.items
      .find({ mappedEmployeeIds: user.employeeId, archived: { $ne: true } })
      .sort({ dueDate: 1 })
      .limit(100)
      .lean();
    const active = tasks.filter((t: any) => ['UNSTARTED', 'IN_PROGRESS', 'BACKLOG'].includes(t.statusGroup || ''));
    const now = new Date().toISOString().slice(0, 10);
    const overdue = active.filter((t: any) => t.dueDate && t.dueDate < now);
    const dueToday = active.filter((t: any) => t.dueDate === now);
    const dueSoon = active.filter((t: any) => t.dueDate && t.dueDate > now && t.dueDate <= new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
    const completedThisMonth = tasks.filter(
      (t: any) => t.statusGroup === 'COMPLETED' && t.completedAt && new Date(t.completedAt).toISOString().slice(0, 7) === new Date().toISOString().slice(0, 7),
    );
    const stale = checkpoint?.lastSuccessfulSyncAt
      ? Date.now() - new Date(checkpoint.lastSuccessfulSyncAt).getTime() > 60 * 60_000
      : true;
    return {
      tasks: active.map((t: any) => ({
        id: t.apmWorkItemId,
        identifier: t.workItemIdentifier,
        subject: t.subject,
        project: t.projectName,
        status: t.statusName,
        statusGroup: t.statusGroup,
        startDate: t.startDate,
        dueDate: t.dueDate,
        dueStatus: t.dueDate ? (t.dueDate < now ? 'OVERDUE' : t.dueDate === now ? 'DUE_TODAY' : 'UPCOMING') : 'NO_DUE_DATE',
        taskUrl: t.taskUrl,
      })),
      summary: {
        assigned: tasks.length,
        active: active.length,
        overdue: overdue.length,
        dueToday: dueToday.length,
        dueSoon: dueSoon.length,
        completedThisMonth: completedThisMonth.length,
      },
      lastSyncAt: checkpoint?.lastSuccessfulSyncAt || null,
      stale,
    };
  }

  /** Deterministic delivery metrics (spec §5). */
  async myPerformance(user: AuthUser, from?: string, to?: string) {
    if (!user.employeeId) return { metrics: null, tasks: [] };
    const periodStart = from || new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
    const periodEnd = to || new Date().toISOString().slice(0, 10);
    const tasks = await this.items.find({ mappedEmployeeIds: user.employeeId, archived: { $ne: true } }).lean();
    const feedbackRows = await this.feedback.find({ employeeId: user.employeeId }).lean();

    const eligible = tasks.filter((t: any) => t.statusGroup !== 'CANCELLED');
    const completed = eligible.filter((t: any) => t.statusGroup === 'COMPLETED');
    const withDueAndCompletion = completed.filter((t: any) => t.dueDate && t.completedAt);
    const onTime = withDueAndCompletion.filter(
      (t: any) => new Date(t.completedAt) <= this.eod(t.dueDate),
    );
    const late = withDueAndCompletion.filter((t: any) => !onTime.includes(t));
    const now = new Date().toISOString().slice(0, 10);
    const overdueActive = eligible.filter(
      (t: any) => ['UNSTARTED', 'IN_PROGRESS'].includes(t.statusGroup || '') && t.dueDate && t.dueDate < now,
    );
    const noDueDate = completed.filter((t: any) => !t.dueDate);
    const avgDaysOverdue = late.length
      ? Math.round(
          (late.reduce((a, t: any) => a + (new Date(t.completedAt).getTime() - this.eod(t.dueDate).getTime()) / 86400000, 0) / late.length) * 10,
        ) / 10
      : 0;

    // Project breakdown (spec: active projects derived from active work items)
    const projectAgg = new Map<string, any>();
    for (const t of eligible) {
      const pid = String(t.apmProjectId || 'unknown');
      const cur = projectAgg.get(pid) || {
        projectId: pid,
        projectName: t.projectName || 'Unknown Project',
        projectIdentifier: t.projectIdentifier || null,
        activeTasks: 0, completedTasks: 0, overdueTasks: 0,
        completedOnTime: 0, onTimeDenominator: 0, lastActivityAt: null as Date | null,
      };
      if (t.apmUpdatedAt && (!cur.lastActivityAt || new Date(t.apmUpdatedAt) > new Date(cur.lastActivityAt))) {
        cur.lastActivityAt = t.apmUpdatedAt;
      }
      if (['UNSTARTED', 'IN_PROGRESS', 'BACKLOG'].includes(t.statusGroup || '')) {
        cur.activeTasks++;
        if (t.dueDate && t.dueDate < now) cur.overdueTasks++;
      } else if (t.statusGroup === 'COMPLETED') {
        cur.completedTasks++;
        if (t.dueDate && t.completedAt) {
          cur.onTimeDenominator++;
          if (new Date(t.completedAt) <= this.eod(t.dueDate)) cur.completedOnTime++;
        }
      }
      projectAgg.set(pid, cur);
    }
    const projects = [...projectAgg.values()].map((p) => ({
      ...p,
      onTimeRate: p.onTimeDenominator ? Math.round((p.completedOnTime / p.onTimeDenominator) * 100) : null,
      projectUrl: p.projectIdentifier ? `https://apm.replaice.co/${p.projectIdentifier}` : null,
    })).sort((a, b) => b.activeTasks - a.activeTasks || b.completedTasks - a.completedTasks);

    return {
      period: { from: periodStart, to: periodEnd },
      projects,
      metrics: {
        totalAssigned: tasks.length,
        active: eligible.filter((t: any) => ['UNSTARTED', 'IN_PROGRESS', 'BACKLOG'].includes(t.statusGroup || '')).length,
        completed: completed.length,
        completedOnTime: onTime.length,
        completedLate: late.length,
        overdueActive: overdueActive.length,
        completedNoDueDate: noDueDate.length,
        cancelled: tasks.filter((t: any) => t.statusGroup === 'CANCELLED').length,
        completionRate: eligible.length ? Math.round((completed.length / eligible.length) * 100) : null,
        onTimeDeliveryRate: withDueAndCompletion.length
          ? Math.round((onTime.length / withDueAndCompletion.length) * 100)
          : null,
        onTimeDenominator: withDueAndCompletion.length,
        avgDaysOverdue,
        reopened: eligible.filter((t: any) => (t.reopenedCount || 0) > 0).length,
      },
      tasks: tasks
        .sort((a: any, b: any) => new Date(b.apmUpdatedAt || 0).getTime() - new Date(a.apmUpdatedAt || 0).getTime())
        .slice(0, 100)
        .map((t: any) => ({
          id: t.apmWorkItemId,
          identifier: t.workItemIdentifier,
          subject: t.subject,
          project: t.projectName,
          startDate: t.startDate,
          dueDate: t.dueDate,
          completedAt: t.completedAt,
          statusGroup: t.statusGroup,
          deliveryStatus: this.classify(t),
          feedback: (() => {
            const f = feedbackRows.find((x: any) => String(x.workItemId) === String(t.apmWorkItemId));
            return f ? { status: f.status, ratings: f.ratings } : null;
          })(),
          taskUrl: t.taskUrl,
        })),
    };
  }

  private eod(dateKey: string): Date {
    // business timezone Asia/Kolkata end-of-day cutoff for date-only deadlines
    const base = new Date(`${dateKey}T00:00:00Z`);
    base.setUTCHours(18, 59, 59, 999); // 23:59 IST ≈ 18:59 UTC
    return base;
  }

  private classify(t: any): string {
    if (t.statusGroup === 'CANCELLED') return 'CANCELLED';
    if (t.statusGroup === 'COMPLETED') {
      if (!t.completedAt) return 'UNKNOWN_COMPLETION_DATE';
      if (!t.dueDate) return 'COMPLETED_NO_DUE_DATE';
      return new Date(t.completedAt) <= this.eod(t.dueDate) ? 'COMPLETED_ON_TIME' : 'COMPLETED_LATE';
    }
    if (t.statusGroup === 'IN_PROGRESS' || t.statusGroup === 'UNSTARTED') {
      if (t.dueDate && t.dueDate < new Date().toISOString().slice(0, 10)) return 'OVERDUE';
      return t.statusGroup === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'NOT_STARTED';
    }
    return 'BLOCKED';
  }

  async myTaskFeedback(user: AuthUser) {
    return this.feedback.find({ employeeId: user.employeeId, status: 'PUBLISHED' })
      .sort({ submittedAt: -1 }).lean();
  }

  /**
   * Employee Performance Report Card — combines APM work delivery,
   * published task feedback scores, goals and the formal appraisal.
   * Scoped to the JWT-authenticated employee only.
   */
  async myReportCard(user: AuthUser, period: 'month' | 'quarter' | 'year' = 'month') {
    if (!user.employeeId) return { error: 'No employee profile' };
    const now = new Date();
    const periodStart = period === 'month'
      ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      : period === 'quarter'
        ? new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1))
        : new Date(Date.UTC(now.getUTCFullYear(), 0, 1));

    const [perf, feedbackRows, goals, employee, manager] = await Promise.all([
      this.myPerformance(user, periodStart.toISOString().slice(0, 10)),
      this.feedback.find({ employeeId: user.employeeId, status: 'PUBLISHED' }).lean(),
      this.goals.find({ employeeId: user.employeeId, status: 'ACTIVE' }).lean(),
      this.employees.findById(user.employeeId),
      employee_manager(this.employees, user.employeeId),
    ]);
    const departments = await this.deptModel.find().lean();
    const dept = departments.find((d: any) => String(d._id) === String(employee?.departmentId));

    // Task Feedback Score — weighted from published ratings only
    const WEIGHTS: Record<string, number> = { quality: 0.25, timeliness: 0.25, technicalExecution: 0.20, ownership: 0.15, collaboration: 0.15 };
    const catAvgs: Record<string, number | null> = {};
    for (const key of Object.keys(WEIGHTS)) {
      const vals = feedbackRows.map((f: any) => f.ratings?.[key]).filter((v: any) => typeof v === 'number');
      catAvgs[key] = vals.length ? Math.round((vals.reduce((a: number, b: number) => a + b, 0) / vals.length) * 10) / 10 : null;
    }
    const feedbackScore = Object.entries(WEIGHTS).every(([, w], i) => catAvgs[Object.keys(WEIGHTS)[i]] !== null)
      ? Math.round(Object.entries(WEIGHTS).reduce((a, [k, w]) => a + (catAvgs[k] || 0) * w, 0) * 10) / 10
      : feedbackRows.length > 0
        ? Math.round(Object.entries(WEIGHTS).reduce((a, [k, w]) => a + (catAvgs[k] || 3) * w, 0) * 10) / 10
        : null;

    // Formal appraisal (existing module, published only)
    const assessment: any = await this.assessModel
      .findOne({ employeeId: user.employeeId, status: { $in: ['PUBLISHED', 'ACKNOWLEDGED'] } })
      .sort({ publishedAt: -1 })
      .lean()
      .catch(() => null);

    return {
      employee: {
        name: employee?.fullName,
        employeeCode: employee?.employeeCode,
        designation: employee?.designation,
        department: dept?.name,
        managerName: manager?.fullName || null,
      },
      period: { type: period, from: periodStart.toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) },
      workDelivery: perf.metrics,
      projects: perf.projects || [],
      taskFeedback: {
        publishedCount: feedbackRows.length,
        coverage: perf.metrics?.totalAssigned
          ? Math.round((feedbackRows.length / perf.metrics.totalAssigned) * 100)
          : 0,
        categoryAverages: catAvgs,
        feedbackScore,
        recent: feedbackRows
          .sort((a: any, b: any) => new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime())
          .slice(0, 5)
          .map((f: any) => ({
            id: String(f._id),
            workItemIdentifier: f.workItemIdentifier,
            workItemSubject: f.workItemSubject,
            projectName: f.projectName,
            ratings: f.ratings,
            comments: f.comments,
            strengths: f.positiveRecognition,
            improvementAreas: f.improvementSuggestions,
            publishedAt: f.publishedAt,
            reviewerName: f.reviewerName,
          })),
      },
      goals: {
        active: goals.length,
        avgProgress: goals.length ? Math.round(goals.reduce((a: number, g: any) => a + (g.progress || 0), 0) / goals.length) : 0,
        items: goals.map((g: any) => ({ title: g.title, progress: g.progress, status: g.status })),
      },
      formalAppraisal: assessment
        ? { status: assessment.status, weightedScore: assessment.weightedScore, publishedAt: assessment.publishedAt }
        : { status: 'NONE', note: 'No published formal review in the current cycle' },
      disclaimer: 'Task Feedback Score reflects manager task-level ratings only — it is NOT the formal appraisal score.',
    };
  }

  // ---------- manager endpoints (spec §8/9) ----------
  async teamPerformance(user: AuthUser) {
    const scope: string[] = [];
    if (isHRorDir(user)) {
      const all = await this.employees.list({ status: { $ne: 'EXITED' } });
      all.forEach((e: any) => scope.push(String(e._id)));
    } else if (user.roles.includes('MANAGER') && user.employeeId) {
      scope.push(...(await this.employees.subtree(user.employeeId)));
    } else if (user.employeeId) {
      scope.push(user.employeeId);
    }
    const rows = await this.items.find({ mappedEmployeeIds: { $in: scope }, archived: { $ne: true } }).lean();
    const feedbackRows = await this.feedback.find({ employeeId: { $in: scope } }).lean();
    const emps = await this.employees.findByIds(scope);
    const now = new Date().toISOString().slice(0, 10);

    return scope.map((empId) => {
      const emp: any = emps.find((e: any) => String(e._id) === empId);
      const mine = rows.filter((r: any) => r.mappedEmployeeIds?.includes(empId));
      const eligible = mine.filter((t: any) => t.statusGroup !== 'CANCELLED');
      const completed = eligible.filter((t: any) => t.statusGroup === 'COMPLETED');
      const withBoth = completed.filter((t: any) => t.dueDate && t.completedAt);
      const onTime = withBoth.filter((t: any) => new Date(t.completedAt) <= this.eod(t.dueDate));
      const fb = feedbackRows.filter((f: any) => String(f.employeeId) === empId);
      return {
        employeeId: empId,
        employeeName: emp?.fullName,
        designation: emp?.designation,
        departmentId: emp?.departmentId,
        assigned: mine.length,
        active: eligible.filter((t: any) => ['UNSTARTED', 'IN_PROGRESS'].includes(t.statusGroup || '')).length,
        completed: completed.length,
        onTimeRate: withBoth.length ? Math.round((onTime.length / withBoth.length) * 100) : null,
        overdue: eligible.filter((t: any) => t.statusGroup !== 'COMPLETED' && t.dueDate && t.dueDate < now).length,
        feedbackCount: fb.length,
        pendingFeedback: fb.filter((f: any) => f.status === 'DRAFT').length,
        lastFeedbackAt: fb.sort((a: any, b: any) => new Date(b.submittedAt || 0).getTime() - new Date(a.submittedAt || 0).getTime())[0]?.submittedAt || null,
      };
    }).sort((a, b) => b.assigned - a.assigned);
  }

  async employeeTasks(user: AuthUser, employeeId: string) {
    // authorization: self, manager subtree, HR/director
    if (employeeId !== user.employeeId && !isHRorDir(user)) {
      const team = await this.employees.subtree(user.employeeId || 'none');
      if (!team.includes(employeeId)) throw new ForbiddenException('Outside your team');
    }
    const rows = await this.items.find({ mappedEmployeeIds: employeeId, archived: { $ne: true } })
      .sort({ apmUpdatedAt: -1 }).limit(100).lean();
    const fb = await this.feedback.find({ employeeId }).lean();
    return rows.map((t: any) => ({
      ...t,
      id: String(t._id),
      deliveryStatus: this.classify(t),
      feedback: fb.find((f: any) => String(f.workItemId) === String(t.apmWorkItemId)) || null,
    }));
  }

  async saveFeedback(user: AuthUser, workItemId: string, dto: {
    employeeId: string; ratings?: Record<string, number>; comments?: string;
    improvementSuggestions?: string; positiveRecognition?: string; submit?: boolean;
  }) {
    // authorization: manager of employee or HR/director
    if (!isHRorDir(user)) {
      const team = await this.employees.subtree(user.employeeId || 'none');
      if (!team.includes(dto.employeeId)) throw new ForbiddenException('You can only give feedback to your team');
    }
    const item = await this.items.findOne({ apmWorkItemId: workItemId }).lean();
    if (!item) throw new NotFoundException('APM work item not found (sync first)');

    const existing = await this.feedback.findOne({ employeeId: dto.employeeId, workItemId });
    const status = dto.submit ? 'PUBLISHED' : 'DRAFT';
    if (existing) {
      if (existing.status === 'PUBLISHED') throw new BadRequestException('Published feedback cannot be edited');
      existing.revisionHistory.push({ editedBy: user.userId, editedAt: new Date(), changes: dto });
      existing.ratings = dto.ratings ?? existing.ratings;
      existing.comments = dto.comments ?? existing.comments;
      existing.improvementSuggestions = dto.improvementSuggestions ?? existing.improvementSuggestions;
      existing.positiveRecognition = dto.positiveRecognition ?? existing.positiveRecognition;
      existing.status = status;
      if (dto.submit) {
        existing.submittedAt = new Date();
        existing.publishedAt = new Date();
      }
      await existing.save();
      await this.audit.log({ actorId: user.userId, action: 'APM.FEEDBACK_EDITED', entity: 'apm_task_feedback', entityId: String(existing._id), after: { status, workItemId } });
      if (dto.submit) await this.notifyFeedback(dto.employeeId, item);
      return existing;
    }
    const created = await this.feedback.create({
      employeeId: dto.employeeId,
      workItemId,
      workItemIdentifier: item.workItemIdentifier,
      workItemSubject: item.subject,
      projectName: item.projectName,
      reviewPeriod: new Date().toISOString().slice(0, 7),
      ratings: dto.ratings,
      comments: dto.comments,
      improvementSuggestions: dto.improvementSuggestions,
      positiveRecognition: dto.positiveRecognition,
      status,
      submittedByUserId: user.userId,
      submittedAt: dto.submit ? new Date() : undefined,
      publishedAt: dto.submit ? new Date() : undefined,
      reviewerEmployeeId: user.employeeId,
      reviewerName: user.name,
      reviewPeriodStart: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10),
      reviewPeriodEnd: new Date().toISOString().slice(0, 10),
    });
    await this.audit.log({ actorId: user.userId, action: 'APM.FEEDBACK_CREATED', entity: 'apm_task_feedback', entityId: String(created._id), after: { status, workItemId } });
    if (dto.submit) await this.notifyFeedback(dto.employeeId, item);
    return created;
  }

  private async notifyFeedback(employeeId: string, item: any) {
    const emp = await this.employees.findById(employeeId).catch(() => null);
    if (emp?.userId) {
      await this.queue.emit('task.feedback_submitted', String(item._id), [
        {
          kind: 'inApp',
          userId: emp.userId,
          title: '💬 Manager feedback on your task',
          message: `${item.workItemIdentifier}: ${item.subject}`,
          category: 'HR_UPDATES',
          actionUrl: '/performance?tab=work',
          relatedEntityType: 'apm_task_feedback',
          relatedEntityId: String(item._id),
        },
      ]);
    }
  }

  // ---------- HR/director analytics (spec §10) ----------
  async organizationPerformance(user: AuthUser) {
    if (!isHRorDir(user)) throw new ForbiddenException('HR/directors only');
    const [byDeptRaw, all] = await Promise.all([
      this.items.aggregate([
        { $match: { archived: { $ne: true } } },
        { $unwind: '$mappedEmployeeIds' },
        { $group: {
          _id: '$mappedEmployeeIds',
          total: { $sum: 1 },
          completed: { $sum: { $cond: [{ $eq: ['$statusGroup', 'COMPLETED'] }, 1, 0] } },
        } },
      ]),
      this.employees.list({ status: { $ne: 'EXITED' } }),
    ]);
    const depts = await this.deptModel.find().lean();
    const deptOf = new Map(all.map((e: any) => [String(e._id), e.departmentId]));
    const deptAgg = new Map<string, { total: number; completed: number; employees: Set<string> }>();
    for (const row of byDeptRaw) {
      const dept = deptOf.get(row._id);
      if (!dept) continue;
      const cur = deptAgg.get(String(dept)) || { total: 0, completed: 0, employees: new Set() };
      cur.total += row.total;
      cur.completed += row.completed;
      cur.employees.add(row._id);
      deptAgg.set(String(dept), cur);
    }
    const byProject = await this.items.aggregate([
      { $match: { archived: { $ne: true } } },
      { $group: {
        _id: '$apmProjectId',
        projectName: { $first: '$projectName' },
        total: { $sum: 1 },
        completed: { $sum: { $cond: [{ $eq: ['$statusGroup', 'COMPLETED'] }, 1, 0] } },
        overdue: { $sum: { $cond: [
          { $and: [
            { $ne: ['$statusGroup', 'COMPLETED'] },
            { $ne: ['$statusGroup', 'CANCELLED'] },
            { $ne: ['$dueDate', null] },
            { $lt: ['$dueDate', new Date().toISOString().slice(0, 10)] },
          ] },
          1,
          0,
        ] } },
      } },
    ]);
    return {
      byDepartment: [...deptAgg.entries()].map(([deptId, v]) => ({
        departmentId: deptId,
        departmentName: depts.find((d: any) => String(d._id) === deptId)?.name,
        totalTasks: v.total,
        completed: v.completed,
        completionRate: v.total ? Math.round((v.completed / v.total) * 100) : 0,
        employeesWithData: v.employees.size,
      })),
      byProject: byProject.map((p: any) => ({
        projectId: p._id,
        projectName: p.projectName,
        total: p.total,
        completed: p.completed,
        overdue: p.overdue,
        completionRate: p.total ? Math.round((p.completed / p.total) * 100) : 0,
      })),
    };
  }
}


async function employee_manager(employees: EmployeesService, employeeId: string): Promise<any> {
  const emp = await employees.findById(employeeId).catch(() => null);
  if (!emp?.managerId) return null;
  return employees.findById(String(emp.managerId)).catch(() => null);
}

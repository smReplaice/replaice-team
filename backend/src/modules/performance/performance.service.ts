import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  DEFAULT_CATEGORIES,
  PerformanceAssessment,
  PerformanceAssessmentDocument,
  PerformanceCycle,
  PerformanceCycleDocument,
  PerformanceGoal,
  PerformanceGoalDocument,
} from './performance.schema';
import { assertTransition } from '../../common/state-machine';
import { EmployeesService } from '../employees/employees.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuthUser } from '../../common/constants';

@Injectable()
export class PerformanceService {
  constructor(
    @InjectModel(PerformanceCycle.name) private cycles: Model<PerformanceCycleDocument>,
    @InjectModel(PerformanceGoal.name) private goals: Model<PerformanceGoalDocument>,
    @InjectModel(PerformanceAssessment.name) private assessments: Model<PerformanceAssessmentDocument>,
    private employees: EmployeesService,
    private notify: NotificationService,
    private queue: EmailQueueService,
    private audit: AuditService,
  ) {}

  // ---------- Cycles ----------
  listCycles() {
    return this.cycles.find().sort({ startDate: -1 }).lean();
  }

  async createCycle(dto: Partial<PerformanceCycle>) {
    const total = (dto.categories || DEFAULT_CATEGORIES).reduce((a, c) => a + c.weight, 0);
    if (total !== 100) throw new BadRequestException(`Category weights must total 100 (got ${total})`);
    return this.cycles.create({ ...dto, categories: dto.categories || DEFAULT_CATEGORIES });
  }

  async updateCycle(id: string, patch: Partial<PerformanceCycle>) {
    if (patch.categories) {
      const total = patch.categories.reduce((a, c) => a + c.weight, 0);
      if (total !== 100) throw new BadRequestException(`Category weights must total 100 (got ${total})`);
    }
    const doc = await this.cycles.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!doc) throw new NotFoundException('Cycle not found');
    return doc;
  }

  // ---------- Goals ----------
  async listGoals(user: AuthUser, scope: 'mine' | 'team' = 'mine') {
    const q: any = scope === 'mine' ? { employeeId: user.employeeId } : {};
    if (scope === 'team' && user.employeeId) {
      const team = await this.employees.subtree(user.employeeId);
      q.employeeId = { $in: [user.employeeId, ...team] };
    }
    const rows = await this.goals.find(q).sort({ createdAt: -1 }).lean();
    const emps = await this.employees.findByIds([...new Set(rows.map((r: any) => String(r.employeeId)))]);
    return rows.map((r: any) => ({
      ...r,
      id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
    }));
  }

  async createGoal(user: AuthUser, dto: { employeeId: string; title: string; description?: string; weight?: number; cycleId?: string }) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (dto.employeeId !== user.employeeId) {
      const target = await this.employees.findById(dto.employeeId);
      const isManager = String(target?.managerId) === user.employeeId;
      if (!isManager && !isHR) throw new ForbiddenException('Only the manager or HR can set goals for an employee');
    }
    const goal = await this.goals.create({ ...dto, createdBy: user.userId });
    const employee = await this.employees.findById(dto.employeeId);
    if (employee?.userId && dto.employeeId !== user.employeeId) {
      await this.notify.push(employee.userId, 'New goal assigned', dto.title, 'INFO', '/performance');
    }
    return goal;
  }

  async updateProgress(user: AuthUser, goalId: string, progress: number, note?: string) {
    if (progress < 0 || progress > 100) throw new BadRequestException('Progress must be 0–100');
    const goal = await this.goals.findById(goalId);
    if (!goal) throw new NotFoundException('Goal not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (String(goal.employeeId) !== user.employeeId && !isHR) {
      const target = await this.employees.findById(goal.employeeId);
      if (String(target?.managerId) !== user.employeeId) {
        throw new ForbiddenException('Not your goal');
      }
    }
    goal.progress = progress;
    goal.status = progress >= 100 ? 'COMPLETED' : 'ACTIVE';
    goal.updates.push({ note, progress, at: new Date(), byId: user.userId });
    await goal.save();
    return goal;
  }

  async acknowledgeGoal(user: AuthUser, goalId: string) {
    const goal = await this.goals.findById(goalId);
    if (!goal) throw new NotFoundException('Goal not found');
    if (String(goal.employeeId) !== user.employeeId) throw new ForbiddenException('Not your goal');
    goal.acknowledgedAt = new Date();
    await goal.save();
    return goal;
  }

  // ---------- Assessments ----------
  async listAssessments(user: AuthUser, scope: 'mine' | 'team' | 'all' = 'mine') {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const q: any = {};
    if (scope === 'mine' || (!isHR && scope === 'all')) {
      q.employeeId = user.employeeId;
    } else if (scope === 'team' && user.employeeId) {
      const team = await this.employees.subtree(user.employeeId);
      q.employeeId = { $in: [user.employeeId, ...team] };
    }
    // Employees only ever see published/acknowledged assessments of others, always see their own.
    const rows = await this.assessments.find(q).sort({ createdAt: -1 }).lean();
    const filtered = rows.filter((r: any) => {
      const isSelf = String(r.employeeId) === user.employeeId;
      const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
      const isMgr = user.roles.includes('MANAGER');
      return isSelf || isHR || (isMgr && r.status !== 'GOAL_SETTING');
    });
    const emps = await this.employees.findByIds([...new Set(filtered.map((r: any) => String(r.employeeId)))]);
    return filtered.map((r: any) => ({
      ...r,
      id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
    }));
  }

  /** HR creates assessments for a cycle (one per employee). */
  async createAssessments(user: AuthUser, cycleId: string, employeeIds: string[]) {
    const cycle = await this.cycles.findById(cycleId);
    if (!cycle) throw new NotFoundException('Cycle not found');
    const out = [];
    for (const employeeId of employeeIds) {
      const employee = await this.employees.findById(employeeId);
      const exists = await this.assessments.findOne({ cycleId, employeeId });
      if (exists) continue;
      out.push(
        await this.assessments.create({
          cycleId,
          employeeId,
          managerId: employee.managerId,
          status: 'GOAL_SETTING',
          scores: cycle.categories.map((c) => ({ name: c.name, weight: c.weight })),
        }),
      );
    }
    await this.audit.log({
      actorId: user.userId,
      action: 'PERFORMANCE.ASSESSMENTS_CREATED',
      entity: 'performance_cycles',
      entityId: cycleId,
      after: { count: out.length },
    });
    return out;
  }

  async getAssessment(user: AuthUser, id: string) {
    const a = await this.assessments.findById(id);
    if (!a) throw new NotFoundException('Assessment not found');
    const isSelf = String(a.employeeId) === user.employeeId;
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const employee = await this.employees.findById(a.employeeId);
    const isManager = String(employee?.managerId) === user.employeeId;
    if (!isSelf && !isHR && !isManager) throw new ForbiddenException();
    // Only finalized feedback is visible to the employee (spec §6.4)
    if (isSelf && !isHR && !['PUBLISHED', 'ACKNOWLEDGED'].includes(a.status)) {
      return { id, status: a.status, employeeId: a.employeeId, previewOnly: true };
    }
    return a;
  }

  private computeWeighted(scores: { weight: number; score?: number }[]): number {
    const done = scores.filter((s) => s.score !== undefined);
    if (!done.length) return 0;
    const totalW = done.reduce((a, s) => a + s.weight, 0);
    return Math.round((done.reduce((a, s) => a + (s.score || 0) * s.weight, 0) / totalW) * 100) / 100;
  }

  /** Stage advance helper with state-machine enforcement. */
  private async advance(a: PerformanceAssessmentDocument, to: string) {
    assertTransition('assessment', a.status, to);
    a.status = to;
    await a.save();
  }

  async startSelfAssessment(user: AuthUser, id: string) {
    const a = await this.assessments.findById(id);
    if (!a) throw new NotFoundException('Assessment not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (String(a.employeeId) !== user.employeeId && !isHR) throw new ForbiddenException('Not your assessment');
    await this.advance(a, 'SELF_ASSESSMENT');
    return a;
  }

  async submitSelf(user: AuthUser, id: string, text: string) {
    const a = await this.assessments.findById(id);
    if (!a) throw new NotFoundException('Assessment not found');
    if (String(a.employeeId) !== user.employeeId) throw new ForbiddenException('Not your assessment');
    await this.advance(a, 'MANAGER_REVIEW');
    a.selfAssessment = { text, submittedAt: new Date() };
    await a.save();
    const employee = await this.employees.findById(a.employeeId);
    if (employee?.managerId) {
      const manager = await this.employees.findById(employee.managerId);
      if (manager?.userId) {
        await this.notify.push(manager.userId, 'Self-assessment submitted', employee.fullName, 'INFO', '/performance');
      }
    }
    return a;
  }

  async managerEvaluate(
    user: AuthUser,
    id: string,
    dto: { scores: { name: string; score: number }[]; summary?: string; strengths?: string; improvements?: string; recommendations?: string },
  ) {
    const a = await this.assessments.findById(id);
    if (!a) throw new NotFoundException('Assessment not found');
    const employee = await this.employees.findById(a.employeeId);
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR && String(employee?.managerId) !== user.employeeId) {
      throw new ForbiddenException('Only the manager or HR can evaluate');
    }
    if (String(a.employeeId) === user.employeeId) {
      throw new BadRequestException('You cannot evaluate your own performance');
    }
    for (const s of dto.scores) {
      if (s.score < 1 || s.score > 5) throw new BadRequestException('Scores must be between 1 and 5');
    }
    a.scores = a.scores.map((sc) => {
      const incoming = dto.scores.find((s) => s.name === sc.name);
      return incoming ? { ...sc, score: incoming.score } : sc;
    });
    a.weightedScore = this.computeWeighted(a.scores);
    a.managerFeedback = {
      summary: dto.summary,
      strengths: dto.strengths,
      improvements: dto.improvements,
      recommendations: dto.recommendations,
      submittedAt: new Date(),
      byUserId: user.userId,
    };
    if (a.status === 'SELF_ASSESSMENT' || a.status === 'MANAGER_REVIEW') {
      await this.advance(a, 'HR_REVIEW');
    } else {
      throw new BadRequestException(`Cannot evaluate at status ${a.status}`);
    }
    await this.audit.log({
      actorId: user.userId,
      action: 'PERFORMANCE.MANAGER_EVALUATED',
      entity: 'performance_assessments',
      entityId: id,
      after: { weightedScore: a.weightedScore },
    });
    return a;
  }

  async hrReview(user: AuthUser, id: string, action: 'finalize' | 'request_changes', comment?: string) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR) throw new ForbiddenException('HR only');
    const a = await this.assessments.findById(id);
    if (!a) throw new NotFoundException('Assessment not found');
    if (a.status !== 'HR_REVIEW') throw new BadRequestException(`Not in HR review (status ${a.status})`);
    if (action === 'request_changes') {
      await this.advance(a, 'MANAGER_REVIEW');
      return a;
    }
    await this.advance(a, 'PUBLISHED');
    a.publishedAt = new Date();
    await a.save();
    const employee = await this.employees.findById(a.employeeId);
    if (employee?.userId) {
      const cycle = await this.cycles.findById(a.cycleId).catch(() => null);
      const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
      await this.queue.emit('performance.review_published', String(a._id), [
        {
          kind: 'inApp',
          userId: employee.userId,
          title: 'Performance review published',
          message: `Weighted score: ${a.weightedScore}/5 — please acknowledge`,
          category: 'PERFORMANCE',
          actionUrl: '/performance',
          relatedEntityType: 'performance_assessment',
          relatedEntityId: String(a._id),
        },
        {
          kind: 'email',
          templateKey: 'performance_review_published',
          to: [{ email: employee.officialEmail || employee.personalEmail || '', userId: employee.userId }],
          vars: {
            employeeName: employee.fullName,
            cycleName: cycle?.name || 'current cycle',
            score: String(a.weightedScore ?? '—'),
            actionUrl: `${appUrl}/performance`,
          },
          relatedEntityType: 'performance_assessment',
          relatedEntityId: String(a._id),
          category: 'PERFORMANCE',
        },
      ]);
    }
    return a;
  }

  async acknowledge(user: AuthUser, id: string) {
    const a = await this.assessments.findById(id);
    if (!a) throw new NotFoundException('Assessment not found');
    if (String(a.employeeId) !== user.employeeId) throw new ForbiddenException('Not your assessment');
    if (a.status !== 'PUBLISHED') throw new BadRequestException('Review is not published yet');
    await this.advance(a, 'ACKNOWLEDGED');
    a.acknowledgedAt = new Date();
    await a.save();
    return a;
  }

  /** My dashboard view: current + previous score, goal completion (spec §6.4). */
  async myDashboard(user: AuthUser) {
    const mine = await this.assessments
      .find({ employeeId: user.employeeId })
      .sort({ createdAt: -1 })
      .lean();
    const published = mine.filter((m: any) => ['PUBLISHED', 'ACKNOWLEDGED'].includes(m.status));
    const goals = await this.goals.find({ employeeId: user.employeeId, status: 'ACTIVE' }).lean();
    const goalCompletion = goals.length
      ? Math.round(goals.reduce((a, g) => a + (g as any).progress, 0) / goals.length)
      : 0;
    return {
      current: published[0]
        ? { weightedScore: published[0].weightedScore, feedback: published[0].managerFeedback, cycleId: published[0].cycleId }
        : null,
      previous: published[1] ? { weightedScore: published[1].weightedScore } : null,
      trend: published.map((p: any) => ({ score: p.weightedScore, at: p.publishedAt })).reverse(),
      activeGoals: goals.length,
      goalCompletion,
      pendingSelfAssessment: mine.find((m: any) => ['GOAL_SETTING', 'SELF_ASSESSMENT'].includes(m.status))
        ? { id: String((mine.find((m: any) => ['GOAL_SETTING', 'SELF_ASSESSMENT'].includes(m.status)) as any)._id), status: (mine.find((m: any) => ['GOAL_SETTING', 'SELF_ASSESSMENT'].includes(m.status)) as any).status }
        : null,
    };
  }
}

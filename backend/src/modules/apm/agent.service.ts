import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import {
  ApmWorkItemSnapshot, ApmWorkItemSnapshotDocument,
  ApmEmployeeMapping, ApmEmployeeMappingDocument,
  TaskPerformanceFeedback, TaskPerformanceFeedbackDocument,
} from './apm.schema';
import {
  DailyBriefing, DailyBriefingDocument,
  DailyTaskSnapshot, DailyTaskSnapshotDocument,
  MonthlyDeliveryReport, MonthlyDeliveryReportDocument,
  AgentExecutionLog, AgentExecutionLogDocument,
} from './agent.schema';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuthUser } from '../../common/constants';

const eod = (dateKey: string) => {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCHours(18, 59, 59, 999); // 23:59 IST
  return d;
};

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private running = false;

  constructor(
    @InjectModel(ApmWorkItemSnapshot.name) private items: Model<ApmWorkItemSnapshotDocument>,
    @InjectModel(ApmEmployeeMapping.name) private mappings: Model<ApmEmployeeMappingDocument>,
    @InjectModel(TaskPerformanceFeedback.name) private feedback: Model<TaskPerformanceFeedbackDocument>,
    @InjectModel(DailyBriefing.name) private briefings: Model<DailyBriefingDocument>,
    @InjectModel(DailyTaskSnapshot.name) private snapshots: Model<DailyTaskSnapshotDocument>,
    @InjectModel(MonthlyDeliveryReport.name) private reports: Model<MonthlyDeliveryReportDocument>,
    @InjectModel(AgentExecutionLog.name) private logs: Model<AgentExecutionLogDocument>,
    private employees: EmployeesService,
    private queue: EmailQueueService,
  ) {}

  /**
   * Daily Work Intelligence Agent — runs at 9:00 AM IST (3:30 AM UTC), Mon–Fri.
   * Workflow: Fetch APM Tasks → Map Employees → Classify → Generate AI Summary →
   *           Store in MongoDB → Notify Employees → Update Dashboards
   */
  @Cron('30 3 * * 1-5')
  async dailyBriefingCron() {
    await this.runDailyAgent().catch((e) => this.logger.error(`daily agent failed: ${e.message}`));
  }

  async runDailyAgent() {
    if (this.running) return { skipped: true, reason: 'ALREADY_RUNNING' };
    this.running = true;
    const today = new Date().toISOString().slice(0, 10);
    const log = await this.logs.create({
      runDate: today, agentType: 'DAILY_BRIEFING', status: 'RUNNING', startedAt: new Date(),
    });
    try {
      // 1. get all mapped employees
      const mappings = await this.mappings.find({ mappingStatus: { $in: ['MATCHED', 'MANUAL'] } }).lean();
      const employeeIds = mappings.map((m: any) => String(m.employeeId));
      // 2. get all active work items for those employees
      const items = await this.items.find({
        mappedEmployeeIds: { $in: employeeIds },
        archived: { $ne: true },
        statusGroup: { $ne: 'CANCELLED' },
      }).lean();

      let briefingsGenerated = 0;
      let notificationsSent = 0;
      const empList = await this.employees.findByIds(employeeIds);

      for (const empId of employeeIds) {
        const emp: any = empList.find((e: any) => String(e._id) === String(empId));
        if (!emp || !emp.userId || emp.status === 'EXITED') continue;

        const myItems = items.filter((i: any) => (i.mappedEmployeeIds || []).includes(empId));
        if (!myItems.length) continue;

        // 3. classify tasks
        const classified: any[] = myItems.map((t: any) => this.classifyTask(t)).filter((c: any) => c !== null);
        const dueToday = classified.filter((c: any) => c.classification === 'DUE_TODAY');
        const upcoming = classified.filter((c: any) => c.classification === 'UPCOMING');
        const overdue = classified.filter((c: any) => c.classification === 'OVERDUE');
        const completedThisMonth = myItems.filter(
          (t: any) => t.statusGroup === 'COMPLETED' && t.completedAt &&
          new Date(t.completedAt).toISOString().slice(0, 7) === today.slice(0, 7),
        );

        // 4. persist daily snapshots (idempotent — upsert per employee+date+workItem)
        for (const c of classified) {
          await this.snapshots.updateOne(
            { employeeId: empId, snapshotDate: today, apmWorkItemId: c.apmWorkItemId },
            { $set: c },
            { upsert: true },
          );
        }

        // 5. generate briefing (AI or deterministic fallback) — idempotent per employee+date
        const existing = await this.briefings.findOne({ employeeId: empId, localDate: today });
        if (existing) continue; // already generated today

        const stats = {
          dueToday: dueToday.length,
          upcoming: upcoming.length,
          overdue: overdue.length,
          completedThisMonth: completedThisMonth.length,
        };
        const highlights = [
          ...overdue.slice(0, 3),
          ...dueToday.slice(0, 3),
        ].map((c: any) => ({
          identifier: c.identifier, subject: c.subject, project: c.project,
          dueDate: c.dueDate, classification: c.classification, daysOverdue: c.daysOverdue,
        }));

        const { summary, source } = await this.generateSummary(emp.fullName?.split(' ')[0] || 'there', stats, highlights);

        await this.briefings.create({
          employeeId: empId, localDate: today, summary, summarySource: source,
          stats, highlights,
        });
        briefingsGenerated++;

        // 6. notify employee (in-app, no email to avoid notification fatigue)
        if (stats.dueToday > 0 || stats.overdue > 0) {
          await this.queue.emit('agent.daily_briefing', `${empId}:${today}`, [
            {
              kind: 'inApp', userId: String(emp.userId),
              title: `📋 Daily briefing: ${stats.dueToday} due today${stats.overdue ? `, ${stats.overdue} overdue` : ''}`,
              message: `${this.istGreeting()}, ${(emp.fullName?.split(' ')[0]) || 'there'}! ${summary}`.slice(0, 180),
              category: 'HR_UPDATES', actionUrl: '/dashboard',
              relatedEntityType: 'daily_briefing', relatedEntityId: `${empId}:${today}`,
            },
          ]);
          notificationsSent++;
        }
      }

      log.status = 'SUCCESS';
      log.employeesProcessed = employeeIds.length;
      log.briefingsGenerated = briefingsGenerated;
      log.notificationsSent = notificationsSent;
      log.completedAt = new Date();
      await log.save();
      this.logger.log(`Daily agent: ${briefingsGenerated} briefings, ${notificationsSent} notifications`);
      return { briefingsGenerated, notificationsSent, status: 'SUCCESS' };
    } catch (e: any) {
      log.status = 'FAILED';
      log.lastError = String(e?.message || e).slice(0, 400);
      log.completedAt = new Date();
      await log.save();
      throw e;
    } finally {
      this.running = false;
    }
  }

  private classifyTask(t: any) {
    const today = new Date().toISOString().slice(0, 10);
    if (t.statusGroup === 'COMPLETED') {
      if (!t.dueDate || !t.completedAt) return { apmWorkItemId: t.apmWorkItemId, identifier: t.workItemIdentifier, subject: t.subject, project: t.projectName, dueDate: t.dueDate, classification: 'NO_DUE_DATE' };
      return {
        apmWorkItemId: t.apmWorkItemId, identifier: t.workItemIdentifier, subject: t.subject,
        project: t.projectName, dueDate: t.dueDate, classification:
          new Date(t.completedAt) <= eod(t.dueDate) ? 'COMPLETED_ON_TIME' : 'COMPLETED_LATE',
      };
    }
    if (t.statusGroup === 'IN_PROGRESS' || t.statusGroup === 'UNSTARTED') {
      if (!t.dueDate) return { apmWorkItemId: t.apmWorkItemId, identifier: t.workItemIdentifier, subject: t.subject, project: t.projectName, dueDate: null, classification: 'NO_DUE_DATE' };
      if (t.dueDate < today) {
        const days = Math.round((new Date(today).getTime() - new Date(t.dueDate).getTime()) / 86400000);
        return { apmWorkItemId: t.apmWorkItemId, identifier: t.workItemIdentifier, subject: t.subject, project: t.projectName, dueDate: t.dueDate, classification: 'OVERDUE', daysOverdue: days };
      }
      if (t.dueDate === today) return { apmWorkItemId: t.apmWorkItemId, identifier: t.workItemIdentifier, subject: t.subject, project: t.projectName, dueDate: t.dueDate, classification: 'DUE_TODAY' };
      return { apmWorkItemId: t.apmWorkItemId, identifier: t.workItemIdentifier, subject: t.subject, project: t.projectName, dueDate: t.dueDate, classification: 'UPCOMING' };
    }
    return null;
  }

  /** IST time-of-day greeting — reflects when the employee is actually viewing. */
  private istGreeting(): string {
    const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }));
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  }

  /** Strip any leading greeting (and optional name salutation) so display-time greeting doesn't double up. */
  private stripGreeting(summary: string, firstName?: string): string {
    let out = summary.replace(/^(good\s+(day|morning|afternoon|evening)|hi|hello|hey)[^,.!]*[,.!]+\s*/i, '').trim();
    if (firstName) out = out.replace(new RegExp(`^${firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[,\\s]+`, 'i'), '').trim();
    return out;
  }

  /** DeepSeek summary — pushing, motivational, facts-only. Greeting is added at display time. */
  private async generateSummary(firstName: string, stats: any, highlights: any[]) {
    if (!stats.dueToday && !stats.overdue && !stats.upcoming) {
      return { summary: `Clean slate — nothing pending on your plate! Perfect day to get ahead: pick up a new task or lend a teammate a hand. Momentum loves company.`, source: 'FALLBACK' as const };
    }
    if (!process.env.DEEPSEEK_API_KEY) {
      return { summary: this.fallbackSummary(firstName, stats, highlights), source: 'FALLBACK' as const };
    }
    try {
      const facts = highlights.map((h) =>
        `${h.identifier} (${h.project}): ${h.classification}${h.daysOverdue ? `, ${h.daysOverdue}d overdue` : ''}`
      ).join('; ');
      const res = await fetch(
        `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
          },
          body: JSON.stringify({
            model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
            messages: [
              {
                role: 'system',
                content: `You are an energetic team coach writing a daily work nudge. Rules: use ONLY the verified facts provided (task counts, classifications, project names, days overdue) — never invent tasks, dates or performance judgments. Push them to act TODAY: lead with overdue items if any, then due-today; call out the single most urgent task by name; end with one short motivational line. NEVER use the employee's name, a greeting, or any salutation — the app adds "Good evening, Name!" separately. Address the employee as "you". 35-50 words, energetic but professional.`,
              },
              {
                role: 'user',
                content: `Employee: ${firstName}. Stats: ${stats.dueToday} due today, ${stats.overdue} overdue, ${stats.upcoming} upcoming, ${stats.completedThisMonth} completed this month. Key items: ${facts}`,
              },
            ],
            temperature: 0.7, max_tokens: 140,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (res.ok) {
        const json: any = await res.json();
        const text = String(json?.choices?.[0]?.message?.content || '').trim();
        if (text.length >= 10 && text.length <= 400) return { summary: this.stripGreeting(text, firstName), source: 'AI' as const };
      }
    } catch { /* fall through */ }
    return { summary: this.fallbackSummary(firstName, stats, highlights), source: 'FALLBACK' as const };
  }

  private fallbackSummary(firstName: string, stats: any, highlights: any[]) {
    const parts: string[] = [];
    if (stats.overdue) {
      const worst = highlights.find((h) => h.classification === 'OVERDUE');
      parts.push(`🚨 ${stats.overdue} overdue${worst ? ` — ${worst.identifier} is ${worst.daysOverdue}d past due` : ''}. Clear ${worst ? worst.identifier : 'them'} FIRST`);
    }
    if (stats.dueToday) {
      const nextDue = highlights.find((h) => h.classification === 'DUE_TODAY');
      parts.push(`⚡ ${stats.dueToday} due today${nextDue ? ` — start with ${nextDue.identifier}` : ''}`);
    }
    if (stats.upcoming) parts.push(`${stats.upcoming} more on the radar`);
    return `${parts.join(' · ')}. Open your task board now and knock them out — you've got this! 💪`;
  }

  /** Employee's today briefing (or null). Greeting composed at view time (IST). */
  async myBriefing(user: AuthUser) {
    if (!user.employeeId) return null;
    const today = new Date().toISOString().slice(0, 10);
    const b = await this.briefings.findOne({ employeeId: user.employeeId, localDate: today, dismissedAt: { $exists: false } }).lean();
    if (!b) return null;
    const firstName = (user.name || '').split(' ')[0] || 'there';
    const message = `${this.istGreeting()}, ${firstName}! ${this.stripGreeting(String(b.summary || ''), firstName)}`;
    return { ...b, id: String(b._id), message };
  }

  async dismissBriefing(user: AuthUser) {
    const today = new Date().toISOString().slice(0, 10);
    await this.briefings.updateOne(
      { employeeId: user.employeeId, localDate: today },
      { $set: { dismissedAt: new Date() } },
    );
    return { dismissed: true };
  }

  /** Monthly report generation — deterministic metrics + optional AI summary. */
  async generateMonthlyReport(employeeId: string, period: string) {
    const [y, m] = period.split('-').map(Number);
    const from = `${period}-01`;
    const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

    const snapshots = await this.snapshots.find({
      employeeId, snapshotDate: { $gte: from, $lte: to },
    }).lean();

    // deduplicate by apmWorkItemId (daily snapshots of the same task count once)
    const unique = new Map<string, any>();
    for (const s of snapshots) {
      if (!unique.has(s.apmWorkItemId)) unique.set(s.apmWorkItemId, s);
    }
    const items = await this.items.find({ mappedEmployeeIds: employeeId, archived: { $ne: true } }).lean();
    const myItems = items.filter((i: any) => (i.mappedEmployeeIds || []).includes(employeeId));

    const completed = myItems.filter((t: any) => t.statusGroup === 'COMPLETED' && t.completedAt &&
      new Date(t.completedAt).toISOString().slice(0, 7) === period);
    const withBoth = completed.filter((t: any) => t.dueDate && t.completedAt);
    const onTime = withBoth.filter((t: any) => new Date(t.completedAt) <= eod(t.dueDate));
    const late = withBoth.filter((t: any) => !onTime.includes(t));
    const openOverdue = myItems.filter((t: any) =>
      ['IN_PROGRESS', 'UNSTARTED'].includes(String(t.statusGroup)) && t.dueDate && String(t.dueDate) < new Date().toISOString().slice(0, 10),
    );

    const byProject: Record<string, any> = {};
    for (const t of myItems) {
      const proj = t.projectName || 'Unknown';
      if (!byProject[proj]) byProject[proj] = { assigned: 0, completed: 0, onTime: 0, overdue: 0 };
      byProject[proj].assigned++;
      if (t.statusGroup === 'COMPLETED' && t.completedAt && new Date(t.completedAt).toISOString().slice(0, 7) === period) {
        byProject[proj].completed++;
        if (t.dueDate && t.completedAt && new Date(t.completedAt) <= eod(t.dueDate)) byProject[proj].onTime++;
      }
      if (['IN_PROGRESS', 'UNSTARTED'].includes(String(t.statusGroup)) && t.dueDate && String(t.dueDate) < new Date().toISOString().slice(0, 10)) {
        byProject[proj].overdue++;
      }
    }

    const metrics = {
      totalAssigned: myItems.length,
      completed: completed.length,
      completedOnTime: onTime.length,
      completedLate: late.length,
      openOverdue: openOverdue.length,
      deadlineAdherencePct: withBoth.length ? Math.round((onTime.length / withBoth.length) * 100) : null,
    };

    // manager comments from task feedback
    const feedbacks = await this.feedback.find({ employeeId, status: 'PUBLISHED' }).lean();
    const managerComments = feedbacks.map((f: any) => `${f.workItemIdentifier}: ${f.comments || ''}`.slice(0, 200)).slice(0, 10);

    // AI summary
    let aiSummary: string | undefined;
    if (process.env.DEEPSEEK_API_KEY) {
      try {
        const res = await fetch(
          `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
            },
            body: JSON.stringify({
              model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
              messages: [
                { role: 'system', content: 'You write a 2-sentence monthly delivery summary for an employee using ONLY verified metrics provided. Never invent tasks or judge performance. Professional, encouraging tone.' },
                { role: 'user', content: `Metrics: ${JSON.stringify(metrics)}. Projects: ${JSON.stringify(byProject)}` },
              ],
              temperature: 0.7, max_tokens: 150,
            }),
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (res.ok) {
          const json: any = await res.json();
          aiSummary = String(json?.choices?.[0]?.message?.content || '').trim().slice(0, 300) || undefined;
        }
      } catch { /* fallback */ }
    }

    return this.reports.findOneAndUpdate(
      { employeeId, period },
      { $set: { metrics, byProject, aiSummary, managerComments, generatedAt: new Date() } },
      { upsert: true, new: true },
    );
  }

  async agentStatus() {
    const last = await this.logs.findOne().sort({ createdAt: -1 }).lean();
    const briefingCount = await this.briefings.countDocuments();
    return { lastRun: last, totalBriefings: briefingCount };
  }
}

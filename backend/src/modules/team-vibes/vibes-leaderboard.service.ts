import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model } from 'mongoose';
import {
  LeaderboardEntry,
  LeaderboardEntryDocument,
  LeaderboardPeriod,
  LeaderboardPeriodDocument,
  LeaderboardSnapshot,
  LeaderboardSnapshotDocument,
  RecognitionCard,
  RecognitionCardDocument,
  RecognitionPointEvent,
  RecognitionPointEventDocument,
} from './team-vibes.schema';
import { EmployeesService } from '../employees/employees.service';
import { DepartmentsService } from '../departments/departments.service';
import { VibesBadgeService } from './vibes-badge.service';
import { VibesRecognitionService } from './vibes-recognition.service';
import { EmailQueueService } from '../notification/email-queue.service';

const CATEGORY_LABELS: Record<string, string> = {
  TOP_RECOGNIZED: 'Top Recognized',
  TEAM_CHAMPIONS: 'Team Champions',
  CULTURE_CHAMPIONS: 'Culture Champions',
};

/**
 * Deterministic leaderboard engine: aggregation over eligible point events,
 * fixed tie-breaking (score → recognitionCount → employeeId), snapshots on
 * finalization. No LLM anywhere in the calculation path.
 */
@Injectable()
export class VibesLeaderboardService {
  private readonly logger = new Logger(VibesLeaderboardService.name);

  constructor(
    @InjectModel(LeaderboardPeriod.name) private periods: Model<LeaderboardPeriodDocument>,
    @InjectModel(LeaderboardEntry.name) private entries: Model<LeaderboardEntryDocument>,
    @InjectModel(LeaderboardSnapshot.name) private snapshots: Model<LeaderboardSnapshotDocument>,
    @InjectModel(RecognitionPointEvent.name) private events: Model<RecognitionPointEventDocument>,
    @InjectModel(RecognitionCard.name) private cards: Model<RecognitionCardDocument>,
    private employees: EmployeesService,
    private departments: DepartmentsService,
    private badges: VibesBadgeService,
    private recognition: VibesRecognitionService,
    private queue: EmailQueueService,
  ) {}

  /** Period bounds in the company timezone (Asia/Kolkata, UTC+5:30). */
  periodBounds(type: 'MONTH' | 'QUARTER' | 'YEAR', at = new Date()) {
    const ist = new Date(at.getTime() + 5.5 * 3600_000);
    const y = ist.getUTCFullYear();
    const m = ist.getUTCMonth();
    let startMonth = m;
    if (type === 'QUARTER') startMonth = Math.floor(m / 3) * 3;
    if (type === 'YEAR') startMonth = 0;
    const startUTC = new Date(Date.UTC(y, startMonth, 1) - 5.5 * 3600_000);
    const endMonth = type === 'MONTH' ? m + 1 : type === 'QUARTER' ? startMonth + 3 : 12;
    const endUTC = new Date(Date.UTC(y, endMonth, 1) - 5.5 * 3600_000);
    return { start: startUTC, end: endUTC };
  }

  async ensurePeriod(type: 'MONTH' | 'QUARTER' | 'YEAR', at = new Date()) {
    const { start, end } = this.periodBounds(type, at);
    let doc = await this.periods.findOne({ periodType: type, startDate: start });
    if (!doc) doc = await this.periods.create({ periodType: type, startDate: start, endDate: end });
    return doc;
  }

  /** Deterministic recalculation of the ACTIVE period (delete + rewrite entries). */
  async refresh(type: 'MONTH' | 'QUARTER' | 'YEAR') {
    const period = await this.ensurePeriod(type);
    const { start, end } = { start: period.startDate, end: period.endDate };

    const rows = await this.events
      .find({ status: 'ACTIVE', effectiveAt: { $gte: start, $lt: end } })
      .lean();

    const employees = await this.employees.list({ status: { $ne: 'EXITED' } });
    const empById = new Map(employees.map((e: any) => [String(e._id), e]));

    // ---- TOP_RECOGNIZED (people) ----
    const byEmp = new Map<string, { score: number; count: number }>();
    for (const r of rows as any[]) {
      const cur = byEmp.get(String(r.employeeId)) || { score: 0, count: 0 };
      cur.score += r.points;
      cur.count += 1;
      byEmp.set(String(r.employeeId), cur);
    }
    // counts of card types per employee for the table
    const cardRows = await this.cards
      .find({ status: 'PUBLISHED', createdAt: { $gte: start, $lt: end } })
      .lean();
    const cardCounts = new Map<string, { ty: number; gj: number }>();
    for (const c of cardRows as any[]) {
      const cur = cardCounts.get(String(c.recipientId)) || { ty: 0, gj: 0 };
      if (c.type === 'THANK_YOU') cur.ty += 1;
      else cur.gj += 1;
      cardCounts.set(String(c.recipientId), cur);
    }

    // ---- TEAM_CHAMPIONS (departments, normalized by eligible team size) ----
    const deptScore = new Map<string, { total: number; size: number }>();
    for (const e of employees as any[]) {
      const deptId = e.departmentId ? String(e.departmentId) : null;
      if (!deptId) continue;
      const cur = deptScore.get(deptId) || { total: 0, size: 0 };
      cur.size += 1;
      deptScore.set(deptId, cur);
    }
    for (const r of rows as any[]) {
      const emp = empById.get(String(r.employeeId));
      const deptId = emp?.departmentId ? String(emp.departmentId) : null;
      if (!deptId) continue;
      const cur = deptScore.get(deptId) || { total: 0, size: 1 };
      cur.total += r.points;
      deptScore.set(deptId, cur);
    }

    // ---- CULTURE_CHAMPIONS (senders: capped, diversity-weighted participation) ----
    // 5 points per distinct recipient, max 2 cards counted per pair per period —
    // rewards breadth, not volume.
    const senderPairs = new Map<string, Map<string, number>>();
    for (const c of cardRows as any[]) {
      if (!senderPairs.has(String(c.senderId))) senderPairs.set(String(c.senderId), new Map());
      const pairs = senderPairs.get(String(c.senderId))!;
      const rid = String(c.recipientId);
      pairs.set(rid, Math.min(2, (pairs.get(rid) || 0) + 1));
    }
    const cultureScore = new Map<string, number>();
    const cultureCount = new Map<string, number>();
    for (const [senderId, pairs] of senderPairs) {
      let score = 0;
      let count = 0;
      for (const n of pairs.values()) {
        score += (n > 0 ? 5 : 0) + (n > 1 ? 2 : 0); // first card 5, second 2 — capped
        count += n;
      }
      cultureScore.set(senderId, score);
      cultureCount.set(senderId, count);
    }

    await this.entries.deleteMany({ periodId: String(period._id) });

    const rankOf = (arr: any[]) =>
      arr.map((x, i) => ({ ...x, rank: i + 1 })); // pre-sorted → deterministic ranks

    const topRows = [...byEmp.entries()]
      .filter(([id]) => empById.has(id))
      .map(([employeeId, v]) => ({
        periodId: String(period._id),
        category: 'TOP_RECOGNIZED',
        employeeId,
        score: v.score,
        recognitionCount: v.count,
        thankYouCount: cardCounts.get(employeeId)?.ty || 0,
        goodJobCount: cardCounts.get(employeeId)?.gj || 0,
      }))
      .sort((a, b) => b.score - a.score || b.recognitionCount - a.recognitionCount || a.employeeId.localeCompare(b.employeeId));

    const departments = await this.departments.listDepartments();
    const teamRows = [...deptScore.entries()]
      .filter(([, v]) => v.size > 0 && v.total > 0)
      .map(([departmentId, v]) => ({
        periodId: String(period._id),
        category: 'TEAM_CHAMPIONS',
        departmentId,
        teamName: departments.find((d: any) => d.id === departmentId)?.name || '—',
        score: Math.round((v.total / v.size) * 100) / 100, // per-capita normalization
        recognitionCount: v.total,
      }))
      .sort((a, b) => b.score - a.score || a.teamName.localeCompare(b.teamName));

    const cultureRows = [...cultureScore.entries()]
      .filter(([id]) => empById.has(id) && (cultureScore.get(id) || 0) > 0)
      .map(([employeeId, score]) => ({
        periodId: String(period._id),
        category: 'CULTURE_CHAMPIONS',
        employeeId,
        score,
        recognitionCount: cultureCount.get(employeeId) || 0,
      }))
      .sort((a, b) => b.score - a.score || b.recognitionCount - a.recognitionCount || a.employeeId.localeCompare(b.employeeId));

    if (topRows.length) await this.entries.insertMany(rankOf(topRows));
    if (teamRows.length) await this.entries.insertMany(rankOf(teamRows));
    if (cultureRows.length) await this.entries.insertMany(rankOf(cultureRows));

    return { periodId: String(period._id), refreshedAt: new Date() };
  }

  /** Public leaderboard view (refreshes the active period on demand). */
  async getLeaderboard(type: 'MONTH' | 'QUARTER' | 'YEAR', viewerEmployeeId?: string, viewerRoles: string[] = []) {
    await this.refresh(type);
    const period = await this.ensurePeriod(type);
    const [topRows, teamRows, cultureRows] = await Promise.all([
      this.entries.find({ periodId: String(period._id), category: 'TOP_RECOGNIZED' }).sort({ rank: 1 }).limit(50).lean(),
      this.entries.find({ periodId: String(period._id), category: 'TEAM_CHAMPIONS' }).sort({ rank: 1 }).limit(20).lean(),
      this.entries.find({ periodId: String(period._id), category: 'CULTURE_CHAMPIONS' }).sort({ rank: 1 }).limit(50).lean(),
    ]);
    const ids = new Set<string>();
    [...topRows, ...cultureRows].forEach((r: any) => r.employeeId && ids.add(String(r.employeeId)));
    const emps = await this.employees.findByIds([...ids]);

    const enrich = (rows: any[]) =>
      rows.map((r: any) => {
        const e: any = emps.find((x: any) => String(x._id) === String(r.employeeId));
        return {
          ...r,
          id: String(r._id),
          name: e?.fullName || r.teamName || '—',
          designation: e?.designation,
          departmentId: e?.departmentId,
        };
      });

    const top = enrich(topRows);
    const myEntry = top.find((r: any) => r.employeeId === viewerEmployeeId);
    return {
      period: { id: String(period._id), type, start: period.startDate, end: period.endDate, status: period.status },
      categories: {
        TOP_RECOGNIZED: top,
        TEAM_CHAMPIONS: teamRows.map((r: any) => ({ ...r, id: String(r._id) })),
        CULTURE_CHAMPIONS: enrich(cultureRows),
      },
      me: myEntry ? { rank: myEntry.rank, score: myEntry.score } : null,
    };
  }

  /** Historical finalized winners. */
  async history() {
    const snaps = await this.snapshots.find().sort({ finalizedAt: -1 }).limit(30).lean();
    const periodIds = [...new Set(snaps.map((s: any) => String(s.periodId)))];
    const periods = await this.periods.find({ _id: { $in: periodIds } }).lean();
    return snaps.map((s: any) => {
      const p: any = periods.find((x: any) => String(x._id) === String(s.periodId));
      return {
        id: String(s._id),
        periodType: p?.periodType,
        startDate: p?.startDate,
        endDate: p?.endDate,
        category: s.category,
        winners: s.winners,
        finalizedAt: s.finalizedAt,
      };
    });
  }

  /** Daily cron: finalize completed periods, snapshot winners, award badges, announce. */
  @Cron('15 1 * * *')
  async finalizeDuePeriods() {
    const now = new Date();
    for (const type of ['MONTH', 'QUARTER', 'YEAR'] as const) {
      // finalize the period that just ended (current one still active)
      const prev = new Date(now.getTime() - (type === 'MONTH' ? 32 : type === 'QUARTER' ? 95 : 370) * 86400000);
      const { start } = this.periodBounds(type, prev);
      let period = await this.periods.findOne({ periodType: type, startDate: start });
      if (!period || period.status === 'FINALIZED') continue;
      if (period.endDate > now) continue; // not completed yet

      await this.refresh(type);
      const cats = await this.entries.find({ periodId: String(period._id) }).sort({ rank: 1 }).lean();
      const ids = cats.map((c: any) => c.employeeId).filter(Boolean);
      const emps = ids.length ? await this.employees.findByIds(ids as string[]) : [];
      const policy = await this.recognition.getActivePolicy();

      for (const category of ['TOP_RECOGNIZED', 'TEAM_CHAMPIONS', 'CULTURE_CHAMPIONS']) {
        const winners = cats
          .filter((c: any) => c.category === category && c.rank <= 3 && c.employeeId)
          .map((c: any) => {
            const e: any = emps.find((x: any) => String(x._id) === String(c.employeeId));
            return { rank: c.rank, employeeId: String(c.employeeId), name: e?.fullName || '—', score: c.score };
          });
        if (winners.length) {
          await this.snapshots.updateOne(
            { periodId: String(period._id), category },
            {
              $set: {
                winners,
                scoringPolicyVersion: policy.version,
                finalizedAt: new Date(),
              },
            },
            { upsert: true },
          );
          // champion badges for TOP_RECOGNIZED #1
          if (category === 'TOP_RECOGNIZED' && winners[0]?.employeeId) {
            await this.badges.awardPeriodChampion(winners[0].employeeId, type);
          }
        }
      }

      period.status = 'FINALIZED';
      period.finalizedAt = new Date();
      await period.save();

      // celebration announcement (in-app to everyone, email via queue)
      const label = CATEGORY_LABELS.TOP_RECOGNIZED;
      const snap = await this.snapshots.findOne({ periodId: String(period._id), category: 'TOP_RECOGNIZED' });
      const winnersLine = (snap?.winners || []).map((w) => `${w.rank === 1 ? '🥇' : w.rank === 2 ? '🥈' : '🥉'} ${w.name}`).join(' · ');
      const employees = await this.employees.list({ status: { $ne: 'EXITED' } });
      await this.queue.emit(
        'vibes.period_finalized',
        String(period._id),
        employees
          .filter((e: any) => e.userId)
          .map((e: any) => ({
            kind: 'inApp' as const,
            userId: String(e.userId),
            title: `🏆 ${label} results are in!`,
            message: winnersLine || 'A new recognition period has closed.',
            category: 'HR_UPDATES',
            actionUrl: '/team-vibes/leaderboard',
            relatedEntityType: 'vibes_period',
            relatedEntityId: String(period._id),
          })),
      );
      this.logger.log(`Finalized ${type} period ${start.toISOString().slice(0, 10)}`);
    }
  }
}

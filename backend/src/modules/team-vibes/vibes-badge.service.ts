import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AchievementBadge,
  AchievementBadgeDocument,
  EmployeeBadge,
  EmployeeBadgeDocument,
  RecognitionCard,
  RecognitionCardDocument,
} from './team-vibes.schema';

export const DEFAULT_BADGES = [
  { code: 'FIRST_THANKS', name: 'First Thanks', description: 'Received your first Thank You card.', emoji: '🌟', criteria: { type: 'THANK_YOU_RECEIVED_COUNT', threshold: 1 }, rarity: 'COMMON' },
  { code: 'TEAM_HERO', name: 'Team Hero', description: 'Received five eligible Thank You cards.', emoji: '🦸', criteria: { type: 'THANK_YOU_RECEIVED_COUNT', threshold: 5 }, rarity: 'RARE' },
  { code: 'PROBLEM_SOLVER', name: 'Problem Solver', description: 'Recognized for problem-solving.', emoji: '⚡', criteria: { type: 'GOOD_JOB_CATEGORY_COUNT', category: 'PROBLEM_SOLVER', threshold: 1 }, rarity: 'RARE' },
  { code: 'INNOVATION_STAR', name: 'Innovation Star', description: 'Recognized for innovation.', emoji: '✨', criteria: { type: 'GOOD_JOB_CATEGORY_COUNT', category: 'INNOVATION_STAR', threshold: 1 }, rarity: 'RARE' },
  { code: 'COLLABORATION_PRO', name: 'Collaboration Pro', description: 'Received recognition from 5+ distinct colleagues.', emoji: '🤝', criteria: { type: 'DISTINCT_SENDERS_COUNT', threshold: 5 }, rarity: 'EPIC' },
  { code: 'MONTHLY_CHAMPION', name: 'Monthly Champion', description: 'Ranked #1 in monthly recognition.', emoji: '🥇', criteria: { type: 'PERIOD_RANK_FIRST', periodType: 'MONTH' }, rarity: 'EPIC' },
  { code: 'QUARTERLY_LEGEND', name: 'Quarterly Legend', description: 'Ranked #1 in quarterly recognition.', emoji: '🏆', criteria: { type: 'PERIOD_RANK_FIRST', periodType: 'QUARTER' }, rarity: 'LEGENDARY' },
  { code: 'YEARLY_ICON', name: 'Yearly Icon', description: 'Ranked #1 in yearly recognition.', emoji: '👑', criteria: { type: 'PERIOD_RANK_FIRST', periodType: 'YEAR' }, rarity: 'LEGENDARY' },
];

@Injectable()
export class VibesBadgeService implements OnModuleInit {
  constructor(
    @InjectModel(AchievementBadge.name) private badges: Model<AchievementBadgeDocument>,
    @InjectModel(EmployeeBadge.name) private employeeBadges: Model<EmployeeBadgeDocument>,
    @InjectModel(RecognitionCard.name) private cards: Model<RecognitionCardDocument>,
  ) {}

  async onModuleInit() {
    for (const b of DEFAULT_BADGES) {
      const exists = await this.badges.findOne({ code: b.code });
      if (!exists) await this.badges.create({ ...b, active: true });
    }
  }

  list() {
    return this.badges.find({ active: true }).lean();
  }

  async forEmployee(employeeId: string) {
    const rows = await this.employeeBadges.find({ employeeId }).lean();
    const all = await this.list();
    return rows
      .map((r: any) => {
        const b: any = all.find((x: any) => String(x._id) === String(r.badgeId));
        return b ? { ...b, id: String(b._id), awardedAt: r.awardedAt } : null;
      })
      .filter(Boolean)
      .sort((a: any, b: any) => new Date(b.awardedAt || 0).getTime() - new Date(a.awardedAt || 0).getTime());
  }

  /** Deterministic card-driven badge checks (idempotent via unique index). */
  async checkCardBadges(employeeId: string) {
    const published = await this.cards.find({ recipientId: employeeId, status: 'PUBLISHED' }).lean();
    const thankYouCount = published.filter((c: any) => c.type === 'THANK_YOU').length;
    const distinctSenders = new Set(published.map((c: any) => String(c.senderId))).size;
    const themedGoodJob = (category: string) =>
      published.some((c: any) => c.type === 'GOOD_JOB' && (c.theme === category || c.category === category));

    const targets: { code: string; when: boolean }[] = [
      { code: 'FIRST_THANKS', when: thankYouCount >= 1 },
      { code: 'TEAM_HERO', when: thankYouCount >= 5 },
      { code: 'COLLABORATION_PRO', when: distinctSenders >= 5 },
      { code: 'PROBLEM_SOLVER', when: themedGoodJob('PROBLEM_SOLVER') },
      { code: 'INNOVATION_STAR', when: themedGoodJob('INNOVATION_STAR') },
    ];
    const awarded: string[] = [];
    for (const t of targets) {
      if (!t.when) continue;
      const badge = await this.badges.findOne({ code: t.code });
      if (!badge) continue;
      try {
        await this.employeeBadges.create({
          employeeId,
          badgeId: String(badge._id),
          awardedAt: new Date(),
        });
        awarded.push(t.code);
      } catch (e: any) {
        if (e?.code !== 11000) throw e; // already awarded — idempotent
      }
    }
    return awarded;
  }

  /** Period winner badges — called by the finalization service. */
  async awardPeriodChampion(employeeId: string, periodType: string): Promise<string | null> {
    const code =
      periodType === 'MONTH' ? 'MONTHLY_CHAMPION'
      : periodType === 'QUARTER' ? 'QUARTERLY_LEGEND'
      : 'YEARLY_ICON';
    const badge = await this.badges.findOne({ code });
    if (!badge) return null;
    try {
      await this.employeeBadges.create({ employeeId, badgeId: String(badge._id), awardedAt: new Date() });
      return code;
    } catch (e: any) {
      if (e?.code === 11000) return null; // already awarded
      throw e;
    }
  }
}

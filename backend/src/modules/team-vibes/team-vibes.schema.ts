import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** Team Vibes 2.0 schemas — recognition, points, leaderboards, badges, challenges. */

export const CARD_THEMES = [
  'BIG_THANKS',
  'ABSOLUTE_LEGEND',
  'TEAM_PLAYER',
  'YOU_CRUSHED_IT',
  'PROBLEM_SOLVER',
  'INNOVATION_STAR',
  'ABOVE_BEYOND',
  'LIFESAVER',
] as const;

export const THEME_META: Record<string, { label: string; emoji: string; gradient: string }> = {
  BIG_THANKS: { label: 'Big Thanks', emoji: '💙', gradient: 'linear-gradient(135deg,#2563EB,#60A5FA)' },
  ABSOLUTE_LEGEND: { label: 'Absolute Legend', emoji: '🏆', gradient: 'linear-gradient(135deg,#B45309,#F5B942)' },
  TEAM_PLAYER: { label: 'Team Player', emoji: '🤝', gradient: 'linear-gradient(135deg,#7C3AED,#8B5CF6)' },
  YOU_CRUSHED_IT: { label: 'You Crushed It', emoji: '🎉', gradient: 'linear-gradient(135deg,#DB2777,#F472B6)' },
  PROBLEM_SOLVER: { label: 'Problem Solver', emoji: '⚡', gradient: 'linear-gradient(135deg,#1D4ED8,#3B82F6)' },
  INNOVATION_STAR: { label: 'Innovation Star', emoji: '✨', gradient: 'linear-gradient(135deg,#0891B2,#06B6D4)' },
  ABOVE_BEYOND: { label: 'Above and Beyond', emoji: '🎗️', gradient: 'linear-gradient(135deg,#92400E,#F5B942)' },
  LIFESAVER: { label: 'Lifesaver', emoji: '🛟', gradient: 'linear-gradient(135deg,#DB2777,#2563EB)' },
};

@Schema({ collection: 'vibes_cards', timestamps: true })
export class RecognitionCard {
  @Prop({ required: true, index: true }) senderId: string;
  @Prop({ required: true, index: true }) recipientId: string;
  @Prop({ required: true, enum: ['THANK_YOU', 'GOOD_JOB', 'CELEBRATION'] }) type: string;
  @Prop({ required: true, enum: CARD_THEMES }) theme: string;
  @Prop() category?: string;
  @Prop({ required: true }) message: string;
  /** Feed chronology anchor (createdAt is identical for legacy rows). */
  @Prop() publishedAt?: Date;
  @Prop() occasion?: string; // for CELEBRATION posts
  @Prop({ default: 'PUBLISHED', enum: ['PUBLISHED', 'MODERATED', 'REJECTED'] }) status: string;
  @Prop({ type: [{ userId: String, emoji: String, at: Date }], default: [] })
  reactions: { userId: string; emoji: string; at: Date }[];
  @Prop({ type: [{ userId: String, body: String, at: Date }], default: [] })
  comments: { userId: string; body: string; at: Date }[];
  @Prop({ type: [{ message: String, editedAt: Date }], default: [] })
  editHistory: { message: string; editedAt: Date }[];
}
export type RecognitionCardDocument = HydratedDocument<RecognitionCard>;
export const RecognitionCardSchema = SchemaFactory.createForClass(RecognitionCard);
RecognitionCardSchema.index({ createdAt: -1 });
RecognitionCardSchema.index({ status: 1, createdAt: -1 }); // cursor-pagination compound index
RecognitionCardSchema.index({ status: 1, createdAt: -1, _id: -1 });

@Schema({ collection: 'vibes_scoring_policies', timestamps: true })
export class ScoringPolicy {
  @Prop({ required: true }) version: number;
  @Prop({ default: true }) active: boolean;
  @Prop(
    {
      type: Object,
      default: {
        thankYouReceived: 10,
        goodJobManager: 30,
        goodJobHr: 30,
        milestonePublished: 20,
        challengeVerified: 25,
      },
    },
  )
  weights: Record<string, number>;
}
export type ScoringPolicyDocument = HydratedDocument<ScoringPolicy>;
export const ScoringPolicySchema = SchemaFactory.createForClass(ScoringPolicy);

@Schema({ collection: 'vibes_point_events', timestamps: true })
export class RecognitionPointEvent {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true, enum: ['THANK_YOU_CARD', 'GOOD_JOB_CARD', 'MILESTONE', 'CHALLENGE'] }) sourceType: string;
  @Prop({ required: true }) sourceId: string;
  @Prop({ required: true }) points: number;
  @Prop({ required: true }) scoringPolicyVersion: number;
  @Prop({ required: true }) effectiveAt: Date;
  @Prop({ default: 'ACTIVE', enum: ['ACTIVE', 'INVALIDATED'] }) status: string;
  /** unique per source — duplicate point prevention */
  @Prop({ unique: true, sparse: true }) idempotencyKey?: string;
}
export type RecognitionPointEventDocument = HydratedDocument<RecognitionPointEvent>;
export const RecognitionPointEventSchema = SchemaFactory.createForClass(RecognitionPointEvent);
RecognitionPointEventSchema.index({ employeeId: 1, effectiveAt: -1, status: 1 });

@Schema({ collection: 'vibes_periods', timestamps: true })
export class LeaderboardPeriod {
  @Prop({ required: true, enum: ['MONTH', 'QUARTER', 'YEAR'] }) periodType: string;
  @Prop({ required: true }) startDate: Date;
  @Prop({ required: true }) endDate: Date;
  @Prop({ default: 'Asia/Kolkata' }) timezone: string;
  @Prop({ default: 'ACTIVE', enum: ['ACTIVE', 'FINALIZED'] }) status: string;
  @Prop() finalizedAt?: Date;
}
export type LeaderboardPeriodDocument = HydratedDocument<LeaderboardPeriod>;
export const LeaderboardPeriodSchema = SchemaFactory.createForClass(LeaderboardPeriod);
LeaderboardPeriodSchema.index({ periodType: 1, startDate: -1 });

@Schema({ collection: 'vibes_leaderboard_entries', timestamps: true })
export class LeaderboardEntry {
  @Prop({ required: true }) periodId: string;
  @Prop({ required: true, enum: ['TOP_RECOGNIZED', 'TEAM_CHAMPIONS', 'CULTURE_CHAMPIONS'] }) category: string;
  @Prop({ index: true }) employeeId?: string; // people categories
  @Prop() departmentId?: string; // team category
  @Prop() teamName?: string;
  @Prop({ default: 0 }) score: number;
  @Prop({ default: 0 }) recognitionCount: number;
  @Prop({ default: 0 }) thankYouCount: number;
  @Prop({ default: 0 }) goodJobCount: number;
  @Prop({ default: 0 }) rank: number;
  @Prop() calculatedAt?: Date;
}
export type LeaderboardEntryDocument = HydratedDocument<LeaderboardEntry>;
export const LeaderboardEntrySchema = SchemaFactory.createForClass(LeaderboardEntry);
LeaderboardEntrySchema.index({ periodId: 1, category: 1, rank: 1 });
// sparse: people rows stay unique per period/category; team rows (no employeeId) bypass
LeaderboardEntrySchema.index({ periodId: 1, category: 1, employeeId: 1 }, { unique: true, sparse: true });

@Schema({ collection: 'vibes_leaderboard_snapshots', timestamps: true })
export class LeaderboardSnapshot {
  @Prop({ required: true }) periodId: string;
  @Prop({ required: true }) category: string;
  @Prop({ type: [{ rank: Number, employeeId: String, name: String, score: Number }] })
  winners: { rank: number; employeeId: string; name: string; score: number }[];
  @Prop({ required: true }) scoringPolicyVersion: number;
  @Prop() finalizedAt?: Date;
}
export type LeaderboardSnapshotDocument = HydratedDocument<LeaderboardSnapshot>;
export const LeaderboardSnapshotSchema = SchemaFactory.createForClass(LeaderboardSnapshot);

export const BADGE_CRITERIA_TYPES = [
  'THANK_YOU_RECEIVED_COUNT',
  'GOOD_JOB_CATEGORY_COUNT',
  'DISTINCT_SENDERS_COUNT',
  'PERIOD_RANK_FIRST',
] as const;

@Schema({ collection: 'vibes_badges', timestamps: true })
export class AchievementBadge {
  @Prop({ required: true, unique: true }) code: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) description: string;
  @Prop() emoji?: string;
  @Prop({ type: Object }) criteria: { type: string; threshold?: number; category?: string; periodType?: string };
  @Prop({ default: 'COMMON', enum: ['COMMON', 'RARE', 'EPIC', 'LEGENDARY'] }) rarity: string;
  @Prop({ default: true }) active: boolean;
}
export type AchievementBadgeDocument = HydratedDocument<AchievementBadge>;
export const AchievementBadgeSchema = SchemaFactory.createForClass(AchievementBadge);

@Schema({ collection: 'vibes_employee_badges', timestamps: true })
export class EmployeeBadge {
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ required: true }) badgeId: string;
  @Prop() sourceEventId?: string;
  @Prop() awardedAt?: Date;
}
export type EmployeeBadgeDocument = HydratedDocument<EmployeeBadge>;
export const EmployeeBadgeSchema = SchemaFactory.createForClass(EmployeeBadge);
EmployeeBadgeSchema.index({ employeeId: 1, badgeId: 1 }, { unique: true });

@Schema({ collection: 'vibes_challenges', timestamps: true })
export class TeamChallenge {
  @Prop({ required: true }) title: string;
  @Prop({ required: true }) description: string;
  @Prop({ required: true }) startDate: string;
  @Prop({ required: true }) endDate: string;
  @Prop() criteria?: string;
  @Prop({ default: 25 }) points: number;
  @Prop({ default: 'ACTIVE', enum: ['ACTIVE', 'COMPLETED', 'CANCELLED'] }) status: string;
}
export type TeamChallengeDocument = HydratedDocument<TeamChallenge>;
export const TeamChallengeSchema = SchemaFactory.createForClass(TeamChallenge);

@Schema({ collection: 'vibes_challenge_participations', timestamps: true })
export class TeamChallengeParticipation {
  @Prop({ required: true }) challengeId: string;
  @Prop({ required: true, index: true }) employeeId: string;
  @Prop({ default: 'JOINED', enum: ['JOINED', 'COMPLETED', 'VERIFIED', 'REJECTED'] }) status: string;
  @Prop() completedAt?: Date;
  @Prop() verifiedBy?: string;
}
export type TeamChallengeParticipationDocument = HydratedDocument<TeamChallengeParticipation>;
export const TeamChallengeParticipationSchema = SchemaFactory.createForClass(TeamChallengeParticipation);
TeamChallengeParticipationSchema.index({ challengeId: 1, employeeId: 1 }, { unique: true });

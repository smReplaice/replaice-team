import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  RecognitionPointEvent,
  RecognitionPointEventDocument,
  ScoringPolicyDocument,
} from './team-vibes.schema';

/**
 * Deterministic recognition points engine.
 * Every award is idempotent (unique idempotency key per source event) and
 * tagged with the scoring policy version — all changes auditable, and LLMs
 * never participate in scoring.
 */
@Injectable()
export class VibesPointService {
  private readonly logger = new Logger(VibesPointService.name);

  constructor(
    @InjectModel(RecognitionPointEvent.name) private events: Model<RecognitionPointEventDocument>,
  ) {}

  async award(
    employeeId: string,
    sourceType: string,
    sourceId: string,
    points: number,
    policy: ScoringPolicyDocument,
    effectiveAt: Date = new Date(),
  ): Promise<boolean> {
    const idempotencyKey = `${sourceType}:${sourceId}:${employeeId}`;
    try {
      await this.events.create({
        employeeId,
        sourceType,
        sourceId,
        points,
        scoringPolicyVersion: policy.version,
        effectiveAt,
        status: 'ACTIVE',
        idempotencyKey,
      });
      return true;
    } catch (e: any) {
      if (e?.code === 11000) return false; // duplicate source — never double-count
      throw e;
    }
  }

  async awardForCard(
    cardId: string,
    dto: { recipientId: string; type: string },
    recipient: any,
    sender: any,
    isHRSender: boolean,
    policy: ScoringPolicyDocument,
  ): Promise<number> {
    let points = 0;
    if (dto.type === 'THANK_YOU') points = policy.weights.thankYouReceived;
    if (dto.type === 'GOOD_JOB') {
      const isRecipientManager = String(recipient.managerId) === String(sender._id);
      points = isRecipientManager ? policy.weights.goodJobManager : isHRSender ? policy.weights.goodJobHr : 0;
    }
    if (points > 0) {
      await this.award(dto.recipientId, `${dto.type}_CARD`, cardId, points, policy);
    }
    return points;
  }

  /** Moderation hook: rejected/moderated cards stop counting. */
  async setCardValidity(cardId: string, active: boolean) {
    await this.events.updateMany(
      { sourceId: cardId },
      { $set: { status: active ? 'ACTIVE' : 'INVALIDATED' } },
    );
  }

  async summary(employeeId: string) {
    const rows = await this.events.find({ employeeId, status: 'ACTIVE' }).lean();
    const now = new Date();
    const inRange = (from: Date) => rows.filter((r: any) => new Date(r.effectiveAt) >= from);
    const sum = (arr: any[]) => arr.reduce((a, r) => a + r.points, 0);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const quarterStart = new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1));
    const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    return {
      total: sum(rows),
      count: rows.length,
      month: sum(inRange(monthStart)),
      quarter: sum(inRange(quarterStart)),
      year: sum(inRange(yearStart)),
    };
  }
}

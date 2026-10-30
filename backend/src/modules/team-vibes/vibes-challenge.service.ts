import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  TeamChallenge,
  TeamChallengeDocument,
  TeamChallengeParticipation,
  TeamChallengeParticipationDocument,
} from './team-vibes.schema';
import { VibesPointService } from './vibes-point.service';
import { VibesRecognitionService } from './vibes-recognition.service';
import { EmployeesService } from '../employees/employees.service';
import { AuthUser } from '../../common/constants';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

@Injectable()
export class VibesChallengeService {
  constructor(
    @InjectModel(TeamChallenge.name) private challenges: Model<TeamChallengeDocument>,
    @InjectModel(TeamChallengeParticipation.name) private participations: Model<TeamChallengeParticipationDocument>,
    private points: VibesPointService,
    private recognition: VibesRecognitionService,
    private employees: EmployeesService,
  ) {}

  listActive() {
    const today = new Date().toISOString().slice(0, 10);
    return this.challenges
      .find({ status: 'ACTIVE', startDate: { $lte: today }, endDate: { $gte: today } })
      .sort({ endDate: 1 })
      .lean();
  }

  listAll() {
    return this.challenges.find().sort({ startDate: -1 }).lean();
  }

  async create(user: AuthUser, dto: Partial<TeamChallenge>) {
    const challenge = await this.challenges.create(dto);
    return challenge;
  }

  async participate(user: AuthUser, challengeId: string, proof?: string) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    const challenge = await this.challenges.findById(challengeId);
    if (!challenge || challenge.status !== 'ACTIVE') throw new NotFoundException('Challenge not available');
    try {
      return await this.participations.create({
        challengeId,
        employeeId: user.employeeId,
        status: 'JOINED',
      });
    } catch (e: any) {
      if (e?.code === 11000) throw new ForbiddenException('Already participating');
      throw e;
    }
  }

  /** HR verifies completion → deterministic points via the engine. */
  async verify(user: AuthUser, participationId: string, approve: boolean) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR) throw new ForbiddenException('HR only');
    const p = await this.participations.findById(participationId);
    if (!p) throw new NotFoundException('Participation not found');
    const challenge = await this.challenges.findById(p.challengeId);
    if (!challenge) throw new NotFoundException('Challenge not found');
    if (approve) {
      p.status = 'VERIFIED';
      p.completedAt = new Date();
      p.verifiedBy = user.userId;
      await p.save();
      const policy = await this.recognition.getActivePolicy();
      await this.points.award(
        p.employeeId,
        'CHALLENGE',
        `${String(challenge._id)}:${p.employeeId}`,
        challenge.points || policy.weights.challengeVerified,
        policy,
      );
    } else {
      p.status = 'REJECTED';
      await p.save();
    }
    return p;
  }
}

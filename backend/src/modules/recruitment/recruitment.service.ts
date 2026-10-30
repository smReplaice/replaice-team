import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  APP_STAGES,
  APP_TERMINAL,
  Candidate,
  CandidateApplication,
  CandidateApplicationDocument,
  CandidateDocument,
  Interview,
  InterviewDocument,
  Offer,
  OfferDocument,
  REQ_STATES,
  Requisition,
  RequisitionDocument,
} from './recruitment.schema';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { OnboardingService } from '../onboarding/onboarding.service';
import { UsersService } from '../users/users.service';
import { AuthUser } from '../../common/constants';

const REQ_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['PENDING_APPROVAL', 'APPROVED', 'CANCELLED'], // director may approve directly
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['OPEN', 'ON_HOLD', 'CANCELLED'],
  OPEN: ['ON_HOLD', 'FILLED', 'CLOSED', 'CANCELLED'],
  ON_HOLD: ['OPEN', 'CLOSED', 'CANCELLED'],
  FILLED: ['CLOSED'],
  REJECTED: [],
  CLOSED: [],
  CANCELLED: [],
};

const isHR = (u: AuthUser) => u.roles.includes('HR_ADMIN') || u.roles.includes('SUPER_ADMIN');
const isDirector = (u: AuthUser) => u.roles.includes('SUPER_ADMIN') || u.roles.includes('LEADERSHIP');

@Injectable()
export class RecruitmentService {
  constructor(
    @InjectModel(Requisition.name) private reqs: Model<RequisitionDocument>,
    @InjectModel(Candidate.name) private candidates: Model<CandidateDocument>,
    @InjectModel(CandidateApplication.name) private apps: Model<CandidateApplicationDocument>,
    @InjectModel(Interview.name) private interviews: Model<InterviewDocument>,
    @InjectModel(Offer.name) private offers: Model<OfferDocument>,
    private employees: EmployeesService,
    private queue: EmailQueueService,
    private notify: NotificationService,
    private audit: AuditService,
    private onboarding: OnboardingService,
    private users: UsersService,
  ) {}

  // ---------------- requisitions ----------------
  async createRequisition(user: AuthUser, dto: any) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    if (!isHR(user) && !isDirector(user) && !user.roles.includes('MANAGER')) {
      throw new ForbiddenException('Only directors, HR and managers can raise hiring requests');
    }
    const year = new Date().getUTCFullYear();
    const count = await this.reqs.countDocuments({ requisitionNumber: { $regex: `^REQ-${year}` } });
    const doc = await this.reqs.create({
      ...dto,
      requisitionNumber: `REQ-${year}-${String(count + 1).padStart(4, '0')}`,
      hiringManagerId: dto.hiringManagerId || user.employeeId,
      requestedById: user.employeeId,
      status: 'DRAFT',
    });
    await this.audit.log({
      actorId: user.userId, action: 'REQ.CREATED', entity: 'requisitions',
      entityId: String(doc._id), after: { jobTitle: dto.jobTitle },
    });
    return doc;
  }

  async listRequisitions(user: AuthUser, status?: string) {
    const q: any = status ? { status } : {};
    if (!isHR(user) && !isDirector(user)) {
      // managers see their own + where they are hiring manager
      q.$or = [{ requestedById: user.employeeId }, { hiringManagerId: user.employeeId }];
    }
    const rows = await this.reqs.find(q).sort({ createdAt: -1 }).limit(200).lean();
    const ids = new Set<string>();
    rows.forEach((r: any) => {
      ids.add(String(r.requestedById));
      ids.add(String(r.hiringManagerId));
      if (r.recruiterId) ids.add(String(r.recruiterId));
    });
    const emps = await this.employees.findByIds([...ids]);
    return rows.map((r: any) => ({
      ...r,
      id: String(r._id),
      hiringManagerName: emps.find((e: any) => String(e._id) === String(r.hiringManagerId))?.fullName,
      requestedByName: emps.find((e: any) => String(e._id) === String(r.requestedById))?.fullName,
    }));
  }

  async getRequisition(user: AuthUser, id: string) {
    const doc = await this.reqs.findById(id).lean();
    if (!doc) throw new NotFoundException('Requisition not found');
    return this.hydrateReq(doc);
  }

  private async hydrateReq(doc: any) {
    const emps = await this.employees.findByIds(
      [String(doc.requestedById), String(doc.hiringManagerId), doc.recruiterId].filter(Boolean).map(String),
    );
    const appCounts = await this.apps.aggregate([
      { $match: { requisitionId: String(doc._id) } },
      { $group: { _id: '$currentStage', count: { $sum: 1 } } },
    ]);
    return {
      ...doc,
      id: String(doc._id),
      requestedByName: emps.find((e: any) => String(e._id) === String(doc.requestedById))?.fullName,
      hiringManagerName: emps.find((e: any) => String(e._id) === String(doc.hiringManagerId))?.fullName,
      pipelineCounts: Object.fromEntries(appCounts.map((a: any) => [a._id, a.count])),
    };
  }

  async transitionRequisition(user: AuthUser, id: string, action: string, comment?: string) {
    const doc = await this.reqs.findById(id);
    if (!doc) throw new NotFoundException('Requisition not found');
    const nextMap: Record<string, string> = {
      SUBMIT: 'SUBMITTED', APPROVE: 'APPROVED', REJECT: 'REJECTED',
      OPEN: 'OPEN', HOLD: 'ON_HOLD', CLOSE: 'CLOSED', CANCEL: 'CANCELLED',
    };
    const next = nextMap[action];
    if (!next || !REQ_TRANSITIONS[doc.status]?.includes(next)) {
      throw new BadRequestException(`Cannot ${action} a ${doc.status} requisition`);
    }
    // approval authority: directors/HR only (requester cannot self-approve unless director)
    if (action === 'APPROVE' || action === 'REJECT') {
      if (!isDirector(user) && !isHR(user)) {
        throw new ForbiddenException('Only directors/HR can approve hiring requests');
      }
      if (!isDirector(user) && String(doc.requestedById) === user.employeeId) {
        throw new ForbiddenException('You cannot approve your own request');
      }
    }
    if (action === 'SUBMIT' && String(doc.requestedById) !== user.employeeId && !isHR(user)) {
      throw new ForbiddenException('Only the requester can submit');
    }
    doc.status = next;
    doc.approvalHistory.push({ byId: user.userId, action, comment, at: new Date() });
    if (next === 'FILLED') doc.filledAt = new Date();
    await doc.save();
    await this.audit.log({
      actorId: user.userId, action: `REQ.${action}`, entity: 'requisitions',
      entityId: id, after: { status: next, comment },
    });
    // notify requester + HR with deep link
    const reqEmp = await this.employees.findById(String(doc.requestedById)).catch(() => null);
    const targets = [...(reqEmp?.userId ? [reqEmp.userId] : []), ...(await this.users.findIdsByRoles(['HR_ADMIN']))];
    await this.queue.emit(`req.${action.toLowerCase()}`, id,
      targets.map((uid) => ({
        kind: 'inApp' as const,
        userId: String(uid),
        title: `Hiring request ${doc.requisitionNumber} ${next.toLowerCase().replace('_', ' ')}`,
        message: `${doc.jobTitle}${comment ? ` — ${comment}` : ''}`,
        category: 'APPROVALS',
        actionUrl: `/recruitment/requisitions/${id}`,
        relatedEntityType: 'requisition',
        relatedEntityId: id,
      })),
    );
    return doc;
  }

  async assignRecruiter(user: AuthUser, id: string, recruiterEmployeeId: string) {
    if (!isHR(user)) throw new ForbiddenException('HR only');
    const doc = await this.reqs.findByIdAndUpdate(id, { $set: { recruiterId: recruiterEmployeeId } }, { new: true });
    if (!doc) throw new NotFoundException('Requisition not found');
    return doc;
  }

  // ---------------- candidates ----------------
  async createCandidate(user: AuthUser, dto: any) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or managers only');
    const email = String(dto.email || '').toLowerCase().trim();
    // duplicate detection (email exact + phone normalized)
    const dup = await this.candidates.findOne({
      $or: [{ email }, ...(dto.phone ? [{ phone: String(dto.phone).replace(/\D/g, '') }] : [])],
    });
    if (dup) {
      return { duplicate: true, existing: { id: String(dup._id), fullName: dup.fullName, email: dup.email } };
    }
    const doc = await this.candidates.create({
      ...dto,
      email,
      sourceHistory: dto.source
        ? [{ sourceType: dto.source, sourceName: dto.sourceName || '', at: new Date(), referrerEmployeeId: dto.referrerEmployeeId }]
        : [],
    });
    return { duplicate: false, candidate: { ...doc.toObject(), id: String(doc._id) } };
  }

  async listCandidates(user: AuthUser, q?: string, skill?: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) {
      throw new ForbiddenException('Not authorized');
    }
    const filter: any = {};
    if (q) filter.$or = [{ fullName: { $regex: q, $options: 'i' } }, { email: { $regex: q, $options: 'i' } }];
    if (skill) filter.skills = { $regex: skill, $options: 'i' };
    const rows = await this.candidates.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
    const appCounts = await this.apps.aggregate([{ $group: { _id: '$candidateId', count: { $sum: 1 } } }]);
    const countMap = new Map(appCounts.map((a: any) => [String(a._id), a.count]));
    return rows.map((r: any) => ({
      ...r,
      id: String(r._id),
      applicationCount: countMap.get(String(r._id)) || 0,
      resumeVersions: undefined,
    }));
  }

  async getCandidate(user: AuthUser, id: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) {
      throw new ForbiddenException('Not authorized');
    }
    const doc = await this.candidates.findById(id).lean();
    if (!doc) throw new NotFoundException('Candidate not found');
    const applications = await this.apps.find({ candidateId: id }).lean();
    const reqIds = applications.map((a: any) => String(a.requisitionId));
    const reqs = reqIds.length ? await this.reqs.find({ _id: { $in: reqIds } }).lean() : [];
    return {
      ...doc,
      id: String(doc._id),
      applications: applications.map((a: any) => ({
        ...a,
        id: String(a._id),
        jobTitle: reqs.find((r: any) => String(r._id) === String(a.requisitionId))?.jobTitle,
        requisitionNumber: reqs.find((r: any) => String(r._id) === String(a.requisitionId))?.requisitionNumber,
      })),
    };
  }

  async attachResume(user: AuthUser, candidateId: string, dto: { fileName: string; storageKey: string }) {
    if (!isHR(user)) throw new ForbiddenException('HR only');
    const doc = await this.candidates.findById(candidateId);
    if (!doc) throw new NotFoundException('Candidate not found');
    doc.resumeVersions.push({ fileName: dto.fileName, storageKey: dto.storageKey, uploadedAt: new Date() });
    await doc.save();
    return doc;
  }

  // ---------------- applications + pipeline ----------------
  async addApplication(user: AuthUser, requisitionId: string, candidateId: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or hiring manager only');
    const req = await this.reqs.findById(requisitionId);
    if (!req) throw new NotFoundException('Requisition not found');
    if (!['APPROVED', 'OPEN', 'ON_HOLD'].includes(req.status)) {
      throw new BadRequestException(`Requisition is ${req.status} — candidates can only be added to approved/open roles`);
    }
    try {
      const app = await this.apps.create({
        requisitionId,
        candidateId,
        currentStage: 'SOURCED',
        stageHistory: [{ stage: 'SOURCED', enteredAt: new Date(), byId: user.userId }],
      });
      return app;
    } catch (e: any) {
      if (e?.code === 11000) throw new BadRequestException('Candidate already in this pipeline');
      throw e;
    }
  }

  async pipeline(user: AuthUser, requisitionId: string) {
    const [apps, cands] = await Promise.all([
      this.apps.find({ requisitionId }).lean(),
      this.candidates.find({}).select('fullName email skills totalExperienceYears currentDesignation').lean(),
    ]);
    const byId = new Map(cands.map((c: any) => [String(c._id), c]));
    return apps.map((a: any) => ({
      ...a,
      id: String(a._id),
      candidate: byId.get(String(a.candidateId)) || { fullName: 'Unknown' },
    }));
  }

  async moveStage(user: AuthUser, applicationId: string, stage: string, note?: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or hiring manager only');
    if (![...APP_STAGES, ...APP_TERMINAL].includes(stage as any)) {
      throw new BadRequestException('Unknown stage');
    }
    const app = await this.apps.findById(applicationId);
    if (!app) throw new NotFoundException('Application not found');
    if ((APP_TERMINAL as readonly string[]).includes(app.currentStage)) {
      throw new BadRequestException(`Application is terminal (${app.currentStage})`);
    }
    const now = new Date();
    const last = app.stageHistory[app.stageHistory.length - 1];
    if (last) last.exitedAt = now;
    app.stageHistory.push({ stage, enteredAt: now, byId: user.userId, note });
    app.currentStage = stage as any;
    if (note && stage === 'REJECTED') app.rejectionReason = note;
    await app.save();
    await this.audit.log({
      actorId: user.userId, action: 'APP.STAGE_MOVED', entity: 'candidate_applications',
      entityId: applicationId, after: { stage, note },
    });
    return app;
  }

  // ---------------- interviews ----------------
  async scheduleInterview(user: AuthUser, dto: {
    applicationId: string; roundNumber: number; roundName: string;
    interviewerEmployeeId: string; scheduledAt: string; mode?: string; meetingLinkOrLocation?: string; instructions?: string;
  }) {
    if (!isHR(user)) throw new ForbiddenException('HR only');
    const clash = await this.interviews.findOne({
      interviewerEmployeeId: dto.interviewerEmployeeId,
      scheduledAt: new Date(dto.scheduledAt),
      status: { $nin: ['CANCELLED'] },
    });
    if (clash) throw new BadRequestException('Interviewer already has an interview at this time');
    const doc = await this.interviews.create({ ...dto, scheduledAt: new Date(dto.scheduledAt) });
    // notify interviewer with deep link (offer path? focused interview view is on req page)
    const emp = await this.employees.findById(dto.interviewerEmployeeId).catch(() => null);
    if (emp?.userId) {
      await this.queue.emit('interview.scheduled', String(doc._id), [
        {
          kind: 'inApp',
          userId: emp.userId,
          title: `🗓️ Interview scheduled: round ${dto.roundNumber}`,
          message: `${dto.roundName} — ${new Date(dto.scheduledAt).toLocaleString('en-IN')}`,
          category: 'APPROVALS',
          actionUrl: `/recruitment/interviews`,
          relatedEntityType: 'interview',
          relatedEntityId: String(doc._id),
        },
      ]);
    }
    await this.moveStage(user, dto.applicationId, 'INTERVIEW_SCHEDULED', `Round ${dto.roundNumber} scheduled`);
    return doc;
  }

  async listInterviews(user: AuthUser) {
    const isInterviewer = user.employeeId;
    const q: any = isHR(user) ? {} : { interviewerEmployeeId: isInterviewer };
    const rows = await this.interviews.find(q).sort({ scheduledAt: 1 }).limit(100).lean();
    const appIds = [...new Set(rows.map((r: any) => String(r.applicationId)))];
    const apps = await this.apps.find({ _id: { $in: appIds } }).lean();
    const candIds = apps.map((a: any) => String(a.candidateId));
    const cands = await this.candidates.find({ _id: { $in: candIds } }).lean();
    const reqIds = apps.map((a: any) => String(a.requisitionId));
    const reqs = appIds.length ? await this.reqs.find({ _id: { $in: reqIds } }).lean() : [];
    return rows.map((r: any) => {
      const app: any = apps.find((a: any) => String(a._id) === String(r.applicationId));
      const cand: any = cands.find((c: any) => String(c?._id) === String(app?.candidateId));
      const req: any = reqs.find((x: any) => String(x?._id) === String(app?.requisitionId));
      return {
        ...r,
        id: String(r._id),
        candidate: cand ? { id: String(cand._id), fullName: cand.fullName } : null,
        jobTitle: req?.jobTitle,
        requisitionId: app ? String(app.requisitionId) : null,
      };
    });
  }

  async submitFeedback(user: AuthUser, interviewId: string, feedback: any) {
    const doc = await this.interviews.findById(interviewId);
    if (!doc) throw new NotFoundException('Interview not found');
    if (String(doc.interviewerEmployeeId) !== user.employeeId && !isHR(user)) {
      throw new ForbiddenException('Only the assigned interviewer can submit feedback');
    }
    if (doc.feedback?.submittedAt) throw new BadRequestException('Feedback already submitted');
    doc.feedback = { ...feedback, submittedAt: new Date() };
    doc.status = 'FEEDBACK_PENDING';
    await doc.save();
    // notify HR + hiring manager
    const app = await this.apps.findById(doc.applicationId).catch(() => null);
    if (app) {
      const req = await this.reqs.findById(app.requisitionId).catch(() => null);
      const mgr = req ? await this.employees.findById(String(req.hiringManagerId)).catch(() => null) : null;
      const targets = [...(await this.users.findIdsByRoles(['HR_ADMIN'])), ...(mgr?.userId ? [mgr.userId] : [])];
      await this.queue.emit('interview.feedback', interviewId,
        targets.map((uid) => ({
          kind: 'inApp' as const,
          userId: String(uid),
          title: '📝 Interview feedback submitted',
          message: doc.roundName,
          category: 'APPROVALS',
          actionUrl: `/recruitment/requisitions/${String(app.requisitionId)}`,
          relatedEntityType: 'interview',
          relatedEntityId: interviewId,
        })),
      );
    }
    return doc;
  }

  async decide(user: AuthUser, interviewId: string, decision: string, reason?: string) {
    if (!isHR(user) && !isDirector(user)) throw new ForbiddenException('HR/Director only');
    const doc = await this.interviews.findByIdAndUpdate(
      interviewId, { $set: { decision, status: 'COMPLETED' } }, { new: true },
    );
    if (!doc) throw new NotFoundException('Interview not found');
    if (decision === 'PROCEED') {
      await this.moveStage(user, String(doc.applicationId), 'INTERVIEW_COMPLETED', 'Round completed, proceed');
    } else if (decision === 'REJECT') {
      await this.moveStage(user, String(doc.applicationId), 'REJECTED', reason || 'Rejected after interview');
    }
    return doc;
  }

  // ---------------- offers + conversion ----------------
  async createOffer(user: AuthUser, applicationId: string, dto: any) {
    if (!isHR(user)) throw new ForbiddenException('HR only');
    const prior = await this.offers.countDocuments({ applicationId });
    const doc = await this.offers.create({ ...dto, applicationId, version: prior + 1, status: 'PENDING_APPROVAL' });
    return doc;
  }

  async offerAction(user: AuthUser, offerId: string, action: string, comment?: string) {
    const doc = await this.offers.findById(offerId);
    if (!doc) throw new NotFoundException('Offer not found');
    const map: Record<string, [string, string[]]> = {
      APPROVE: ['APPROVED', ['PENDING_APPROVAL']],
      SEND: ['SENT', ['APPROVED']],
      ACCEPT: ['ACCEPTED', ['SENT']],
      DECLINE: ['DECLINED', ['SENT']],
    };
    const [next, from] = map[action] || [null, []];
    if (!next || !from.includes(doc.status)) throw new BadRequestException(`Cannot ${action} a ${doc.status} offer`);
    if (action === 'APPROVE' && !isDirector(user) && !isHR(user)) {
      throw new ForbiddenException('Offer approval requires director/HR');
    }
    doc.status = next;
    doc.history.push({ byId: user.userId, action, comment, at: new Date() });
    await doc.save();
    if (action === 'SEND') await this.moveStage(user, doc.applicationId, 'OFFER_SENT', 'Offer sent');
    if (action === 'ACCEPT') await this.moveStage(user, doc.applicationId, 'OFFER_ACCEPTED', 'Offer accepted');
    if (action === 'DECLINE') await this.moveStage(user, doc.applicationId, 'OFFER_DECLINED', 'Offer declined');
    return doc;
  }

  /** Convert an accepted application into the EXISTING pre-onboarding workflow (idempotent). */
  async convertToEmployee(user: AuthUser, applicationId: string, dto: { joiningDate: string; locationId: string; probationMonths?: number }) {
    if (!isHR(user)) throw new ForbiddenException('HR only');
    const app = await this.apps.findById(applicationId);
    if (!app) throw new NotFoundException('Application not found');
    if (app.convertedEmployeeId) {
      throw new BadRequestException('Already converted — traceability preserved on the application');
    }
    if (app.currentStage !== 'OFFER_ACCEPTED' && app.currentStage !== 'DOCUMENT_COLLECTION') {
      throw new BadRequestException('Offer must be accepted before conversion');
    }
    const offer = await this.offers.findOne({ applicationId, status: 'ACCEPTED' }).sort({ version: -1 });
    const cand = await this.candidates.findById(app.candidateId);
    if (!cand) throw new NotFoundException('Candidate not found');
    const req = await this.reqs.findById(app.requisitionId);
    // reuse the existing onboarding module — no second onboarding system
    const caseDoc = await this.onboarding.createCase(user, {
      candidateName: cand.fullName,
      candidateEmail: cand.email,
      candidatePhone: cand.phone,
      designation: req?.jobTitle || offer?.designation || 'Team Member',
      departmentId: req?.departmentId,
      managerId: req?.hiringManagerId,
      employmentType: req?.employmentType || 'FULL_TIME',
      proposedCtc: offer?.annualCtc || 0,
      joiningDate: dto.joiningDate,
      locationId: dto.locationId,
      probationMonths: dto.probationMonths || 6,
      recruitmentNotes: `Converted from application ${applicationId} (${req?.requisitionNumber})`,
      project: req?.project,
    } as any);
    await app.updateOne({
      $set: {
        convertedOnboardingCaseId: String((caseDoc as any)._id),
        currentStage: 'PRE_ONBOARDING',
      },
    });
    await this.audit.log({
      actorId: user.userId, action: 'APP.CONVERTED_TO_EMPLOYEE', entity: 'candidate_applications',
      entityId: applicationId, after: { onboardingCaseId: String((caseDoc as any)._id) },
    });
    return { onboardingCaseId: String((caseDoc as any)._id), caseNumber: (caseDoc as any).caseNumber };
  }

  // ---------------- dashboard ----------------
  async dashboard(user: AuthUser) {
    const [byStatus, openReqs, appStages, interviewsWeek, offersPending] = await Promise.all([
      this.reqs.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      this.reqs.countDocuments({ status: { $in: ['OPEN', 'APPROVED'] } }),
      this.apps.aggregate([{ $group: { _id: '$currentStage', count: { $sum: 1 } } }]),
      this.interviews.countDocuments({
        scheduledAt: { $gte: new Date(), $lte: new Date(Date.now() + 7 * 86400000) },
        status: { $nin: ['CANCELLED'] },
      }),
      this.offers.countDocuments({ status: { $in: ['PENDING_APPROVAL', 'APPROVED', 'SENT'] } }),
    ]);
    const totalCandidates = await this.candidates.countDocuments();
    return {
      requisitionsByStatus: byStatus,
      openRequisitions: openReqs,
      pipelineByStage: appStages,
      interviewsThisWeek: interviewsWeek,
      offersPending,
      totalCandidates,
    };
  }
}

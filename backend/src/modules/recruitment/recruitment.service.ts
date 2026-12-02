import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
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
  TalentCollection,
  TalentCollectionDocument,
} from './recruitment.schema';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { OnboardingService } from '../onboarding/onboarding.service';
import { UsersService } from '../users/users.service';
import { S3Service } from '../uploads/s3.service';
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

/** Default stage SLA in hours — how long an actionable stage may sit idle before escalation. */
const STAGE_SLA_HOURS: Record<string, number> = {
  SOURCED: 48, APPLIED: 48, SCREENING: 48, SHORTLISTED: 48,
  INTERVIEW_SCHEDULED: 72, INTERVIEW_IN_PROGRESS: 72, INTERVIEW_COMPLETED: 48,
  SELECTED: 48, OFFER_APPROVAL: 24, OFFER_SENT: 72, OFFER_ACCEPTED: 72,
  DOCUMENT_COLLECTION: 96, PRE_ONBOARDING: 96,
};

const isHR = (u: AuthUser) => u.roles.includes('HR_ADMIN') || u.roles.includes('SUPER_ADMIN');
const isDirector = (u: AuthUser) => u.roles.includes('SUPER_ADMIN') || u.roles.includes('LEADERSHIP');

@Injectable()
export class RecruitmentService {
  private readonly logger = new Logger(RecruitmentService.name);

  constructor(
    @InjectModel(Requisition.name) private reqs: Model<RequisitionDocument>,
    @InjectModel(Candidate.name) private candidates: Model<CandidateDocument>,
    @InjectModel(CandidateApplication.name) private apps: Model<CandidateApplicationDocument>,
    @InjectModel(Interview.name) private interviews: Model<InterviewDocument>,
    @InjectModel(Offer.name) private offers: Model<OfferDocument>,
    @InjectModel(TalentCollection.name) private collections: Model<TalentCollectionDocument>,
    private employees: EmployeesService,
    private queue: EmailQueueService,
    private notify: NotificationService,
    private audit: AuditService,
    private onboarding: OnboardingService,
    private users: UsersService,
    private s3: S3Service,
  ) {}

  // ---------------- requisitions ----------------

  /** HR-raised requirements are approved immediately; anything pending >24h is auto-approved. */
  async createRequisition(user: AuthUser, dto: any) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    if (!isHR(user) && !isDirector(user) && !user.roles.includes('MANAGER')) {
      throw new ForbiddenException('Only directors, HR and managers can raise hiring requests');
    }
    const year = new Date().getUTCFullYear();
    const count = await this.reqs.countDocuments({ requisitionNumber: { $regex: `^REQ-${year}` } });
    // HR requests skip the approval queue entirely (policy: HR-raised = auto-approved)
    const autoApprove = isHR(user) && dto.submit !== false;
    const doc = await this.reqs.create({
      ...dto,
      requisitionNumber: `REQ-${year}-${String(count + 1).padStart(4, '0')}`,
      hiringManagerId: dto.hiringManagerId || user.employeeId,
      requestedById: user.employeeId,
      status: autoApprove ? 'APPROVED' : 'DRAFT',
      approvalHistory: autoApprove
        ? [{ byId: user.userId, action: 'AUTO_APPROVED', comment: 'HR-raised requirement — auto-approved', at: new Date() }]
        : [],
    });
    await this.audit.log({
      actorId: user.userId, action: 'REQ.CREATED', entity: 'requisitions',
      entityId: String(doc._id), after: { jobTitle: dto.jobTitle, autoApprove },
    });
    if (autoApprove) {
      await this.audit.log({
        actorId: user.userId, action: 'REQ.AUTO_APPROVED', entity: 'requisitions',
        entityId: String(doc._id), after: { reason: 'HR-raised' },
      });
    }
    return { ...doc.toObject(), id: String(doc._id), autoApproved: autoApprove };
  }

  /** Hourly sweep: requisitions awaiting approval for >24h are auto-approved. */
  @Cron(CronExpression.EVERY_HOUR)
  async autoApproveStaleRequisitions() {
    const cutoff = new Date(Date.now() - 24 * 3600000);
    const stale = await this.reqs.find({
      status: { $in: ['SUBMITTED', 'PENDING_APPROVAL'] },
      createdAt: { $lte: cutoff },
    }).lean();
    for (const r of stale as any[]) {
      await this.reqs.updateOne(
        { _id: r._id },
        {
          $set: { status: 'APPROVED' },
          $push: { approvalHistory: { byId: null, action: 'AUTO_APPROVED', comment: 'No decision within 24 hours — auto-approved', at: new Date() } },
        },
      );
      await this.audit.log({
        actorId: undefined, action: 'REQ.AUTO_APPROVED', entity: 'requisitions',
        entityId: String(r._id), after: { reason: '24h timeout' },
      });
      const reqEmp = await this.employees.findById(String(r.requestedById)).catch(() => null);
      if (reqEmp?.userId) {
        await this.queue.emit('req.auto_approved', `${String(r._id)}:${Date.now()}`, [
          {
            kind: 'inApp',
            userId: reqEmp.userId,
            title: `Hiring request ${r.requisitionNumber} auto-approved`,
            message: `${r.jobTitle} — no decision within 24h; approved automatically. Open it to start sourcing.`,
            category: 'APPROVALS',
            actionUrl: `/recruitment/requisitions/${String(r._id)}`,
            relatedEntityType: 'requisition',
            relatedEntityId: String(r._id),
          },
        ]).catch(() => undefined);
      }
      this.logger.log(`auto-approved stale requisition ${r.requisitionNumber}`);
    }
  }

  /** Daily escalation: notify owners of pipeline stages that blew their SLA. */
  @Cron('0 9 * * *')
  async escalateOverdueStages() {
    const openReqs = await this.reqs.find({ status: { $in: ['OPEN', 'APPROVED', 'ON_HOLD'] } }).lean();
    for (const reqDoc of openReqs as any[]) {
      const enriched = await this.pipeline({ userId: 'system', employeeId: undefined, email: 'system', name: 'System', roles: ['SUPER_ADMIN'] } as AuthUser, String(reqDoc._id)).catch(() => []);
      for (const item of enriched as any[]) {
        if ((item.sla?.overdueHours || 0) < 24 || item.nextAction === 'NONE') continue;
        const targets = new Set<string>();
        if (item.owners?.recruiterId) targets.add(String(item.owners.recruiterId));
        if (item.owners?.hiringManagerId) targets.add(String(item.owners.hiringManagerId));
        for (const empId of targets) {
          const emp: any = await this.employees.findById(empId).catch(() => null);
          if (!emp?.userId) continue;
          await this.queue.emit('pipeline.escalation', `${item.id}:${Date.now()}`, [
            {
              kind: 'inApp',
              userId: emp.userId,
              title: `⏰ Overdue: ${item.candidate?.fullName} — ${String(item.currentStage).replaceAll('_', ' ').toLowerCase()}`,
              message: `${item.sla.overdueHours}h past SLA on ${reqDoc.jobTitle}. Next: ${item.sla.completionCriteria}`,
              category: 'APPROVALS',
              actionUrl: `/recruitment/requisitions/${String(reqDoc._id)}`,
              relatedEntityType: 'candidate_application',
              relatedEntityId: item.id,
            },
          ]).catch(() => undefined);
        }
      }
    }
  }

  /** AI-generated structured JD (DeepSeek, deterministic template fallback). */
  async generateJd(user: AuthUser, dto: { jobTitle: string; department?: string; requiredSkills?: string[]; minExperienceYears?: number; responsibilities?: string }) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    if (!dto?.jobTitle?.trim()) throw new BadRequestException('Job title is required');
    const ai = await this.deepseekJson(
      `You write job descriptions for a technology company. Return ONLY JSON: {"jd": "<full job description as plain text with these section headings on their own lines: About the role, Key responsibilities, Required qualifications and skills, Expected deliverables>"}. 250-400 words total. Use short paragraphs or bullet lines (starting with "•"). Never invent a company name or salary.`,
      `Role: ${dto.jobTitle}. Department: ${dto.department || '—'}. Must-have skills: ${(dto.requiredSkills || []).join(', ') || '—'}. Minimum experience: ${dto.minExperienceYears ?? '—'} years. Extra context: ${dto.responsibilities || 'none'}.`,
      1200,
    );
    if (ai?.jd && String(ai.jd).length > 200) return { jd: String(ai.jd), source: 'AI' };
    const skills: string[] = (dto.requiredSkills || []).length ? dto.requiredSkills! : ['relevant domain skills'];
    return {
      source: 'TEMPLATE',
      jd: `${dto.jobTitle}

About the role
Describe the role and its objectives, how it fits the ${dto.department || 'team'} and what success looks like.

Key responsibilities
• ${skills.slice(0, 3).join('\n• ')}
• Collaborate with the team to plan, build and ship increments
• Maintain quality, documentation and operational health

Required qualifications and skills
• ${dto.minExperienceYears ?? '2'}+ years of relevant experience
• ${skills.join('\n• ')}

Expected deliverables
Define measurable outcomes for the first 90 days and beyond.`,
    };
  }

  /** Extract text from an uploaded JD file (PDF/DOCX/TXT) into the editor. */
  async extractJdFile(user: AuthUser, file: Express.Multer.File) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    if (!file) throw new BadRequestException('No file uploaded');
    const text = await this.extractResumeText(file.buffer, file.mimetype);
    if (!text.trim()) throw new BadRequestException('Could not extract text from this file — paste the JD manually');
    return { text: text.trim(), fileName: file.originalname };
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
    const appsHydrated = applications.map((a: any) => ({
      ...a,
      id: String(a._id),
      jobTitle: reqs.find((r: any) => String(r._id) === String(a.requisitionId))?.jobTitle,
      requisitionNumber: reqs.find((r: any) => String(r._id) === String(a.requisitionId))?.requisitionNumber,
    }));
    // interviews (with feedback) across all applications
    const appIds = appsHydrated.map((a: any) => String(a.id));
    const interviews = appIds.length
      ? await this.interviews.find({ applicationId: { $in: appIds } }).sort({ scheduledAt: 1 }).lean()
      : [];
    const interviewerIds = [...new Set(interviews.map((i: any) => String(i.interviewerEmployeeId)))];
    const interviewers = interviewerIds.length
      ? await this.employees.findByIds(interviewerIds)
      : [];
    const offers = appIds.length ? await this.offers.find({ applicationId: { $in: appIds } }).sort({ version: -1 }).lean() : [];

    // unified activity timeline
    const timeline: any[] = [
      { at: (doc as any).createdAt, type: 'CREATED', detail: 'Added to talent pool' },
      ...(doc.sourceHistory || []).map((s: any) => ({ at: s.at, type: 'SOURCE', detail: `Source: ${s.sourceType}${s.sourceName ? ` (${s.sourceName})` : ''}` })),
      ...(doc.resumeVersions || []).map((r: any) => ({ at: r.uploadedAt, type: 'RESUME', detail: `Resume uploaded: ${r.fileName}` })),
      ...(doc.notes || []).map((n: any) => ({ at: n.at, type: 'NOTE', detail: `Note by ${n.byName || 'HR'}: ${String(n.text).slice(0, 80)}` })),
      ...appsHydrated.flatMap((a: any) =>
        (a.stageHistory || []).map((sh: any) => ({
          at: sh.enteredAt, type: 'STAGE', detail: `${a.jobTitle || a.requisitionId}: ${String(sh.stage).replaceAll('_', ' ').toLowerCase()}${sh.note ? ` — ${sh.note}` : ''}`,
        })),
      ),
      ...interviews.map((i: any) => ({ at: i.scheduledAt, type: 'INTERVIEW', detail: `Interview round ${i.roundNumber} (${i.roundName}) — ${i.status}` })),
    ].filter((t) => t.at).sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

    return {
      ...doc,
      id: String(doc._id),
      applications: appsHydrated,
      interviews: interviews.map((i: any) => ({
        ...i,
        id: String(i._id),
        interviewerName: interviewers.find((e: any) => String(e._id) === String(i.interviewerEmployeeId))?.fullName,
        jobTitle: appsHydrated.find((a: any) => String(a.id) === String(i.applicationId))?.jobTitle,
      })),
      offers: offers.map((o: any) => ({ ...o, id: String(o._id) })),
      timeline: timeline.slice(0, 60),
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

  // ---------------- talent intelligence ----------------

  /** Candidate-focused dashboard cards for the Talent Pool workspace. */
  async talentDashboard(user: AuthUser) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const [total, shortlistedAgg, interviewedCands, readyAgg, bookmarked, addedThisWeek, collections] = await Promise.all([
      this.candidates.countDocuments(),
      this.apps.distinct('candidateId', { currentStage: 'SHORTLISTED' }),
      this.interviews.distinct('applicationId').then(async (appIds) =>
        appIds.length ? this.apps.find({ _id: { $in: appIds } }).distinct('candidateId') : [],
      ),
      this.apps.distinct('candidateId', { currentStage: { $in: ['SELECTED', 'OFFER_APPROVAL', 'OFFER_SENT', 'OFFER_ACCEPTED'] } }),
      this.candidates.countDocuments({ bookmarked: true }),
      this.candidates.countDocuments({ createdAt: { $gte: weekAgo } }),
      this.collections.countDocuments(),
    ]);
    const joiners = await this.candidates.countDocuments({
      $or: [{ noticePeriodDays: { $lte: 15 } }, { availability: 'IMMEDIATE' }],
      talentStatus: { $ne: 'ARCHIVED' },
    });
    return {
      totalCandidates: total,
      shortlisted: shortlistedAgg.length,
      interviewed: interviewedCands.length,
      readyToHire: readyAgg.length,
      immediateJoiners: joiners,
      bookmarked,
      addedThisWeek,
      collections,
    };
  }

  /** Rich directory listing: search, advanced filters, sort, pagination. */
  async searchCandidates(user: AuthUser, q: any) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(50, Number(q.limit) || 24);
    const filter: any = {};
    if (q.q) {
      filter.$or = [
        { fullName: { $regex: q.q, $options: 'i' } },
        { email: { $regex: q.q, $options: 'i' } },
        { currentCompany: { $regex: q.q, $options: 'i' } },
        { currentDesignation: { $regex: q.q, $options: 'i' } },
      ];
    }
    if (q.skills) {
      const skills = String(q.skills).split(',').map((s) => s.trim()).filter(Boolean);
      filter.skills = { $all: skills.map((s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')) };
    }
    if (q.minExp || q.maxExp) {
      filter.totalExperienceYears = {};
      if (q.minExp) filter.totalExperienceYears.$gte = Number(q.minExp);
      if (q.maxExp) filter.totalExperienceYears.$lte = Number(q.maxExp);
    }
    if (q.location) filter.location = { $regex: q.location, $options: 'i' };
    if (q.minCtc) filter.expectedCtc = { ...(filter.expectedCtc || {}), $gte: Number(q.minCtc) };
    if (q.maxCtc) filter.expectedCtc = { ...(filter.expectedCtc || {}), $lte: Number(q.maxCtc) };
    if (q.noticeDaysMax) filter.noticePeriodDays = { $lte: Number(q.noticeDaysMax) };
    if (q.bookmarked === 'true') filter.bookmarked = true;
    if (q.tags) filter.tags = { $in: String(q.tags).split(',').map((s) => s.trim()).filter(Boolean) };
    if (q.talentStatus) filter.talentStatus = q.talentStatus;

    let extraIds: string[] | null = null;
    if (q.stage === 'shortlisted') extraIds = await this.apps.distinct('candidateId', { currentStage: 'SHORTLISTED' });
    if (q.stage === 'interviewed') {
      const appIds = await this.interviews.distinct('applicationId');
      extraIds = appIds.length ? await this.apps.find({ _id: { $in: appIds } }).distinct('candidateId') : [];
    }
    if (q.stage === 'ready') extraIds = await this.apps.distinct('candidateId', { currentStage: { $in: ['SELECTED', 'OFFER_APPROVAL', 'OFFER_SENT', 'OFFER_ACCEPTED'] } });
    if (extraIds) {
      filter._id = { $in: extraIds };
      if (!extraIds.length) return { items: [], total: 0, page, limit };
    }

    const sortMap: Record<string, any> = {
      recent: { updatedAt: -1 },
      experience: { totalExperienceYears: -1 },
      expectedCtc: { expectedCtc: -1 },
      name: { fullName: 1 },
      notice: { noticePeriodDays: 1 },
    };
    const sort = sortMap[q.sort] || sortMap.recent;
    const [rows, total] = await Promise.all([
      this.candidates.find(filter, { resumeVersions: 0 }).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      this.candidates.countDocuments(filter),
    ]);
    const ids = rows.map((r: any) => String(r._id));
    const appCounts = ids.length
      ? await this.apps.aggregate([
          { $match: { candidateId: { $in: ids } } },
          { $group: { _id: '$candidateId', count: { $sum: 1 }, stages: { $addToSet: '$currentStage' } } },
        ])
      : [];
    const countMap = new Map(appCounts.map((a: any) => [String(a._id), a]));
    return {
      items: rows.map((r: any) => {
        const agg = countMap.get(String(r._id));
        return { ...r, id: String(r._id), applicationCount: agg?.count || 0, pipelineStages: agg?.stages || [] };
      }),
      total,
      page,
      limit,
    };
  }

  async updateCandidate(user: AuthUser, id: string, patch: any) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or managers only');
    delete patch.email; // identity immutable here — avoids unique-index collisions
    delete patch._id;
    const doc = await this.candidates.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!doc) throw new NotFoundException('Candidate not found');
    await this.audit.log({ actorId: user.userId, action: 'CANDIDATE.UPDATED', entity: 'candidates', entityId: id, after: patch });
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async addCandidateNote(user: AuthUser, id: string, text: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or managers only');
    if (!text?.trim()) throw new BadRequestException('Note text required');
    const doc = await this.candidates.findByIdAndUpdate(
      id,
      { $push: { notes: { byUserId: user.userId, byName: user.name, text: text.trim(), at: new Date() } } },
      { new: true },
    );
    if (!doc) throw new NotFoundException('Candidate not found');
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async toggleBookmark(user: AuthUser, id: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or managers only');
    const doc = await this.candidates.findById(id);
    if (!doc) throw new NotFoundException('Candidate not found');
    doc.bookmarked = !doc.bookmarked;
    await doc.save();
    return { id: String(doc._id), bookmarked: doc.bookmarked };
  }

  async resumeUrl(user: AuthUser, candidateId: string, versionIndex?: number) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    const doc = await this.candidates.findById(candidateId);
    if (!doc) throw new NotFoundException('Candidate not found');
    const versions = doc.resumeVersions || [];
    if (!versions.length) throw new NotFoundException('No resume on file');
    const v = versions[versionIndex != null ? Math.max(0, Math.min(versions.length - 1, Number(versionIndex))) : versions.length - 1];
    if (!this.s3.storageAvailable()) {
      return { fileName: v.fileName, url: null, latest: versions.length - 1, total: versions.length, note: 'S3 storage is not configured' };
    }
    if (!(await this.s3.objectExists(String(v.storageKey)))) {
      throw new NotFoundException(`Resume file is missing from storage (${v.fileName}) — please re-upload it`);
    }
    const url = await this.s3.presignDownload(String(v.storageKey), 900);
    return { fileName: v.fileName, url, latest: versions.length - 1, total: versions.length };
  }

  // ---- resume upload + AI parsing ----

  private async extractResumeText(buffer: Buffer, mime: string): Promise<string> {
    try {
      if (mime === 'application/pdf') {
        // pdfjs-dist (Firefox's engine) — handles xref streams and modern PDFs reliably
        const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true }).promise;
        let text = '';
        const pages = Math.min(doc.numPages, 6);
        for (let p = 1; p <= pages; p++) {
          const page = await doc.getPage(p);
          const content = await page.getTextContent();
          text += content.items.map((i: any) => i.str).join(' ') + '\n';
        }
        await doc.destroy();
        return text.replace(/\s{3,}/g, '  ').slice(0, 12000);
      }
      if (mime.includes('wordprocessingml') || mime === 'application/msword') {
        const mammoth = await import('mammoth');
        const res = await mammoth.extractRawText({ buffer });
        return String(res.value || '').slice(0, 12000);
      }
      if (mime === 'text/plain') return buffer.toString('utf8').slice(0, 12000);
    } catch (e: any) {
      this.logger.warn(`resume text extraction failed: ${e.message}`);
    }
    return '';
  }

  /** DeepSeek chat → strict JSON. Returns null on any failure (callers fall back deterministically). */
  private async deepseekJson(system: string, userPrompt: string, maxTokens = 1800): Promise<any | null> {
    if (!process.env.DEEPSEEK_API_KEY) return null;
    try {
      const res = await fetch(`${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}` },
        body: JSON.stringify({
          model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: userPrompt },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.1,
          max_tokens: maxTokens,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      const text = String(json?.choices?.[0]?.message?.content || '').trim();
      return JSON.parse(text);
    } catch (e: any) {
      this.logger.warn(`DeepSeek call failed: ${e.message}`);
      return null;
    }
  }

  private parseResumeSchema = {
    type: 'object',
    fields: 'fullName, email, phone, location, currentCompany, currentDesignation, totalExperienceYears (number, years), skills (array of short skill names), education, certifications, noticePeriodDays (number), expectedCtc (number, annual in INR), currentCtc (number, annual in INR), links {linkedin, github, portfolio}, employmentHistory (array of {company, designation, startDate YYYY-MM, endDate YYYY-MM or "Present", description}), aiSummary (2-sentence professional digest)',
  };

  /**
   * Bulk resume upload → S3 → text extraction → DeepSeek parsing → duplicate detection → candidate creation.
   * Returns a per-file result; duplicates get the resume attached to the existing profile instead.
   */
  /**
   * Normalize arbitrary DeepSeek output into schema-safe values. The model may
   * return education/certifications as arrays of objects, numbers as strings,
   * extra aliases etc. — everything is coerced or dropped here so a weird AI
   * response can never fail the candidate write.
   */
  private sanitizeParsedResume(parsed: any): any {
    if (!parsed || typeof parsed !== 'object') return null;
    const str = (v: any): string | undefined => {
      if (v == null) return undefined;
      if (typeof v === 'string') return v.trim() || undefined;
      if (typeof v === 'number') return String(v);
      return undefined; // arrays/objects handled by dedicated mappers
    };
    const num = (v: any): number | undefined => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string') {
        const m = v.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
        if (m) return parseFloat(m[0]);
      }
      return undefined;
    };
    const strArray = (v: any): string[] => {
      if (Array.isArray(v)) {
        return v
          .map((x) => (typeof x === 'string' ? x.trim() : x && typeof x === 'object' ? str(x.name ?? x.skill ?? x.text) : '') ?? '')
          .filter(Boolean)
          .slice(0, 40) as string[];
      }
      if (typeof v === 'string' && v.trim()) return v.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
      return [];
    };

    // education: accept string OR array of objects → keep a readable string + structured history
    const educationHistory: any[] = [];
    const pushEdu = (e: any) => {
      if (!e) return;
      if (typeof e === 'string') {
        if (e.trim()) educationHistory.push({ degree: e.trim(), institution: undefined, graduationYear: undefined });
      } else if (typeof e === 'object') {
        const degree = str(e.degree ?? e.program);
        const institution = str(e.institution ?? e.school ?? e.college ?? e.university);
        const graduationYear = str(e.year ?? e.graduationYear ?? e.graduationYear ?? e.graduation_date);
        if (degree || institution) educationHistory.push({ degree, institution, graduationYear });
      }
    };
    if (Array.isArray(parsed.education)) parsed.education.forEach(pushEdu);
    else if (typeof parsed.education === 'string' && parsed.education.trim()) pushEdu(parsed.education);
    if (Array.isArray(parsed.educationHistory)) parsed.educationHistory.forEach(pushEdu);
    const education =
      str(parsed.education) ||
      educationHistory.map((h) => [h.degree, h.institution, h.graduationYear].filter(Boolean).join(', ')).join('; ') ||
      undefined;

    const employmentHistory = (Array.isArray(parsed.employmentHistory) ? parsed.employmentHistory : [])
      .filter((h: any) => h && typeof h === 'object')
      .map((h: any) => ({
        company: str(h.company ?? h.organization),
        designation: str(h.designation ?? h.title ?? h.role ?? h.position),
        startDate: str(h.startDate ?? h.from),
        endDate: str(h.endDate ?? h.to),
        description: str(h.description ?? h.summary ?? h.highlights),
      }))
      .filter((h: any) => h.company || h.designation);

    const linksRaw = parsed.links && typeof parsed.links === 'object' && !Array.isArray(parsed.links) ? parsed.links : {};
    const links = {
      linkedin: str(linksRaw.linkedin),
      github: str(linksRaw.github),
      portfolio: str(linksRaw.portfolio ?? linksRaw.website),
    };

    // deterministic experience fallback from employment dates (years, rounded to 1dp)
    let totalExp = num(parsed.totalExperienceYears ?? parsed.experienceYears ?? parsed.yearsOfExperience);
    if (totalExp == null && employmentHistory.length) {
      const months = employmentHistory.reduce((sum: number, h: any) => {
        const start = h.startDate ? new Date(h.startDate.length === 7 ? `${h.startDate}-01` : h.startDate) : null;
        const end = h.endDate && h.endDate !== 'Present' ? new Date(h.endDate.length === 7 ? `${h.endDate}-01` : h.endDate) : new Date();
        if (!start || isNaN(start.getTime()) || isNaN(end.getTime())) return sum;
        return sum + Math.max(0, (end.getTime() - start.getTime()) / (30.44 * 86400000));
      }, 0);
      if (months >= 3) totalExp = Math.round((months / 12) * 10) / 10;
    }

    return {
      fullName: str(parsed.fullName ?? parsed.name),
      email: str(parsed.email)?.toLowerCase(),
      phone: str(parsed.phone ?? parsed.phoneNumber ?? parsed.mobile),
      location: str(parsed.location ?? parsed.city),
      currentCompany: str(parsed.currentCompany ?? parsed.company),
      currentDesignation: str(parsed.currentDesignation ?? parsed.designation ?? parsed.title),
      totalExperienceYears: totalExp,
      skills: strArray(parsed.skills),
      education,
      certifications: str(parsed.certifications) || strArray(parsed.certifications).join(', ') || undefined,
      noticePeriodDays: num(parsed.noticePeriodDays ?? parsed.notice),
      expectedCtc: num(parsed.expectedCtc ?? parsed.expectedSalary ?? parsed.expectedCtcLpa),
      currentCtc: num(parsed.currentCtc ?? parsed.currentSalary),
      links,
      employmentHistory,
      educationHistory,
      aiSummary: str(parsed.aiSummary ?? parsed.summary),
    };
  }

  async uploadResumes(user: AuthUser, files: Express.Multer.File[]) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or managers only');
    if (!files?.length) throw new BadRequestException('No files uploaded');
    const results: any[] = [];
    for (const file of files.slice(0, 10)) {
      try {
        const key = this.s3.buildKey('resumes', file.originalname, 'talent-pool');
        await this.s3.putBuffer(key, file.buffer, file.mimetype);
        const text = await this.extractResumeText(file.buffer, file.mimetype);
        let parsed: any = null;
        if (text.length > 80) {
          parsed = await this.deepseekJson(
            `You parse resumes into structured JSON for an ATS. Keep it simple: every value must be a plain string, number, or array of strings — never nested objects. education = one readable string like "B.Tech, IIIT Bhopal, 2020". Extract ONLY facts present in the text; use null for anything absent. Return JSON with keys: ${JSON.stringify(this.parseResumeSchema)}`,
            `Resume text:\n"""${text}"""`,
          );
        }
        // whatever the model returned is coerced to schema-safe values (or dropped)
        const clean = this.sanitizeParsedResume(parsed);
        const email = clean?.email || '';
        const phone = String(clean?.phone || '').replace(/\D/g, '');
        const dup = await this.candidates.findOne({
          $or: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])],
        });
        const resumeEntry = {
          fileName: file.originalname,
          storageKey: key,
          uploadedAt: new Date(),
          parsedAt: clean ? new Date() : undefined,
          parseSource: clean ? 'DEEPSEEK' : undefined,
        };
        if (dup) {
          dup.resumeVersions.push(resumeEntry);
          if (clean?.skills?.length) dup.skills = [...new Set([...(dup.skills || []), ...clean.skills])].slice(0, 40);
          await dup.save();
          results.push({ fileName: file.originalname, status: 'DUPLICATE', existing: { id: String(dup._id), fullName: dup.fullName, email: dup.email } });
          continue;
        }
        const fallbackName = file.originalname.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        const sourceHistory = [{ sourceType: 'AI_RESUME_UPLOAD', sourceName: user.name, at: new Date(), notes: 'Uploaded via Talent Pool' }];
        let doc;
        try {
          doc = await this.candidates.create({
            fullName: clean?.fullName || fallbackName,
            email: email || `unknown-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@resume.local`,
            phone: clean?.phone,
            location: clean?.location,
            currentCompany: clean?.currentCompany,
            currentDesignation: clean?.currentDesignation,
            totalExperienceYears: clean?.totalExperienceYears,
            skills: clean?.skills || [],
            education: clean?.education,
            certifications: clean?.certifications,
            noticePeriodDays: clean?.noticePeriodDays,
            expectedCtc: clean?.expectedCtc,
            currentCtc: clean?.currentCtc,
            links: clean?.links,
            employmentHistory: clean?.employmentHistory || [],
            educationHistory: clean?.educationHistory || [],
            aiSummary: clean?.aiSummary,
            parsedAt: clean ? new Date() : undefined,
            resumeVersions: [resumeEntry],
            sourceHistory,
          });
        } catch (e: any) {
          // last-resort: AI output or data shape still rejected → create the minimal
          // profile so the upload NEVER fails; HR completes it manually later.
          this.logger.warn(`candidate create fallback for ${file.originalname}: ${e.message}`);
          doc = await this.candidates.create({
            fullName: clean?.fullName || fallbackName,
            email: email || `unknown-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@resume.local`,
            resumeVersions: [resumeEntry],
            sourceHistory,
            tags: ['needs-manual-review'],
          });
          results.push({
            fileName: file.originalname,
            status: 'CREATED_MANUAL_REVIEW',
            candidate: { id: String(doc._id), fullName: doc.fullName, email: doc.email, note: 'AI fields dropped — complete manually; tagged “needs-manual-review”' },
          });
          continue;
        }
        results.push({
          fileName: file.originalname,
          status: clean ? 'CREATED_WITH_AI_PARSE' : 'CREATED_MANUAL_REVIEW',
          candidate: { id: String(doc._id), fullName: doc.fullName, email: doc.email, skills: doc.skills, aiSummary: doc.aiSummary },
        });
      } catch (e: any) {
        results.push({ fileName: file.originalname, status: 'ERROR', error: String(e.message).slice(0, 200) });
      }
    }
    await this.audit.log({ actorId: user.userId, action: 'CANDIDATE.RESUMES_UPLOADED', entity: 'candidates', entityId: 'bulk', after: { count: results.length } });
    return { results };
  }

  // ---- AI talent search + JD matching ----

  /** Natural-language candidate search. AI ranks + explains; humans make every selection. */
  async aiSearch(user: AuthUser, query: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    if (!query?.trim()) throw new BadRequestException('Search query required');
    const pool = await this.candidates
      .find({ talentStatus: { $ne: 'ARCHIVED' } }, {
        fullName: 1, email: 1, location: 1, currentCompany: 1, currentDesignation: 1,
        totalExperienceYears: 1, skills: 1, noticePeriodDays: 1, expectedCtc: 1, aiSummary: 1, tags: 1, employmentHistory: 1,
      })
      .limit(150)
      .lean();
    if (!pool.length) return { matches: [], source: 'EMPTY_POOL' };
    const compact = pool.map((c: any) => ({
      id: String(c._id), name: c.fullName, loc: c.location, company: c.currentCompany, role: c.currentDesignation,
      yrs: c.totalExperienceYears, skills: (c.skills || []).slice(0, 15), notice: c.noticePeriodDays,
      expCtc: c.expectedCtc, tags: c.tags, history: (c.employmentHistory || []).slice(0, 3).map((h: any) => `${h.designation} @ ${h.company}`),
    }));
    const ai = await this.deepseekJson(
      `You are a recruiting search engine. Given a natural-language requirement and a candidate pool (JSON), return ONLY JSON: {"matches":[{"id":"<candidate id>","score":0-100,"reason":"one sentence why they fit","gaps":"one short concern or empty"}]}. Rank by fit, max 12 matches. Use ids exactly as given. Never invent candidates.`,
      `Requirement: """${query.slice(0, 800)}"""\n\nCandidate pool:\n${JSON.stringify(compact).slice(0, 24000)}`,
    );
    if (ai?.matches?.length) {
      const byId = new Map(pool.map((c: any) => [String(c._id), c]));
      const matches = ai.matches
        .filter((m: any) => byId.has(String(m.id)))
        .map((m: any) => ({
          ...byId.get(String(m.id)),
          id: String(m.id),
          aiScore: Math.max(0, Math.min(100, Math.round(Number(m.score) || 0))),
          aiReason: String(m.reason || '').slice(0, 300),
          aiGaps: String(m.gaps || '').slice(0, 200),
        }));
      return { matches, source: 'AI' };
    }
    // deterministic fallback: keyword/skill overlap scoring
    const terms = query.toLowerCase().split(/[^a-z0-9+#.]+/).filter((t) => t.length > 2);
    const scored = pool
      .map((c: any) => {
        const hay = `${c.fullName} ${c.currentCompany} ${c.currentDesignation} ${(c.skills || []).join(' ')} ${(c.tags || []).join(' ')} ${c.location}`.toLowerCase();
        const hits = terms.filter((t) => hay.includes(t));
        return { ...c, id: String(c._id), aiScore: Math.round((hits.length / Math.max(1, terms.length)) * 100), aiReason: `Matched: ${hits.join(', ') || 'partial'}`, aiGaps: '' };
      })
      .filter((c: any) => c.aiScore > 0)
      .sort((a, b) => b.aiScore - a.aiScore)
      .slice(0, 12);
    return { matches: scored, source: 'KEYWORD_FALLBACK' };
  }

  /** Score the pool against an approved requisition's JD. Explanations only — humans select. */
  async aiMatchRequisition(user: AuthUser, requisitionId: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    const req = await this.reqs.findById(requisitionId).lean();
    if (!req) throw new NotFoundException('Requisition not found');
    const pool = await this.candidates
      .find({ talentStatus: { $ne: 'ARCHIVED' } }, {
        fullName: 1, location: 1, currentCompany: 1, currentDesignation: 1, totalExperienceYears: 1,
        skills: 1, noticePeriodDays: 1, expectedCtc: 1, education: 1, employmentHistory: 1,
      })
      .limit(120)
      .lean();
    if (!pool.length) return { requisition: { id: String(req._id), jobTitle: req.jobTitle }, matches: [], source: 'EMPTY_POOL' };
    const compact = pool.map((c: any) => ({
      id: String(c._id), name: c.fullName, yrs: c.totalExperienceYears, skills: (c.skills || []).slice(0, 15),
      notice: c.noticePeriodDays, expCtc: c.expectedCtc, edu: c.education, loc: c.location,
    }));
    const ai = await this.deepseekJson(
      `You are a recruiting match engine. Score each candidate against the job requirement. Return ONLY JSON: {"matches":[{"id":"<id>","score":0-100,"reason":"why they fit (skills/experience evidence)","gaps":"missing skill or concern"}]}. Max 12, ranked. Never invent candidates.`,
      `Job requirement:\n${JSON.stringify({
        jobTitle: req.jobTitle, requiredSkills: req.requiredSkills, preferredSkills: req.preferredSkills,
        minExperienceYears: req.minExperienceYears, maxExperienceYears: req.maxExperienceYears,
        education: req.educationRequirements, salaryRange: req.salaryRange, jd: String(req.jobDescriptionText || '').slice(0, 3000),
      })}\n\nCandidate pool:\n${JSON.stringify(compact).slice(0, 24000)}`,
    );
    const byId = new Map(pool.map((c: any) => [String(c._id), c]));
    let matches: any[] = [];
    let source = 'AI';
    if (ai?.matches?.length) {
      matches = ai.matches.filter((m: any) => byId.has(String(m.id))).map((m: any) => ({
        ...byId.get(String(m.id)), id: String(m.id),
        aiScore: Math.max(0, Math.min(100, Math.round(Number(m.score) || 0))),
        aiReason: String(m.reason || '').slice(0, 300), aiGaps: String(m.gaps || '').slice(0, 200),
      }));
    } else {
      source = 'SKILL_OVERLAP_FALLBACK';
      const reqSkills = [...(req.requiredSkills || []), ...(req.preferredSkills || [])].map((s) => s.toLowerCase());
      matches = pool
        .map((c: any) => {
          const have = (c.skills || []).map((s: any) => s.toLowerCase());
          const overlap = reqSkills.filter((s) => have.some((h: any) => h.includes(s) || s.includes(h)));
          return {
            ...c, id: String(c._id),
            aiScore: reqSkills.length ? Math.round((overlap.length / reqSkills.length) * 100) : 0,
            aiReason: `Skill overlap: ${overlap.join(', ') || 'none'}`, aiGaps: reqSkills.filter((s) => !overlap.includes(s)).slice(0, 5).join(', '),
          };
        })
        .sort((a, b) => b.aiScore - a.aiScore)
        .slice(0, 12);
    }
    return { requisition: { id: String(req._id), jobTitle: req.jobTitle, requisitionNumber: req.requisitionNumber }, matches, source };
  }

  // ---- talent collections ----

  async listCollections(user: AuthUser) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    const rows = await this.collections.find().sort({ updatedAt: -1 }).lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id), count: (r.candidateIds || []).length }));
  }

  async saveCollection(user: AuthUser, dto: { id?: string; name: string; description?: string; candidateIds?: string[] }) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or managers only');
    if (!dto.name?.trim()) throw new BadRequestException('Collection name required');
    const candidateIds = [...new Set(dto.candidateIds || [])];
    if (dto.id) {
      const doc = await this.collections.findByIdAndUpdate(
        dto.id,
        { $set: { name: dto.name.trim(), description: dto.description, candidateIds } },
        { new: true },
      );
      if (!doc) throw new NotFoundException('Collection not found');
      return { ...doc.toObject(), id: String(doc._id) };
    }
    const doc = await this.collections.create({
      name: dto.name.trim(), description: dto.description, candidateIds,
      createdByUserId: user.userId, createdBy: user.name,
    });
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async deleteCollection(user: AuthUser, id: string) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or managers only');
    await this.collections.deleteOne({ _id: id });
    return { deleted: true };
  }

  // ---- side-by-side comparison ----

  async compareCandidates(user: AuthUser, ids: string[]) {
    if (!isHR(user) && !user.roles.includes('MANAGER') && !isDirector(user)) throw new ForbiddenException('Not authorized');
    const clean = [...new Set(ids)].slice(0, 4);
    if (clean.length < 2) throw new BadRequestException('Select 2-4 candidates to compare');
    const docs = await this.candidates.find({ _id: { $in: clean } }).lean();
    const apps = await this.apps.find({ candidateId: { $in: clean } }).lean();
    const appIds = apps.map((a: any) => String(a._id));
    const interviews = appIds.length ? await this.interviews.find({ applicationId: { $in: appIds } }).lean() : [];
    return docs.map((d: any) => {
      const myApps = apps.filter((a: any) => String(a.candidateId) === String(d._id));
      const myAppIds = myApps.map((a: any) => String(a._id));
      const myInterviews = interviews.filter((i: any) => myAppIds.includes(String(i.applicationId)));
      const scored = myInterviews.filter((i: any) => i.feedback?.submittedAt);
      const avg = (key: string) => {
        const vals = scored.map((i: any) => i.feedback?.[key]).filter((v: any) => typeof v === 'number');
        return vals.length ? Math.round((vals.reduce((s: number, v: number) => s + v, 0) / vals.length) * 10) / 10 : null;
      };
      const recs = scored.map((i: any) => i.feedback?.recommendation).filter(Boolean);
      return {
        id: String(d._id), fullName: d.fullName, email: d.email, location: d.location,
        currentDesignation: d.currentDesignation, currentCompany: d.currentCompany,
        totalExperienceYears: d.totalExperienceYears, skills: d.skills || [], education: d.education,
        expectedCtc: d.expectedCtc, noticePeriodDays: d.noticePeriodDays,
        applicationCount: myApps.length,
        interviewCount: myInterviews.length,
        avgRatings: { technicalSkills: avg('technicalSkills'), problemSolving: avg('problemSolving'), communication: avg('communication'), relevantExperience: avg('relevantExperience'), roleCompetency: avg('roleCompetency') },
        recommendations: recs,
        tags: d.tags || [], aiSummary: d.aiSummary,
      };
    });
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
    const req: any = await this.reqs.findById(requisitionId).lean();
    if (!req) throw new NotFoundException('Requisition not found');
    const apps = await this.apps.find({ requisitionId }).lean();
    const [cands, ivs, recruiter] = await Promise.all([
      this.candidates.find({}).select('fullName email skills totalExperienceYears currentDesignation').lean(),
      this.interviews.find({ applicationId: { $in: apps.map((a: any) => String(a._id)) } }).lean(),
      req.recruiterId ? this.employees.findById(String(req.recruiterId)).catch(() => null) : Promise.resolve(null),
    ]);
    const byId = new Map(cands.map((c: any) => [String(c._id), c]));
    const plan = (req.interviewPlan || []).sort((a: any, b: any) => (a.roundNumber || 0) - (b.roundNumber || 0));
    return apps.map((a: any) => {
      const appId = String(a._id);
      const myIvs = ivs.filter((i: any) => String(i.applicationId) === appId).sort((x: any, y: any) => (x.roundNumber || 0) - (y.roundNumber || 0));
      const completedRounds = myIvs.filter((i: any) => i.status === 'COMPLETED').length;
      const pendingFeedback = myIvs.filter((i: any) => i.status === 'FEEDBACK_PENDING').length;
      const stage = String(a.currentStage);
      // stage-gated next action — drives the workflow UI
      let nextAction: string;
      if (['SOURCED', 'APPLIED', 'SCREENING'].includes(stage)) nextAction = 'SCREEN_CANDIDATE';
      else if (stage === 'SHORTLISTED') nextAction = 'SCHEDULE_INTERVIEW';
      else if (stage === 'INTERVIEW_SCHEDULED') nextAction = pendingFeedback ? 'SUBMIT_FEEDBACK' : 'CONDUCT_INTERVIEW';
      else if (stage === 'INTERVIEW_IN_PROGRESS') nextAction = 'CONDUCT_INTERVIEW';
      else if (stage === 'INTERVIEW_COMPLETED') nextAction = completedRounds < plan.filter((p: any) => p.mandatory !== false).length ? 'SCHEDULE_NEXT_ROUND' : 'MAKE_DECISION';
      else if (stage === 'SELECTED') nextAction = 'CREATE_OFFER';
      else if (['OFFER_APPROVAL', 'OFFER_SENT'].includes(stage)) nextAction = 'TRACK_OFFER';
      else if (stage === 'OFFER_ACCEPTED') nextAction = 'CONVERT_TO_EMPLOYEE';
      else if (stage === 'PRE_ONBOARDING') nextAction = 'ONBOARDING_TRACKED';
      else nextAction = 'NONE';
      return {
        ...a,
        id: appId,
        candidate: byId.get(String(a.candidateId)) || { fullName: 'Unknown' },
        interviewProgress: { completedRounds, totalPlannedRounds: plan.length, pendingFeedback, lastInterviewAt: myIvs.length ? myIvs[myIvs.length - 1].scheduledAt : null },
        nextAction,
        owners: {
          recruiter: (recruiter as any)?.fullName || null,
          recruiterId: req.recruiterId || null,
          hiringManagerId: req.hiringManagerId || null,
        },
        sla: (() => {
          const hours = (req.stageSlaHours && req.stageSlaHours[stage]) ?? STAGE_SLA_HOURS[stage];
          const lastEntry = (a.stageHistory || []).slice(-1)[0];
          const enteredAt = lastEntry?.enteredAt ? new Date(lastEntry.enteredAt) : (a as any).updatedAt ? new Date((a as any).updatedAt) : null;
          if (!hours || !enteredAt || ['JOINED', 'REJECTED', 'WITHDRAWN', 'OFFER_DECLINED', 'NO_SHOW'].includes(stage)) {
            return { hours: null, dueAt: null, overdueHours: 0, completionCriteria: null };
          }
          const dueAt = new Date(enteredAt.getTime() + hours * 3600000);
          const overdueHours = Math.max(0, Math.round((Date.now() - dueAt.getTime()) / 3600000));
          const criteria: Record<string, string> = {
            SCREEN_CANDIDATE: 'Review resume + screening call, then shortlist or reject',
            SCHEDULE_INTERVIEW: 'Book round 1 with an assigned interviewer',
            CONDUCT_INTERVIEW: 'Interview happens at the scheduled time',
            SUBMIT_FEEDBACK: 'Interviewer submits structured feedback',
            MAKE_DECISION: 'Proceed to next round or select/reject',
            CREATE_OFFER: 'Offer drafted, approved and sent',
            TRACK_OFFER: 'Candidate responds to the offer',
            CONVERT_TO_EMPLOYEE: 'Onboarding case created',
            ONBOARDING_TRACKED: 'Onboarding checklist completed',
          };
          return { hours, dueAt, overdueHours, completionCriteria: criteria[nextAction] || 'Advance or close this stage' };
        })(),
      };
    });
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

  /** RFC 5545 ICS invite for an interview (30-120min duration, default 45). */
  private buildIcs(opts: {
    uid: string; start: Date; durationMinutes?: number; summary: string; location?: string;
    description: string; organizerEmail: string; attendeeEmails: { name: string; email: string }[];
    cancelled?: boolean;
  }): string {
    const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const end = new Date(opts.start.getTime() + Math.min(120, Math.max(15, opts.durationMinutes || 45)) * 60000);
    const esc = (s: string) => String(s || '').replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Replaice Team HRMS//Interview Scheduling//EN',
      'CALSCALE:GREGORIAN',
      opts.cancelled ? 'METHOD:CANCEL' : 'METHOD:REQUEST',
      'BEGIN:VEVENT',
      `UID:${opts.uid}@hrms.replaice.co`,
      `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${stamp(opts.start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${esc(opts.summary)}`,
      ...(opts.location ? [`LOCATION:${esc(opts.location)}`] : []),
      `DESCRIPTION:${esc(opts.description)}`,
      `ORGANIZER;CN=Replaice HR:mailto:${opts.organizerEmail}`,
      ...opts.attendeeEmails.map(
        (a) => `ATTENDEE;CN=${esc(a.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:${a.email}`,
      ),
      `STATUS:${opts.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
  }

  /** Email invitation with .ics attachment to interviewer + candidate via Beacon. */
  private async sendInterviewInvitation(
    user: AuthUser,
    interviewId: string,
    changeText = 'scheduled',
    cancelled = false,
  ) {
    const iv = await this.interviews.findById(interviewId).lean();
    if (!iv) return;
    const app = await this.apps.findById(iv.applicationId).lean();
    if (!app) return;
    const [cand, req, interviewer] = await Promise.all([
      this.candidates.findById(app.candidateId).lean(),
      this.reqs.findById(app.requisitionId).lean(),
      this.employees.findById(String(iv.interviewerEmployeeId)).catch(() => null),
    ]);
    const when = new Date(iv.scheduledAt).toLocaleString('en-IN', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
    });
    const baseVars = {
      candidateName: cand?.fullName || 'Candidate',
      jobTitle: req?.jobTitle || '—',
      roundName: iv.roundName,
      scheduledAtText: when,
      modeText: iv.mode === 'IN_PERSON' ? 'In person' : 'Online',
      location: iv.meetingLinkOrLocation || '—',
      interviewerName: (interviewer as any)?.fullName || '—',
      instructions: iv.instructions || '',
      changeText: cancelled ? 'cancelled' : changeText,
      actionUrl: `${process.env.APP_PUBLIC_URL || 'http://localhost:5173'}/recruitment/interviews`,
    };
    const ics = this.buildIcs({
      uid: `interview-${String(iv._id)}${cancelled ? '-cancel' : ''}`,
      start: new Date(iv.scheduledAt),
      summary: `Interview: ${cand?.fullName} — ${iv.roundName} (${req?.jobTitle || ''})`.trim(),
      location: iv.meetingLinkOrLocation,
      description: `${baseVars.jobTitle} · ${when} IST · interviewer ${baseVars.interviewerName}${iv.instructions ? ` · ${iv.instructions}` : ''}`,
      organizerEmail: user.email,
      attendeeEmails: [
        ...(interviewer?.userId ? [{ name: baseVars.interviewerName, email: (interviewer as any).officialEmail || '' }] : []),
        ...(cand?.email ? [{ name: baseVars.candidateName, email: cand.email }] : []),
      ].filter((a) => a.email),
      cancelled,
    });
    const key = this.s3.buildKey('resumes', `interview-${String(iv._id)}${cancelled ? '-cancel' : ''}.ics`, 'calendar');
    await this.s3.putBuffer(key, Buffer.from(ics, 'utf8'), 'text/calendar');
    const attachmentUrl = this.s3.storageAvailable() ? await this.s3.presignDownload(key, 86400) : undefined;
    const actions: any[] = [];
    if (interviewer?.userId) {
      actions.push({
        kind: 'email',
        templateKey: 'interview_invitation',
        to: [{ email: (interviewer as any).officialEmail || '', userId: String(interviewer.userId) }],
        cc: [],
        vars: { ...baseVars, recipientName: baseVars.interviewerName },
        relatedEntityType: 'interview',
        relatedEntityId: String(iv._id),
        category: 'APPROVALS',
        ...(attachmentUrl ? { attachments: [{ filename: 'interview-invite.ics', contentType: 'text/calendar', url: attachmentUrl }] } : {}),
      });
    }
    if (cand?.email) {
      actions.push({
        kind: 'email',
        templateKey: 'interview_invitation',
        to: [{ email: cand.email }],
        cc: [],
        vars: { ...baseVars, recipientName: baseVars.candidateName },
        relatedEntityType: 'interview',
        relatedEntityId: String(iv._id),
        category: 'APPROVALS',
        ...(attachmentUrl ? { attachments: [{ filename: 'interview-invite.ics', contentType: 'text/calendar', url: attachmentUrl }] } : {}),
      });
    }
    if (actions.length) {
      await this.queue.emit(
        'interview.invitation',
        `${String(iv._id)}:${Date.now()}`,
        actions,
      ).catch((e) => this.logger.warn(`interview invitation emit: ${e.message}`));
    }
  }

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
    // calendar invitation (.ics) to interviewer + candidate via Beacon
    await this.sendInterviewInvitation(user, String(doc._id)).catch(() => undefined);
    return { ...doc.toObject(), id: String(doc._id) };
  }

  /** Reschedule / relocate / reassign an upcoming interview; re-sends the calendar invite. */
  async updateInterview(user: AuthUser, id: string, patch: any) {
    if (!isHR(user)) throw new ForbiddenException('HR only');
    const doc = await this.interviews.findById(id);
    if (!doc) throw new NotFoundException('Interview not found');
    if (!['SCHEDULED', 'NO_SHOW'].includes(doc.status)) {
      throw new BadRequestException(`Cannot reschedule a ${doc.status} interview`);
    }
    if (patch.scheduledAt) {
      const when = new Date(patch.scheduledAt);
      if (isNaN(when.getTime())) throw new BadRequestException('Invalid date');
      const clash = await this.interviews.findOne({
        _id: { $ne: doc._id },
        interviewerEmployeeId: patch.interviewerEmployeeId || doc.interviewerEmployeeId,
        scheduledAt: when,
        status: { $nin: ['CANCELLED'] },
      });
      if (clash) throw new BadRequestException('Interviewer already has an interview at this time');
      doc.scheduledAt = when;
    }
    for (const k of ['roundName', 'mode', 'meetingLinkOrLocation', 'instructions', 'interviewerEmployeeId'] as const) {
      if (patch[k] !== undefined) (doc as any)[k] = patch[k];
    }
    await doc.save();
    await this.audit.log({ actorId: user.userId, action: 'INTERVIEW.UPDATED', entity: 'interviews', entityId: id, after: patch });
    const emp = await this.employees.findById(String(doc.interviewerEmployeeId)).catch(() => null);
    if (emp?.userId) {
      await this.queue.emit('interview.rescheduled', `${id}:${Date.now()}`, [
        {
          kind: 'inApp',
          userId: emp.userId,
          title: '🗓️ Interview rescheduled',
          message: `${doc.roundName} — ${new Date(doc.scheduledAt).toLocaleString('en-IN')}`,
          category: 'APPROVALS',
          actionUrl: '/recruitment/interviews',
          relatedEntityType: 'interview',
          relatedEntityId: id,
        },
      ]).catch(() => undefined);
    }
    await this.sendInterviewInvitation(user, id, 'rescheduled').catch(() => undefined);
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async cancelInterview(user: AuthUser, id: string, reason?: string) {
    if (!isHR(user)) throw new ForbiddenException('HR only');
    const doc = await this.interviews.findByIdAndUpdate(
      id, { $set: { status: 'CANCELLED', decision: `CANCELLED: ${reason || 'no reason given'}` } }, { new: true },
    );
    if (!doc) throw new NotFoundException('Interview not found');
    await this.audit.log({ actorId: user.userId, action: 'INTERVIEW.CANCELLED', entity: 'interviews', entityId: id, after: { reason } });
    const emp = await this.employees.findById(String(doc.interviewerEmployeeId)).catch(() => null);
    if (emp?.userId) {
      await this.queue.emit('interview.cancelled', `${id}:${Date.now()}`, [
        {
          kind: 'inApp',
          userId: emp.userId,
          title: '🚫 Interview cancelled',
          message: `${doc.roundName}${reason ? ` — ${reason}` : ''}`,
          category: 'APPROVALS',
          actionUrl: '/recruitment/interviews',
          relatedEntityType: 'interview',
          relatedEntityId: id,
        },
      ]).catch(() => undefined);
    }
    await this.sendInterviewInvitation(user, id, 'cancelled', true).catch(() => undefined);
    return { ...doc.toObject(), id: String(doc._id) };
  }

  /** Re-send the calendar invitation manually (e.g. lost email). */
  async resendInvitation(user: AuthUser, id: string) {
    if (!isHR(user)) throw new ForbiddenException('HR only');
    const doc = await this.interviews.findById(id);
    if (!doc) throw new NotFoundException('Interview not found');
    if (doc.status === 'CANCELLED') throw new BadRequestException('Interview is cancelled');
    await this.sendInterviewInvitation(user, id, 'scheduled (reminder)');
    return { sent: true };
  }

  /** Applications eligible for interview scheduling (feeds the schedule dialog). */
  async schedulableApplications(user: AuthUser) {
    if (!isHR(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException('HR or hiring manager only');
    const apps = await this.apps.find({
      currentStage: { $in: ['SOURCED', 'APPLIED', 'SCREENING', 'SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_IN_PROGRESS'] },
    }).lean();
    const candIds = apps.map((a: any) => String(a.candidateId));
    const reqIds = [...new Set(apps.map((a: any) => String(a.requisitionId)))];
    const [cands, reqs] = await Promise.all([
      candIds.length ? this.candidates.find({ _id: { $in: candIds } }, { fullName: 1 }).lean() : [],
      reqIds.length ? this.reqs.find({ _id: { $in: reqIds } }, { jobTitle: 1, requisitionNumber: 1 }).lean() : [],
    ]);
    return apps.map((a: any) => ({
      id: String(a._id),
      candidateName: cands.find((c: any) => String(c._id) === String(a.candidateId))?.fullName || 'Unknown',
      jobTitle: reqs.find((r: any) => String(r._id) === String(a.requisitionId))?.jobTitle,
      requisitionNumber: reqs.find((r: any) => String(r._id) === String(a.requisitionId))?.requisitionNumber,
      currentStage: a.currentStage,
    }));
  }

  async listInterviews(user: AuthUser, from?: string, to?: string) {
    const isInterviewer = user.employeeId;
    const q: any = isHR(user) ? {} : { interviewerEmployeeId: isInterviewer };
    if (from || to) {
      q.scheduledAt = {};
      if (from) q.scheduledAt.$gte = new Date(from);
      if (to) q.scheduledAt.$lte = new Date(to);
    }
    const rows = await this.interviews.find(q).sort({ scheduledAt: 1 }).limit(300).lean();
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

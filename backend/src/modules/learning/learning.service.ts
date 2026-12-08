import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, readdir, stat, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  TrainingProgram, TrainingProgramDocument,
  TrainingVersion, TrainingVersionDocument,
  TrainingSlide, TrainingSlideDocument,
  TrainingAssignment, TrainingAssignmentDocument,
  TrainingProgress, TrainingProgressDocument,
  TrainingCertificate, TrainingCertificateDocument,
} from './learning.schema';
import { S3Service } from '../uploads/s3.service';
import { EmployeesService } from '../employees/employees.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/constants';

const run = promisify(execFile);
export const isHRorDir = (u: AuthUser) => u.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));

@Injectable()
export class LearningService {
  private readonly logger = new Logger(LearningService.name);

  constructor(
    @InjectModel(TrainingProgram.name) private programs: Model<TrainingProgramDocument>,
    @InjectModel(TrainingVersion.name) private versions: Model<TrainingVersionDocument>,
    @InjectModel(TrainingSlide.name) private slides: Model<TrainingSlideDocument>,
    @InjectModel(TrainingAssignment.name) private assignments: Model<TrainingAssignmentDocument>,
    @InjectModel(TrainingProgress.name) private progress: Model<TrainingProgressDocument>,
    @InjectModel(TrainingCertificate.name) private certificates: Model<TrainingCertificateDocument>,
    private s3: S3Service,
    private employees: EmployeesService,
    private queue: EmailQueueService,
    private users: UsersService,
    private audit: AuditService,
  ) {}

  // ---------- program management ----------
  async createProgram(user: AuthUser, dto: any) {
    if (!isHRorDir(user) && !user.roles.includes('MANAGER')) {
      throw new ForbiddenException('HR, directors and managers can create training');
    }
    const count = await this.programs.countDocuments();
    const doc = await this.programs.create({
      ...dto,
      trainingCode: `TRN-${String(count + 1).padStart(4, '0')}`,
      trainingOwnerId: dto.trainingOwnerId || user.employeeId,
      createdByUserId: user.userId,
      status: 'DRAFT',
    });
    await this.audit.log({ actorId: user.userId, action: 'TRAINING.CREATED', entity: 'training_programs', entityId: String(doc._id), after: { title: dto.title } });
    return doc;
  }

  async listPrograms(user: AuthUser, status?: string) {
    const q: any = status ? { status } : {};
    if (!isHRorDir(user)) {
      // managers see trainings they own or created
      q.$or = [{ trainingOwnerId: user.employeeId }, { createdByUserId: user.userId }];
    }
    const rows = await this.programs.find(q).sort({ createdAt: -1 }).limit(200).lean();
    const ids = rows.map((r: any) => String(r._id));
    const [versionCounts, assignmentAgg] = await Promise.all([
      this.versions.find({ trainingId: { $in: ids } }).select('trainingId totalSlides status version').lean(),
      this.assignments.aggregate([
        { $match: { trainingId: { $in: ids.map((i: any) => i) }, status: 'ACTIVE' } },
        { $group: { _id: '$trainingId', assigned: { $sum: 1 } } },
      ]),
    ]);
    const progressAgg = await this.progress.aggregate([
      { $group: { _id: '$trainingId', completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } }, inProgress: { $sum: { $cond: [{ $eq: ['$status', 'IN_PROGRESS'] }, 1, 0] } }, notStarted: { $sum: { $cond: [{ $eq: ['$status', 'NOT_STARTED'] }, 1, 0] } } } },
    ]);
    return rows.map((r: any) => {
      const v = versionCounts.find((x: any) => String(x.trainingId) === String(r._id));
      const a = assignmentAgg.find((x: any) => String(x._id) === String(r._id));
      const p = progressAgg.find((x: any) => String(x._id) === String(r._id));
      return {
        ...r, id: String(r._id),
        totalSlides: v?.totalSlides || 0,
        assignedCount: a?.assigned || 0,
        completedCount: p?.completed || 0,
        inProgressCount: p?.inProgress || 0,
        notStartedCount: p?.notStarted || 0,
        completionRate: a?.assigned ? Math.round(((p?.completed || 0) / a.assigned) * 100) : 0,
      };
    });
  }

  async getProgram(id: string, viewer?: AuthUser) {
    const doc: any = await this.programs.findById(id).lean();
    if (!doc) throw new NotFoundException('Training not found');
    const version = await this.versions.findOne({ trainingId: id }).sort({ version: -1 }).lean();
    const isManager = viewer && (viewer.roles.includes('HR_ADMIN') || viewer.roles.includes('SUPER_ADMIN'));
    // employees must never see correct answers before submitting
    const program = isManager
      ? doc
      : {
          ...doc,
          assessmentConfig: doc.assessmentConfig
            ? {
                ...doc.assessmentConfig,
                questions: (doc.assessmentConfig.questions || []).map((q: any) => ({
                  id: q.id, question: q.question, type: q.type, options: q.options,
                })),
              }
            : undefined,
        };
    return { ...program, id: String(doc._id), latestVersion: version ? { ...version, id: String(version._id) } : null };
  }

  async updateProgram(user: AuthUser, id: string, patch: any) {
    if (!isHRorDir(user)) throw new ForbiddenException('HR/directors only');
    const doc = await this.programs.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!doc) throw new NotFoundException('Training not found');
    await this.audit.log({ actorId: user.userId, action: 'TRAINING.UPDATED', entity: 'training_programs', entityId: id, after: patch });
    return doc;
  }

  // ---------- upload + slide conversion ----------
  async uploadPresentation(user: AuthUser, trainingId: string, file: { buffer: Buffer; originalname: string; mimetype: string }) {
    if (!isHRorDir(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException();
    const program = await this.programs.findById(trainingId);
    if (!program) throw new NotFoundException('Training not found');

    const ext = file.originalname.toLowerCase().split('.').pop();
    if (!['pptx', 'ppt', 'pdf'].includes(ext || '')) {
      throw new BadRequestException('Only PPTX, PPT and PDF files are supported');
    }
    // file signature check
    const sig = file.buffer.slice(0, 4);
    const validSig =
      (ext === 'pptx' && sig[0] === 0x50 && sig[1] === 0x4b) || // ZIP magic
      (ext === 'ppt' && sig[0] === 0xd0 && sig[1] === 0xcf) ||   // OLE2
      (ext === 'pdf' && sig[0] === 0x25 && sig[1] === 0x50);     // %P
    if (!validSig) throw new BadRequestException('File signature does not match its extension');

    const sizeMB = file.buffer.length / (1024 * 1024);
    if (sizeMB > 100) throw new BadRequestException('Maximum file size is 100MB');

    program.status = 'PROCESSING';
    await program.save();

    const versionCount = await this.versions.countDocuments({ trainingId });
    const version = await this.versions.create({
      trainingId, version: versionCount + 1,
      originalFileName: file.originalname, status: 'PROCESSING',
    });
    const vId = String(version._id);
    const originalKey = `replaice-team/training/${trainingId}/v${version.version}/original-${Date.now()}.${ext}`;
    await this.s3.putBuffer(originalKey, file.buffer, file.mimetype || 'application/octet-stream');
    version.originalFileKey = originalKey;
    await version.save();

    // convert (fire and forget — status polled by UI; conversion is CPU-heavy)
    void this.convertToSlides(vId, trainingId, file.buffer, ext!, version.version).catch(async (e) => {
      await this.versions.updateOne({ _id: vId }, { $set: { status: 'FAILED', processingError: String(e?.message || e).slice(0, 300) } });
      await this.programs.updateOne({ _id: trainingId }, { $set: { status: 'FAILED' } });
    });
    return { versionId: vId, version: version.version, status: 'PROCESSING' };
  }

  private async convertToSlides(versionId: string, trainingId: string, buffer: Buffer, ext: string, versionNum: number) {
    const tmp = await mkdtemp(join(tmpdir(), 'replaice-training-'));
    try {
      const inputPath = join(tmp, `input.${ext}`);
      const { writeFile } = await import('fs/promises');
      await writeFile(inputPath, buffer);

      let pdfPath = inputPath;
      if (ext !== 'pdf') {
        // PPT/PPTX → PDF via LibreOffice (macros are NOT executed by --convert-to)
        const soffice = '/Applications/LibreOffice.app/Contents/MacOS/soffice';
        try { await stat(soffice); } catch {
          throw new Error('LibreOffice not installed on the server — cannot convert presentations. Upload a PDF export instead.');
        }
        await run(soffice, ['--headless', '--norestore', '--convert-to', 'pdf', '--outdir', tmp, inputPath], { timeout: 120_000 });
        pdfPath = join(tmp, 'input.pdf');
      }

      // PDF → per-page PNG via pdftoppm (poppler)
      await run('/opt/homebrew/bin/pdftoppm', ['-png', '-r', '110', pdfPath, join(tmp, 'slide')], { timeout: 120_000 });
      const files = (await readdir(tmp)).filter((f) => f.startsWith('slide') && f.endsWith('.png')).sort((a, b) => {
        const na = parseInt(a.replace(/\D/g, ''), 10); const nb = parseInt(b.replace(/\D/g, ''), 10);
        return na - nb;
      });
      if (!files.length) throw new Error('No slides were generated from the document');

      const thumbRun = await run('/opt/homebrew/bin/pdftoppm', ['-png', '-r', '30', pdfPath, join(tmp, 'thumb')], { timeout: 120_000 }).catch(() => null);
      const thumbs = thumbRun ? (await readdir(tmp)).filter((f) => f.startsWith('thumb') && f.endsWith('.png')).sort((a, b) => parseInt(a.replace(/\D/g, ''), 10) - parseInt(b.replace(/\D/g, ''), 10)) : [];

      const { readFile } = await import('fs/promises');
      let slideNum = 0;
      for (const f of files) {
        slideNum++;
        const assetKey = `replaice-team/training/${trainingId}/v${versionNum}/slides/${slideNum}.png`;
        const thumbKey = thumbs.length >= slideNum
          ? `replaice-team/training/${trainingId}/v${versionNum}/thumbs/${slideNum}.png`
          : undefined;
        await this.s3.putBuffer(assetKey, await readFile(join(tmp, f)), 'image/png');
        if (thumbs.length >= slideNum) {
          await this.s3.putBuffer(thumbKey!, await readFile(join(tmp, thumbs[slideNum - 1])), 'image/png');
        }
        await this.slides.updateOne(
          { trainingVersionId: versionId, slideNumber: slideNum },
          { $set: { assetKey, thumbnailKey: thumbKey, processingStatus: 'READY' } },
          { upsert: true },
        );
      }
      await this.versions.updateOne({ _id: versionId }, { $set: { status: 'READY', totalSlides: slideNum } });
      await this.programs.updateOne({ _id: trainingId }, { $set: { status: 'READY', currentVersion: versionNum } });
      this.logger.log(`Training ${trainingId} v${versionNum}: ${slideNum} slides converted`);
    } finally {
      unlink(tmp).catch(() => undefined);
    }
  }

  async retryConversion(user: AuthUser, versionId: string) {
    if (!isHRorDir(user)) throw new ForbiddenException();
    const v = await this.versions.findById(versionId);
    if (!v?.originalFileKey) throw new NotFoundException('No original file to retry');
    // re-download from S3 and reconvert
    throw new BadRequestException('Re-upload the presentation to retry conversion');
  }

  async conversionStatus(trainingId: string) {
    const v = await this.versions.findOne({ trainingId }).sort({ version: -1 }).lean();
    if (!v) return { status: 'NO_VERSION' };
    return { status: v.status, totalSlides: v.totalSlides, error: v.processingError, versionId: String(v._id), version: v.version };
  }

  /** HR reminder to everyone with pending/overdue progress on a training. */
  async remindPending(user: AuthUser, trainingId: string) {
    if (!user.roles.includes('HR_ADMIN') && !user.roles.includes('SUPER_ADMIN')) throw new ForbiddenException('HR only');
    const program = await this.programs.findById(trainingId);
    if (!program) throw new NotFoundException('Training not found');
    const pending = await this.progress.find({ trainingId, status: { $ne: 'COMPLETED' } }).lean();
    const emps = await this.employees.findByIds(pending.map((p: any) => p.employeeId));
    let sent = 0;
    for (const emp of emps as any[]) {
      if (!emp.userId) continue;
      const pr = pending.find((x: any) => String(x.employeeId) === String(emp._id));
      const asg = pr ? await this.assignments.findOne({ employeeId: String(emp._id), trainingId }) : null;
      const overdue = !!(asg?.dueDate && String(asg.dueDate) < new Date().toISOString().slice(0, 10));
      await this.queue.emit('training.reminder', `${trainingId}:${String(emp._id)}:${Date.now()}`, [
        {
          kind: 'inApp',
          userId: String(emp.userId),
          title: overdue ? '⏰ Overdue training reminder' : '📚 Training reminder',
          message: `${program.title}${overdue ? ' is past its due date' : ' is still pending'} — please complete it`,
          category: 'HR_UPDATES',
          actionUrl: '/my-learning',
          relatedEntityType: 'training',
          relatedEntityId: trainingId,
        },
      ]).catch(() => undefined);
      sent++;
    }
    await this.audit.log({ actorId: user.userId, action: 'TRAINING.REMINDED', entity: 'training_programs', entityId: trainingId, after: { sent } });
    return { sent, pending: pending.length };
  }

  /** Publish a video-based training (no slides needed — a READY version is auto-created). */
  async publishVideo(user: AuthUser, trainingId: string) {
    const program = await this.programs.findById(trainingId);
    if (!program) throw new NotFoundException('Training not found');
    program.contentType = 'VIDEO';
    if (!program.videoUrl) throw new BadRequestException('A YouTube video URL is required for video trainings');
    if (!/^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//.test(program.videoUrl)) {
      throw new BadRequestException('Please provide a valid YouTube URL');
    }
    let version = await this.versions.findOne({ trainingId }).sort({ version: -1 });
    if (!version || version.totalSlides > 0) {
      version = await this.versions.create({ trainingId, version: (version?.version || 0) + 1, totalSlides: 0, status: 'READY', originalFileName: program.videoUrl });
    } else {
      version.status = 'READY';
      await version.save();
    }
    program.currentVersion = version.version;
    program.status = 'PUBLISHED';
    await program.save();
    await this.audit.log({ actorId: user.userId, action: 'TRAINING.PUBLISHED', entity: 'training_programs', entityId: trainingId, after: { contentType: 'VIDEO' } });
    return program;
  }

  async publish(user: AuthUser, trainingId: string) {
    if (!isHRorDir(user)) throw new ForbiddenException();
    const [program, version] = await Promise.all([
      this.programs.findById(trainingId),
      this.versions.findOne({ trainingId }).sort({ version: -1 }),
    ]);
    if (!program || !version) throw new NotFoundException('Training not found');
    if (version.status !== 'READY') throw new BadRequestException(`Conversion is ${version.status} — training must be READY before publishing`);
    program.status = 'PUBLISHED';
    await program.save();
    version.publishedAt = new Date();
    await version.save();
    await this.audit.log({ actorId: user.userId, action: 'TRAINING.PUBLISHED', entity: 'training_programs', entityId: trainingId, after: { version: version.version } });
    return program;
  }

  // ---------- assignment ----------
  async assign(user: AuthUser, dto: {
    trainingId: string;
    employeeIds?: string[];
    departmentId?: string;
    allActive?: boolean;
    dueDate?: string;
    mandatory?: boolean;
    priority?: string;
  }) {
    if (!isHRorDir(user) && !user.roles.includes('MANAGER')) throw new ForbiddenException();
    const program = await this.programs.findById(dto.trainingId);
    if (!program || program.status !== 'PUBLISHED') throw new BadRequestException('Training must be PUBLISHED before assignment');
    const version = await this.versions.findOne({ trainingId: dto.trainingId }).sort({ version: -1 });
    if (!version) throw new BadRequestException('No version available');

    let employeeIds: string[] = dto.employeeIds || [];
    if (dto.departmentId) {
      const emps = await this.employees.list({ departmentId: dto.departmentId, status: { $ne: 'EXITED' } });
      employeeIds = emps.map((e: any) => String(e._id));
    }
    if (dto.allActive) {
      const emps = await this.employees.list({ status: { $ne: 'EXITED' } });
      employeeIds = emps.map((e: any) => String(e._id));
    }
    // PM scope check
    if (user.roles.includes('MANAGER') && !isHRorDir(user)) {
      const team = await this.employees.subtree(user.employeeId || 'none');
      const outside = employeeIds.filter((id) => id !== user.employeeId && !team.includes(id));
      if (outside.length) throw new ForbiddenException('You can only assign to your own team');
    }

    let created = 0;
    for (const employeeId of employeeIds) {
      try {
        await this.assignments.create({
          employeeId,
          trainingId: dto.trainingId,
          trainingVersionId: String(version._id),
          assignedByUserId: user.userId,
          dueDate: dto.dueDate,
          mandatory: dto.mandatory ?? program.mandatory,
          priority: dto.priority || 'NORMAL',
        });
        created++;
      } catch (e: any) { if (e?.code !== 11000) throw e; /* already assigned */ }
      // progress record (NOT_STARTED) — idempotent
      await this.progress.updateOne(
        { assignmentId: (await this.assignments.findOne({ employeeId, trainingId: dto.trainingId }))!._id },
        {
          $setOnInsert: {
            employeeId, trainingId: dto.trainingId, trainingVersionId: String(version._id),
            totalSlides: version.totalSlides, status: 'NOT_STARTED', completedSlides: [],
          },
        },
        { upsert: true },
      );
    }
    // notify via outbox with deep link
    const emps = await this.employees.findByIds(employeeIds);
    await this.queue.emit('training.assigned', `${dto.trainingId}:${Date.now()}`,
      emps.filter((e: any) => e.userId).map((e: any) => ({
        kind: 'inApp' as const,
        userId: String(e.userId),
        title: `📚 New skill unlocked! You've been assigned ${program.title}`,
        message: dto.dueDate ? `Due ${dto.dueDate}` : 'No due date',
        category: 'HR_UPDATES',
        actionUrl: '/my-learning',
        relatedEntityType: 'training',
        relatedEntityId: dto.trainingId,
      })),
    );
    await this.audit.log({ actorId: user.userId, action: 'TRAINING.ASSIGNED', entity: 'training_programs', entityId: dto.trainingId, after: { created, total: employeeIds.length } });
    return { created, total: employeeIds.length };
  }

  // ---------- employee side ----------
  async myTrainings(user: AuthUser) {
    if (!user.employeeId) return [];
    const rows = await this.assignments.find({ employeeId: user.employeeId, status: 'ACTIVE' }).lean();
    const ids = [...new Set(rows.map((r: any) => String(r.trainingId)))];
    const [programs, progressRows] = await Promise.all([
      this.programs.find({ _id: { $in: ids } }).lean(),
      this.progress.find({ employeeId: user.employeeId }).lean(),
    ]);
    return rows.map((a: any) => {
      const p = programs.find((x: any) => String(x._id) === String(a.trainingId));
      const pr = progressRows.find((x: any) => String(x.assignmentId) === String(a._id));
      const overdue = a.dueDate && new Date(a.dueDate) < new Date() && pr?.status !== 'COMPLETED';
      return {
        assignmentId: String(a._id),
        trainingId: String(a.trainingId),
        title: p?.title,
        category: p?.category,
        coverImageKey: p?.coverImageKey,
        mandatory: a.mandatory || p?.mandatory,
        dueDate: a.dueDate,
        totalSlides: pr?.totalSlides || 0,
        highestCompletedSlide: pr?.highestCompletedSlide || 0,
        completionPercentage: pr?.completionPercentage || 0,
        status: pr?.status === 'COMPLETED' ? 'COMPLETED' : overdue ? 'OVERDUE' : pr?.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'NOT_STARTED',
        lastActivityAt: pr?.lastActivityAt,
        completedAt: pr?.completedAt,
        certificateId: pr?.certificateId,
        requireAcknowledgment: p?.requireAcknowledgment,
        assessmentEnabled: p?.assessmentConfig?.enabled || false,
      };
    }).sort((a: any, b: any) => (a.status === 'IN_PROGRESS' ? -1 : 1) - (b.status === 'IN_PROGRESS' ? -1 : 1));
  }

  /** Server-enforced slide access: only ≤ highestCompletedSlide + 1 */
  async getSlide(user: AuthUser, assignmentId: string, slideNumber: number) {
    const [assignment, progress] = await Promise.all([
      this.assignments.findById(assignmentId),
      this.progress.findOne({ assignmentId }),
    ]);
    if (!assignment || !progress) throw new NotFoundException('Assignment not found');
    if (String(assignment.employeeId) !== user.employeeId) throw new ForbiddenException('Not your assignment');

    const unlockedMax = progress.highestCompletedSlide + 1;
    if (slideNumber > unlockedMax) {
      throw new ForbiddenException(`Slide ${slideNumber} is locked — complete slides 1–${unlockedMax} first`);
    }
    const slide = await this.slides.findOne({
      trainingVersionId: assignment.trainingVersionId, slideNumber,
    }).lean();
    if (!slide) throw new NotFoundException('Slide not found');
    // short-lived signed URL — never a public/permanent link
    const imageUrl = await this.s3.presignDownload(String(slide.assetKey), 300);
    const [program] = await Promise.all([this.programs.findById(assignment.trainingId).lean()]);
    return {
      slideNumber,
      imageUrl,
      minViewSeconds: slide.minViewSeconds || program?.minViewSecondsPerSlide || 0,
      totalSlides: progress.totalSlides,
      highestCompletedSlide: progress.highestCompletedSlide,
      notes: slide.notes,
    };
  }

  /** Complete a slide — THE sequencing checkpoint. Idempotent per slide. */
  async completeSlide(user: AuthUser, assignmentId: string, slideNumber: number, viewSeconds?: number) {
    const [assignment, progress] = await Promise.all([
      this.assignments.findById(assignmentId),
      this.progress.findOne({ assignmentId }),
    ]);
    if (!assignment || !progress) throw new NotFoundException('Assignment not found');
    if (String(assignment.employeeId) !== user.employeeId) throw new ForbiddenException();
    if (progress.status === 'COMPLETED') return progress; // idempotent

    const unlockedMax = progress.highestCompletedSlide + 1;
    if (slideNumber !== unlockedMax) {
      if (slideNumber <= progress.highestCompletedSlide) return progress; // revisiting a done slide
      throw new ForbiddenException(`Slide ${slideNumber} is locked — current position is ${unlockedMax}`);
    }
    // min viewing time (server-side): heartbeat-provided seconds
    const [slide, program] = await Promise.all([
      this.slides.findOne({ trainingVersionId: assignment.trainingVersionId, slideNumber }).lean(),
      this.programs.findById(assignment.trainingId).lean(),
    ]);
    const requiredSec = slide?.minViewSeconds || program?.minViewSecondsPerSlide || 0;
    if (requiredSec > 0 && (viewSeconds || 0) + 1 < requiredSec) {
      throw new BadRequestException(`Minimum viewing time is ${requiredSec}s for this slide`);
    }

    progress.highestCompletedSlide = slideNumber;
    if (!progress.completedSlides.includes(slideNumber)) progress.completedSlides.push(slideNumber);
    progress.completionPercentage = Math.round((progress.completedSlides.length / progress.totalSlides) * 100);
    progress.lastActivityAt = new Date();
    progress.totalViewSeconds = (progress.totalViewSeconds || 0) + Math.round(viewSeconds || 0);
    if (!progress.startedAt) progress.startedAt = new Date();
    progress.status = progress.completedSlides.length >= progress.totalSlides ? 'PENDING_COMPLETION' : 'IN_PROGRESS';
    await progress.save();

    if (progress.status === 'PENDING_COMPLETION') {
      // completion gate: acknowledgment and/or assessment if configured
      const needsAck = program?.requireAcknowledgment && !progress.acknowledgedAt;
      const needsAssess = program?.assessmentConfig?.enabled && progress.assessmentScore === undefined;
      if (!needsAck && !needsAssess) return this.finalizeCompletion(user, progress, assignment, program);
    }
    return progress;
  }

  /** Video watch heartbeat — cumulative watched seconds, capped by real elapsed time. */
  async videoProgress(user: AuthUser, assignmentId: string, positionSeconds: number) {
    const assignment = await this.assignments.findById(assignmentId);
    if (!assignment || assignment.employeeId !== user.employeeId) throw new ForbiddenException('Not your assignment');
    const program: any = await this.programs.findById(assignment.trainingId).lean();
    if (!program || program.contentType !== 'VIDEO') throw new BadRequestException('Not a video training');
    const progress = await this.progress.findOne({ assignmentId });
    if (!progress) throw new NotFoundException('Progress not found');
    const now = Date.now();
    const lastAt = progress.lastActivityAt ? progress.lastActivityAt.getTime() : now;
    const wallClock = Math.max(0, (now - lastAt) / 1000) + 5; // +5s tolerance
    const posDelta = Math.max(0, Math.round(positionSeconds) - (progress.videoPositionSeconds || 0));
    const gained = Math.min(posDelta, Math.round(wallClock)); // can't watch faster than real time
    progress.videoPositionSeconds = Math.max(progress.videoPositionSeconds || 0, Math.round(positionSeconds));
    progress.videoWatchedSeconds = (progress.videoWatchedSeconds || 0) + gained;
    progress.lastActivityAt = new Date();
    if (progress.status === 'NOT_STARTED') { progress.status = 'IN_PROGRESS'; progress.startedAt = new Date(); }
    await progress.save();
    const required = program.videoMinWatchSeconds || 0;
    const meetsVideo = !required || progress.videoWatchedSeconds >= required;
    return {
      watchedSeconds: progress.videoWatchedSeconds,
      requiredSeconds: required,
      meetsVideo,
      status: progress.status,
      note: meetsVideo
        ? (program.requireAcknowledgment && !progress.acknowledgedAt ? 'Watch requirement met — acknowledge to finish' : 'Watch requirement met')
        : `Watched ${progress.videoWatchedSeconds}s of ${required}s required`,
    };
  }

  async acknowledge(user: AuthUser, assignmentId: string) {
    const progress = await this.progress.findOne({ assignmentId });
    if (!progress || progress.employeeId !== user.employeeId) throw new NotFoundException();
    progress.acknowledgedAt = new Date();
    await progress.save();
    const [assignment, program] = await Promise.all([
      this.assignments.findById(assignmentId),
      this.programs.findById(progress.trainingId).lean(),
    ]);
    if (progress.status === 'PENDING_COMPLETION') {
      const needsAssess = program?.assessmentConfig?.enabled && progress.assessmentScore === undefined;
      if (!needsAssess) return this.finalizeCompletion(user, progress, assignment, program);
    }
    if (program?.contentType === 'VIDEO') {
      // video flow: acknowledged + watch requirement met → complete now, or unlock assessment
      const watchMet = !(program.videoMinWatchSeconds > 0) || (progress.videoWatchedSeconds || 0) >= program.videoMinWatchSeconds;
      if (watchMet) {
        const needsAssess = program.assessmentConfig?.enabled && progress.assessmentScore === undefined;
        if (!needsAssess) return this.finalizeCompletion(user, progress, assignment, program);
        return { ...progress.toObject(), assessmentUnlocked: true, note: 'Watch requirement met — complete the assessment to finish' };
      }
    }
    return progress;
  }

  async submitAssessment(user: AuthUser, assignmentId: string, answers: number[][]) {
    const progress = await this.progress.findOne({ assignmentId });
    if (!progress || progress.employeeId !== user.employeeId) throw new NotFoundException();
    const program = await this.programs.findById(progress.trainingId).lean();
    const config = program?.assessmentConfig;
    if (!config?.enabled || !config.questions?.length) throw new BadRequestException('No assessment configured');
    progress.assessmentAttempts = (progress.assessmentAttempts || 0) + 1;
    if (config.maxAttempts && progress.assessmentAttempts > config.maxAttempts) {
      throw new BadRequestException('Maximum attempts reached — contact HR');
    }
    let correct = 0;
    config.questions.forEach((q, i) => {
      const given = answers[i] || [];
      const correctSet = [...q.correctAnswerIndexes].sort().join(',');
      const givenSet = [...given].sort().join(',');
      if (correctSet === givenSet) correct++;
    });
    const score = Math.round((correct / config.questions.length) * 100);
    const passing = config.passingScore ?? 70;
    if (score >= passing) {
      progress.assessmentScore = score;
      await progress.save();
      if (progress.status === 'PENDING_COMPLETION' || program?.contentType === 'VIDEO') {
        const [assignment] = await Promise.all([this.assignments.findById(assignmentId)]);
        const needsAck = program?.requireAcknowledgment && !progress.acknowledgedAt;
        if (!needsAck) return this.finalizeCompletion(user, progress, assignment, program);
      }
    } else {
      await progress.save();
      throw new BadRequestException(`Scored ${score}% — passing is ${passing}%. ${config.maxAttempts ? `Attempt ${progress.assessmentAttempts}/${config.maxAttempts}.` : ''} Please review the slides and try again.`);
    }
    return progress;
  }

  private async finalizeCompletion(user: AuthUser, progress: TrainingProgressDocument, assignment: any, program: any) {
    if (program.contentType === 'VIDEO' && (program.videoMinWatchSeconds || 0) > 0) {
      if ((progress.videoWatchedSeconds || 0) < program.videoMinWatchSeconds) return; // watch requirement not met
    }
    progress.status = 'COMPLETED';
    progress.completedAt = new Date();
    const durationMin = progress.startedAt
      ? Math.round((Date.now() - new Date(progress.startedAt).getTime()) / 60000)
      : undefined;

    if (program?.enableCertificate) {
      const count = await this.certificates.countDocuments();
      const certId = `CERT-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;
      await this.certificates.create({
        certificateId: certId,
        employeeId: progress.employeeId,
        trainingId: progress.trainingId,
        trainingVersionId: progress.trainingVersionId,
        trainingTitle: program.title,
        completedAt: progress.completedAt,
      });
      progress.certificateId = certId;
    }
    await progress.save();
    await this.queue.emit('training.completed', `${progress.assignmentId}:${Date.now()}`, [
      {
        kind: 'inApp',
        userId: user.userId,
        title: '🎉 Training complete. Another skill unlocked!',
        message: `${program?.title} — ${durationMin ? `${durationMin} min` : 'completed'}`,
        category: 'HR_UPDATES',
        actionUrl: '/my-learning',
        relatedEntityType: 'training',
        relatedEntityId: progress.trainingId,
      },
    ]);
    await this.audit.log({
      actorId: user.userId, action: 'TRAINING.COMPLETED', entity: 'training_progress',
      entityId: String(progress._id),
      after: { trainingId: progress.trainingId, version: progress.trainingVersionId, durationMin, score: progress.assessmentScore },
    });
    return progress;
  }

  /** Resume — returns highest unlocked + welcome-back info */
  async resume(user: AuthUser, assignmentId: string) {
    const progress = await this.progress.findOne({ assignmentId });
    if (!progress || progress.employeeId !== user.employeeId) throw new NotFoundException();
    return {
      highestCompletedSlide: progress.highestCompletedSlide,
      resumeFromSlide: Math.min(progress.highestCompletedSlide + 1, progress.totalSlides || 1),
      completionPercentage: progress.completionPercentage,
      totalSlides: progress.totalSlides,
      status: progress.status,
    };
  }

  // ---------- analytics ----------
  async analytics(user: AuthUser, trainingId?: string) {
    const match: any = {};
    if (trainingId) match.trainingId = trainingId;
    // PM scope
    if (user.roles.includes('MANAGER') && !isHRorDir(user)) {
      const team = await this.employees.subtree(user.employeeId || 'none');
      match.employeeId = { $in: [user.employeeId, ...team] };
    }
    const [byStatus, byTraining, byDept] = await Promise.all([
      this.progress.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      this.progress.aggregate([
        { $match: match },
        { $group: { _id: '$trainingId', assigned: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } }, avgProgress: { $avg: '$completionPercentage' } } },
      ]),
      this.employees.list({ status: { $ne: 'EXITED' } }, 'departmentId'),
    ]);
    const deptMap = new Map(byDept.map((e: any) => [String(e._id), e.departmentId]));
    const trainingIds = byTraining.map((t: any) => t._id);
    const programs = trainingIds.length ? await this.programs.find({ _id: { $in: trainingIds } }).lean() : [];
    const progressRows = await this.progress.find(match).lean();

    const deptCompletion = new Map<string, { total: number; completed: number }>();
    for (const p of progressRows as any[]) {
      const dept = deptMap.get(p.employeeId) || 'unknown';
      const cur = deptCompletion.get(dept) || { total: 0, completed: 0 };
      cur.total++;
      if (p.status === 'COMPLETED') cur.completed++;
      deptCompletion.set(dept, cur);
    }
    const departments = await this.employees['deptModel'] ? [] : []; // not used; use departments via injection below
    return {
      byStatus,
      byTraining: byTraining.map((t: any) => ({
        trainingId: t._id,
        title: programs.find((p: any) => String(p._id) === String(t._id))?.title,
        assigned: t.assigned,
        completed: t.completed,
        completionRate: t.assigned ? Math.round((t.completed / t.assigned) * 100) : 0,
        avgProgress: Math.round(t.avgProgress || 0),
      })),
      byDepartment: [...deptCompletion.entries()].map(([dept, v]) => ({
        departmentId: dept, total: v.total, completed: v.completed,
        completionRate: Math.round((v.completed / v.total) * 100),
      })),
      kpis: {
        totalTrainings: programs.length,
        totalAssigned: progressRows.length,
        completed: progressRows.filter((p: any) => p.status === 'COMPLETED').length,
        inProgress: progressRows.filter((p: any) => p.status === 'IN_PROGRESS').length,
        notStarted: progressRows.filter((p: any) => p.status === 'NOT_STARTED').length,
        completionRate: progressRows.length
          ? Math.round((progressRows.filter((p: any) => p.status === 'COMPLETED').length / progressRows.length) * 100)
          : 0,
      },
    };
  }

  async learners(user: AuthUser, trainingId?: string, status?: string) {
    const match: any = {};
    if (trainingId) match.trainingId = trainingId;
    if (status) match.status = status;
    if (user.roles.includes('MANAGER') && !isHRorDir(user)) {
      const team = await this.employees.subtree(user.employeeId || 'none');
      match.employeeId = { $in: [user.employeeId, ...team] };
    }
    const rows = await this.progress.find(match).lean();
    const emps = await this.employees.findByIds([...new Set(rows.map((r: any) => String(r.employeeId)))]);
    const assignmentIds = rows.map((r: any) => String(r.assignmentId));
    const assigns = assignmentIds.length ? await this.assignments.find({ _id: { $in: assignmentIds } }).lean() : [];
    return rows.map((r: any) => {
      const e: any = emps.find((x: any) => String(x._id) === String(r.employeeId));
      const a = assigns.find((x: any) => String(x._id) === String(r.assignmentId));
      return {
        ...r, id: String(r._id),
        employeeName: e?.fullName, designation: e?.designation, departmentId: e?.departmentId,
        dueDate: a?.dueDate,
        overdue: a?.dueDate && new Date(a.dueDate) < new Date() && r.status !== 'COMPLETED',
      };
    });
  }
}

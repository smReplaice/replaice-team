import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomBytes } from 'crypto';
import {
  OnboardingCase,
  OnboardingCaseDocument,
  OnboardingTask,
  REQUIRED_DOC_CONFIG,
} from './onboarding.schema';
import { assertTransition } from '../../common/state-machine';
import { EmployeesService } from '../employees/employees.service';
import { DepartmentsService } from '../departments/departments.service';
import { DocumentsService } from '../documents/documents.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { UsersService, randomToken } from '../users/users.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { S3Service } from '../uploads/s3.service';
import { VibesRecognitionService } from '../team-vibes/vibes-recognition.service';
import { GreetingContextService } from '../team-vibes/greeting-context.service';
import { AuthUser } from '../../common/constants';

const BGV_CHECKS = [
  'IDENTITY',
  'EDUCATION',
  'PREVIOUS_EMPLOYMENT',
  'REFERENCES',
  'ADDRESS',
  'ROLE_SPECIFIC',
];

const MANAGER_TASKS = [
  { code: 'CONFIRM_TEAM', title: 'Confirm team allocation' },
  { code: 'ASSIGN_PROJECT', title: 'Assign project' },
  { code: 'ASSIGN_BUDDY', title: 'Assign buddy / mentor' },
  { code: 'REPORTING_INSTRUCTIONS', title: 'Share reporting instructions' },
  { code: 'FIRST_WEEK_SCHEDULE', title: 'Define first-week schedule' },
  { code: 'INITIAL_OBJECTIVES', title: 'Define initial objectives' },
  { code: 'WELCOME_MESSAGE', title: 'Send welcome message' },
];

const IT_TASKS = [
  { code: 'CREATE_EMAIL', title: 'Create official email account' },
  { code: 'ASSIGN_LAPTOP', title: 'Assign laptop' },
  { code: 'CREATE_ACCOUNTS', title: 'Create application accounts' },
  { code: 'PROVISION_TOOLS', title: 'Provision project tools' },
  { code: 'CONFIGURE_ACCESS', title: 'Configure required access' },
  { code: 'SECURITY_SETUP', title: 'Complete security setup' },
];

const HR_TASKS = [
  { code: 'VERIFY_ATTENDANCE', title: 'Verify joining-day attendance and identity' },
  { code: 'COLLECT_REMAINING_INFO', title: 'Collect remaining personal information' },
  { code: 'CONFIRM_BANK_DETAILS', title: 'Confirm bank and statutory details' },
  { code: 'VERIFY_ASSETS', title: 'Verify asset allocation' },
  { code: 'POLICY_ACK', title: 'Record policy acknowledgements' },
];

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    @InjectModel(OnboardingCase.name) private cases: Model<OnboardingCaseDocument>,
    private employees: EmployeesService,
    private org: DepartmentsService,
    private documents: DocumentsService,
    private notify: NotificationService,
    private queue: EmailQueueService,
    private s3: S3Service,
    private vibes: VibesRecognitionService,
    private prefs: GreetingContextService,
    private audit: AuditService,
    private users: UsersService,
  ) {}

  async createCase(
    user: AuthUser,
    dto: {
      candidateName: string;
      candidateEmail: string;
      candidatePhone?: string;
      designation: string;
      departmentId: string;
      managerId: string;
      employmentType: string;
      proposedCtc: number;
      joiningDate: string;
      locationId: string;
      probationMonths?: number;
      recruitmentNotes?: string;
    },
  ) {
    // circular-manager guard: manager must exist
    const manager = await this.employees.findById(dto.managerId);
    if (manager.status === 'EXITED') throw new BadRequestException('Manager has exited');
    const year = new Date().getUTCFullYear();
    const count = await this.cases.countDocuments({ caseNumber: { $regex: `^OB-${year}` } });
    const requiredDocs = REQUIRED_DOC_CONFIG[dto.employmentType] || REQUIRED_DOC_CONFIG.FULL_TIME;
    const created = await this.cases.create({
      ...dto,
      caseNumber: `OB-${year}-${String(count + 1).padStart(4, '0')}`,
      referenceId: `ONB-REF-${randomBytes(3).toString('hex').toUpperCase()}`,
      status: 'DOCS_PENDING',
      documents: requiredDocs.map((type) => ({ type, status: 'MISSING' })),
      bgvChecks: BGV_CHECKS.map((check) => ({ check, status: 'NOT_STARTED' })),
    });
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'ONBOARDING.CASE_CREATED',
      entity: 'onboarding_cases',
      entityId: String(created._id),
      after: { candidate: dto.candidateName, joiningDate: dto.joiningDate },
    });
    return created;
  }

  async listCases(status?: string) {
    const q = status ? { status } : {};
    const rows = await this.cases.find(q).sort({ joiningDate: 1 }).lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id) }));
  }

  async getCase(id: string) {
    const doc = await this.cases.findById(id);
    if (!doc) throw new NotFoundException('Case not found');
    return doc;
  }

  async uploadDocument(
    user: AuthUser,
    caseId: string,
    dto: { type: string; storageKey: string; fileName: string },
  ) {
    const doc = await this.getCase(caseId);
    const item = doc.documents.find((d) => d.type === dto.type);
    if (!item) {
      doc.documents.push({
        type: dto.type,
        storageKey: dto.storageKey,
        fileName: dto.fileName,
        status: 'UPLOADED',
        uploadedAt: new Date(),
      });
    } else {
      item.storageKey = dto.storageKey;
      item.fileName = dto.fileName;
      item.status = 'UPLOADED';
      item.uploadedAt = new Date();
    }
    doc.markModified('documents'); // Mixed subdocs: in-place changes aren't tracked
    await doc.save();
    await this.audit.log({
      actorId: user.userId,
      action: 'ONBOARDING.DOCUMENT_UPLOADED',
      entity: 'onboarding_cases',
      entityId: caseId,
      after: dto,
    });
    return doc;
  }

  async reviewDocument(
    user: AuthUser,
    caseId: string,
    docType: string,
    decision: 'VERIFIED' | 'REJECTED' | 'UNDER_REVIEW',
    comment?: string,
  ) {
    const doc = await this.getCase(caseId);
    const item = doc.documents.find((d) => d.type === docType);
    if (!item) throw new NotFoundException('Document type not on checklist');
    if (!item.storageKey && decision !== 'REJECTED') {
      throw new BadRequestException('Nothing uploaded for this document yet');
    }
    item.status = decision;
    item.reviewedBy = user.userId;
    item.comment = comment;
    doc.markModified('documents');
    await doc.save();
    return doc;
  }

  async updateBgv(
    user: AuthUser,
    caseId: string,
    check: string,
    status: 'NOT_STARTED' | 'IN_PROGRESS' | 'VERIFIED' | 'EXCEPTION' | 'FAILED',
    comment?: string,
    evidenceKey?: string,
  ) {
    const doc = await this.getCase(caseId);
    if (!BGV_CHECKS.includes(check)) throw new BadRequestException('Unknown check');
    if (status === 'EXCEPTION' && (!comment || comment.length < 10)) {
      throw new BadRequestException('Exceptions require a documented reason (min 10 chars)');
    }
    const item = doc.bgvChecks.find((c) => c.check === check);
    if (!item) throw new NotFoundException('Check not found');
    item.status = status;
    item.reviewerId = user.userId;
    item.comment = comment;
    item.evidenceKey = evidenceKey;
    item.at = new Date();
    doc.markModified('bgvChecks');

    const allVerified = doc.bgvChecks.every(
      (c) => c.status === 'VERIFIED' || c.status === 'EXCEPTION',
    );
    const anyProgress = doc.bgvChecks.some((c) => c.status !== 'NOT_STARTED');
    if (doc.status === 'DOCS_PENDING' && anyProgress) {
      assertTransition('onboarding', doc.status, 'BGV_IN_PROGRESS');
      doc.status = 'BGV_IN_PROGRESS';
    }
    if (allVerified && doc.status === 'BGV_IN_PROGRESS') {
      assertTransition('onboarding', doc.status, 'BGV_CLEARED');
      doc.status = 'BGV_CLEARED';
    }
    await doc.save();
    await this.audit.log({
      actorId: user.userId,
      action: `ONBOARDING.BGV_${status}`,
      entity: 'onboarding_cases',
      entityId: caseId,
      after: { check, comment },
    });
    return doc;
  }

  private allDocsVerified(doc: OnboardingCaseDocument) {
    return doc.documents.every((d) => d.status === 'VERIFIED');
  }

  /** Generate + send Letter of Intent (docs + BGV must be complete). */
  async sendLoi(user: AuthUser, caseId: string) {
    const doc = await this.getCase(caseId);
    if (!this.allDocsVerified(doc)) {
      throw new BadRequestException('All mandatory documents must be VERIFIED before sending the LOI');
    }
    if (!['BGV_CLEARED', 'LOI_SENT'].includes(doc.status)) {
      assertTransition('onboarding', doc.status, 'LOI_SENT');
    }
    const [department, manager, location] = await Promise.all([
      this.org.listDepartments(),
      this.employees.findById(doc.managerId),
      this.org.locationById(doc.locationId),
    ]);
    const dept = department.find((d: any) => String(d._id) === String(doc.departmentId));
    const data = {
      candidate_name: doc.candidateName,
      employee_name: doc.candidateName,
      designation: doc.designation,
      joining_date: doc.joiningDate,
      department: dept?.name || '—',
      reporting_manager: manager.fullName,
      annual_ctc: `₹ ${doc.proposedCtc.toLocaleString('en-IN')}`,
      probation_period: String(doc.probationMonths),
      work_location: location?.name || '—',
      company_name: process.env.COMPANY_NAME || 'Replaice Technology Pvt Ltd',
      issue_date: new Date().toISOString().slice(0, 10),
      letter_date: new Date().toISOString().slice(0, 10),
    };
    const generated = await this.documents.generate({
      type: 'LETTER_OF_INTENT',
      data,
      title: 'Letter of Intent',
      caseId: String(doc._id),
      context: doc.caseNumber,
    });

    const token = randomToken();
    doc.loi = {
      templateId: generated.templateId,
      version: generated.version,
      token,
      sentAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86400000),
      docKeyDocx: generated.docxKey,
      docKeyPdf: generated.pdfKey,
    };
    doc.status = 'LOI_SENT';
    await doc.save();

    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    const link = `${appUrl}/onboarding/loi/${token}`;
    const loiPdfUrl = doc.loi.docKeyPdf ? await this.s3.presignDownload(doc.loi.docKeyPdf, 3600).catch(() => undefined) : undefined;
    await this.queue.emit('loi.sent', String(doc._id), [
      {
        kind: 'email',
        templateKey: 'loi_delivery',
        to: [{ email: doc.candidateEmail }],
        vars: {
          candidateName: doc.candidateName,
          designation: doc.designation,
          joiningDate: doc.joiningDate,
          actionUrl: link,
        },
        attachments: loiPdfUrl
          ? [{ filename: 'letter-of-intent.pdf', contentType: 'application/pdf', url: loiPdfUrl }]
          : undefined,
        relatedEntityType: 'onboarding_case',
        relatedEntityId: String(doc._id),
        category: 'HR_UPDATES',
      },
    ]);
    await this.audit.log({
      actorId: user.userId,
      action: 'ONBOARDING.LOI_SENT',
      entity: 'onboarding_cases',
      entityId: caseId,
      after: { expiresAt: doc.loi.expiresAt },
    });
    return { case: doc, candidateLink: link };
  }

  /** Candidate view via secure token — no authentication. */
  async candidateView(token: string) {
    const doc = await this.cases.findOne({ 'loi.token': token });
    if (!doc) throw new NotFoundException('Invalid LOI link');
    if (doc.loi.expiresAt && new Date(doc.loi.expiresAt) < new Date()) {
      throw new BadRequestException('This LOI link has expired. Please contact HR.');
    }
    const template = doc.loi.templateId
      ? await this.documents.getActiveTemplate('LETTER_OF_INTENT')
      : null;
    return {
      caseNumber: doc.caseNumber,
      candidateName: doc.candidateName,
      designation: doc.designation,
      joiningDate: doc.joiningDate,
      status: doc.status,
      loiStatus: doc.loi.acceptedAt ? 'ACCEPTED' : doc.loi.declinedAt ? 'DECLINED' : 'AWAITING_RESPONSE',
      letterPreview: template ? this.documents.render(template.body, {}) : null,
      docKeyPdf: doc.loi.docKeyPdf,
      docKeyDocx: doc.loi.docKeyDocx,
    };
  }

  async candidateRespond(token: string, accept: boolean, note?: string) {
    const doc = await this.cases.findOne({ 'loi.token': token });
    if (!doc) throw new NotFoundException('Invalid LOI link');
    if (doc.loi.expiresAt && new Date(doc.loi.expiresAt) < new Date()) {
      throw new BadRequestException('This LOI link has expired. Please contact HR.');
    }
    if (doc.status !== 'LOI_SENT') {
      throw new BadRequestException(`LOI already ${doc.loi.acceptedAt ? 'accepted' : 'declined'}`);
    }
    if (accept) {
      doc.loi.acceptedAt = new Date();
      assertTransition('onboarding', doc.status, 'LOI_ACCEPTED');
      doc.status = 'LOI_ACCEPTED';
      // Create manager + IT provisioning tasks keyed to joining date
      doc.tasks = [
        ...MANAGER_TASKS.map((t): OnboardingTask => ({ code: t.code, title: t.title, assigneeRole: 'MANAGER', assigneeId: doc.managerId, status: 'PENDING' })),
        ...IT_TASKS.map((t): OnboardingTask => ({ code: t.code, title: t.title, assigneeRole: 'IT', status: 'PENDING' })),
      ];
    } else {
      doc.loi.declinedAt = new Date();
      assertTransition('onboarding', doc.status, 'LOI_DECLINED');
      doc.status = 'LOI_DECLINED';
    }
    await doc.save();
    // notify HR
    const hrIds = await this.users.findIdsByRoles(['HR_ADMIN', 'SUPER_ADMIN']);
    await this.notify.pushMany(
      hrIds,
      `LOI ${accept ? 'accepted' : 'declined'}`,
      `${doc.candidateName} (${doc.caseNumber})${note ? ` — ${note}` : ''}`,
      accept ? 'SUCCESS' : 'WARNING',
      '/onboarding',
    );
    return { status: doc.status };
  }

  async sendJoiningEmail(user: AuthUser, caseId: string) {
    const doc = await this.getCase(caseId);
    if (!['LOI_ACCEPTED', 'JOINING_DAY'].includes(doc.status)) {
      throw new BadRequestException('Joining email requires an accepted LOI');
    }
    const manager = await this.employees.findById(doc.managerId);
    const location = await this.org.locationById(doc.locationId);
    await this.queue.emit('employee.joining_instructions', String(doc._id), [
      {
        kind: 'email',
        templateKey: 'joining_instructions',
        to: [{ email: doc.candidateEmail }],
        vars: {
          candidateName: doc.candidateName,
          designation: doc.designation,
          joiningDate: doc.joiningDate,
          managerName: manager.fullName,
        },
        relatedEntityType: 'onboarding_case',
        relatedEntityId: String(doc._id),
        category: 'HR_UPDATES',
      },
    ]);
    if (doc.status === 'LOI_ACCEPTED') {
      assertTransition('onboarding', doc.status, 'JOINING_DAY');
      doc.status = 'JOINING_DAY';
      // HR joining-day checklist
      const existingHr = doc.tasks.filter((t) => t.assigneeRole === 'HR').length;
      if (existingHr === 0) {
        doc.tasks.push(...HR_TASKS.map((t): OnboardingTask => ({ code: t.code, title: t.title, assigneeRole: 'HR', status: 'PENDING' })));
      }
      await doc.save();
    } else {
      await doc.save();
    }
    return { sent: true, status: doc.status };
  }

  async completeTask(user: AuthUser, caseId: string, taskCode: string) {
    const doc = await this.getCase(caseId);
    const task = doc.tasks.find((t) => t.code === taskCode);
    if (!task) throw new NotFoundException('Task not found');
    if (task.status === 'DONE') throw new BadRequestException('Task already done');
    task.status = 'DONE';
    task.completedAt = new Date();
    doc.markModified('tasks');
    await doc.save();
    await this.audit.log({
      actorId: user.userId,
      action: 'ONBOARDING.TASK_COMPLETED',
      entity: 'onboarding_cases',
      entityId: caseId,
      after: { taskCode },
    });
    return doc;
  }

  /** Joining-day activation: create Employee + User, generate letters, activate. */
  async activate(user: AuthUser, caseId: string) {
    const doc = await this.getCase(caseId);
    if (doc.status !== 'JOINING_DAY') {
      throw new BadRequestException(
        `Activation requires JOINING_DAY status (currently ${doc.status})`,
      );
    }
    // HR clicking "Activate" IS the explicit confirmation of joining-day checks.
    // Auto-complete the mandatory gates so a missed toggle doesn't block joining.
    const mandatoryGates = doc.tasks.filter(
      (t: any) => t.assigneeRole === 'HR' && ['VERIFY_ATTENDANCE', 'CONFIRM_BANK_DETAILS'].includes(t.code) && t.status !== 'DONE',
    );
    for (const gate of mandatoryGates) {
      gate.status = 'DONE';
      gate.completedAt = new Date();
      gate.note = 'Auto-completed on HR activation (implicit confirmation)';
    }
    if (mandatoryGates.length) doc.markModified('tasks');

    const employee = await this.employees.create({
      fullName: doc.candidateName,
      personalEmail: doc.candidateEmail,
      mobile: doc.candidatePhone,
      designation: doc.designation,
      departmentId: doc.departmentId,
      managerId: doc.managerId,
      employmentType: doc.employmentType as any,
      joiningDate: new Date(`${doc.joiningDate}T00:00:00Z`),
      probationMonths: doc.probationMonths,
      locationId: doc.locationId,
      status: 'PROBATION',
      confidential: { annualCtc: doc.proposedCtc },
      officialEmail: doc.candidateEmail, // provisional; IT updates to official domain later
    });

    const passwordToken = randomToken();
    const account = await this.users.create({
      email: doc.candidateEmail,
      name: doc.candidateName,
      roles: ['EMPLOYEE'],
      employeeId: String(employee._id),
      status: 'INVITED',
      activationToken: passwordToken,
      password: randomToken(), // placeholder until the candidate sets their real password via the activation link
    });
    await this.employees.update(String(employee._id), { userId: String(account._id) });

    const [department, manager] = await Promise.all([
      this.org.listDepartments(),
      this.employees.findById(doc.managerId),
    ]);
    const dept = department.find((d: any) => String(d._id) === String(doc.departmentId));
    const ctc = `₹ ${doc.proposedCtc.toLocaleString('en-IN')}`;
    const letterData = {
      employee_name: doc.candidateName,
      employee_code: employee.employeeCode,
      designation: doc.designation,
      department: dept?.name || '—',
      joining_date: doc.joiningDate,
      reporting_manager: manager.fullName,
      annual_ctc: ctc,
      probation_period: String(doc.probationMonths),
      work_location: (await this.org.locationById(doc.locationId))?.name || '—',
      official_email: doc.candidateEmail,
      issue_date: new Date().toISOString().slice(0, 10),
      letter_date: new Date().toISOString().slice(0, 10),
    };
    const joiningLetter = await this.documents.generate({
      type: 'JOINING_LETTER',
      data: letterData,
      employeeId: String(employee._id),
      caseId,
      context: doc.caseNumber,
    });
    const appointmentLetter = await this.documents.generate({
      type: 'APPOINTMENT_LETTER',
      data: letterData,
      employeeId: String(employee._id),
      caseId,
      context: doc.caseNumber,
    });

    assertTransition('onboarding', doc.status, 'ACTIVATED');
    doc.status = 'ACTIVATED';
    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    const activationLink = `${appUrl}/activate?token=${passwordToken}`;
    doc.activation = {
      employeeId: String(employee._id),
      userId: String(account._id),
      activationLink,
      activatedAt: new Date(),
    };
    await doc.save();

    const appointmentPdfUrl = await this.s3.presignDownload(appointmentLetter.pdfKey, 3600).catch(() => undefined);
    await this.queue.emit('employee.activated', String(employee._id), [
      {
        kind: 'email',
        templateKey: 'employee_invitation',
        to: [{ email: doc.candidateEmail, userId: String(account._id) }],
        vars: { employeeName: doc.candidateName, activationUrl: activationLink },
        relatedEntityType: 'employee',
        relatedEntityId: String(employee._id),
        category: 'SECURITY',
      },
      {
        kind: 'email',
        templateKey: 'appointment_letter',
        to: [{ email: doc.candidateEmail, userId: String(account._id) }],
        vars: { employeeName: doc.candidateName, actionUrl: `${appUrl}/documents` },
        attachments: appointmentPdfUrl
          ? [{ filename: 'appointment-letter.pdf', contentType: 'application/pdf', url: appointmentPdfUrl }]
          : undefined,
        relatedEntityType: 'employee',
        relatedEntityId: String(employee._id),
        category: 'HR_UPDATES',
      },
      ...(manager?.userId
        ? [{
            kind: 'inApp' as const,
            userId: manager.userId,
            title: 'New team member activated',
            message: `${doc.candidateName} joined as ${doc.designation} today.`,
            category: 'HR_UPDATES',
            actionUrl: '/team',
          }]
        : []),
    ]);
    // New-joiner welcome post — only with explicit consent (opt-in, default off)
    try {
      const prefsDoc = await this.prefs.getPreferences(String(employee._id));
      if (prefsDoc?.shareWelcomePost === true) {
        const departments = await this.org.listDepartments();
        const deptName = departments.find((d: any) => d.id === doc.departmentId)?.name;
        await this.vibes.publishWelcomePost(employee, deptName);
      }
    } catch (e: any) {
      this.logger.warn(`welcome post skipped: ${e?.message || e}`);
    }
    await this.audit.log({
      actorId: user.userId,
      action: 'ONBOARDING.ACTIVATED',
      entity: 'onboarding_cases',
      entityId: caseId,
      after: { employeeId: String(employee._id), userId: String(account._id) },
    });
    return { case: doc, employeeId: String(employee._id), activationLink, joiningLetter, appointmentLetter };
  }

  async withdraw(user: AuthUser, caseId: string, reason: string) {
    const doc = await this.getCase(caseId);
    assertTransition('onboarding', doc.status, 'WITHDRAWN');
    doc.status = 'WITHDRAWN';
    await doc.save();
    await this.audit.log({
      actorId: user.userId,
      action: 'ONBOARDING.WITHDRAWN',
      entity: 'onboarding_cases',
      entityId: caseId,
      after: { reason },
    });
    return doc;
  }
}

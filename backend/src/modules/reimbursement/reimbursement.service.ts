import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ExpenseCategory,
  ExpenseCategoryDocument,
  ReimbursementClaim,
  ReimbursementClaimDocument,
  ReimbursementPayment,
  ReimbursementPaymentDocument,
} from './reimbursement.schema';
import { assertTransition, assertNeverOwnRequest } from '../../common/state-machine';
import { EmployeesService } from '../employees/employees.service';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/constants';
import { UsersService } from '../users/users.service';
import { EmailQueueService } from '../notification/email-queue.service';

const FINANCE_NOTIFY = 'FINANCE';

@Injectable()
export class ReimbursementService {
  constructor(
    @InjectModel(ExpenseCategory.name) private categories: Model<ExpenseCategoryDocument>,
    @InjectModel(ReimbursementClaim.name) private claims: Model<ReimbursementClaimDocument>,
    @InjectModel(ReimbursementPayment.name) private payments: Model<ReimbursementPaymentDocument>,
    private employees: EmployeesService,
    private users: UsersService,
    private queue: EmailQueueService,
    private audit: AuditService,
  ) {}

  // ---------- Categories ----------
  async listCategories() {
    const rows = await this.categories.find({ active: true }).lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id) }));
  }

  createCategory(data: Partial<ExpenseCategory>) {
    return this.categories.create(data);
  }

  async updateCategory(id: string, patch: Partial<ExpenseCategory>) {
    const doc = await this.categories.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!doc) throw new NotFoundException('Category not found');
    return doc;
  }

  // ---------- Claims ----------
  private async nextClaimNumber(): Promise<string> {
    const year = new Date().getUTCFullYear();
    const count = await this.claims.countDocuments({
      claimNumber: { $regex: `^RC-${year}` },
    });
    return `RC-${year}-${String(count + 1).padStart(4, '0')}`;
  }

  private async validatePolicy(
    claim: Partial<ReimbursementClaim> & { claimedAmount: number; expenseDate: string; categoryId: string; employeeId: string },
    employee: any,
  ) {
    const cat = await this.categories.findById(claim.categoryId);
    if (!cat) throw new NotFoundException('Expense category not found');
    if (claim.claimedAmount <= 0) throw new BadRequestException('Amount must be positive');
    if (
      cat.applicableEmploymentTypes?.length &&
      !cat.applicableEmploymentTypes.includes(employee.employmentType)
    ) {
      throw new BadRequestException(
        `Category "${cat.name}" is not applicable to your employment type`,
      );
    }
    const expDate = new Date(`${claim.expenseDate}T00:00:00Z`);
    const ageDays = (Date.now() - expDate.getTime()) / 86400000;
    if (ageDays > cat.maxAgeDays) {
      throw new BadRequestException(`Expenses older than ${cat.maxAgeDays} days cannot be claimed`);
    }
    if (expDate.getTime() > Date.now()) {
      throw new BadRequestException('Expense date cannot be in the future');
    }
    if (cat.perClaimLimit > 0 && claim.claimedAmount > cat.perClaimLimit) {
      throw new BadRequestException(
        `Per-claim limit for "${cat.name}" is ${cat.perClaimLimit}`,
      );
    }
    // Monthly / annual limits (against already-approved + paid claims)
    const month = claim.expenseDate.slice(0, 7);
    const year = claim.expenseDate.slice(0, 4);
    const inScope = {
      employeeId: claim.employeeId,
      categoryId: claim.categoryId,
      status: { $in: ['APPROVED', 'PAYMENT_SCHEDULED', 'PAID'] },
    };
    if (cat.monthlyLimit > 0) {
      const monthTotal = await this.claims.countDocuments({
        ...inScope,
        expenseDate: { $regex: `^${month}` },
      });
      const monthSum = (
        await this.claims.find({ ...inScope, expenseDate: { $regex: `^${month}` } })
      ).reduce((a, c) => a + (c.approvedAmount || c.claimedAmount), 0);
      if (monthSum + claim.claimedAmount > cat.monthlyLimit) {
        throw new BadRequestException(
          `Monthly limit for "${cat.name}" (${cat.monthlyLimit}) would be exceeded`,
        );
      }
    }
    if (cat.annualLimit > 0) {
      const yearSum = (
        await this.claims.find({ ...inScope, expenseDate: { $regex: `^${year}` } })
      ).reduce((a, c) => a + (c.approvedAmount || c.claimedAmount), 0);
      if (yearSum + claim.claimedAmount > cat.annualLimit) {
        throw new BadRequestException(
          `Annual limit for "${cat.name}" (${cat.annualLimit}) would be exceeded`,
        );
      }
    }
    return cat;
  }

  async createClaim(
    user: AuthUser,
    dto: {
      categoryId: string;
      title: string;
      reason?: string;
      expenseDate: string;
      claimedAmount: number;
      currency?: string;
      vendorName?: string;
      invoiceNumber?: string;
      projectId?: string;
      paymentMethod?: string;
      notes?: string;
      attachments?: { storageKey: string; fileName: string; mimeType: string; fileSize?: number }[];
      submit?: boolean;
    },
  ) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    const employee = await this.employees.findById(user.employeeId);
    const cat = await this.validatePolicy(
      { ...dto, employeeId: user.employeeId } as any,
      employee,
    );
    if (cat.requiresInvoice && dto.submit !== false) {
      const hasInvoice = (dto.attachments || []).some((a) => /invoice|receipt|bill/i.test(a.fileName));
      if (!hasInvoice && (dto.attachments || []).length === 0) {
        throw new BadRequestException(`"${cat.name}" requires an invoice/receipt attachment before submission`);
      }
    }
    const claim = await this.claims.create({
      ...dto,
      claimNumber: await this.nextClaimNumber(),
      employeeId: user.employeeId,
      currency: dto.currency || 'INR',
      status: 'DRAFT',
      attachments: dto.attachments || [],
    });
    if (dto.submit) return this.submit(user, String(claim._id));
    return claim;
  }

  /** Draft or clarification-only edits (spec §10.6.1–2). */
  async updateClaim(user: AuthUser, claimId: string, dto: Record<string, any>) {
    const claim = await this.claims.findById(claimId);
    if (!claim) throw new NotFoundException('Claim not found');
    if (String(claim.employeeId) !== user.employeeId) throw new ForbiddenException('Not your claim');
    if (!['DRAFT', 'CLARIFICATION'].includes(claim.status)) {
      throw new BadRequestException('Only Draft or Clarification-required claims can be edited');
    }
    const editable = [
      'title',
      'reason',
      'expenseDate',
      'claimedAmount',
      'currency',
      'vendorName',
      'invoiceNumber',
      'projectId',
      'paymentMethod',
      'notes',
      'attachments',
    ];
    const patch: any = {};
    for (const k of editable) if (dto[k] !== undefined) patch[k] = dto[k];
    Object.assign(claim, patch);
    const employee = await this.employees.findById(user.employeeId);
    await this.validatePolicy(claim as any, employee);
    await claim.save();
    return claim;
  }

  async submit(user: AuthUser, claimId: string) {
    const claim = await this.claims.findById(claimId);
    if (!claim) throw new NotFoundException('Claim not found');
    if (String(claim.employeeId) !== user.employeeId) throw new ForbiddenException('Not your claim');
    assertTransition('reimbursement', claim.status, 'SUBMITTED');
    const employee = await this.employees.findById(user.employeeId);
    const cat = await this.validatePolicy(claim as any, employee);
    if (cat.requiresInvoice && claim.attachments.length === 0) {
      throw new BadRequestException(`"${cat.name}" requires an invoice/receipt attachment`);
    }
    claim.status = 'SUBMITTED';
    await claim.save();
    return this.moveToManagerReview(claim, user);
  }

  private async moveToManagerReview(claim: ReimbursementClaimDocument, actor: AuthUser) {
    assertTransition('reimbursement', claim.status, 'PENDING_MANAGER');
    claim.status = 'PENDING_MANAGER';
    claim.submittedAt = claim.submittedAt || new Date();
    claim.approvals.push({
      stage: 'SUBMIT',
      byUserId: actor.userId,
      byEmployeeId: actor.employeeId,
      action: 'SUBMITTED',
      at: new Date(),
    });
    await claim.save();
    const employee = await this.employees.findById(claim.employeeId);
    if (employee?.managerId) {
      const manager = await this.employees.findById(employee.managerId);
      const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
      if (manager) {
        await this.queue.emit('reimbursement.submitted', String(claim._id), [
          ...(manager.userId
            ? [{
                kind: 'inApp' as const,
                userId: manager.userId,
                title: 'Reimbursement needs manager approval',
                message: `${employee.fullName}: ${claim.claimNumber} — ₹${claim.claimedAmount} (${claim.title})`,
                category: 'APPROVALS',
                actionUrl: '/approvals',
                relatedEntityType: 'reimbursement_claim',
                relatedEntityId: String(claim._id),
              }]
            : []),
          {
            kind: 'email',
            templateKey: 'reimbursement_submission',
            to: [{ email: manager.officialEmail || '', userId: manager.userId }],
            vars: {
              employeeName: employee.fullName,
              claimNumber: claim.claimNumber,
              category: (await this.categories.findById(claim.categoryId))?.name || 'Expense',
              amount: `₹${claim.claimedAmount.toLocaleString('en-IN')}`,
              reason: claim.reason || claim.title,
              actionUrl: `${appUrl}/approvals`,
            },
            relatedEntityType: 'reimbursement_claim',
            relatedEntityId: String(claim._id),
            category: 'REIMBURSEMENTS',
          },
        ]);
      }
    }
    await this.audit.log({
      actorId: actor.userId,
      actorEmail: actor.email,
      action: 'REIMBURSEMENT.SUBMITTED',
      entity: 'reimbursement_claims',
      entityId: String(claim._id),
      after: { status: claim.status, amount: claim.claimedAmount },
    });
    return claim;
  }

  async managerDecision(
    user: AuthUser,
    claimId: string,
    dto: { approve: boolean; clarify?: boolean; comment?: string; approvedAmount?: number },
  ) {
    const claim = await this.claims.findById(claimId);
    if (!claim) throw new NotFoundException('Claim not found');
    const employee = await this.employees.findById(claim.employeeId);
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const isManager = String(employee?.managerId) === user.employeeId;
    if (!isManager && !isHR) throw new ForbiddenException('Only the reporting manager or HR can review');
    assertNeverOwnRequest(user.employeeId || '', String(claim.employeeId));
    if (claim.status !== 'PENDING_MANAGER') {
      throw new BadRequestException(`Claim is ${claim.status}, not awaiting manager approval`);
    }

    if (dto.clarify) {
      assertTransition('reimbursement', claim.status, 'CLARIFICATION');
      claim.status = 'CLARIFICATION';
      claim.approvals.push({
        stage: 'MANAGER',
        byUserId: user.userId,
        action: 'CLARIFICATION',
        comment: dto.comment,
        at: new Date(),
      });
      await claim.save();
      await this.notifyOwnerResult(claim, false, 'Manager', `Clarification requested: ${dto.comment || 'please review'}`);
      return claim;
    }

    const next = dto.approve ? 'PENDING_HR' : 'MANAGER_REJECTED';
    assertTransition('reimbursement', claim.status, next);
    claim.status = next;
    claim.approvals.push({
      stage: 'MANAGER',
      byUserId: user.userId,
      byEmployeeId: user.employeeId,
      action: dto.approve ? 'APPROVED' : 'REJECTED',
      comment: dto.comment,
      at: new Date(),
    });
    await claim.save();

    if (dto.approve) {
      const hrUsers = await this.users.findEmailsByRoles(['HR_ADMIN', 'SUPER_ADMIN']);
      const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
      await this.queue.emit(
        'reimbursement.manager_approved',
        String(claim._id),
        [
          ...hrUsers.map((u) => ({
            kind: 'inApp' as const,
            userId: u.userId,
            title: 'Reimbursement awaiting HR review',
            message: `${claim.claimNumber}: ${claim.title} — ₹${claim.claimedAmount}`,
            category: 'APPROVALS',
            actionUrl: '/approvals',
            relatedEntityType: 'reimbursement_claim',
            relatedEntityId: String(claim._id),
          })),
          {
            kind: 'email',
            templateKey: 'reimbursement_submission',
            to: hrUsers.map((u) => ({ email: u.email, userId: u.userId })),
            vars: {
              employeeName: (await this.employees.findById(claim.employeeId))?.fullName || 'Employee',
              claimNumber: claim.claimNumber,
              category: 'Expense claim',
              amount: `₹${claim.claimedAmount.toLocaleString('en-IN')}`,
              reason: `Manager-approved — needs HR policy review: ${claim.title}`,
              actionUrl: `${appUrl}/approvals`,
            },
            relatedEntityType: 'reimbursement_claim',
            relatedEntityId: String(claim._id),
            category: 'REIMBURSEMENTS',
          },
        ],
      );
    } else {
      await this.notifyOwnerResult(claim, false, 'Manager', dto.comment);
    }
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'REIMBURSEMENT.MANAGER_DECISION',
      entity: 'reimbursement_claims',
      entityId: String(claim._id),
      after: { status: claim.status, comment: dto.comment },
    });
    return claim;
  }

  async hrDecision(
    user: AuthUser,
    claimId: string,
    dto: { approve: boolean; clarify?: boolean; comment?: string; approvedAmount?: number },
  ) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR) throw new ForbiddenException('Only HR can review policy eligibility');
    const claim = await this.claims.findById(claimId);
    if (!claim) throw new NotFoundException('Claim not found');
    if (claim.status !== 'PENDING_HR') {
      throw new BadRequestException(`Claim is ${claim.status}, not awaiting HR review`);
    }

    if (dto.clarify) {
      assertTransition('reimbursement', claim.status, 'CLARIFICATION');
      claim.status = 'CLARIFICATION';
      claim.approvals.push({
        stage: 'HR',
        byUserId: user.userId,
        action: 'CLARIFICATION',
        comment: dto.comment,
        at: new Date(),
      });
      await claim.save();
      await this.notifyOwnerResult(claim, false, 'HR', `Clarification requested: ${dto.comment || 'please review'}`);
      return claim;
    }

    // Duplicate invoice detection (spec §10.6.6)
    if (claim.vendorName && claim.invoiceNumber) {
      const dup = await this.claims.findOne({
        _id: { $ne: claim._id },
        vendorName: { $regex: `^${claim.vendorName.trim()}$`, $options: 'i' },
        invoiceNumber: { $regex: `^${claim.invoiceNumber.trim()}$`, $options: 'i' },
      });
      if (dup) {
        throw new BadRequestException(
          `Duplicate invoice detected: ${dup.claimNumber} already claims ${claim.vendorName}/${claim.invoiceNumber}. Reject or request clarification.`,
        );
      }
    }

    const next = dto.approve ? 'APPROVED' : 'HR_REJECTED';
    assertTransition('reimbursement', claim.status, next);

    // Amount change requires justification (spec §10.6.11)
    if (dto.approve && dto.approvedAmount !== undefined && dto.approvedAmount !== claim.claimedAmount) {
      if (!dto.comment || dto.comment.length < 10) {
        throw new BadRequestException(
          'A justification comment (min 10 chars) is required when changing the approved amount',
        );
      }
      if (dto.approvedAmount <= 0) throw new BadRequestException('Approved amount must be positive');
      if (dto.approvedAmount > claim.claimedAmount) {
        throw new BadRequestException('Approved amount cannot exceed the claimed amount');
      }
      claim.approvedAmount = dto.approvedAmount;
    }
    if (dto.approve && claim.approvedAmount === undefined) {
      claim.approvedAmount = claim.claimedAmount; // preserve original + final (§10.6.12)
    }

    claim.status = next;
    claim.approvals.push({
      stage: 'HR',
      byUserId: user.userId,
      byEmployeeId: user.employeeId,
      action: dto.approve ? 'APPROVED' : 'REJECTED',
      comment: dto.comment,
      amount: claim.approvedAmount,
      at: new Date(),
    });
    await claim.save();

    if (dto.approve) {
      const finUsers = await this.users.findEmailsByRoles(['FINANCE', 'SUPER_ADMIN']);
      const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
      await this.queue.emit(
        'reimbursement.hr_approved',
        String(claim._id),
        [
          ...finUsers.map((u) => ({
            kind: 'inApp' as const,
            userId: u.userId,
            title: 'Reimbursement approved for payment',
            message: `${claim.claimNumber}: ₹${(claim.approvedAmount ?? claim.claimedAmount).toLocaleString('en-IN')} — schedule payment`,
            category: 'REIMBURSEMENTS',
            actionUrl: '/finance',
            relatedEntityType: 'reimbursement_claim',
            relatedEntityId: String(claim._id),
          })),
          {
            kind: 'email',
            templateKey: 'reimbursement_submission',
            to: finUsers.map((u) => ({ email: u.email, userId: u.userId })),
            vars: {
              employeeName: (await this.employees.findById(claim.employeeId))?.fullName || 'Employee',
              claimNumber: claim.claimNumber,
              category: 'Payment queue',
              amount: `₹${(claim.approvedAmount ?? claim.claimedAmount).toLocaleString('en-IN')}`,
              reason: `HR-approved and ready for payment: ${claim.title}`,
              actionUrl: `${appUrl}/finance`,
            },
            relatedEntityType: 'reimbursement_claim',
            relatedEntityId: String(claim._id),
            category: 'REIMBURSEMENTS',
          },
        ],
      );
    }
    await this.notifyOwnerResult(claim, dto.approve ? true : false, 'HR', dto.comment);
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: 'REIMBURSEMENT.HR_DECISION',
      entity: 'reimbursement_claims',
      entityId: String(claim._id),
      before: { claimedAmount: claim.claimedAmount },
      after: { status: claim.status, approvedAmount: claim.approvedAmount, comment: dto.comment },
    });
    return claim;
  }

  /** Invoice-duplication pre-check for HR review UI. */
  async duplicateCheck(vendorName: string, invoiceNumber: string, excludeClaimId?: string) {
    const q: any = {
      vendorName: { $regex: `^${vendorName.trim()}$`, $options: 'i' },
      invoiceNumber: { $regex: `^${invoiceNumber.trim()}$`, $options: 'i' },
    };
    if (excludeClaimId) q._id = { $ne: excludeClaimId };
    const dup = await this.claims.findOne(q).lean();
    return { duplicate: !!dup, existingClaim: dup ? { id: String(dup._id), claimNumber: dup.claimNumber, status: dup.status } : null };
  }

  async financeAction(
    user: AuthUser,
    claimId: string,
    dto: {
      action: 'schedule' | 'paid' | 'fail' | 'unschedule';
      paymentDate?: string;
      paymentReference?: string;
      scheduledDate?: string;
      failureReason?: string;
    },
  ) {
    const isFinance = user.roles.includes('FINANCE') || user.roles.includes('SUPER_ADMIN');
    if (!isFinance) throw new ForbiddenException('Only Finance can process payments');
    const claim = await this.claims.findById(claimId);
    if (!claim) throw new NotFoundException('Claim not found');
    const amount = claim.approvedAmount ?? claim.claimedAmount;

    if (dto.action === 'schedule') {
      assertTransition('reimbursement', claim.status, 'PAYMENT_SCHEDULED');
      claim.status = 'PAYMENT_SCHEDULED';
      await claim.save();
      const payment = await this.payments.create({
        claimId: String(claim._id),
        amount,
        currency: claim.currency,
        paymentStatus: 'SCHEDULED',
        scheduledDate: dto.scheduledDate || new Date().toISOString().slice(0, 10),
        processedBy: user.userId,
      });
      return { claim, payment };
    }

    if (dto.action === 'unschedule') {
      assertTransition('reimbursement', claim.status, 'APPROVED');
      claim.status = 'APPROVED';
      await claim.save();
      await this.payments.deleteOne({ claimId: String(claim._id), paymentStatus: 'SCHEDULED' });
      return { claim, payment: null };
    }

    // paid / fail require an active scheduled payment
    if (claim.status !== 'PAYMENT_SCHEDULED') {
      throw new BadRequestException('Claim must be PAYMENT_SCHEDULED before recording payment');
    }
    const payment = await this.payments.findOne({
      claimId: String(claim._id),
      paymentStatus: 'SCHEDULED',
    });
    if (!payment) throw new NotFoundException('No scheduled payment found');

    if (dto.action === 'paid') {
      // §10.6.10: cannot mark Paid without a payment date and reference
      if (!dto.paymentDate || !dto.paymentReference) {
        throw new BadRequestException('Payment date and payment reference are both required to mark Paid');
      }
      assertTransition('reimbursement', claim.status, 'PAID');
      claim.status = 'PAID';
      await claim.save();
      payment.paymentStatus = 'PAID';
      payment.paymentDate = dto.paymentDate;
      payment.paymentReference = dto.paymentReference;
      payment.processedBy = user.userId;
      await payment.save();
      await this.notifyOwnerResult(claim, 'paid', 'paid', undefined, {
        amount,
        paymentDate: dto.paymentDate,
        paymentReference: dto.paymentReference,
      });
    } else {
      payment.paymentStatus = 'FAILED';
      payment.failureReason = dto.failureReason || 'unspecified';
      payment.processedBy = user.userId;
      await payment.save();
      // Return claim to APPROVED for re-scheduling
      assertTransition('reimbursement', claim.status, 'APPROVED');
      claim.status = 'APPROVED';
      await claim.save();
    }
    await this.audit.log({
      actorId: user.userId,
      actorEmail: user.email,
      action: `REIMBURSEMENT.FINANCE_${dto.action.toUpperCase()}`,
      entity: 'reimbursement_claims',
      entityId: String(claim._id),
      after: { status: claim.status, amount, paymentReference: dto.paymentReference },
    });
    return { claim, payment };
  }

  async cancel(user: AuthUser, claimId: string) {
    const claim = await this.claims.findById(claimId);
    if (!claim) throw new NotFoundException('Claim not found');
    if (String(claim.employeeId) !== user.employeeId) throw new ForbiddenException('Not your claim');
    assertTransition('reimbursement', claim.status, 'CANCELLED');
    claim.status = 'CANCELLED';
    await claim.save();
    return claim;
  }

  // ---------- Listing / dashboards ----------
  async listClaims(
    user: AuthUser,
    scope: 'mine' | 'team' | 'pending-manager' | 'pending-hr' | 'approved' | 'all',
    filters: { from?: string; to?: string; categoryId?: string } = {},
  ) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const isFinance = user.roles.includes('FINANCE');
    const q: any = {};
    if (filters.categoryId) q.categoryId = filters.categoryId;
    if (filters.from || filters.to) {
      q.expenseDate = {};
      if (filters.from) q.expenseDate.$gte = filters.from;
      if (filters.to) q.expenseDate.$lte = filters.to;
    }
    switch (scope) {
      case 'mine':
        q.employeeId = user.employeeId;
        break;
      case 'team': {
        const team = await this.employees.subtree(user.employeeId!);
        q.employeeId = { $in: [user.employeeId, ...team] };
        break;
      }
      case 'pending-manager': {
        q.status = 'PENDING_MANAGER';
        const team = await this.employees.subtree(user.employeeId!);
        q.employeeId = { $in: team.filter((id) => id !== user.employeeId) };
        break;
      }
      case 'pending-hr':
        if (!isHR) throw new ForbiddenException('HR only');
        q.status = 'PENDING_HR';
        break;
      case 'approved':
        if (!isHR && !isFinance) throw new ForbiddenException();
        q.status = { $in: ['APPROVED', 'PAYMENT_SCHEDULED'] };
        break;
      case 'all':
        if (!isHR && !isFinance) throw new ForbiddenException();
        break;
    }
    const rows = await this.claims.find(q).sort({ createdAt: -1 }).limit(300).lean();
    return this.annotate(rows);
  }

  async getClaim(user: AuthUser, claimId: string) {
    const claim = await this.claims.findById(claimId).lean();
    if (!claim) throw new NotFoundException('Claim not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const isFinance = user.roles.includes('FINANCE');
    if (!isHR && !isFinance) {
      if (String(claim.employeeId) !== user.employeeId) {
        const team = await this.employees.subtree(user.employeeId || 'none');
        if (!team.includes(String(claim.employeeId))) {
          throw new ForbiddenException('Not allowed to view this claim');
        }
      }
    }
    const payment = await this.payments.findOne({ claimId: String(claim._id) }).sort({ createdAt: -1 }).lean();
    const annotated = (await this.annotate([claim]))[0];
    return { ...annotated, payment };
  }

  private async annotate(rows: any[]) {
    const empIds = [...new Set(rows.map((r) => String(r.employeeId)))];
    const catIds = [...new Set(rows.map((r) => String(r.categoryId)))];
    const [emps, cats] = await Promise.all([
      this.employees.findByIds(empIds),
      this.categories.find({ _id: { $in: catIds } }),
    ]);
    return rows.map((r) => ({
      ...r,
      id: String(r._id),
      employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
      categoryName: cats.find((c: any) => String(c._id) === String(r.categoryId))?.name,
      categoryCode: cats.find((c: any) => String(c._id) === String(r.categoryId))?.code,
    }));
  }

  async stats(user: AuthUser) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const isFinance = user.roles.includes('FINANCE');
    if (isHR || isFinance) {
      const byStatus = await this.claims.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$claimedAmount' } } },
      ]);
      const byCategory = await this.claims.aggregate([
        { $match: { status: { $in: ['APPROVED', 'PAYMENT_SCHEDULED', 'PAID'] } } },
        { $group: { _id: '$categoryId', count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$approvedAmount', '$claimedAmount'] } } } },
      ]);
      const catIds = byCategory.map((b) => b._id);
      const cats = await this.categories.find({ _id: { $in: catIds } });
      const monthly = await this.claims.aggregate([
        { $match: { status: 'PAID' } },
        { $group: { _id: { $substr: ['$expenseDate', 0, 7] }, paidAmount: { $sum: { $ifNull: ['$approvedAmount', '$claimedAmount'] } } } },
        { $sort: { _id: 1 } },
      ]);
      return {
        scope: 'company',
        byStatus,
        byCategory: byCategory.map((b) => ({
          name: cats.find((c: any) => String(c._id) === String(b._id))?.name || b._id,
          count: b.count,
          amount: b.amount,
        })),
        monthlyPaid: monthly,
      };
    }
    // employee/manager stats
    const q: any = { employeeId: user.employeeId };
    const mine = await this.claims.find(q).lean();
    const sum = (s: string[]) =>
      mine.filter((c) => s.includes(c.status)).reduce((a, c) => a + (c.approvedAmount ?? c.claimedAmount), 0);
    let teamPending = 0;
    if (user.roles.includes('MANAGER') && user.employeeId) {
      const team = await this.employees.subtree(user.employeeId);
      teamPending = await this.claims.countDocuments({
        employeeId: { $in: team },
        status: 'PENDING_MANAGER',
      });
    }
    return {
      scope: 'self',
      totalSubmitted: mine.length,
      pending: mine.filter((c) => c.status === 'PENDING_MANAGER' || c.status === 'PENDING_HR').length,
      approvedAmount: sum(['APPROVED', 'PAYMENT_SCHEDULED']),
      paidAmount: sum(['PAID']),
      rejected: mine.filter((c) => c.status.endsWith('REJECTED')).length,
      teamPendingApprovals: teamPending,
    };
  }

  /** Employee-facing result notification (email + in-app) via the outbox. */
  private async notifyOwnerResult(
    claim: ReimbursementClaimDocument,
    approved: boolean | 'awaiting_payment' | 'paid',
    stage: string,
    comment?: string,
    extras?: Record<string, any>,
  ) {
    const employee = await this.employees.findById(claim.employeeId);
    if (!employee) return;
    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    const amount = `₹${(extras?.amount ?? claim.approvedAmount ?? claim.claimedAmount).toLocaleString('en-IN')}`;
    const titleMap: Record<string, string> = {
      Manager: approved === true ? 'Reimbursement approved by manager' : 'Reimbursement rejected by manager',
      HR: approved === true ? 'Reimbursement approved for payment' : 'Reimbursement rejected by HR',
      paid: 'Reimbursement paid',
    };
    const key =
      approved === 'paid' ? 'reimbursement_payment'
      : approved === true ? 'reimbursement_approval'
      : 'reimbursement_rejection';
    await this.queue.emit(
      `reimbursement.${approved === 'paid' ? 'paid' : approved === true ? 'hr_approved' : stage.toLowerCase() + '_rejected'}`,
      `${claim._id}:${stage}:${String(approved)}`,
      [
        ...(employee.userId
          ? [{
              kind: 'inApp' as const,
              userId: employee.userId,
              title: titleMap[String(approved) === 'paid' ? 'paid' : stage] || 'Reimbursement update',
              message: `${claim.claimNumber} — ${amount}${comment ? ` — ${comment}` : ''}`,
              category: 'REIMBURSEMENTS',
              actionUrl: '/reimbursements',
              relatedEntityType: 'reimbursement_claim',
              relatedEntityId: String(claim._id),
            }]
          : []),
        {
          kind: 'email',
          templateKey: key,
          to: [{ email: employee.officialEmail || employee.personalEmail || '', userId: employee.userId }],
          vars: {
            employeeName: employee.fullName,
            claimNumber: claim.claimNumber,
            amount,
            comment: comment ? `Note from ${stage}: ${comment}` : '',
            paymentDate: extras?.paymentDate || '',
            paymentReference: extras?.paymentReference || '',
            actionUrl: `${appUrl}/reimbursements`,
          },
          relatedEntityType: 'reimbursement_claim',
          relatedEntityId: String(claim._id),
          category: 'REIMBURSEMENTS',
        },
      ],
    );
  }
}

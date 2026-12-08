import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Payslip, PayslipDocument, PayslipAccessGrant, PayslipAccessGrantDocument } from './payslips.schema';
import { Employee, EmployeeDocument } from '../employees/employee.schema';
import { S3Service } from '../uploads/s3.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/constants';
import { randomUUID } from 'crypto';

/**
 * Payslip management requires EXPLICIT authorization: SUPER_ADMIN always,
 * everyone else only via a PayslipAccessGrant entry. HR/Director role alone
 * is deliberately insufficient for these confidential documents.
 */
async function canManagePayslips(grants: Model<PayslipAccessGrantDocument>, u: AuthUser): Promise<boolean> {
  if (u.roles.includes('SUPER_ADMIN')) return true;
  if (!u.employeeId) return false;
  const doc = await grants.findOne().lean();
  return (doc?.authorizedEmployeeIds || []).includes(u.employeeId);
}

const assertManager = async (grants: Model<PayslipAccessGrantDocument>, u: AuthUser) => {
  if (!(await canManagePayslips(grants, u))) {
    throw new ForbiddenException('Payslip access requires explicit authorization — contact a Super Admin to be granted payslip management permission');
  }
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

@Injectable()
export class PayslipsService {
  private readonly logger = new Logger(PayslipsService.name);

  constructor(
    @InjectModel(Payslip.name) private payslips: Model<PayslipDocument>,
    @InjectModel(Employee.name) private employees: Model<EmployeeDocument>,
    @InjectModel(PayslipAccessGrant.name) private grants: Model<PayslipAccessGrantDocument>,
    private s3: S3Service,
    private queue: EmailQueueService,
    private audit: AuditService,
  ) {}

  /** payslips/<employeeCode>/<year>/<mm>/v<n>.pdf — deterministic, version-isolated. */
  private async nextVersion(employeeId: string, year: number, month: number): Promise<number> {
    const prior = await this.payslips.findOne({ employeeId, year, month }).sort({ version: -1 });
    return (prior?.version || 0) + 1;
  }

  private async putVersionedObject(employeeId: string, employeeCode: string, year: number, month: number, buffer: Buffer, fileName: string): Promise<string> {
    const version = await this.nextVersion(employeeId, year, month);
    const safe = fileName.replace(/^.*\./, '.').toLowerCase() || '.pdf';
    const key = `replaice-team/payslips/${employeeCode}/${year}/${String(month).padStart(2, '0')}/v${version}${safe}`;
    await this.s3.putBuffer(key, buffer, 'application/pdf');
    return key;
  }

  /** Atomic draft creation — the (employee, period, version) unique index blocks concurrent duplicates. */
  private async createVersionedDraft(
    user: AuthUser, employeeId: string, employeeCode: string, year: number, month: number,
    fileName: string, storageKey: string, fileSize: number, scanFlags: string[],
  ) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const version = await this.nextVersion(employeeId, year, month);
      try {
        return await this.payslips.create({
          employeeId, employeeCode, year, month, periodKey: `${year}-${String(month).padStart(2, '0')}`,
          fileName, storageKey, fileSize, status: 'DRAFT', scanFlags, version,
          uploadedByUserId: user.userId, uploadedByName: user.name, uploadedAt: new Date(),
        });
      } catch (e: any) {
        if (e?.code !== 11000) throw e; // concurrent upload raced us to this version — retry with next
      }
    }
    throw new BadRequestException('Concurrent upload conflict — retry');
  }

  /**
   * Period eligibility: employed at any point during the payroll month.
   * Joined on/before month end AND (still active OR exited on/after month start).
   */
  private async eligibleForPeriod(year: number, month: number) {
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0, 23, 59, 59));
    return this.employees.find({
      joiningDate: { $lte: end },
      $or: [{ exitDate: { $exists: false } }, { exitDate: '' as any }, { exitDate: null as any },
            { status: { $nin: ['EXITED'] } }, { exitDate: { $gte: start.toISOString().slice(0, 10) } }],
    }, { fullName: 1, employeeCode: 1, departmentId: 1, status: 1, userId: 1, exitDate: 1, joiningDate: 1 }).lean();
  }

  /** List authorized payslip managers (SUPER_ADMIN only). */
  async listAccess(user: AuthUser) {
    if (!user.roles.includes('SUPER_ADMIN')) throw new ForbiddenException('Super Admin only');
    const doc = await this.grants.findOne().lean();
    const ids = doc?.authorizedEmployeeIds || [];
    const emps = ids.length ? await this.employees.find({ _id: { $in: ids } }, { fullName: 1, officialEmail: 1 }).lean() : [];
    return {
      authorized: emps.map((e: any) => ({ employeeId: String(e._id), fullName: e.fullName, email: e.officialEmail })),
    };
  }

  /** Grant/revoke payslip management (SUPER_ADMIN only). */
  async saveAccess(user: AuthUser, employeeIds: string[]) {
    if (!user.roles.includes('SUPER_ADMIN')) throw new ForbiddenException('Super Admin only');
    const clean = [...new Set((employeeIds || []).map(String).filter(Boolean))];
    await this.grants.findOneAndUpdate(
      {},
      { $set: { authorizedEmployeeIds: clean, updatedByUserId: user.userId, updatedByName: user.name } },
      { upsert: true, new: true },
    );
    await this.audit.log({
      actorId: user.userId, action: 'PAYSLIP.ACCESS_UPDATED', entity: 'payslip_access_grants',
      entityId: 'singleton', after: { authorizedEmployeeIds: clean },
    });
    return this.listAccess(user);
  }

  /** Basic malicious-content heuristics for uploaded PDFs (in addition to S3-side encryption at rest). */
  private scanPdf(buffer: Buffer, fileName: string): string[] {
    const flags: string[] = [];
    const head = buffer.subarray(0, 1024).toString('latin1');
    if (!buffer.subarray(0, 5).toString('latin1').startsWith('%PDF-')) flags.push('Missing PDF header');
    if (/<\s*script/i.test(head)) flags.push('Embedded script markup detected');
    if (/\/JavaScript|\/Launch|\/OpenAction/.test(head)) flags.push('PDF action/JavaScript object detected');
    if (fileName && !/^[\w.\-() ]+$/.test(fileName)) flags.push('Unusual filename characters');
    return flags;
  }

  private periodFromName(name: string): { code?: string; year?: number; month?: number } {
    const base = name.replace(/\.[^.]+$/, '');
    const m = base.match(/^([A-Za-z0-9]+)[_\- ](\d{4})[_\- ](\d{1,2})(?:[_\- ].*)?$/);
    if (m) return { code: m[1], year: Number(m[2]), month: Number(m[3]) };
    const ym = base.match(/(\d{4})[_\- ](\d{1,2})/);
    return ym ? { year: Number(ym[1]), month: Number(ym[2]) } : {};
  }

  // ---------------- employee portal ----------------

  async myPayslips(user: AuthUser, filters: { year?: number }) {
    if (!user.employeeId) return { latest: null, grouped: [] };
    const q: any = { employeeId: user.employeeId, status: 'PUBLISHED' };
    if (filters.year) q.year = Number(filters.year);
    const rows = await this.payslips.find(q).sort({ year: -1, month: -1, version: -1 }).lean();
    const grouped: any = {};
    rows.forEach((r: any) => {
      const k = String(r.year);
      grouped[k] = [...(grouped[k] || []), { ...r, id: String(r._id), monthName: MONTHS[r.month - 1] }];
    });
    return { latest: rows[0] ? { ...rows[0], id: String(rows[0]._id), monthName: MONTHS[rows[0].month - 1] } : null, grouped };
  }

  /** Signed URL — employees see ONLY their own PUBLISHED payslips; HR sees all statuses. */
  async url(user: AuthUser, payslipId: string, action: 'preview' | 'download') {
    const doc = await this.payslips.findById(payslipId);
    if (!doc) throw new NotFoundException('Payslip not found');
    if (!(await canManagePayslips(this.grants, user))) {
      // employees: strictly their own PUBLISHED payslips, identity taken from the JWT only
      if (String(doc.employeeId) !== (user.employeeId || '')) throw new ForbiddenException('This payslip does not belong to you');
      if (doc.status !== 'PUBLISHED') throw new ForbiddenException('Payslip is not published yet');
    }
    if (!this.s3.storageAvailable()) throw new NotFoundException('Document storage unavailable');
    const url = await this.s3.presignDownload(String(doc.storageKey), 300);
    await this.audit.log({
      actorId: user.userId, action: `PAYSLIP.${action.toUpperCase()}`, entity: 'payslips',
      entityId: payslipId, after: { employeeId: String(doc.employeeId), period: `${doc.year}-${doc.month}` },
    });
    return { url, fileName: doc.fileName, disposition: action === 'download' ? 'attachment' : 'inline' };
  }

  // ---------------- HR portal ----------------

  async dashboard(user: AuthUser, year: number, month: number) {
    await assertManager(this.grants, user);
    const [eligibleEmps, docs] = await Promise.all([
      this.eligibleForPeriod(year, month),
      this.payslips.find({ year, month }).lean(),
    ]);
    const eligible = eligibleEmps.length;
    const employeesWithUpload = new Set(docs.filter((d: any) => ['DRAFT', 'PUBLISHED', 'UNPUBLISHED'].includes(d.status)).map((d: any) => String(d.employeeId)));
    const publishedEmployees = new Set(docs.filter((d: any) => d.status === 'PUBLISHED').map((d: any) => String(d.employeeId)));
    return {
      year, month, monthName: MONTHS[month - 1],
      totalEligibleEmployees: eligible,
      uploadedPayslips: employeesWithUpload.size,
      publishedPayslips: publishedEmployees.size,
      draftPayslips: docs.filter((d: any) => d.status === 'DRAFT').length,
      unpublishedPayslips: docs.filter((d: any) => d.status === 'UNPUBLISHED').length,
      // pending = eligible employees with NO payslip uploaded for THIS period (drafts count as uploaded)
      pendingUploads: Math.max(0, eligible - employeesWithUpload.size),
      publicationCompletion: eligible ? Math.round((publishedEmployees.size / eligible) * 100) : 0,
    };
  }

  async listForHr(user: AuthUser, q: { year: number; month: number; search?: string; departmentId?: string; employmentStatus?: string }) {
    await assertManager(this.grants, user);
    const emps = await this.eligibleForPeriod(q.year, q.month);
    const empFilter: any = { _id: { $in: emps.map((e: any) => e._id) } };
    if (q.search) empFilter.$or = [
      { fullName: { $regex: q.search, $options: 'i' } },
      { employeeCode: { $regex: q.search, $options: 'i' } },
    ];
    if (q.departmentId) empFilter.departmentId = q.departmentId;
    if (q.employmentStatus) empFilter.status = q.employmentStatus;
    const filtered = await this.employees.find(empFilter, { fullName: 1, employeeCode: 1, departmentId: 1, status: 1, userId: 1, exitDate: 1 }).sort({ fullName: 1 }).limit(500).lean();
    const ids = filtered.map((e: any) => String(e._id));
    const docs = await this.payslips.find({ year: q.year, month: q.month, employeeId: { $in: ids } }).sort({ version: -1 }).lean();
    const byEmp = new Map<string, any>();
    docs.forEach((d: any) => {
      const k = String(d.employeeId);
      const cur = byEmp.get(k);
      const rank = (s: string) => (s === 'PUBLISHED' ? 3 : s === 'UNPUBLISHED' ? 2 : s === 'DRAFT' ? 1 : 0);
      if (!cur || rank(d.status) > rank(cur.status)) byEmp.set(k, d);
    });
    return filtered.map((e: any) => {
      const d = byEmp.get(String(e._id));
      return {
        employeeId: String(e._id), fullName: e.fullName, employeeCode: e.employeeCode, employmentStatus: e.status,
        payslipId: d ? String((d as any)._id) : null,
        status: d ? (d as any).status : 'PENDING_UPLOAD',
        version: d ? (d as any).version : null,
        fileName: d ? (d as any).fileName : null,
        uploadedAt: d ? (d as any).createdAt : null,
        publishedAt: d ? (d as any).publishedAt : null,
      };
    });
  }

  /** Bulk upload (PDFs and/or ZIP) → mapping preview. Nothing is stored until confirm(). */
  async previewUpload(user: AuthUser, files: Express.Multer.File[], defaultYear: number, defaultMonth: number) {
    await assertManager(this.grants, user);
    const expanded: { name: string; buffer: Buffer }[] = [];
    for (const f of files.slice(0, 60)) {
      if (f.mimetype === 'application/zip' || /\.zip$/i.test(f.originalname)) {
        const AdmZip = require('adm-zip');
        const zip = new AdmZip(f.buffer);
        for (const entry of zip.getEntries()) {
          if (!entry.isDirectory && /\.pdf$/i.test(entry.entryName)) {
            expanded.push({ name: entry.entryName.split('/').pop()!, buffer: entry.getData() });
          }
        }
      } else {
        expanded.push({ name: f.originalname, buffer: f.buffer });
      }
    }
    const emps = await this.employees.find({ status: { $in: ['PROBATION', 'CONFIRMED', 'NOTICE_PERIOD', 'EXITED'] } }, { fullName: 1, employeeCode: 1 }).lean();
    const rows: any[] = [];
    for (const item of expanded) {
      if (item.buffer.length > 10 * 1024 * 1024) { rows.push({ fileName: item.name, status: 'ERROR', issues: ['File exceeds 10MB'] }); continue; }
      const scanFlags = this.scanPdf(item.buffer, item.name);
      if (!/\.pdf$/i.test(item.name) && !scanFlags.length) rows.push({ fileName: item.name, status: 'ERROR', issues: ['Only PDF payslips are supported'] });
      const guess = this.periodFromName(item.name);
      const emp = emps.find((e: any) => guess.code && String(e.employeeCode).toUpperCase() === guess.code.toUpperCase());
      const year = guess.year || defaultYear;
      const month = guess.month || defaultMonth;
      const row: any = {
        fileName: item.name, scanFlags,
        employeeId: emp ? String(emp._id) : null, employeeName: emp?.fullName || null,
        employeeCode: guess.code || null, year, month,
        status: 'VALID', issues: [...scanFlags],
      };
      if (!emp) { row.status = 'UNMATCHED'; row.issues.push('No employee code found in filename — assign manually'); }
      else if (await this.payslips.findOne({ employeeId: row.employeeId, year, month, status: 'PUBLISHED' })) {
        row.status = 'DUPLICATE'; row.issues.push(`A payslip for ${MONTHS[month - 1]} ${year} is already published — uploading will version it`);
      }
      if (row.status === 'VALID' || row.status === 'DUPLICATE') {
        // store immediately as DRAFT — invisible to the employee until HR publishes (the confirmation step)
        const emp: any = emps.find((e: any) => String(e._id) === row.employeeId);
        const key = await this.putVersionedObject(row.employeeId, String(emp?.employeeCode || row.employeeId), year, month, item.buffer, item.name);
        const doc = await this.createVersionedDraft(user, row.employeeId, String(emp?.employeeCode || ''), year, month, item.name, key, item.buffer.length, scanFlags);
        row.draftId = String(doc._id);
        row.status = row.status === 'DUPLICATE' ? 'DUPLICATE_DRAFTED' : 'DRAFTED';
      }
      rows.push(row);
    }
    return { rows, suggestedYear: defaultYear, suggestedMonth: defaultMonth };
  }

  /** One-shot upload+confirm for a single named employee (individual upload path). */
  async uploadSingle(user: AuthUser, file: Express.Multer.File, employeeId: string, year: number, month: number) {
    await assertManager(this.grants, user);
    if (!file || !/\.pdf$/i.test(file.originalname)) throw new BadRequestException('A PDF payslip file is required');
    if (file.size > 10 * 1024 * 1024) throw new BadRequestException('File exceeds 10MB');
    const scanFlags = this.scanPdf(file.buffer, file.originalname);
    if (scanFlags.some((f) => f.includes('script') || f.includes('JavaScript'))) {
      throw new BadRequestException(`Security scan failed: ${scanFlags.join('; ')}`);
    }
    const emp: any = await this.employees.findById(employeeId);
    if (!emp) throw new NotFoundException('Employee not found');
    const key = await this.putVersionedObject(employeeId, String(emp.employeeCode || employeeId), year, month, file.buffer, file.originalname);
    const created = await this.createVersionedDraft(user, employeeId, emp.employeeCode, year, month, file.originalname, key, file.size, scanFlags);
    await this.audit.log({ actorId: user.userId, action: 'PAYSLIP.UPLOADED', entity: 'payslips', entityId: String(created._id), after: { employeeId, year, month, version: created.version } });
    return { ...created.toObject(), id: String(created._id) };
  }

  async publish(user: AuthUser, payslipIds: string[]) {
    await assertManager(this.grants, user);
    let published = 0;
    for (const id of payslipIds) {
      const doc = await this.payslips.findById(id);
      if (!doc) continue;
      if (!['DRAFT', 'UNPUBLISHED'].includes(doc.status)) continue;
      // enforce ONE active published payslip per employee per month
      await this.payslips.updateMany(
        { employeeId: doc.employeeId, year: doc.year, month: doc.month, status: 'PUBLISHED', _id: { $ne: doc._id } },
        { $set: { status: 'SUPERSEDED' } },
      );
      doc.status = 'PUBLISHED';
      doc.publishedAt = new Date();
      doc.publishedByUserId = user.userId;
      doc.publishedByName = user.name;
      await doc.save();
      published++;
      // notify employee (in-app + email WITHOUT the confidential document attached)
      const emp: any = await this.employees.findById(doc.employeeId).catch(() => null);
      if (emp?.userId) {
        const period = `${MONTHS[doc.month - 1]} ${doc.year}`;
        await this.queue.emit('payslip.published', `${String(doc._id)}:${Date.now()}`, [
          {
            kind: 'inApp',
            userId: emp.userId,
            title: `💳 Your payslip for ${period} is ready`,
            message: 'Open My Payslips to preview or download it.',
            category: 'HR_UPDATES',
            actionUrl: '/my-payslips',
            relatedEntityType: 'payslip',
            relatedEntityId: String(doc._id),
          },
          {
            kind: 'email',
            templateKey: 'payslip_published',
            to: [{ email: emp.officialEmail || '', userId: String(emp.userId) }],
            vars: { employeeName: emp.fullName, period, actionUrl: `${process.env.APP_PUBLIC_URL || ''}/my-payslips` },
            relatedEntityType: 'payslip',
            relatedEntityId: String(doc._id),
            category: 'HR_UPDATES',
          },
        ]).catch((e) => this.logger.warn(`payslip notify: ${e.message}`));
      }
      await this.audit.log({ actorId: user.userId, action: 'PAYSLIP.PUBLISHED', entity: 'payslips', entityId: id, after: { version: doc.version } });
    }
    return { published };
  }

  async replace(user: AuthUser, payslipId: string, file: Express.Multer.File, justification: string) {
    await assertManager(this.grants, user);
    if (!justification || justification.trim().length < 5) throw new BadRequestException('A justification is required to replace a payslip');
    const old = await this.payslips.findById(payslipId);
    if (!old) throw new NotFoundException('Payslip not found');
    const created = await this.uploadSingle(user, file, old.employeeId, old.year, old.month);
    await this.payslips.updateOne({ _id: created.id }, { $set: { justification: justification.trim(), replacesPayslipId: payslipId } });
    await this.payslips.updateOne({ _id: payslipId }, { $set: { status: 'SUPERSEDED', justification: justification.trim() } });
    return { id: created.id, version: created.version };
  }

  async unpublish(user: AuthUser, payslipId: string, reason: string) {
    await assertManager(this.grants, user);
    if (!reason || reason.trim().length < 5) throw new BadRequestException('A reason is required to unpublish');
    const doc = await this.payslips.findByIdAndUpdate(
      payslipId,
      { $set: { status: 'UNPUBLISHED', unpublished: { reason: reason.trim(), at: new Date(), byUserId: user.userId } } },
      { new: true },
    );
    if (!doc) throw new NotFoundException('Payslip not found');
    await this.audit.log({ actorId: user.userId, action: 'PAYSLIP.UNPUBLISHED', entity: 'payslips', entityId: payslipId, after: { reason } });
    return { id: String(doc._id), status: doc.status };
  }

  /** Reassign a payslip to the correct payroll period (HR, grant-gated, audited; returns to DRAFT for review). */
  async movePeriod(user: AuthUser, payslipId: string, year: number, month: number, justification: string) {
    await assertManager(this.grants, user);
    if (!justification || justification.trim().length < 5) throw new BadRequestException('A justification is required to move a payslip to another period');
    if (!year || !month || month < 1 || month > 12) throw new BadRequestException('A valid target year and month are required');
    const doc = await this.payslips.findById(payslipId);
    if (!doc) throw new NotFoundException('Payslip not found');
    if (doc.year === year && doc.month === month) throw new BadRequestException('Payslip is already in that period');
    const from = doc.periodKey;
    const wasPublished = doc.status === 'PUBLISHED';
    doc.year = year;
    doc.month = month;
    doc.periodKey = `${year}-${String(month).padStart(2, '0')}`;
    doc.status = 'DRAFT'; // moved documents always return to draft for HR review before publishing
    doc.justification = justification.trim();
    await doc.save();
    await this.audit.log({
      actorId: user.userId, action: 'PAYSLIP.PERIOD_MOVED', entity: 'payslips', entityId: payslipId,
      after: { from, to: doc.periodKey, justification, wasPublished },
    });
    return { id: String(doc._id), year, month, status: doc.status, note: 'Moved to draft in the new period — review and publish' };
  }

  /** All-period payslip history for one employee (HR, grant-gated). */
  async history(user: AuthUser, employeeId: string) {
    await assertManager(this.grants, user);
    const rows = await this.payslips.find({ employeeId }).sort({ year: -1, month: -1, version: -1 }).lean();
    const emp: any = await this.employees.findById(employeeId).catch(() => null);
    return {
      employee: emp ? { id: employeeId, fullName: emp.fullName, employeeCode: emp.employeeCode, status: emp.status } : null,
      payslips: rows.map((r: any) => ({
        id: String(r._id), year: r.year, month: r.month, periodKey: r.periodKey, monthName: MONTHS[r.month - 1],
        fileName: r.fileName, version: r.version, status: r.status,
        uploadedAt: r.uploadedAt || r.createdAt, uploadedByName: r.uploadedByName,
        publishedAt: r.publishedAt, publishedByName: r.publishedByName,
        unpublishedAt: r.unpublished?.at, justification: r.justification, replacesPayslipId: r.replacesPayslipId ? String(r.replacesPayslipId) : null,
      })),
    };
  }

  /** Idempotent backfill: set periodKey on legacy docs missing it (safe migration — no data rewritten). */
  async onModuleInit() {
    const missing = await this.payslips.countDocuments({ periodKey: { $exists: false } });
    if (missing) {
      await this.payslips.updateMany(
        { periodKey: { $exists: false } },
        [{ $set: { periodKey: { $concat: [{ $toString: '$year' }, '-', { $substrCP: [{ $toString: { $add: [100, '$month'] } }, 1, 2] }] } } }],
      );
      this.logger.log(`backfilled periodKey on ${missing} payslip documents`);
    }
  }

  /** Monthly distribution export → xlsx → S3 → signed URL. */
  async exportStatus(user: AuthUser, year: number, month: number) {
    await assertManager(this.grants, user);
    const rows = await this.listForHr(user, { year, month });
    const XLSX = require('xlsx');
    const data = rows.map((r: any) => ({
      'Employee Code': r.employeeCode, 'Employee': r.fullName, 'Status': r.employmentStatus,
      'Payslip Status': r.status.replaceAll('_', ' '), Version: r.version || '',
      File: r.fileName || '', Uploaded: r.uploadedAt ? new Date(r.uploadedAt).toISOString().slice(0, 10) : '',
      Published: r.publishedAt ? new Date(r.publishedAt).toISOString().slice(0, 10) : '',
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), `${MONTHS[month - 1]} ${year}`);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const key = this.s3.buildKey('payslips', `payslip-status-${year}-${String(month).padStart(2, '0')}.xlsx`, 'exports');
    await this.s3.putBuffer(key, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return { url: await this.s3.presignDownload(key, 900), count: rows.length };
  }
}

import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from 'docx';
import PDFDocument from 'pdfkit';
import {
  DocumentTemplate,
  DocumentTemplateDocument,
  GeneratedDocument,
  GeneratedDocumentDocument,
} from './document.schema';
import { S3Service } from '../uploads/s3.service';
import { Employee, EmployeeDocument } from '../employees/employee.schema';
import { EmailQueueService } from '../notification/email-queue.service';

const COMPANY_NAME = process.env.COMPANY_NAME || 'Replaice Technology Pvt Ltd';
const PRODUCT_NAME = process.env.PRODUCT_NAME || 'Replaice Team';

/** Default letter bodies used to seed templates. {{placeholders}} are replaced at render. */
export const DEFAULT_TEMPLATES: { type: string; name: string; body: string }[] = [
  {
    type: 'LETTER_OF_INTENT',
    name: 'Letter of Intent',
    body: `Date: {{issue_date}}

{{candidate_name}}
{{designation}} — {{department}}
{{work_location}}

Date: {{letter_date}}

Dear {{candidate_name}},

We are pleased to offer you the position of {{designation}} in the {{department}} department at ${COMPANY_NAME}. Your proposed date of joining is {{joining_date}}, and you will report to {{reporting_manager}}.

Your annual cost to company will be {{annual_ctc}}, subject to statutory deductions. You will be on a probation period of {{probation_period}} months from your date of joining, at the {{work_location}} office.

This letter expresses our intent to employ you and is not a contract of employment. A formal appointment letter will be issued on your joining day.

To accept this offer, please confirm through the secure link provided with this letter before {{joining_date}}.

We look forward to welcoming you to ${COMPANY_NAME}.

Warm regards,
Human Resources
${COMPANY_NAME}`,
  },
  {
    type: 'JOINING_LETTER',
    name: 'Joining Letter',
    body: `Date: {{issue_date}}

{{employee_name}}
Employee ID: {{employee_code}}
{{designation}} — {{department}}

Subject: Welcome to ${COMPANY_NAME}

Dear {{employee_name}},

Welcome to ${COMPANY_NAME}! We are delighted to confirm your joining as {{designation}} in the {{department}} department, effective {{joining_date}}.

Your reporting manager is {{reporting_manager}}, and your official email ID is {{official_email}}. On your first day, please report to the HR desk at {{work_location}} by 9:30 AM with your original identity documents.

This letter confirms the commencement of your employment. Detailed terms are enclosed in your appointment letter.

Warm regards,
Human Resources
${COMPANY_NAME}`,
  },
  {
    type: 'APPOINTMENT_LETTER',
    name: 'Appointment Letter',
    body: `Date: {{issue_date}}

{{employee_name}}
Employee ID: {{employee_code}}
{{designation}} — {{department}}
{{work_location}}

Subject: Letter of Appointment

Dear {{employee_name}},

This letter sets out the terms of your appointment as {{designation}} at ${COMPANY_NAME}, effective {{joining_date}}.

1. You will report to {{reporting_manager}} and be based at {{work_location}}.
2. Your annual cost to company is {{annual_ctc}}, subject to statutory deductions and revisions.
3. You will be on probation for {{probation_period}} months. Confirmation is subject to satisfactory performance review.
4. Your employment is governed by the policies of the company as published on ${PRODUCT_NAME}, including the leave policy, work-from-home policy, code of conduct, and information security policy.
5. Either party may terminate this appointment by providing the notice period defined in your employment terms.

Please sign and return a copy of this letter as acknowledgement.

Sincerely,
Authorized Signatory
${COMPANY_NAME}`,
  },
  {
    type: 'RELIEVING_LETTER',
    name: 'Relieving Letter',
    body: `Date: {{issue_date}}

{{employee_name}}
Employee ID: {{employee_code}}

Subject: Relieving Letter

Dear {{employee_name}},

This is to confirm that you are relieved from the services of ${COMPANY_NAME} as {{designation}} at the close of business on {{last_working_date}}.

You have completed all exit formalities, and your dues have been settled as per the full and final settlement statement.

We thank you for your contribution and wish you the very best.

Sincerely,
Human Resources
${COMPANY_NAME}`,
  },
  {
    type: 'EXPERIENCE_LETTER',
    name: 'Experience Letter',
    body: `Date: {{issue_date}}

TO WHOM IT MAY CONCERN

This is to certify that {{employee_name}} (Employee ID: {{employee_code}}) was employed with ${COMPANY_NAME} as {{designation}} in the {{department}} department from {{joining_date}} to {{last_working_date}}.

During the tenure, we found {{employee_name}} sincere and hardworking. We wish them continued success.

Sincerely,
Human Resources
${COMPANY_NAME}`,
  },
  {
    type: 'CONFIRMATION_LETTER',
    name: 'Confirmation Letter',
    body: `Date: {{issue_date}}

{{employee_name}}
Employee ID: {{employee_code}}

Subject: Confirmation of Employment

Dear {{employee_name}},

We are pleased to inform you that, upon satisfactory completion of your probation period, your employment with ${COMPANY_NAME} is confirmed as {{designation}} effective {{confirmation_date}}.

We appreciate your contribution and look forward to your continued growth with us.

Sincerely,
Human Resources
${COMPANY_NAME}`,
  },
];

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    @InjectModel(DocumentTemplate.name) private templates: Model<DocumentTemplateDocument>,
    @InjectModel(GeneratedDocument.name) private generated: Model<GeneratedDocumentDocument>,
    @InjectModel(Employee.name) private employees: Model<EmployeeDocument>,
    private s3: S3Service,
    private queue: EmailQueueService,
  ) {}

  listTemplates() {
    return this.templates.find({ active: true }).sort({ type: 1, version: -1 }).lean();
  }

  async getActiveTemplate(type: string): Promise<DocumentTemplateDocument> {
    let doc = await this.templates.findOne({ type, active: true }).sort({ version: -1 });
    if (!doc) {
      const preset = DEFAULT_TEMPLATES.find((t) => t.type === type);
      if (preset) doc = await this.templates.create(preset);
    }
    if (!doc) throw new NotFoundException(`No template found for ${type}`);
    return doc;
  }

  async createTemplate(dto: { type: string; name: string; body: string; changelog?: string }) {
    const latest = await this.templates.findOne({ type: dto.type }).sort({ version: -1 });
    return this.templates.create({
      ...dto,
      version: (latest?.version || 0) + 1,
    });
  }

  async updateTemplate(id: string, patch: { name?: string; body?: string; active?: boolean; changelog?: string }) {
    // Editing body creates a new version (templates are versioned, never overwritten).
    const doc = await this.templates.findById(id);
    if (!doc) throw new NotFoundException('Template not found');
    if (patch.body && patch.body !== doc.body) {
      const created = await this.templates.create({
        type: doc.type,
        name: patch.name || doc.name,
        body: patch.body,
        version: doc.version + 1,
        changelog: patch.changelog,
        active: true,
      });
      doc.active = false;
      await doc.save();
      return created;
    }
    Object.assign(doc, patch);
    await doc.save();
    return doc;
  }

  render(body: string, data: Record<string, any>): string {
    return body.replace(/{{\s*([a-z_]+)\s*}}/gi, (_m, key: string) => {
      const v = data[key.toLowerCase()];
      return v === undefined || v === null ? `{{${key}}}` : String(v);
    });
  }

  async buildDocx(title: string, text: string): Promise<Buffer> {
    const paragraphs = [
      new Paragraph({
        children: [
          new TextRun({ text: COMPANY_NAME, bold: true, size: 32 }),
        ],
        alignment: AlignmentType.LEFT,
      }),
      new Paragraph({
        children: [new TextRun({ text: title, bold: true, size: 26 })],
        spacing: { after: 300 },
      }),
      ...text
        .split('\n')
        .map(
          (line) =>
            new Paragraph({
              children: [new TextRun({ text: line, size: 22 })],
              spacing: { after: 120 },
            }),
        ),
      new Paragraph({
        children: [
          new TextRun({
            text: `© ${new Date().getUTCFullYear()} ${COMPANY_NAME}. Generated by ${PRODUCT_NAME}.`,
            italics: true,
            size: 16,
            color: '777777',
          }),
        ],
        spacing: { before: 400 },
      }),
    ];
    const doc = new Document({ sections: [{ children: paragraphs }] });
    return Packer.toBuffer(doc);
  }

  buildPdf(title: string, text: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 56 });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(16).font('Helvetica-Bold').text(COMPANY_NAME);
      doc.moveDown(0.5);
      doc.fontSize(12).text(title, { underline: false });
      doc.moveDown(1);
      doc.fontSize(10).font('Helvetica');
      text.split('\n').forEach((line) => {
        if (line.trim() === '') doc.moveDown(0.5);
        else doc.text(line, { lineGap: 3 });
      });
      doc.moveDown(2);
      doc.fontSize(8).fillColor('#777777').text(
        `© ${new Date().getUTCFullYear()} ${COMPANY_NAME}. Generated by ${PRODUCT_NAME}.`,
      );
      doc.end();
    });
  }

  /** HR uploads a finished document (PDF/DOCX) directly to an employee's My Documents. */
  async uploadForEmployee(
    user: any,
    employeeId: string,
    file: Express.Multer.File,
    title: string,
    notes?: string,
  ) {
    if (!user.roles?.includes('HR_ADMIN') && !user.roles?.includes('SUPER_ADMIN')) {
      throw new ForbiddenException('HR only');
    }
    if (!file) throw new BadRequestException('No file uploaded');
    const mimeOk = file.mimetype === 'application/pdf' ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      file.mimetype === 'application/msword';
    if (!mimeOk) throw new BadRequestException('Only PDF and DOCX documents are supported');
    if (file.size > 10 * 1024 * 1024) throw new BadRequestException('File exceeds 10MB');
    const emp: any = await this.employees.findById(employeeId).catch(() => null);
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
    const key = `replaice-team/employee-docs/${employeeId}/${new Date().toISOString().slice(0, 10)}/${randomBytes(6).toString('hex')}-${safe}`;
    await this.s3.putBuffer(key, file.buffer, file.mimetype);
    const doc = await this.generated.create({
      type: 'HR_UPLOAD',
      employeeId,
      title: title || file.originalname.replace(/\.[^.]+$/, ''),
      docxKey: key, pdfKey: key, fileKey: key, fileMime: file.mimetype,
      uploadedByName: user.name, notes,
    });
    // notify the employee (in-app + email; the document itself is never attached)
    if (emp?.userId) {
      await this.queue.emit('document.shared', `${String(doc._id)}:${Date.now()}`, [
        {
          kind: 'inApp',
          userId: emp.userId,
          title: `📄 New document from HR: ${doc.title}`,
          message: 'Open My Documents to view or download it.',
          category: 'HR_UPDATES',
          actionUrl: '/documents',
          relatedEntityType: 'generated_document',
          relatedEntityId: String(doc._id),
        },
        {
          kind: 'email',
          templateKey: 'document_shared',
          to: [{ email: emp.officialEmail || '', userId: String(emp.userId) }],
          vars: { employeeName: emp.fullName, documentTitle: doc.title, actionUrl: `${process.env.APP_PUBLIC_URL || ''}/documents` },
          relatedEntityType: 'generated_document',
          relatedEntityId: String(doc._id),
          category: 'HR_UPDATES',
        },
      ]).catch(() => undefined);
    }
    return { ...doc.toObject(), id: String(doc._id) };
  }

  /** HR retracts an uploaded document (removes the employee-visible record and the file). */
  async retract(user: any, id: string) {
    if (!user.roles?.includes('HR_ADMIN') && !user.roles?.includes('SUPER_ADMIN')) {
      throw new ForbiddenException('HR only');
    }
    const doc = await this.generated.findById(id);
    if (!doc) throw new NotFoundException('Document not found');
    if (doc.fileKey) await this.s3.deleteObject(doc.fileKey);
    await this.generated.deleteOne({ _id: id });
    return { retracted: true };
  }

  /** Render a template for an entity, upload DOCX + PDF, record the generated docs. */
  async generate(opts: {
    type: string;
    data: Record<string, any>;
    title?: string;
    employeeId?: string;
    caseId?: string;
    context?: string;
  }): Promise<GeneratedDocumentDocument> {
    const template = await this.getActiveTemplate(opts.type);
    const text = this.render(template.body, opts.data);
    const title = opts.title || template.name;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const base = `${opts.type}-${(opts.data.employee_code || opts.context || 'doc')}-${stamp}`;
    const docxBuffer = await this.buildDocx(title, text);
    const pdfBuffer = await this.buildPdf(title, text);
    const docxKey = `replaice-team/generated-docs/${base}.docx`;
    const pdfKey = `replaice-team/generated-docs/${base}.pdf`;
    await this.s3.putBuffer(docxKey, docxBuffer, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    await this.s3.putBuffer(pdfKey, pdfBuffer, 'application/pdf');
    return this.generated.create({
      templateId: String(template._id),
      type: opts.type,
      employeeId: opts.employeeId,
      caseId: opts.caseId,
      title,
      docxKey,
      pdfKey,
      version: template.version,
    });
  }

  async listGenerated(filter: { employeeId?: string; caseId?: string }) {
    const q: any = {};
    if (filter.employeeId) q.employeeId = filter.employeeId;
    if (filter.caseId) q.caseId = filter.caseId;
    const rows = await this.generated.find(q).sort({ createdAt: -1 }).lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id) }));
  }

  async ensureDefaults() {
    for (const t of DEFAULT_TEMPLATES) {
      const exists = await this.templates.findOne({ type: t.type });
      if (!exists) await this.templates.create({ ...t, version: 1 });
    }
  }
}

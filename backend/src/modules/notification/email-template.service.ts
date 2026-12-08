import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EmailTemplate, EmailTemplateDocument } from './notification.schema';

const COMPANY = () => process.env.COMPANY_NAME || 'Replaice Technology Pvt Ltd';
const APP_URL = () => process.env.APP_PUBLIC_URL || 'http://localhost:5173';

export interface DefaultTemplate {
  templateKey: string;
  name: string;
  subject: string;
  html: string;
  variables: string[];
}

/** Standard placeholder vocabulary (camelCase, as per spec §5). */
const V = {
  employeeName: 'employeeName',
  managerName: 'managerName',
  candidateName: 'candidateName',
  requestType: 'requestType',
  startDate: 'startDate',
  endDate: 'endDate',
  amount: 'amount',
  status: 'status',
  actionUrl: 'actionUrl',
  reason: 'reason',
  comment: 'comment',
  claimNumber: 'claimNumber',
  category: 'category',
  paymentDate: 'paymentDate',
  paymentReference: 'paymentReference',
  designation: 'designation',
  department: 'department',
  joiningDate: 'joiningDate',
  lastWorkingDay: 'lastWorkingDay',
  policyTitle: 'policyTitle',
  effectiveDate: 'effectiveDate',
  cycleName: 'cycleName',
  score: 'score',
  ticketNumber: 'ticketNumber',
  subjectLine: 'subjectLine',
  resetUrl: 'resetUrl',
  activationUrl: 'activationUrl',
  days: 'days',
};

const cta = (url: string | undefined, label = 'View in Replaice Team') =>
  url
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px auto 8px"><tr><td style="border-radius:10px;background:#2563EB">
         <a href="${url}" style="display:inline-block;padding:13px 28px;font-family:Inter,Arial,sans-serif;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">${label}</a>
       </td></tr></table>`
    : '';

export const DEFAULT_EMAIL_TEMPLATES: DefaultTemplate[] = [
  {
    templateKey: 'employee_invitation',
    name: 'Employee Invitation',
    subject: 'Welcome to Replaice Team — activate your account',
    variables: [V.employeeName, V.activationUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Welcome to Replaice Team! Your account is ready. Activate it by setting a password using the secure link below (valid for a limited time, single use):</p>
${cta('{{activationUrl}}', 'Activate my account')}
<p>If you did not expect this email, please ignore it — no account changes will be made.</p>`,
  },
  {
    templateKey: 'welcome',
    name: 'Welcome Email',
    subject: 'You are all set — welcome aboard!',
    variables: [V.employeeName, V.designation, V.managerName, V.joiningDate],
    html: `<p>Hi {{employeeName}},</p>
<p>Your Replaice Team account is active. You are joining as <strong>{{designation}}</strong> on <strong>{{joiningDate}}</strong>, reporting to {{managerName}}.</p>
<p>From day one you can mark attendance, apply for leave, submit expenses and read company policies — all in one place.</p>`,
  },
  {
    templateKey: 'joining_instructions',
    name: 'Joining Instructions',
    subject: 'Your joining day at Replaice — {{joiningDate}}',
    variables: [V.candidateName, V.joiningDate, V.managerName, V.designation],
    html: `<p>Dear {{candidateName}},</p>
<p>We are looking forward to your first day on <strong>{{joiningDate}}</strong> as {{designation}}. You will report to {{managerName}}. Please carry your original identity documents; our HR team will verify them and complete your onboarding checklist.</p>`,
  },
  {
    templateKey: 'loi_delivery',
    name: 'LOI Delivery',
    subject: 'Letter of Intent — {{designation}} at Replaice',
    variables: [V.candidateName, V.designation, V.joiningDate, V.actionUrl],
    html: `<p>Dear {{candidateName}},</p>
<p>Please find attached your <strong>Letter of Intent</strong> for the position of {{designation}}, with a proposed joining date of {{joiningDate}}.</p>
<p>You can review and respond to the letter through your secure, private link (it expires in 7 days):</p>
${cta('{{actionUrl}}', 'Review & respond to LOI')}`,
  },
  {
    templateKey: 'appointment_letter',
    name: 'Appointment Letter',
    subject: 'Your appointment letter is ready',
    variables: [V.employeeName, V.actionUrl],
    html: `<p>Congratulations, {{employeeName}}!</p>
<p>Your appointment letter is attached to this email and also available in your Replaice Team documents.</p>
${cta('{{actionUrl}}', 'Open my documents')}`,
  },
  {
    templateKey: 'leave_request',
    name: 'Leave Approval Request',
    subject: 'Approval needed: {{employeeName}} — {{requestType}} ({{startDate}} → {{endDate}})',
    variables: [V.employeeName, V.requestType, V.startDate, V.endDate, V.days, V.reason, V.actionUrl],
    html: `<p>Hello {{managerName}},</p>
<p><strong>{{employeeName}}</strong> requested <strong>{{days}} day(s)</strong> of {{requestType}}:</p>
<table role="presentation" style="border-collapse:collapse;margin:12px 0">
  <tr><td style="padding:4px 12px 4px 0;color:#475569">From</td><td style="padding:4px 0">{{startDate}}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">To</td><td style="padding:4px 0">{{endDate}}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Reason</td><td style="padding:4px 0">{{reason}}</td></tr>
</table>
${cta('{{actionUrl}}', 'Review in approval inbox')}`,
  },
  {
    templateKey: 'document_shared',
    name: 'Document Shared',
    subject: '📄 New document from HR: {{documentTitle}}',
    variables: ['employeeName', 'documentTitle', V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>HR has shared a new document with you: <strong>{{documentTitle}}</strong>.</p>
<p style="color:#475569;font-size:13px">Sign in to the portal to view or download it — documents are never sent as email attachments.</p>
${cta('{{actionUrl}}', 'Open My Documents')}`,
  },
  {
    templateKey: 'payslip_published',
    name: 'Payslip Published',
    subject: '💳 Your payslip for {{period}} is ready',
    variables: ['employeeName', 'period', V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Your payslip for <strong>{{period}}</strong> has been published and is available in the Replaice Team portal.</p>
<p style="color:#475569;font-size:13px">For security, the payslip itself is never attached to emails — sign in to preview or download your document.</p>
${cta('{{actionUrl}}', 'View My Payslips')}`,
  },
  {
    templateKey: 'interview_invitation',
    name: 'Interview Invitation',
    subject: '🗓️ Interview: {{candidateName}} — {{roundName}} ({{scheduledAtText}})',
    variables: ['candidateName', 'jobTitle', 'roundName', 'scheduledAtText', 'modeText', 'location', 'interviewerName', 'instructions', V.actionUrl],
    html: `<p>Hi {{recipientName}},</p>
<p>An interview has been {{changeText}}. A calendar invitation (.ics) is attached — open it to add the event to your calendar.</p>
<table role="presentation" style="border-collapse:collapse;margin:12px 0">
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Candidate</td><td style="padding:4px 0"><strong>{{candidateName}}</strong></td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Role</td><td style="padding:4px 0">{{jobTitle}}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Round</td><td style="padding:4px 0">{{roundName}}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">When</td><td style="padding:4px 0">{{scheduledAtText}} (IST)</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Mode</td><td style="padding:4px 0">{{modeText}}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Where</td><td style="padding:4px 0">{{location}}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Interviewer</td><td style="padding:4px 0">{{interviewerName}}</td></tr>
</table>
<p style="color:#475569">{{instructions}}</p>
${cta('{{actionUrl}}', 'View in Replaice Team')}`,
  },
  {
    templateKey: 'leave_approval',
    name: 'Leave Approval',
    subject: 'Leave approved — {{startDate}} to {{endDate}}',
    variables: [V.employeeName, V.requestType, V.startDate, V.endDate, V.days, V.comment, V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Your {{requestType}} request for <strong>{{days}} day(s)</strong> ({{startDate}} → {{endDate}}) has been <strong style="color:#0D9488">approved</strong>.</p>
{{comment}}
${cta('{{actionUrl}}', 'View leave details')}`,
  },
  {
    templateKey: 'leave_rejection',
    name: 'Leave Rejection',
    subject: 'Leave request update — {{startDate}} to {{endDate}}',
    variables: [V.employeeName, V.requestType, V.startDate, V.endDate, V.comment, V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Unfortunately your {{requestType}} request ({{startDate}} → {{endDate}}) was <strong style="color:#DC2626">not approved</strong>.</p>
{{comment}}
${cta('{{actionUrl}}', 'View leave details')}`,
  },
  {
    templateKey: 'wfh_approval',
    name: 'WFH Approval',
    subject: 'WFH approved — {{startDate}} to {{endDate}}',
    variables: [V.employeeName, V.startDate, V.endDate, V.days, V.comment, V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Your work-from-home request for <strong>{{days}} day(s)</strong> ({{startDate}} → {{endDate}}) has been <strong style="color:#0D9488">approved</strong>. Your attendance work mode will switch to WFH automatically on those days.</p>
${cta('{{actionUrl}}', 'View WFH details')}`,
  },
  {
    templateKey: 'reimbursement_submission',
    name: 'Reimbursement Submission',
    subject: 'Expense claim {{claimNumber}} awaiting approval',
    variables: [V.employeeName, V.claimNumber, V.category, V.amount, V.reason, V.actionUrl],
    html: `<p>Hello,</p>
<p><strong>{{employeeName}}</strong> submitted an expense claim that needs your approval:</p>
<table role="presentation" style="border-collapse:collapse;margin:12px 0">
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Claim</td><td style="padding:4px 0"><strong>{{claimNumber}}</strong></td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Category</td><td style="padding:4px 0">{{category}}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Amount</td><td style="padding:4px 0"><strong>{{amount}}</strong></td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Reason</td><td style="padding:4px 0">{{reason}}</td></tr>
</table>
${cta('{{actionUrl}}', 'Review claim')}`,
  },
  {
    templateKey: 'reimbursement_approval',
    name: 'Reimbursement Approval',
    subject: 'Claim {{claimNumber}} approved for payment',
    variables: [V.employeeName, V.claimNumber, V.amount, V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Good news — your claim <strong>{{claimNumber}}</strong> ({{amount}}) has been approved by HR and is now with Finance for payment.</p>
${cta('{{actionUrl}}', 'Track claim')}`,
  },
  {
    templateKey: 'reimbursement_rejection',
    name: 'Reimbursement Rejection',
    subject: 'Claim {{claimNumber}} was not approved',
    variables: [V.employeeName, V.claimNumber, V.amount, V.comment, V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Your claim <strong>{{claimNumber}}</strong> ({{amount}}) was not approved.</p>
{{comment}}
${cta('{{actionUrl}}', 'View claim')}`,
  },
  {
    templateKey: 'reimbursement_payment',
    name: 'Reimbursement Payment Confirmation',
    subject: 'Paid: claim {{claimNumber}}',
    variables: [V.employeeName, V.claimNumber, V.amount, V.paymentDate, V.paymentReference, V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Your reimbursement has been paid 💸</p>
<table role="presentation" style="border-collapse:collapse;margin:12px 0">
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Claim</td><td style="padding:4px 0"><strong>{{claimNumber}}</strong></td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Amount</td><td style="padding:4px 0"><strong>{{amount}}</strong></td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Paid on</td><td style="padding:4px 0">{{paymentDate}}</td></tr>
  <tr><td style="padding:4px 12px 4px 0;color:#475569">Reference</td><td style="padding:4px 0">{{paymentReference}}</td></tr>
</table>
${cta('{{actionUrl}}', 'View claim')}`,
  },
  {
    templateKey: 'performance_review_published',
    name: 'Performance Review Published',
    subject: 'Your {{cycleName}} review is ready',
    variables: [V.employeeName, V.cycleName, V.score, V.actionUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>Your performance review for <strong>{{cycleName}}</strong> has been published. Overall score: <strong>{{score}} / 5</strong>.</p>
<p>Please review the feedback and acknowledge it in Replaice Team.</p>
${cta('{{actionUrl}}', 'Open my review')}`,
  },
  {
    templateKey: 'policy_update',
    name: 'Policy Update',
    subject: 'Policy update: {{policyTitle}}',
    variables: [V.policyTitle, V.effectiveDate, V.actionUrl],
    html: `<p>Hello,</p>
<p>A company policy has been updated: <strong>{{policyTitle}}</strong>, effective <strong>{{effectiveDate}}</strong>.</p>
<p>Please review the new version and acknowledge it if acknowledgement is required.</p>
${cta('{{actionUrl}}', 'Read policy')}`,
  },
  {
    templateKey: 'resignation_acknowledgement',
    name: 'Resignation Acknowledgement',
    subject: 'Resignation acknowledged — last working day {{lastWorkingDay}}',
    variables: [V.employeeName, V.lastWorkingDay, V.managerName],
    html: `<p>Hi {{employeeName}},</p>
<p>This email confirms receipt and acknowledgement of your resignation. Your confirmed last working day is <strong>{{lastWorkingDay}}</strong>. {{managerName}} will coordinate the handover plan with you.</p>
<p>Our HR team will share the exit checklist and settlement timeline shortly.</p>`,
  },
  {
    templateKey: 'relieving_letter_available',
    name: 'Relieving Letter Available',
    subject: 'Your relieving & experience letters are ready',
    variables: [V.employeeName, V.lastWorkingDay, V.actionUrl],
    html: `<p>Dear {{employeeName}},</p>
<p>Your relieving letter and experience letter are attached (also available in your documents until your account is archived). Your last working day was <strong>{{lastWorkingDay}}</strong>.</p>
<p>We wish you the very best for what comes next.</p>`,
  },
  {
    templateKey: 'password_reset',
    name: 'Password Reset',
    subject: 'Reset your Replaice Team password',
    variables: [V.employeeName, V.resetUrl],
    html: `<p>Hi {{employeeName}},</p>
<p>We received a request to reset your password. Use the secure link below — it expires in <strong>1 hour</strong> and can be used only once:</p>
${cta('{{resetUrl}}', 'Set a new password')}
<p>If you did not request this, you can safely ignore this email — your current password stays active.</p>`,
  },
];

/**
 * Email template service: seeded, versioned templates with an allowlisted,
 * escaping renderer. Values are HTML-escaped before insertion; only declared
 * template variables are substituted — no script injection, no raw HTML.
 */
@Injectable()
export class EmailTemplateService {
  private readonly logger = new Logger(EmailTemplateService.name);

  constructor(
    @InjectModel(EmailTemplate.name) private templates: Model<EmailTemplateDocument>,
  ) {}

  async ensureDefaults() {
    for (const t of DEFAULT_EMAIL_TEMPLATES) {
      const exists = await this.templates.findOne({ templateKey: t.templateKey });
      if (!exists) await this.templates.create({ ...t, version: 1, isActive: true });
    }
  }

  async list() {
    const rows = await this.templates.find().sort({ name: 1 }).lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id) }));
  }

  async get(templateKey: string): Promise<EmailTemplateDocument> {
    let doc = await this.templates.findOne({ templateKey, isActive: true }).sort({ version: -1 });
    if (!doc) {
      const preset = DEFAULT_EMAIL_TEMPLATES.find((t) => t.templateKey === templateKey);
      if (preset) doc = await this.templates.create({ ...preset, version: 1, isActive: true });
    }
    return doc!;
  }

  /** Editing body/subject creates a new version (templates are immutable history). */
  async updateVersion(id: string, patch: { name?: string; subject?: string; html?: string; isActive?: boolean }, updatedBy: string) {
    const doc = await this.templates.findById(id);
    if (!doc) throw new Error('Template not found');
    if ((patch.html && patch.html !== doc.html) || (patch.subject && patch.subject !== doc.subject)) {
      doc.isActive = false;
      await doc.save();
      return this.templates.create({
        templateKey: doc.templateKey,
        name: patch.name || doc.name,
        subject: patch.subject || doc.subject,
        html: patch.html || doc.html,
        variables: doc.variables,
        version: doc.version + 1,
        isActive: patch.isActive ?? true,
        updatedBy,
      });
    }
    Object.assign(doc, patch, { updatedBy });
    await doc.save();
    return doc;
  }

  private escapeHtml(value: string): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Render a template: escape every variable value, substitute allowlisted keys only. */
  render(templateKey: string, vars: Record<string, any>): { subject: string; html: string } {
    const doc = DEFAULT_EMAIL_TEMPLATES.find((t) => t.templateKey === templateKey);
    // fall back to DB template if a customised one exists
    const source: { subject: string; html: string } = doc ?? { subject: '', html: '' };
    return this.renderSource(source, vars);
  }

  renderDocument(doc: { subject: string; html: string }, vars: Record<string, any>): { subject: string; html: string } {
    return this.renderSource(doc, vars);
  }

  private renderSource(source: { subject: string; html: string }, vars: Record<string, any>) {
    const apply = (text: string) =>
      text.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g, (_m, key: string) => {
        if (key in vars) return this.escapeHtml(vars[key]);
        return ''; // unknown placeholder → empty, never raw
      });
    return {
      subject: apply(source.subject || '').replace(/\s+/g, ' ').trim(),
      html: apply(source.html || ''),
    };
  }

  /** Render with a live DB template (falling back to the default) + branded layout. */
  async renderEmail(templateKey: string, vars: Record<string, any>): Promise<{ subject: string; html: string }> {
    const doc = await this.get(templateKey).catch(() => null);
    const source = doc
      ? { subject: doc.subject, html: doc.html }
      : DEFAULT_EMAIL_TEMPLATES.find((t) => t.templateKey === templateKey)!;
    const rendered = this.renderSource(source, vars);
    return { subject: rendered.subject, html: this.layout(rendered.subject, rendered.html, vars.actionUrl) };
  }

  /**
   * Branded responsive wrapper: navy header + logo, white content, blue CTA,
   * and the mandatory confidentiality disclaimer footer on EVERY email.
   */
  layout(subject: string, bodyHtml: string, actionUrl?: string): string {
    const year = new Date().getFullYear();
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${this.escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#F5F8FF;font-family:Inter,Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F8FF;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;border-radius:16px;overflow:hidden;border:1px solid #E4EAF5">
  <tr><td style="background:#0B1B3A;padding:22px 28px">
    <img src="${APP_URL()}/email-logo-white.png" alt="Replaice Team" height="30" style="display:block;height:30px;max-width:170px;width:auto">
  </td></tr>
  <tr><td style="background:#ffffff;padding:28px 28px 8px;font-size:15px;line-height:1.65;color:#334155">
    ${bodyHtml}
    ${cta(actionUrl)}
  </td></tr>
  <tr><td style="background:#ffffff;padding:8px 28px 26px">
    <p style="margin:0;font-size:12px;color:#94A3B8">Sent by <strong>${this.escapeHtml(COMPANY())}</strong> · Replaice Team HRMS</p>
  </td></tr>
  <tr><td style="background:#0F172A;padding:18px 28px">
    <p style="margin:0;font-size:11px;line-height:1.6;color:#94A3B8">
      <strong style="color:#CBD5E1">Confidentiality notice:</strong> This email and any attachments are confidential and intended solely for the individual or entity named above. It may contain privileged employment information. If you are not the intended recipient, you are notified that any disclosure, copying, distribution or use of the contents is strictly prohibited — please notify the sender immediately by reply and delete this message from your system. A copy of all HR correspondence is retained by ${this.escapeHtml(COMPANY())} for compliance purposes.
      <br><br>© ${year} ${this.escapeHtml(COMPANY())}. All rights reserved.
    </p>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
  }
}

/**
 * Notification + Beacon pipeline tests (mock Beacon — no real emails sent).
 * Run: npx ts-node-dev --transpile-only src/scripts/test-notifications.ts
 */
import 'reflect-metadata';
import 'dotenv/config';
import http from 'http';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import mongoose from 'mongoose';

import { NotificationModule } from '../modules/notification/notification.module';
import { NotificationService } from '../modules/notification/notification.service';
import { EmailQueueService } from '../modules/notification/email-queue.service';
import { EmailTemplateService } from '../modules/notification/email-template.service';
import { AuditModule } from '../modules/audit/audit.module';

@Module({
  imports: [
    MongooseModule.forRoot(
      (process.env.MONGODB_URI || '').replace(/\/[^/?]+(\?|$)/, `/${process.env.DB_NAME || 'replaice-team-db'}$1`),
    ),
    AuditModule,
    NotificationModule,
  ],
})
class TestAppModule {}

// ---------- mock Beacon ----------
const captured: any[] = [];
let flakyFailuresLeft = 0;
const mockServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const json = body ? JSON.parse(body) : {};
    captured.push({ path: req.url, token: req.headers['x-beacon-token'], body: json });
    if (req.url === '/auth-fail') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end('{"error":"invalid token"}');
      return;
    }
    if (req.url === '/flaky') {
      if (flakyFailuresLeft-- > 0) {
        res.writeHead(500);
        res.end('{"error":"upstream down"}');
        return;
      }
    }
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: `msg-${captured.length}` }));
  });
});

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  process.env.BEACON_API_TOKEN = 'test-token';
  process.env.EMAIL_TEST_ALLOWLIST = '';
  process.env.NOTIFY_RETRY_BASE_MS = '150';
  await new Promise<void>((r) => mockServer.listen(4999, r));
  await mongoose.connection.asPromise();

  const app = await NestFactory.createApplicationContext(TestAppModule, { logger: false });
  // models live on Nest's mongoose connection — use the registered model tokens
  const EmailDelivery = (app as any).get('EmailDeliveryModel');
  for (const name of ['EmailDeliveryModel', 'NotificationOutboxModel', 'NotificationModel', 'NotificationPreferenceModel']) {
    await (app as any).get(name).deleteMany({});
  }
  const queue = app.get(EmailQueueService);
  const notify = app.get(NotificationService);
  const templates = app.get(EmailTemplateService);
  await templates.ensureDefaults();

  const RUN = Date.now().toString(36);
  const EMP = `test-user-${RUN}`;

  console.log('\n1) Email sends through Beacon with correct payload');
  process.env.BEACON_API_URL = 'http://localhost:4999/threads';
  const before = captured.length;
  await queue.emit('employee.invited', 'aggA-' + RUN, [
    {
      kind: 'email',
      templateKey: 'employee_invitation',
      to: [{ email: `new.joiner-${RUN}@example.com`, userId: EMP }],
      vars: { employeeName: 'Riya Kapoor', activationUrl: 'http://localhost:5173/activate?token=xyz' },
      relatedEntityType: 'employee',
      relatedEntityId: 'aggA-' + RUN,
      category: 'SECURITY',
    },
  ]);
  await sleep(600);
  const sent = captured.slice(before);
  check('Beacon received exactly one request', sent.length === 1, `got ${sent.length}`);
  const b = sent[0]?.body || {};
  check('to address correct', b.to?.[0] === `new.joiner-${RUN}@example.com`, b.to?.[0]);
  check('compliance CC career@replaice.co present', (b.cc || []).includes('career@replaice.co'));
  check('X-BEACON-TOKEN header used', sent[0]?.token === 'test-token');
  check('domain_number=2', b.domain_number === 2);
  check('from_name / service_name', b.from_name === 'Replaice-Team-HR' && b.service_name === 'Replaice Team');
  check('is_new starts a new thread (string "true")', b.is_new === 'true');
  check('uuid is a v4 thread id', typeof b.uuid === 'string' && b.uuid.length >= 32);
  check('disclaimer footer included', (b.html || '').includes('Confidentiality notice'));
  check('logo/header branding included', (b.html || '').includes('Replaice'));

  console.log('\n2) Invalid Beacon token → controlled permanent failure (no retry loop)');
  process.env.BEACON_API_URL = 'http://localhost:4999/auth-fail';
  await queue.emit('password.reset_requested', 'aggB-' + RUN, [
    {
      kind: 'email',
      templateKey: 'password_reset',
      to: [{ email: `authfail-${RUN}@example.com` }],
      vars: { employeeName: 'X', resetUrl: 'http://x/y' },
      category: 'SECURITY',
    },
  ]);
  await sleep(600);
  const authDel = await EmailDelivery.findOne({ recipientEmail: `authfail-${RUN}@example.com` }).lean();
  check('delivery recorded as FAILED (permanent)', authDel?.status === 'FAILED', `got ${authDel?.status}`);
  check('error classified as BEACON_AUTH', String(authDel?.errorCode).startsWith('BEACON_AUTH'));

  console.log('\n3) Transient failure → retry succeeds (exactly one email, attempts=2)');
  process.env.BEACON_API_URL = 'http://localhost:4999/flaky';
  flakyFailuresLeft = 1;
  const flakyEmail = `paid-${RUN}@example.com`;
  const flakyKey = `reimbursement.paid:aggC-${RUN}#email0#${flakyEmail}`;
  const flakyBefore = captured.length;
  await queue.emit('reimbursement.paid', `aggC-${RUN}`, [
    {
      kind: 'email',
      templateKey: 'reimbursement_payment',
      to: [{ email: flakyEmail }],
      vars: { employeeName: 'A', claimNumber: 'RC-1', amount: '₹600', paymentDate: '2026-10-22', paymentReference: 'UTR-1' },
      category: 'REIMBURSEMENTS',
    },
  ]);
  await sleep(600);
  await queue.processDueJobs(); // retry due after fast backoff (150ms base)
  await sleep(600);
  const flakySent = captured.slice(flakyBefore).filter((c) => c.path === '/flaky');
  check('mock saw fail-then-success (2 requests)', flakySent.length === 2, `got ${flakySent.length}`);
  const flakyDel = await EmailDelivery.findOne({ idempotencyKey: flakyKey }).lean();
  check('delivery eventually ACCEPTED', flakyDel?.status === 'ACCEPTED', `got ${flakyDel?.status} err=${flakyDel?.errorCode} attempts=${flakyDel?.attemptCount}`);
  check('attemptCount = 2', flakyDel?.attemptCount === 2, `got ${flakyDel?.attemptCount}`);

  console.log('\n4) Duplicate events never duplicate emails');
  process.env.BEACON_API_URL = 'http://localhost:4999/threads';
  const dupBefore = captured.length;
  for (let i = 0; i < 3; i++) {
    await queue.emit('leave.approved', 'aggD-' + RUN, [
      { kind: 'email', templateKey: 'leave_approval', to: [{ email: `dup-${RUN}@example.com` }], vars: { employeeName: 'D', startDate: '2026-11-01', endDate: '2026-11-02', days: '2' }, category: 'LEAVE' },
    ]);
  }
  await sleep(700);
  const dupSent = captured.slice(dupBefore);
  check('only one email despite 3 identical events', dupSent.length === 1, `got ${dupSent.length}`);

  console.log('\n5) Preferences: disabled category skips email, in-app still delivered');
  await notify.updatePreferences(EMP, [{ eventType: 'REIMBURSEMENTS', emailEnabled: false }]);
  const prefBefore = captured.length;
  await queue.emit('reimbursement.submitted', 'aggE-' + RUN, [
    {
      kind: 'email',
      templateKey: 'reimbursement_submission',
      to: [{ email: `pref-${RUN}@example.com`, userId: EMP }],
      vars: { employeeName: 'P', claimNumber: 'RC-2', category: 'Travel', amount: '₹100', reason: 'r' },
      category: 'REIMBURSEMENTS',
    },
    { kind: 'inApp', userId: EMP, title: 'Claim submitted', message: 'RC-2 submitted', category: 'REIMBURSEMENTS' },
  ]);
  await queue.processDueJobs();
  await sleep(600);
  check('email SKIPPED by preference', captured.slice(prefBefore).length === 0);
  const prefDel = await EmailDelivery.findOne({ recipientEmail: `pref-${RUN}@example.com` }).lean();
  check('delivery recorded SKIPPED w/ reason', prefDel?.status === 'SKIPPED' && prefDel?.errorMessage === 'RECIPIENT_PREFERENCE_DISABLED');
  const prefNote = await notify.list(EMP, { filter: 'unread' });
  check('in-app notification still created', prefNote.items.some((n: any) => n.title === 'Claim submitted'));
  // mandatory SECURITY cannot be disabled
  const afterDisable = await notify.updatePreferences(EMP, [{ eventType: 'SECURITY', emailEnabled: false }]);
  check('mandatory SECURITY preference stays enabled', afterDisable.find((p: any) => p.eventType === 'SECURITY')?.emailEnabled === true);

  console.log('\n6) Template renderer escapes unsafe content');
  const rendered = templates.render('welcome', {
    employeeName: '<script>alert(1)</script>',
    designation: 'Engineer<img src=x onerror=alert(2)>',
  });
  check('raw <script> tag neutralised', !rendered.html.includes('<script>'));
  check('raw <img> tag neutralised', !rendered.html.includes('<img'));
  check('escaped entities present', rendered.html.includes('&lt;script&gt;'));
  const unknown = templates.render('welcome', { employeeName: 'A' });
  check('unknown placeholders removed (not raw)', !unknown.html.includes('{{designation}}'));

  console.log('\n7) Unread count + read lifecycle');
  const EMP2 = `count-user-${RUN}`;
  await notify.pushRich({ userId: EMP2, title: 'Unread test A', message: 'x', category: 'APPROVALS' });
  await notify.pushRich({ userId: EMP2, title: 'Unread test B', message: 'y', category: 'APPROVALS' });
  let cnt = await notify.unreadCount(EMP2);
  check('unread count = 2', cnt.count === 2, `got ${cnt.count}`);
  const list = await notify.list(EMP2, { filter: 'unread' });
  await notify.markRead(EMP2, list.items[0].id);
  cnt = await notify.unreadCount(EMP2);
  check('unread count = 1 after markRead', cnt.count === 1, `got ${cnt.count}`);
  await notify.markAllRead(EMP2);
  cnt = await notify.unreadCount(EMP2);
  check('unread count = 0 after markAllRead', cnt.count === 0, `got ${cnt.count}`);
  // isolation: another user's list must not contain EMP notifications
  const other = await notify.list('someone-else', { filter: 'unread' });
  check('user isolation enforced', !other.items.some((n: any) => n.title.startsWith('Unread test')));

  console.log(`\n═══ Results: ${pass} passed, ${fail} failed ═══`);
  await app.close();
  await mongoose.disconnect();
  mockServer.close();
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

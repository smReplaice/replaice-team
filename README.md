# Replaice Team — HRMS

**Replaice Team** is a Human Resource Management System for a 20–100 person technology
company, built to scale to 500+. It manages the full employee lifecycle:

> Recruitment handover → Pre-onboarding → BGV → LOI → IT provisioning → Joining →
> Appointment letter → Employee management → Attendance → Leave → WFH → Reimbursements →
> Performance → Resignation → Offboarding → Final settlement

© Replaice Technology Pvt Ltd.

---

## Stack

| Layer     | Technology |
|-----------|------------|
| Frontend  | React 19 + TypeScript, Vite, MUI v6, TanStack Query, React Hook Form, Zustand, date-fns, MUI X (DataGrid/Charts) |
| Backend   | NestJS 11 + TypeScript, Mongoose 8 (modular monolith) |
| Database  | **MongoDB Atlas** (`replaice-team-db`) |
| Storage   | S3-compatible (documents, invoices, generated letters) |
| Auth      | JWT access + rotating refresh tokens, RBAC + record-level authorization |
| Docs      | OpenAPI/Swagger at `/api/docs` |

> **Note:** the original spec called for PostgreSQL + Prisma; the deployment target is
> MongoDB Atlas, so the data layer is Mongoose instead. Business rules all live in
> backend services either way.

## Quick start

```bash
# 1. Configure (already done in this checkout — see backend/.env)
cp backend/.env.example backend/.env   # fill in your values

# 2. Install (npm workspaces — everything hoists to the root node_modules)
npm install

# 3. Seed demo data (30 employees, policies, requests, attendance history)
npm run seed

# 4. Run
npm run dev:api    # NestJS on http://localhost:4000  (docs: /api/docs)
npm run dev:web    # Vite   on http://localhost:5173  (proxies /api → :4000)
```

### Demo accounts (password `Password@123`)

| Persona      | Email |
|--------------|-------|
| CEO / Super Admin | ananya.sharma@replaicetech.com |
| HR Admin         | sm@replaice.co |
| Manager          | shubhamb@replaice.co |
| Employee         | karan.malhotra@replaicetech.com |
| Finance          | sanjay.kulkarni@replaicetech.com |

## What's implemented (end-to-end, DB-backed)

### Foundation
- JWT login, refresh-token rotation with reuse detection, account activation links
- 6 roles (Super Admin, HR Admin, Manager, Employee, Finance, Leadership), multiple roles per user
- Server-side RBAC + record-level authorization (own / manager subtree / role)
- Audit log for every sensitive action; notification center + optional SMTP email
  (falls back to a delivery log when SMTP is not configured)

### Employee master & org
- Central employee profile: personal / employment / confidential (CTC, bank, PAN) —
  confidential fields stripped per viewer role
- Profile change requests for protected fields (HR approval required)
- Departments, office locations with **approved IP/CIDR ranges**, org tree with
  circular-hierarchy prevention

### Attendance
- Clock in/out with **server-side office-IP verification** (CIDR match, `req.ip` with
  trusted-proxy handling; client-supplied IPs are never trusted)
- Policy engine: shift 09:30, 30-min grace → `LATE_GRACE`, beyond 60 min → `HALF_DAY`,
  min-hours rule at checkout (all configurable by HR)
- WFH mode requires an approved WFH request for the date
- Attendance history with leave/holiday awareness, stats (attendance %, late count, avg hours)
- Regularization requests (6 types) with manager approval; original vs corrected values
  preserved; HR override with mandatory reason

### Leave
- Transaction ledger (ACCRUAL / USED / REVERSAL / EXPIRY) with idempotency keys
- Default: 1.5 PL days per completed month (18/yr), prorated joining month,
  probation rules, half-days, overlap + negative-balance guards
- Monthly accrual cron + carry-forward cap job; manual HR trigger
- Two-stage approval (Manager → optional HR) with no self-approval

### WFH
- 15 days/yr (proratable), max 3 consecutive working days (verified against merged
  day-sets), no overlap with leave, manager approval, HR override

### Reimbursements (full spec §10)
- Configurable categories with per-claim/monthly/annual limits, invoice requirements,
  max-age days, employment-type eligibility — validated server-side
- 3-step employee wizard: details → invoice upload (presigned S3) → review & submit
- State machine: DRAFT → SUBMITTED → PENDING_MANAGER → PENDING_HR → APPROVED →
  PAYMENT_SCHEDULED → PAID (+ rejected/clarification/cancelled paths), invalid
  transitions blocked
- Manager (business justification) → HR (policy + **duplicate invoice detection**) →
  Finance (schedule, pay with mandatory date + reference, failure handling)
- Amount changes require a justified comment; claimed vs approved amounts preserved
- Role-scoped dashboards: employee stats, manager queue, HR review, finance payout view

### Onboarding → activation
- HR creates pre-joining case (reference ID; no employee ID until activation)
- Configurable document checklist per employment type (Missing → Uploaded → Verified/Rejected)
- BGV checklist (6 checks) with documented exceptions
- **Letter of Intent** rendered from editable, versioned templates → DOCX + PDF → S3,
  emailed to candidate via secure expiring token; public accept/decline page
- Manager (7 tasks) + IT (6 tasks) provisioning checklists created on LOI acceptance
- Joining email; joining-day HR checklist; activation creates Employee + User
  (INVITED, activation link — never plaintext passwords), generates joining +
  appointment letters

### Performance
- Cycles with weighted categories (default 25/25/20/15/15, must total 100)
- Goals with progress updates; assessment lifecycle: goal-setting → self-assessment →
  manager evaluation (1–5 scores, weighted total) → HR review → **publish** →
  employee acknowledgement (only published feedback visible to employees)

### Policies, announcements, helpdesk
- Versioned policy library with targeted audiences + acknowledgement tracking
- Announcements with priority, read receipts, audience targeting
- Helpdesk tickets with SLA breach escalation cron, comments, HR workflow

### Offboarding
- Resignation → manager ack → HR confirms LWD (60-day notice validation) →
  case with 22-role-tagged exit tasks (employee/manager/IT/HR/finance)
- Settlement record → deactivation: disables access, preserves history,
  generates relieving + experience letters

### Reports
- Headcount (by dept/status/joiners), leave utilization, attendance aggregates,
  reimbursements by status/month, lifecycle pipeline
- CSV exports (employees / attendance / reimbursements)

## Project layout

```
backend/
  src/common/           guards, decorators, state machine, utils, filters
  src/modules/          auth, users, employees, departments, attendance, leave,
                        wfh, reimbursement, onboarding, offboarding, performance,
                        policy, announcement, helpdesk, notification, audit,
                        uploads (S3), documents (letters), reports
  src/scripts/seed.ts   demo data (30 employees across 7 departments)
frontend/
  src/layout/AppShell   sidebar (role-filtered), topbar, notifications
  src/pages/            22 pages covering employee / manager / HR / finance portals
  src/theme/            design tokens (light + dark), Inter typography
```

## Security notes

- `.env` is gitignored; secrets are never committed
- ⚠️ The Atlas password and AWS keys currently in `backend/.env` were shared in chat —
  **rotate them before any real use**
- Refresh tokens are stored hashed server-side; reuse revokes the session
- Bank details / CTC / PAN are serialized out for unauthorized roles
- Uploads are restricted by MIME type; downloads use short-lived signed URLs

## Known gaps (not yet implemented)

- Automated test suites (jest) — smoke-tested via live API flows instead
- OCR extraction for invoices (manual entry only, as spec marked it optional)
- Google Workspace / M365 provisioning integration (manual IT tasks instead)
- Email templates editor (emails are code-generated; SMTP optional)
- MFA, malware scanning of uploads, data-retention automation
- BullMQ/Redis background workers (cron jobs via `@nestjs/schedule` instead)
- PDF letter styling is utilitarian (pdfkit), DOCX via `docx` package

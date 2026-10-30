/**
 * Import real employee data from /data/hrms-data.xlsx, replacing all dummy data.
 *
 * - Wipes every collection and rebuilds the foundation (policies, types, templates).
 * - Creates real employees from the sheet (full personal + confidential mapping).
 * - Org: Santu Maity (Director, Super Admin) → Shubham (Product Manager) + Soniya (HR);
 *   everyone else reports to Shubham.
 * - Portal: Santu/Shubham/Soniya get ACTIVE accounts; all other employees get
 *   INVITED accounts with activation tokens — NO invitation emails are sent.
 *   The admin sends invites later from the Directory (POST /employees/:id/invite).
 *
 * Run: npx ts-node-dev --transpile-only src/scripts/import-xlsx.ts
 */
import 'reflect-metadata';
import 'dotenv/config';
import mongoose from 'mongoose';
import * as bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';
import { randomBytes } from 'crypto';
import { DEFAULT_TEMPLATES } from '../modules/documents/documents.service';
import { DEFAULT_BADGES } from '../modules/team-vibes/vibes-badge.service';

const XLSX_PATH = process.env.HRMS_XLSX_PATH || '../data/hrms-data.xlsx';
const PASSWORD = 'Password@123';
const PROBATION_MONTHS = 6;

const excelDate = (serial: number): Date =>
  new Date(Date.UTC(1899, 11, 30) + serial * 86400000);

const token = () => randomBytes(24).toString('hex');

async function main() {
  console.log('Connecting to MongoDB…');
  await mongoose.connect(
    (process.env.MONGODB_URI || '').replace(/\/[^/?]+(\?|$)/, `/${process.env.DB_NAME || 'replaice-team-db'}$1`),
  );
  const db = mongoose.connection.db!;

  console.log('Dropping ALL collections (replacing dummy data)…');
  for (const c of await db.listCollections().toArray()) {
    await db.dropCollection(c.name).catch(() => undefined);
  }

  // ---------- foundation ----------
  const year = new Date().getUTCFullYear();
  const deptDocs = await db.collection('departments').insertMany([
    { code: 'TECH', name: 'Technology', createdAt: new Date(), updatedAt: new Date() },
    { code: 'HR', name: 'Human Resource', createdAt: new Date(), updatedAt: new Date() },
  ]);
  const deptIds: Record<string, string> = {
    Technology: String(deptDocs.insertedIds[0]),
    'Human Resource': String(deptDocs.insertedIds[1]),
  };

  const locDoc = await db.collection('office_locations').insertOne({
    code: 'HO-BLR',
    name: 'Head Office',
    city: 'Bengaluru',
    timezone: 'Asia/Kolkata',
    active: true,
    // placeholder ranges so local check-in works; admin adds office IPs in settings
    ipRanges: ['127.0.0.1', '::1'],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const locationId = String(locDoc.insertedId);

  await db.collection('attendance_policies').insertOne({
    shiftStart: '09:30', graceMinutes: 30, halfDayAfterMinutes: 60, minHoursFullDay: 480,
    workweek: [1, 2, 3, 4, 5], wfhRequiresApproval: true, autoHalfDayBelowMinHours: true,
    autoDeductLeaveOnHalfDay: false, meta: {}, createdAt: new Date(), updatedAt: new Date(),
  });
  await db.collection('wfh_policies').insertOne({
    annualDays: 15, maxConsecutiveWorkingDays: 3, managerApprovalRequired: true,
    prorateByJoiningMonth: true, noOverlapWithLeave: true, effectiveYear: year,
    createdAt: new Date(), updatedAt: new Date(),
  });
  for (const y of [year, year - 1]) {
    await db.collection('holiday_calendars').insertOne({
      year: y,
      holidays: y === 2026
        ? [
            { date: '2026-01-01', name: "New Year's Day" }, { date: '2026-01-26', name: 'Republic Day' },
            { date: '2026-03-04', name: 'Holi' }, { date: '2026-03-21', name: 'Eid-ul-Fitr' },
            { date: '2026-04-14', name: 'Ambedkar Jayanti' }, { date: '2026-05-01', name: 'Maharashtra Day' },
            { date: '2026-08-15', name: 'Independence Day' }, { date: '2026-10-02', name: 'Gandhi Jayanti' },
            { date: '2026-10-20', name: 'Diwali' }, { date: '2026-12-25', name: 'Christmas' },
          ]
        : [
            { date: '2025-01-01', name: "New Year's Day" }, { date: '2025-01-26', name: 'Republic Day' },
            { date: '2025-08-15', name: 'Independence Day' }, { date: '2025-10-02', name: 'Gandhi Jayanti' },
            { date: '2025-12-25', name: 'Christmas' },
          ],
      createdAt: new Date(), updatedAt: new Date(),
    });
  }
  const leaveTypes = await db.collection('leave_types').insertMany([
    { code: 'PL', name: 'Privilege Leave', accrualPerMonth: 1.5, annualQuota: 18, paid: true, allowHalfDay: true, accrueDuringProbation: true, usableDuringProbation: true, requireManagerApproval: true, requireHrApproval: false, allowNegativeBalance: false, colorHex: '#2563EB', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'SL', name: 'Sick Leave', accrualPerMonth: 1, annualQuota: 12, paid: true, allowHalfDay: true, accrueDuringProbation: true, usableDuringProbation: true, requireManagerApproval: true, requireHrApproval: false, allowNegativeBalance: false, colorHex: '#DC2626', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'CL', name: 'Casual Leave', accrualPerMonth: 0.5, annualQuota: 6, paid: true, allowHalfDay: true, accrueDuringProbation: true, usableDuringProbation: true, requireManagerApproval: true, requireHrApproval: true, allowNegativeBalance: false, colorHex: '#F59E0B', active: true, createdAt: new Date(), updatedAt: new Date() },
  ]);
  const plId = String(leaveTypes.insertedIds[0]);
  const catDocs = await db.collection('expense_categories').insertMany([
    { code: 'TRVL', name: 'Travel', perClaimLimit: 25000, monthlyLimit: 0, annualLimit: 150000, requiresInvoice: true, maxAgeDays: 30, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'LCL', name: 'Local Transport', perClaimLimit: 2000, monthlyLimit: 4000, annualLimit: 0, requiresInvoice: true, maxAgeDays: 30, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'MEAL', name: 'Meals (business)', perClaimLimit: 1500, monthlyLimit: 3000, annualLimit: 0, requiresInvoice: true, maxAgeDays: 15, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'INET', name: 'Home Internet', perClaimLimit: 1500, monthlyLimit: 1500, annualLimit: 18000, requiresInvoice: true, maxAgeDays: 45, applicableEmploymentTypes: ['FULL_TIME'], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'SWFT', name: 'Software Subscription', perClaimLimit: 10000, monthlyLimit: 0, annualLimit: 60000, requiresInvoice: true, maxAgeDays: 60, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'OTHR', name: 'Other', perClaimLimit: 5000, monthlyLimit: 0, annualLimit: 0, requiresInvoice: true, maxAgeDays: 30, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
  ]);
  void catDocs;
  await db.collection('document_templates').insertMany(
    DEFAULT_TEMPLATES.map((t) => ({ ...t, version: 1, active: true, createdAt: new Date(), updatedAt: new Date() })),
  );
  await db.collection('email_templates').countDocuments().catch(() => 0);
  await db.collection('vibes_badges').insertMany(
    DEFAULT_BADGES.map((b) => ({ ...b, active: true, createdAt: new Date(), updatedAt: new Date() })),
  );
  await db.collection('vibes_scoring_policies').insertOne({
    version: 1, active: true,
    weights: { thankYouReceived: 10, goodJobManager: 30, goodJobHr: 30, milestonePublished: 20, challengeVerified: 25 },
    createdAt: new Date(), updatedAt: new Date(),
  });
  const now = new Date();
  const qm = Math.floor(now.getUTCMonth() / 3) * 3;
  await db.collection('performance_cycles').insertOne({
    name: `Q${Math.floor(now.getUTCMonth() / 3) + 1} ${year}`, type: 'QUARTERLY',
    startDate: `${year}-${String(qm + 1).padStart(2, '0')}-01`, endDate: now.toISOString().slice(0, 10),
    status: 'ACTIVE',
    categories: [
      { name: 'Quality of Work', weight: 25 }, { name: 'Delivery and Timelines', weight: 25 },
      { name: 'Technical / Role Competency', weight: 20 }, { name: 'Collaboration', weight: 15 },
      { name: 'Ownership', weight: 15 },
    ],
    createdAt: new Date(), updatedAt: new Date(),
  });

  // ---------- people ----------
  const wb = XLSX.readFile(XLSX_PATH);
  const rows = XLSX.utils.sheet_to_json<any>(wb.Sheets[wb.SheetNames[0]], { defval: null });
  console.log(`Importing ${rows.length} employees from ${XLSX_PATH}…`);

  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const employeeIds: Record<string, string> = {}; // by work email
  const userIds: Record<string, string> = {};
  let invited = 0;

  const SHUBHAM_EMAIL = 'shubhamb@replaice.co';
  const SONIYA_EMAIL = 'soniyav@replaice.co';

  interface Pending { empId: string; mgrEmail: string }
  const pendingLinks: Pending[] = [];
  const pendingSecondary: Pending[] = [];

  async function createPerson(p: {
    employeeCode: string; fullName: string; email: string; designation: string; dept?: string;
    joining: Date; employmentType?: string; status?: string; gender?: string; dob?: Date;
    personalEmail?: string; mobile?: string; address?: any; confidential?: any; workLocation?: any;
    roles: string[]; accountStatus: 'ACTIVE' | 'INVITED'; managerEmail?: string | null; leadershipLevel?: string;
    secondaryManagerEmail?: string | null;
  }) {
    const joining = p.joining;
    const probationEnd = new Date(joining);
    probationEnd.setUTCMonth(probationEnd.getUTCMonth() + PROBATION_MONTHS);
    const status = p.status || (probationEnd < new Date() ? 'CONFIRMED' : 'PROBATION');
    const userDoc = await db.collection('users').insertOne({
      email: p.email.toLowerCase(),
      passwordHash,
      name: p.fullName,
      roles: p.roles,
      status: p.accountStatus,
      ...(p.accountStatus === 'INVITED' ? { activationToken: token() } : {}),
      preferences: {},
      createdAt: new Date(), updatedAt: new Date(),
    });
    const empDoc = await db.collection('employees').insertOne({
      employeeCode: p.employeeCode,
      userId: String(userDoc.insertedId),
      fullName: p.fullName,
      preferredName: p.fullName.split(' ')[0],
      personalEmail: p.personalEmail || undefined,
      officialEmail: p.email.toLowerCase(),
      mobile: p.mobile || undefined,
      dob: p.dob || undefined,
      gender: p.gender || undefined,
      address: p.address || undefined,
      departmentId: p.dept ? deptIds[p.dept] : undefined,
      designation: p.designation,
      employmentType: p.employmentType || 'FULL_TIME',
      leadershipLevel: p.leadershipLevel,
      joiningDate: joining,
      probationMonths: PROBATION_MONTHS,
      probationEndDate: probationEnd,
      confirmationDate: status === 'CONFIRMED' ? probationEnd : undefined,
      locationId,
      status,
      confidential: p.confidential || {},
      workLocation: p.workLocation || undefined,
      profileChangeRequests: [],
      archived: false,
      createdAt: new Date(), updatedAt: new Date(),
    });
    await db.collection('users').updateOne(
      { _id: userDoc.insertedId },
      { $set: { employeeId: String(empDoc.insertedId) } },
    );
    employeeIds[p.email.toLowerCase()] = String(empDoc.insertedId);
    userIds[p.email.toLowerCase()] = String(userDoc.insertedId);
    if (p.managerEmail) pendingLinks.push({ empId: String(empDoc.insertedId), mgrEmail: p.managerEmail.toLowerCase() });
    if (p.secondaryManagerEmail) pendingSecondary.push({ empId: String(empDoc.insertedId), mgrEmail: p.secondaryManagerEmail.toLowerCase() });
    if (p.accountStatus === 'INVITED') invited++;
  }

  // --- Santu Maity: Director, Super Admin, top of the org ---
  await createPerson({
    employeeCode: 'RTPL0001', fullName: 'Santu Maity', email: 'sm@replaice.co',
    designation: 'Director', dept: 'Technology', joining: new Date('2025-04-01T00:00:00Z'),
    status: 'CONFIRMED', gender: 'Male', leadershipLevel: 'DIRECTOR',
    roles: ['EMPLOYEE', 'SUPER_ADMIN', 'LEADERSHIP'], accountStatus: 'ACTIVE',
  });

  // --- Rajiv Pathak: second Director, org root (same level as Santu) ---
  await createPerson({
    employeeCode: 'RTPL0002', fullName: 'Rajiv Pathak', email: 'rajiv@replaice.co',
    designation: 'Director', dept: 'Technology', joining: new Date('2025-04-01T00:00:00Z'),
    status: 'CONFIRMED', gender: 'Male', leadershipLevel: 'DIRECTOR',
    roles: ['EMPLOYEE', 'SUPER_ADMIN', 'LEADERSHIP'], accountStatus: 'ACTIVE',
  });

  // --- sheet employees ---
  for (const raw of rows) {
    const r: Record<string, any> = raw;
    const email = String(r['Work Email'] || '').toLowerCase();
    const fullName = [r['First Name'], r['Middle Name'], r['Last Name']].filter(Boolean).join(' ');
    const joining = excelDate(Number(r['Date of Joining']));
    const isShubham = email === SHUBHAM_EMAIL;
    const isSoniya = email === SONIYA_EMAIL;
    const isIntern = String(r['Designation'] || '').toLowerCase().includes('intern');
    let isExited = String(r['Employee Status'] || '').toLowerCase() === 'exited';
    if (isSoniya) isExited = false; // HR admin per Director's instruction (sheet status is stale)

    let secondaryManagerEmail: string | null = null;
    let roles = ['EMPLOYEE'];
    let accountStatus: 'ACTIVE' | 'INVITED' = 'INVITED'; // no invitation emails sent now
    let managerEmail: string | null = 'sm@replaice.co'; // everyone under Santu…
    if (isShubham) { roles = ['EMPLOYEE', 'MANAGER']; accountStatus = 'ACTIVE'; }
    else if (isSoniya) { roles = ['EMPLOYEE', 'HR_ADMIN']; accountStatus = 'ACTIVE'; }
    else managerEmail = SHUBHAM_EMAIL; // …the rest under Shubham
    if (isShubham) secondaryManagerEmail = 'rajiv@replaice.co'; // PM serves both directors

    await createPerson({
      employeeCode: String(r['Employee Number']),
      fullName,
      email,
      designation: r['Designation'],
      dept: r['Department'],
      joining,
      employmentType: isIntern ? 'INTERN' : 'FULL_TIME',
      status: isExited ? 'EXITED' : undefined,
      gender: r['Gender'] || undefined,
      dob: r['Date of Birth'] ? excelDate(Number(r['Date of Birth'])) : undefined,
      personalEmail: r['Personal Email'] || undefined,
      mobile: r['Mobile Number'] != null ? String(r['Mobile Number']) : undefined,
      address: {
        line1: r['Personal AddressLine1'] || undefined,
        line2: r['Personal AddressLine2'] || undefined,
        city: r['Personal City'] || undefined,
        state: r['Personal StateCode'] || undefined,
        pincode: r['Personal PostalCode'] != null ? String(r['Personal PostalCode']) : undefined,
        country: r['Personal Country'] || undefined,
      },
      confidential: {
        panNumber: r['PAN Number'] || undefined,
        fatherName: r['Father Name'] || undefined,
        differentlyAbled: r['Differently Abled Type'] || undefined,
      },
      workLocation: {
        name: r['Worklocation Name'] || undefined,
        addressLine1: r['Worklocation AddressLine1'] || undefined,
        addressLine2: r['Worklocation AddressLine2'] || undefined,
        city: r['Worklocation City'] || undefined,
        state: r['Worklocation StateCode'] || undefined,
        country: r['Worklocation Country'] || undefined,
        postalCode: r['Worklocation PostalCode'] != null ? String(r['Worklocation PostalCode']) : undefined,
      },
      roles,
      accountStatus,
      managerEmail,
    });
  }

  // reporting lines (second pass)
  for (const link of pendingLinks) {
    await db.collection('employees').updateOne(
      { _id: new mongoose.Types.ObjectId(link.empId) },
      { $set: { managerId: employeeIds[link.mgrEmail] } },
    );
  }
  for (const link of pendingSecondary) {
    await db.collection('employees').updateOne(
      { _id: new mongoose.Types.ObjectId(link.empId) },
      { $set: { secondaryManagerId: employeeIds[link.mgrEmail] } },
    );
  }
  // department heads
  await db.collection('departments').updateOne(
    { _id: new mongoose.Types.ObjectId(deptIds['Technology']) },
    { $set: { headEmployeeId: employeeIds[SHUBHAM_EMAIL] } },
  );
  await db.collection('departments').updateOne(
    { _id: new mongoose.Types.ObjectId(deptIds['Human Resource']) },
    { $set: { headEmployeeId: employeeIds[SONIYA_EMAIL] } },
  );

  // leave accrual ledger from joining (PL/SL/CL per completed month, prorated)
  const ledger: any[] = [];
  const nowUtc = new Date();
  const allEmployees = await db.collection('employees').find({}).toArray();
  const typeByCode: Record<string, string> = {
    PL: plId, SL: String(leaveTypes.insertedIds[1]), CL: String(leaveTypes.insertedIds[2]),
  };
  for (const e of allEmployees) {
    if (e.status === 'EXITED') continue;
    const joined = new Date(e.joiningDate);
    for (const [code, typeId] of Object.entries(typeByCode)) {
      const perMonth = code === 'PL' ? 1.5 : code === 'SL' ? 1 : 0.5;
      let m = new Date(Date.UTC(joined.getUTCFullYear(), joined.getUTCMonth(), 1));
      while (m <= nowUtc) {
        const period = m.toISOString().slice(0, 7);
        let amount = perMonth;
        if (m.getTime() === Date.UTC(joined.getUTCFullYear(), joined.getUTCMonth(), 1)) {
          const daysInMonth = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0)).getUTCDate();
          amount = Math.round((perMonth * (daysInMonth - joined.getUTCDate() + 1)) / daysInMonth * 100) / 100;
        }
        ledger.push({
          employeeId: String(e._id), leaveTypeId: typeId, date: `${period}-01`, type: 'ACCRUAL',
          days: amount, uniqueRef: `${String(e._id)}:${code}:${period}`, note: `Accrual ${period}`,
          createdBy: 'import', createdAt: new Date(), updatedAt: new Date(),
        });
        m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
      }
    }
  }
  await db.collection('leave_ledger').insertMany(ledger);

  console.log('\n✅ Import complete:');
  console.log(`   Employees: ${allEmployees.length} (from sheet: ${rows.length} + Santu Maity)`);
  console.log(`   Active accounts: 3 (Santu=Super Admin, Shubham=Manager, Soniya=HR) — password: ${PASSWORD}`);
  console.log(`   Invited (no email sent, awaiting admin invite): ${invited}`);
  console.log(`   Ledger entries: ${ledger.length}`);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Seed script — Replaice Team HRMS
 * Creates: departments, locations, leave types, WFH + attendance policy,
 * holidays, expense categories, document templates, 30 employees + users,
 * performance cycle + goals, policies, announcements, sample requests.
 *
 * Run: npm --workspace backend run seed
 */
import 'reflect-metadata';
import 'dotenv/config';
import mongoose from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { DEFAULT_TEMPLATES } from '../modules/documents/documents.service';
import { DEFAULT_BADGES } from '../modules/team-vibes/vibes-badge.service';

const uri = (process.env.MONGODB_URI || '').replace(
  /\/[^/?]+(\?|$)/,
  `/${process.env.DB_NAME || 'replaice-team-db'}$1`,
);

const PASSWORD = 'Password@123';

const DEPARTMENTS = [
  { code: 'ENG', name: 'Engineering' },
  { code: 'PROD', name: 'Product' },
  { code: 'QA', name: 'Quality Assurance' },
  { code: 'DES', name: 'Design' },
  { code: 'HR', name: 'Human Resources' },
  { code: 'OPS', name: 'Operations' },
  { code: 'FIN', name: 'Finance' },
];

const LOCATIONS = [
  {
    code: 'PUNE',
    name: 'Replaice HQ — Pune',
    city: 'Pune',
    timezone: 'Asia/Kolkata',
    ipRanges: ['103.21.58.0/24', '49.207.180.0/24', '127.0.0.1', '::1'],
  },
  {
    code: 'BLR',
    name: 'Replaice Bengaluru',
    city: 'Bengaluru',
    timezone: 'Asia/Kolkata',
    ipRanges: ['103.87.14.0/24'],
  },
];

// 30 employees. managerIdx refers to index in this array (CEO = 0).
// roles: extra portal roles beyond EMPLOYEE.
const PEOPLE: {
  name: string;
  email: string;
  designation: string;
  dept: string;
  managerIdx: number | null;
  joining: string;
  type?: string;
  probationMonths?: number;
  roles?: string[];
  dob?: string;
  ctc?: number;
}[] = [
  { name: 'Ananya Sharma', email: 'ananya.sharma@replaicetech.com', designation: 'Chief Executive Officer', dept: 'OPS', managerIdx: null, joining: '2021-04-01', roles: ['EMPLOYEE', 'LEADERSHIP', 'SUPER_ADMIN'], dob: '1986-03-14', ctc: 9600000 },
  { name: 'Rahul Verma', email: 'rahul.verma@replaicetech.com', designation: 'VP Engineering', dept: 'ENG', managerIdx: 0, joining: '2021-06-15', roles: ['EMPLOYEE', 'MANAGER', 'LEADERSHIP'], dob: '1988-07-22', ctc: 7200000 },
  { name: 'Priya Nair', email: 'sm@replaice.co', designation: 'HR Manager', dept: 'HR', managerIdx: 0, joining: '2021-08-02', roles: ['EMPLOYEE', 'HR_ADMIN'], dob: '1990-01-30', ctc: 2400000 },
  { name: 'Vikram Singh', email: 'vikram.singh@replaicetech.com', designation: 'Product Manager', dept: 'PROD', managerIdx: 0, joining: '2022-01-10', roles: ['EMPLOYEE', 'MANAGER'], dob: '1989-11-05', ctc: 3600000 },
  { name: 'Meera Iyer', email: 'shubhamb@replaice.co', designation: 'Engineering Manager — Platform', dept: 'ENG', managerIdx: 1, joining: '2022-02-21', roles: ['EMPLOYEE', 'MANAGER'], dob: '1991-09-18', ctc: 4800000 },
  { name: 'Arjun Mehta', email: 'arjun.mehta@replaicetech.com', designation: 'Engineering Manager — Applications', dept: 'ENG', managerIdx: 1, joining: '2022-05-09', roles: ['EMPLOYEE', 'MANAGER'], dob: '1987-12-02', ctc: 4600000 },
  { name: 'Kavya Reddy', email: 'kavya.reddy@replaicetech.com', designation: 'QA Lead', dept: 'QA', managerIdx: 1, joining: '2022-07-11', roles: ['EMPLOYEE', 'MANAGER'], dob: '1993-04-25', ctc: 3000000 },
  { name: 'Rohan Joshi', email: 'rohan.joshi@replaicetech.com', designation: 'Senior Product Designer', dept: 'DES', managerIdx: 3, joining: '2022-09-05', roles: ['EMPLOYEE', 'MANAGER'], dob: '1992-06-08', ctc: 2800000 },
  { name: 'Sanjay Kulkarni', email: 'sanjay.kulkarni@replaicetech.com', designation: 'Finance Manager', dept: 'FIN', managerIdx: 0, joining: '2022-10-17', roles: ['EMPLOYEE', 'FINANCE', 'MANAGER'], dob: '1985-02-11', ctc: 2200000 },
  { name: 'Deepa Menon', email: 'deepa.menon@replaicetech.com', designation: 'Operations Lead', dept: 'OPS', managerIdx: 0, joining: '2023-01-09', roles: ['EMPLOYEE', 'MANAGER'], dob: '1990-08-30', ctc: 2000000 },
  { name: 'Suresh Patil', email: 'suresh.patil@replaicetech.com', designation: 'Senior Backend Engineer', dept: 'ENG', managerIdx: 4, joining: '2022-03-14', dob: '1994-05-19', ctc: 3200000 },
  { name: 'Anita Desai', email: 'anita.desai@replaicetech.com', designation: 'Backend Engineer', dept: 'ENG', managerIdx: 4, joining: '2023-02-06', dob: '1995-10-12', ctc: 2200000 },
  { name: 'Karan Malhotra', email: 'karan.malhotra@replaicetech.com', designation: 'Frontend Engineer', dept: 'ENG', managerIdx: 4, joining: '2023-04-03', dob: '1996-01-27', ctc: 2100000 },
  { name: 'Pooja Hegde', email: 'pooja.hegde@replaicetech.com', designation: 'Frontend Engineer', dept: 'ENG', managerIdx: 5, joining: '2023-06-12', dob: '1997-03-03', ctc: 1800000 },
  { name: 'Nikhil Rao', email: 'nikhil.rao@replaicetech.com', designation: 'DevOps Engineer', dept: 'ENG', managerIdx: 4, joining: '2023-08-21', dob: '1993-12-15', ctc: 3000000 },
  { name: 'Shreya Bose', email: 'shreya.bose@replaicetech.com', designation: 'Data Engineer', dept: 'ENG', managerIdx: 5, joining: '2024-01-15', dob: '1995-07-07', ctc: 2600000 },
  { name: 'Amit Kumar', email: 'amit.kumar@replaicetech.com', designation: 'Mobile Engineer', dept: 'ENG', managerIdx: 5, joining: '2024-03-04', dob: '1994-09-21', ctc: 2400000 },
  { name: 'Tanvi Shah', email: 'tanvi.shah@replaicetech.com', designation: 'QA Engineer', dept: 'QA', managerIdx: 6, joining: '2023-05-15', dob: '1996-11-11', ctc: 1600000 },
  { name: 'Manish Gupta', email: 'manish.gupta@replaicetech.com', designation: 'QA Engineer', dept: 'QA', managerIdx: 6, joining: '2023-09-11', dob: '1995-02-14', ctc: 1600000 },
  { name: 'Ritika Chopra', email: 'ritika.chopra@replaicetech.com', designation: 'Automation QA Engineer', dept: 'QA', managerIdx: 6, joining: '2024-06-10', dob: '1997-08-19', ctc: 1800000, probationMonths: 6 },
  { name: 'Farhan Khan', email: 'farhan.khan@replaicetech.com', designation: 'UI/UX Designer', dept: 'DES', managerIdx: 7, joining: '2023-11-06', dob: '1994-04-04', ctc: 1700000 },
  { name: 'Lakshmi Pillai', email: 'lakshmi.pillai@replaicetech.com', designation: 'Product Designer', dept: 'DES', managerIdx: 7, joining: '2024-02-19', dob: '1996-06-24', ctc: 1800000 },
  { name: 'Aditya Naik', email: 'aditya.naik@replaicetech.com', designation: 'Associate Product Manager', dept: 'PROD', managerIdx: 3, joining: '2023-07-03', dob: '1995-05-15', ctc: 2000000 },
  { name: 'Neha Kulkarni', email: 'neha.kulkarni@replaicetech.com', designation: 'Product Analyst', dept: 'PROD', managerIdx: 3, joining: '2024-04-08', dob: '1997-01-09', ctc: 1500000 },
  { name: 'Divya Raman', email: 'divya.raman@replaicetech.com', designation: 'HR Executive', dept: 'HR', managerIdx: 2, joining: '2023-03-20', dob: '1996-09-09', ctc: 900000 },
  { name: 'Harish Bhat', email: 'harish.bhat@replaicetech.com', designation: 'HR — Talent Acquisition', dept: 'HR', managerIdx: 2, joining: '2024-05-13', dob: '1993-10-10', ctc: 1000000 },
  { name: 'Sneha Kamath', email: 'sneha.kamath@replaicetech.com', designation: 'Finance Executive', dept: 'FIN', managerIdx: 8, joining: '2023-10-02', dob: '1995-12-01', ctc: 850000 },
  { name: 'Ravi Shankar', email: 'ravi.shankar@replaicetech.com', designation: 'Accounts Executive', dept: 'FIN', managerIdx: 8, joining: '2024-07-01', dob: '1996-03-21', ctc: 780000 },
  { name: 'Gaurav Deshpande', email: 'gaurav.deshpande@replaicetech.com', designation: 'IT Support Engineer', dept: 'OPS', managerIdx: 9, joining: '2023-06-19', dob: '1994-08-08', ctc: 950000 },
  { name: 'Ishaani Roy', email: 'ishaani.roy@replaicetech.com', designation: 'Engineering Intern', dept: 'ENG', managerIdx: 4, joining: '2025-09-01', type: 'INTERN', probationMonths: 3, dob: '2003-11-20', ctc: 360000 },
];

const HOLIDAYS_2026 = [
  { date: '2026-01-01', name: "New Year's Day" },
  { date: '2026-01-26', name: 'Republic Day' },
  { date: '2026-03-04', name: 'Holi' },
  { date: '2026-03-21', name: 'Eid-ul-Fitr' },
  { date: '2026-04-14', name: 'Ambedkar Jayanti' },
  { date: '2026-05-01', name: 'Maharashtra Day' },
  { date: '2026-08-15', name: 'Independence Day' },
  { date: '2026-10-02', name: 'Gandhi Jayanti' },
  { date: '2026-10-20', name: 'Diwali' },
  { date: '2026-11-08', name: 'Diwali (Bonus)' },
  { date: '2026-12-25', name: 'Christmas' },
];

async function main() {
  console.log('Connecting to MongoDB…');
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  if (!db) throw new Error('No db');

  console.log('Dropping existing collections…');
  const collections = await db.listCollections().toArray();
  for (const c of collections) {
    await db.dropCollection(c.name).catch(() => undefined);
  }

  const deptIds: Record<string, string> = {};
  const deptDocs = await db.collection('departments').insertMany(
    DEPARTMENTS.map((d) => ({ ...d, createdAt: new Date(), updatedAt: new Date() })),
  );
  for (const d of DEPARTMENTS) deptIds[d.code] = String(deptDocs.insertedIds[DEPARTMENTS.indexOf(d)]);

  const locDocs = await db.collection('office_locations').insertMany(
    LOCATIONS.map((l) => ({ ...l, active: true, createdAt: new Date(), updatedAt: new Date() })),
  );
  const puneId = String(locDocs.insertedIds[0]);
  const blrId = String(locDocs.insertedIds[1]);

  // Policies
  await db.collection('attendance_policies').insertOne({
    shiftStart: '09:30',
    graceMinutes: 30,
    halfDayAfterMinutes: 60,
    minHoursFullDay: 480,
    workweek: [1, 2, 3, 4, 5],
    wfhRequiresApproval: true,
    autoHalfDayBelowMinHours: true,
    autoDeductLeaveOnHalfDay: false,
    meta: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.collection('wfh_policies').insertOne({
    annualDays: 15,
    maxConsecutiveWorkingDays: 3,
    managerApprovalRequired: true,
    prorateByJoiningMonth: true,
    noOverlapWithLeave: true,
    effectiveYear: new Date().getUTCFullYear(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.collection('holiday_calendars').insertOne({
    year: 2026,
    holidays: HOLIDAYS_2026,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.collection('holiday_calendars').insertOne({
    year: 2025,
    holidays: [
      { date: '2025-01-01', name: "New Year's Day" },
      { date: '2025-01-26', name: 'Republic Day' },
      { date: '2025-08-15', name: 'Independence Day' },
      { date: '2025-10-02', name: 'Gandhi Jayanti' },
      { date: '2025-12-25', name: 'Christmas' },
    ],
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const leaveTypeDocs = await db.collection('leave_types').insertMany([
    { code: 'PL', name: 'Privilege Leave', accrualPerMonth: 1.5, annualQuota: 18, paid: true, allowHalfDay: true, accrueDuringProbation: true, usableDuringProbation: true, requireManagerApproval: true, requireHrApproval: false, allowNegativeBalance: false, colorHex: '#2563EB', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'SL', name: 'Sick Leave', accrualPerMonth: 1, annualQuota: 12, paid: true, allowHalfDay: true, accrueDuringProbation: true, usableDuringProbation: true, requireManagerApproval: true, requireHrApproval: false, allowNegativeBalance: false, colorHex: '#DC2626', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'CL', name: 'Casual Leave', accrualPerMonth: 0.5, annualQuota: 6, paid: true, allowHalfDay: true, accrueDuringProbation: true, usableDuringProbation: true, requireManagerApproval: true, requireHrApproval: true, allowNegativeBalance: false, colorHex: '#F59E0B', active: true, createdAt: new Date(), updatedAt: new Date() },
  ]);
  const leaveTypeIds: Record<string, string> = {
    PL: String(leaveTypeDocs.insertedIds[0]),
    SL: String(leaveTypeDocs.insertedIds[1]),
    CL: String(leaveTypeDocs.insertedIds[2]),
  };

  const catDocs = await db.collection('expense_categories').insertMany([
    { code: 'TRVL', name: 'Travel', perClaimLimit: 25000, monthlyLimit: 0, annualLimit: 150000, requiresInvoice: true, maxAgeDays: 30, applicableEmploymentTypes: [], currency: 'INR', taxTreatment: 'GST-eligible', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'LCL', name: 'Local Transport', perClaimLimit: 2000, monthlyLimit: 4000, annualLimit: 0, requiresInvoice: true, maxAgeDays: 30, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'MEAL', name: 'Meals (business)', perClaimLimit: 1500, monthlyLimit: 3000, annualLimit: 0, requiresInvoice: true, maxAgeDays: 15, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'STAY', name: 'Accommodation', perClaimLimit: 8000, monthlyLimit: 0, annualLimit: 100000, requiresInvoice: true, maxAgeDays: 30, applicableEmploymentTypes: [], currency: 'INR', taxTreatment: 'GST-eligible', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'INET', name: 'Home Internet', perClaimLimit: 1500, monthlyLimit: 1500, annualLimit: 18000, requiresInvoice: true, maxAgeDays: 45, applicableEmploymentTypes: ['FULL_TIME'], currency: 'INR', taxTreatment: 'tax-exempt-per-policy', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'MOBL', name: 'Mobile Bill', perClaimLimit: 1000, monthlyLimit: 1000, annualLimit: 12000, requiresInvoice: true, maxAgeDays: 45, applicableEmploymentTypes: ['FULL_TIME'], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'SUPP', name: 'Office Supplies', perClaimLimit: 5000, monthlyLimit: 0, annualLimit: 20000, requiresInvoice: true, maxAgeDays: 60, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'SWFT', name: 'Software Subscription', perClaimLimit: 10000, monthlyLimit: 0, annualLimit: 60000, requiresInvoice: true, maxAgeDays: 60, applicableEmploymentTypes: [], currency: 'INR', taxTreatment: 'GST-eligible', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'TRNG', name: 'Training / Certification', perClaimLimit: 50000, monthlyLimit: 0, annualLimit: 100000, requiresInvoice: true, maxAgeDays: 90, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
    { code: 'OTHR', name: 'Other', perClaimLimit: 5000, monthlyLimit: 0, annualLimit: 0, requiresInvoice: true, maxAgeDays: 30, applicableEmploymentTypes: [], currency: 'INR', active: true, createdAt: new Date(), updatedAt: new Date() },
  ]);
  const catIds: Record<string, string> = {};
  ['TRVL','LCL','MEAL','STAY','INET','MOBL','SUPP','SWFT','TRNG','OTHR'].forEach((code, i) => {
    catIds[code] = String(catDocs.insertedIds[i]);
  });

  // Employees + users
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const employeeIds: string[] = [];
  const userIds: string[] = [];
  const empByDept: Record<string, string[]> = {};

  for (let i = 0; i < PEOPLE.length; i++) {
    const p = PEOPLE[i];
    const employeeCode = `EMP-${String(i + 1).padStart(4, '0')}`;
    const joiningDate = new Date(`${p.joining}T00:00:00Z`);
    const probationMonths = p.probationMonths ?? 6;
    const probationEndDate = new Date(joiningDate);
    probationEndDate.setUTCMonth(probationEndDate.getUTCMonth() + probationMonths);
    const confirmed = joiningDate < new Date(Date.now() - probationMonths * 31 * 86400000);
    const locationId = i % 3 === 2 ? blrId : puneId;
    const userDoc = await db.collection('users').insertOne({
      email: p.email,
      passwordHash,
      name: p.name,
      roles: p.roles || ['EMPLOYEE'],
      status: 'ACTIVE',
      preferences: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const empDoc = await db.collection('employees').insertOne({
      employeeCode,
      userId: String(userDoc.insertedId),
      fullName: p.name,
      preferredName: p.name.split(' ')[0],
      personalEmail: `${p.email.split('@')[0]}@gmail.com`,
      mobile: `+91 9${String(700000000 + i * 111111).slice(0, 9)}`,
      dob: p.dob ? new Date(`${p.dob}T00:00:00Z`) : undefined,
      address: { city: i % 3 === 2 ? 'Bengaluru' : 'Pune', state: i % 3 === 2 ? 'Karnataka' : 'Maharashtra', country: 'India' },
      emergencyContact: { name: 'Family contact', relation: 'Family', phone: '+91 9800000000' },
      officialEmail: p.email,
      departmentId: deptIds[p.dept],
      designation: p.designation,
      employmentType: p.type || 'FULL_TIME',
      joiningDate,
      probationMonths,
      probationEndDate,
      confirmationDate: confirmed ? probationEndDate : undefined,
      managerId: p.managerIdx !== null ? undefined : undefined, // set below
      locationId,
      status: confirmed ? 'CONFIRMED' : 'PROBATION',
      confidential: {
        annualCtc: p.ctc || 1200000,
        bankName: 'HDFC Bank',
        bankAccountNumber: `50100${String(1000000 + i)}`,
        bankIfsc: 'HDFC0000123',
        panNumber: `ABCDE${String(1000 + i)}F`,
      },
      profileChangeRequests: [],
      archived: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    employeeIds.push(String(empDoc.insertedId));
    userIds.push(String(userDoc.insertedId));
    (empByDept[p.dept] = empByDept[p.dept] || []).push(String(empDoc.insertedId));
    await db.collection('users').updateOne(
      { _id: userDoc.insertedId },
      { $set: { employeeId: String(empDoc.insertedId) } },
    );
  }

  // reporting lines (second pass — avoids forward references)
  for (let i = 0; i < PEOPLE.length; i++) {
    const mgrIdx = PEOPLE[i].managerIdx;
    if (mgrIdx !== null && mgrIdx !== undefined) {
      await db.collection('employees').updateOne(
        { _id: new mongoose.Types.ObjectId(employeeIds[i]) },
        { $set: { managerId: employeeIds[mgrIdx] } },
      );
    }
  }
  // department heads
  const headMap: Record<string, number> = { OPS: 0, ENG: 1, HR: 2, PROD: 3, QA: 6, DES: 7, FIN: 8 };
  for (const [code, idx] of Object.entries(headMap)) {
    await db.collection('departments').updateOne(
      { _id: new mongoose.Types.ObjectId(deptIds[code]) },
      { $set: { headEmployeeId: employeeIds[idx] } },
    );
  }

  // Leave ledger: historical accrual for the current year + some usage
  const year = new Date().getUTCFullYear();
  const currentMonth = new Date().getUTCMonth();
  const ledger: any[] = [];
  for (let i = 0; i < PEOPLE.length; i++) {
    const joining = new Date(`${PEOPLE[i].joining}T00:00:00Z`);
    for (let m = 0; m <= currentMonth; m++) {
      const period = `${year}-${String(m + 1).padStart(2, '0')}`;
      const periodStart = new Date(Date.UTC(year, m, 1));
      if (joining > periodStart) continue;
      for (const [code, type] of Object.entries(leaveTypeIds) as [string, string][]) {
        const perMonth = code === 'PL' ? 1.5 : code === 'SL' ? 1 : 0.5;
        ledger.push({
          employeeId: employeeIds[i],
          leaveTypeId: type,
          date: `${period}-01`,
          type: 'ACCRUAL',
          days: perMonth,
          uniqueRef: `${employeeIds[i]}:${code}:${period}`,
          note: `Monthly accrual ${period}`,
          createdBy: 'seed',
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }
    }
  }
  await db.collection('leave_ledger').insertMany(ledger);

  // Sample leave requests (pending + approved)
  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const plusDays = (n: number) => {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() + n);
    return iso(d);
  };
  const plId = leaveTypeIds.PL;
  await db.collection('leave_requests').insertMany([
    { employeeId: employeeIds[12], leaveTypeId: plId, startDate: plusDays(7), endDate: plusDays(9), halfDay: false, days: 3, reason: 'Family function out of town', status: 'PENDING_MANAGER', approvals: [], createdAt: new Date(), updatedAt: new Date() },
    { employeeId: employeeIds[17], leaveTypeId: plId, startDate: plusDays(5), endDate: plusDays(5), halfDay: true, days: 0.5, reason: 'Bank work', status: 'PENDING_MANAGER', approvals: [], createdAt: new Date(), updatedAt: new Date() },
    { employeeId: employeeIds[11], leaveTypeId: leaveTypeIds.SL, startDate: plusDays(-3), endDate: plusDays(-2), halfDay: false, days: 2, reason: 'Fever', status: 'APPROVED', approvals: [{ stage: 'MANAGER', decision: 'APPROVED', comment: 'Get well soon', at: new Date() }], createdAt: new Date(), updatedAt: new Date() },
    { employeeId: employeeIds[13], leaveTypeId: leaveTypeIds.CL, startDate: plusDays(10), endDate: plusDays(10), halfDay: true, days: 0.5, reason: 'Property registration at the sub-registrar office', status: 'PENDING_HR', approvals: [{ stage: 'MANAGER', decision: 'APPROVED', comment: 'OK — backup arranged', at: new Date() }], createdAt: new Date(Date.now() - 86400000), updatedAt: new Date() },
  ]);
  await db.collection('leave_ledger').insertOne({
    employeeId: employeeIds[11],
    leaveTypeId: leaveTypeIds.SL,
    date: plusDays(-3),
    type: 'USED',
    days: -2,
    uniqueRef: `seed-used-${employeeIds[11]}`,
    createdBy: 'seed',
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  // Sample WFH requests
  await db.collection('wfh_requests').insertMany([
    { employeeId: employeeIds[13], startDate: plusDays(2), endDate: plusDays(3), reason: 'Home internet upgrade, need to be home', days: 2, status: 'PENDING', approvals: [], createdAt: new Date(), updatedAt: new Date() },
    { employeeId: employeeIds[15], startDate: plusDays(-7), endDate: plusDays(-6), reason: 'Doctor appointment', days: 2, status: 'APPROVED', approvals: [{ byUserId: userIds[4], decision: 'APPROVED', at: new Date() }], createdAt: new Date(), updatedAt: new Date() },
  ]);

  // Attendance for the last 10 working days for everyone (realistic check-in/out)
  const sessions: any[] = [];
  let cursor = new Date(today);
  const daysCollected: string[] = [];
  while (daysCollected.length < 10) {
    cursor = new Date(cursor.getTime() - 86400000);
    const day = cursor.getUTCDay();
    const dateKey = iso(cursor);
    if (day === 0 || day === 6) continue;
    if (HOLIDAYS_2026.some((h) => h.date === dateKey)) continue;
    daysCollected.push(dateKey);
  }
  for (const dateKey of daysCollected) {
    for (let i = 0; i < PEOPLE.length; i++) {
      // skip if on approved leave seed above? keep simple: ~8% absent
      if ((i + dateKey.charCodeAt(9)) % 12 === 0) continue;
      const base = 9 * 60 + 30; // 09:30 IST expressed in UTC-IST → use UTC times below
      const lateJitter = ((i * 7 + dateKey.charCodeAt(8)) % 5) * 12; // 0-48 min late pattern
      const checkInMinUtc = 4 * 60 + 0 + lateJitter; // ~09:00+ IST (04:00 UTC + jitter)
      const checkIn = new Date(`${dateKey}T${String(Math.floor(checkInMinUtc / 60)).padStart(2, '0')}:${String(checkInMinUtc % 60).padStart(2, '0')}:00Z`);
      const lateMinutes = Math.max(0, lateJitter - 30);
      const status = lateJitter > 60 ? 'HALF_DAY' : lateJitter > 30 ? 'LATE_GRACE' : 'ON_TIME';
      const workMins = 470 + ((i * 13) % 70);
      const checkOut = new Date(checkIn.getTime() + workMins * 60000);
      sessions.push({
        employeeId: employeeIds[i],
        date: dateKey,
        workMode: i % 5 === 0 ? 'WFH' : 'OFFICE',
        checkInAt: checkIn,
        checkOutAt: checkOut,
        checkInIp: '103.21.58.24',
        lateMinutes,
        status,
        minutesWorked: workMins,
        source: 'SELF',
        regularized: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
  }
  await db.collection('attendance_sessions').insertMany(sessions);

  // Reimbursement claims across the workflow
  const claimBase = { createdAt: new Date(), updatedAt: new Date() };
  await db.collection('reimbursement_claims').insertMany([
    { ...claimBase, claimNumber: `RC-${year}-0001`, employeeId: employeeIds[11], categoryId: catIds.INET, title: 'Home internet — October', reason: 'Monthly broadband bill', expenseDate: plusDays(-5), submittedAt: new Date(), claimedAmount: 1499, currency: 'INR', vendorName: 'Airtel Broadband', invoiceNumber: 'AIRTEL-OCT-4471', paymentMethod: 'PERSONAL_CARD', status: 'PENDING_MANAGER', attachments: [{ storageKey: 'replaice-team/invoices/seed/airtel-oct.pdf', fileName: 'airtel-invoice-oct.pdf', mimeType: 'application/pdf' }], approvals: [] },
    { ...claimBase, claimNumber: `RC-${year}-0002`, employeeId: employeeIds[3], categoryId: catIds.TRVL, title: 'Client visit — Mumbai', reason: 'Client workshop travel', expenseDate: plusDays(-12), submittedAt: new Date(), claimedAmount: 8450, currency: 'INR', vendorName: 'Indigo', invoiceNumber: '6E-OCT-99213', paymentMethod: 'PERSONAL_CARD', status: 'PENDING_HR', attachments: [{ storageKey: 'replaice-team/invoices/seed/indigo.pdf', fileName: 'indigo-ticket.pdf', mimeType: 'application/pdf' }], approvals: [{ stage: 'MANAGER', action: 'APPROVED', comment: 'Verified against the workshop calendar', at: new Date() }] },
    { ...claimBase, claimNumber: `RC-${year}-0003`, employeeId: employeeIds[14], categoryId: catIds.SWFT, title: 'JetBrains licence renewal', reason: 'IDE subscription', expenseDate: plusDays(-20), submittedAt: new Date(), claimedAmount: 9400, approvedAmount: 9400, currency: 'INR', vendorName: 'JetBrains', invoiceNumber: 'JB-2026-77321', paymentMethod: 'PERSONAL_CARD', status: 'APPROVED', attachments: [{ storageKey: 'replaice-team/invoices/seed/jb.pdf', fileName: 'jetbrains-invoice.pdf', mimeType: 'application/pdf' }], approvals: [{ stage: 'MANAGER', action: 'APPROVED', comment: 'Approved', at: new Date() }, { stage: 'HR', action: 'APPROVED', comment: 'Policy eligible', at: new Date() }] },
    { ...claimBase, claimNumber: `RC-${year}-0004`, employeeId: employeeIds[8], categoryId: catIds.LCL, title: 'Airport cab', reason: 'Finance meetup travel', expenseDate: plusDays(-8), submittedAt: new Date(), claimedAmount: 890, approvedAmount: 890, currency: 'INR', vendorName: 'Ola Cabs', invoiceNumber: 'OLA-882913', paymentMethod: 'UPI', status: 'PAID', attachments: [{ storageKey: 'replaice-team/invoices/seed/ola.pdf', fileName: 'ola-receipt.pdf', mimeType: 'application/pdf' }], approvals: [{ stage: 'MANAGER', action: 'APPROVED', at: new Date() }, { stage: 'HR', action: 'APPROVED', at: new Date() }] },
  ]);
  await db.collection('reimbursement_payments').insertOne({
    claimId: 'seed-paid-claim-4',
    amount: 890,
    currency: 'INR',
    paymentStatus: 'PAID',
    paymentDate: plusDays(-2),
    paymentReference: 'HDFC-UTR-88213',
    processedBy: userIds[8],
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  // Document letter templates (LOI, joining, appointment, relieving…)
  await db.collection('document_templates').insertMany(
    DEFAULT_TEMPLATES.map((t) => ({ ...t, version: 1, active: true, createdAt: new Date(), updatedAt: new Date() })),
  );

  // Performance cycle + goals (valid quarter bounds)
  const qStartMonth = Math.floor(currentMonth / 3) * 3;
  const cycleDoc = await db.collection('performance_cycles').insertOne({
    name: `Q${Math.floor(currentMonth / 3) + 1} ${year}`,
    type: 'QUARTERLY',
    startDate: `${year}-${String(qStartMonth + 1).padStart(2, '0')}-01`,
    endDate: iso(today),
    status: 'ACTIVE',
    categories: [
      { name: 'Quality of Work', weight: 25 },
      { name: 'Delivery and Timelines', weight: 25 },
      { name: 'Technical / Role Competency', weight: 20 },
      { name: 'Collaboration', weight: 15 },
      { name: 'Ownership', weight: 15 },
    ],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const goalTemplates = [
    'Deliver quarterly roadmap commitments',
    'Improve code review turnaround',
    'Mentor one junior team member',
    'Reduce open bug backlog by 30%',
  ];
  const goals: any[] = [];
  for (let i = 1; i < PEOPLE.length; i++) {
    goals.push({
      employeeId: employeeIds[i],
      cycleId: String(cycleDoc.insertedId),
      title: goalTemplates[i % goalTemplates.length],
      description: 'Seeded quarterly goal',
      weight: 25,
      progress: (i * 17) % 100,
      status: ((i * 17) % 100) >= 100 ? 'COMPLETED' : 'ACTIVE',
      createdBy: userIds[PEOPLE[i].managerIdx ?? 0],
      updates: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
  await db.collection('performance_goals').insertMany(goals);

  // Assessments across the lifecycle (goal-setting → published)
  const CATEGORIES = [
    { name: 'Quality of Work', weight: 25 },
    { name: 'Delivery and Timeliness', weight: 25 },
    { name: 'Technical / Role Competency', weight: 20 },
    { name: 'Collaboration', weight: 15 },
    { name: 'Ownership', weight: 15 },
  ];
  const score = (i: number, c: number) => 3 + ((i + c) % 3); // 3–5
  const assessments = [11, 12, 13, 14, 18].map((idx, k) => {
    const scores = CATEGORIES.map((c, ci) => ({ name: c.name, weight: c.weight, score: score(idx, ci) }));
    const weighted = Math.round((scores.reduce((a, s2) => a + s2.score * s2.weight, 0) / 100) * 100) / 100;
    const published = k < 2;
    return {
      employeeId: employeeIds[idx],
      cycleId: String(cycleDoc.insertedId),
      managerId: employeeIds[PEOPLE[idx].managerIdx ?? 0],
      status: published ? 'PUBLISHED' : k === 2 ? 'SELF_ASSESSMENT' : 'GOAL_SETTING',
      scores,
      weightedScore: weighted,
      selfAssessment: k >= 2 ? { text: 'Focused on delivery quality and cross-team collaboration this quarter.', submittedAt: new Date() } : undefined,
      managerFeedback: published
        ? { summary: 'Consistent, dependable delivery with strong ownership.', strengths: 'Code quality, mentoring', improvements: 'Estimation accuracy', submittedAt: new Date() }
        : undefined,
      publishedAt: published ? new Date() : undefined,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  });
  await db.collection('performance_assessments').insertMany(assessments);

  // Offboarding demo: one pending resignation + one in-progress exit case
  await db.collection('resignations').insertMany([
    {
      employeeId: employeeIds[18],
      resignationDate: iso(today),
      proposedLastWorkingDay: plusDays(55),
      reason: 'Relocating abroad for family reasons.',
      status: 'PENDING',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      employeeId: employeeIds[21],
      resignationDate: plusDays(-20),
      proposedLastWorkingDay: plusDays(40),
      reason: 'Pursuing higher studies.',
      status: 'ACCEPTED',
      managerAck: { byUserId: userIds[7], comment: 'Handover plan shared.', handoverRequirements: 'Design system docs + handoff to Lakshmi', at: new Date() },
      hrConfirm: { byUserId: userIds[2], confirmedLastWorkingDay: plusDays(40), noticePeriodDays: 60, at: new Date() },
      createdAt: new Date(Date.now() - 21 * 86400000),
      updatedAt: new Date(),
    },
  ]);
  await db.collection('offboarding_cases').insertOne({
    caseNumber: `EXIT-${year}-0001`,
    employeeId: employeeIds[21],
    resignationId: 'seed-resignation-2',
    confirmedLastWorkingDay: plusDays(40),
    status: 'IN_PROGRESS',
    tasks: [
      { ownerRole: 'EMPLOYEE', code: 'KT', title: 'Complete knowledge transfer', status: 'DONE', completedAt: new Date() },
      { ownerRole: 'EMPLOYEE', code: 'PROJECT_HANDOVER', title: 'Hand over projects', status: 'IN_PROGRESS' },
      { ownerRole: 'EMPLOYEE', code: 'EXPENSE_SUBMIT', title: 'Submit pending expenses', status: 'PENDING' },
      { ownerRole: 'EMPLOYEE', code: 'ASSET_RETURN', title: 'Return assets', status: 'PENDING' },
      { ownerRole: 'EMPLOYEE', code: 'EXIT_INTERVIEW', title: 'Attend exit interview', status: 'PENDING' },
      { ownerRole: 'MANAGER', code: 'HANDOVER_VERIFY', title: 'Verify handover completeness', status: 'PENDING' },
      { ownerRole: 'MANAGER', code: 'PROJECT_REASSIGN', title: 'Reassign projects', status: 'PENDING' },
      { ownerRole: 'MANAGER', code: 'ACCESS_REVIEW', title: 'Review team access needs', status: 'PENDING' },
      { ownerRole: 'MANAGER', code: 'FINAL_COMMENTS', title: 'Record final performance comments', status: 'PENDING' },
      { ownerRole: 'IT', code: 'LAPTOP_COLLECT', title: 'Collect laptop and peripherals', status: 'PENDING' },
      { ownerRole: 'IT', code: 'ACCESS_REMOVE', title: 'Remove application access', status: 'PENDING' },
      { ownerRole: 'IT', code: 'EMAIL_DEACTIVATE', title: 'Deactivate email account', status: 'PENDING' },
      { ownerRole: 'IT', code: 'CREDS_REVOKE', title: 'Revoke security credentials', status: 'PENDING' },
      { ownerRole: 'HR', code: 'LEAVE_REVIEW', title: 'Review leave balance for encashment', status: 'PENDING' },
      { ownerRole: 'HR', code: 'REIMB_REVIEW', title: 'Review pending reimbursements', status: 'PENDING' },
      { ownerRole: 'HR', code: 'SETTLEMENT_CHECKLIST', title: 'Complete final settlement checklist', status: 'PENDING' },
      { ownerRole: 'HR', code: 'RELIEVING_LETTER', title: 'Generate relieving letter', status: 'PENDING' },
      { ownerRole: 'HR', code: 'EXPERIENCE_LETTER', title: 'Generate experience letter', status: 'PENDING' },
      { ownerRole: 'FINANCE', code: 'REIMB_PAY', title: 'Pay pending reimbursements', status: 'PENDING' },
      { ownerRole: 'FINANCE', code: 'SALARY_SETTLE', title: 'Complete salary settlement', status: 'PENDING' },
      { ownerRole: 'FINANCE', code: 'RECOVERIES', title: 'Process recoveries / dues', status: 'PENDING' },
      { ownerRole: 'FINANCE', code: 'SETTLE_CONFIRM', title: 'Confirm full and final settlement', status: 'PENDING' },
    ],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.collection('employees').updateOne(
    { _id: new mongoose.Types.ObjectId(employeeIds[21]) },
    { $set: { status: 'NOTICE_PERIOD', lastWorkingDate: new Date(`${plusDays(40)}T00:00:00Z`) } },
  );

  // One pending attendance regularization for demo
  const regSession = await db.collection('attendance_sessions').findOne({ employeeId: employeeIds[17] });
  if (regSession) {
    await db.collection('attendance_regularizations').insertOne({
      employeeId: employeeIds[17],
      sessionId: String(regSession._id),
      date: regSession.date,
      type: 'WRONG_HALF_DAY',
      reason: 'Client call ran long; checkout punch missed, worked full day.',
      status: 'PENDING',
      corrections: {},
      comments: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  // Policy acknowledgements for the handbook (a few employees)
  const handbook = await db.collection('policy_documents').findOne({ title: 'Employee Handbook v3' });
  if (handbook) {
    await db.collection('policy_acknowledgements').insertMany(
      [0, 1, 2, 4, 11, 12, 14].map((idx) => ({
        policyId: String(handbook._id),
        version: handbook.version,
        employeeId: employeeIds[idx],
        acknowledgedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    );
  }

  // Policies
  await db.collection('policy_documents').insertMany([
    { title: 'Employee Handbook v3', category: 'EMPLOYEE_HANDBOOK', version: 3, effectiveDate: `${year}-01-01`, storageKey: 'replaice-team/policies/employee-handbook-v3.pdf', summary: 'Everything about working at Replaice — culture, benefits, conduct.', requiresAcknowledgement: true, targetRoles: [], status: 'PUBLISHED', createdAt: new Date(), updatedAt: new Date() },
    { title: 'Leave Policy 2026', category: 'LEAVE_POLICY', version: 2, effectiveDate: `${year}-01-01`, storageKey: 'replaice-team/policies/leave-policy-2026.pdf', summary: 'Accrual: 1.5 PL/month, carry-forward cap 15 days.', requiresAcknowledgement: true, targetRoles: [], status: 'PUBLISHED', createdAt: new Date(), updatedAt: new Date() },
    { title: 'Work From Home Policy', category: 'WFH_POLICY', version: 2, effectiveDate: `${year}-01-01`, storageKey: 'replaice-team/policies/wfh-policy-2026.pdf', summary: '15 WFH days/year, max 3 consecutive working days.', requiresAcknowledgement: true, targetRoles: [], status: 'PUBLISHED', createdAt: new Date(), updatedAt: new Date() },
    { title: 'Reimbursement Policy', category: 'REIMBURSEMENT_POLICY', version: 1, effectiveDate: `${year}-01-01`, storageKey: 'replaice-team/policies/reimbursement-policy.pdf', summary: 'Category limits, invoice requirements, deadlines.', requiresAcknowledgement: true, targetRoles: [], status: 'PUBLISHED', createdAt: new Date(), updatedAt: new Date() },
    { title: 'Information Security Policy', category: 'INFORMATION_SECURITY', version: 4, effectiveDate: `${year}-04-01`, storageKey: 'replaice-team/policies/infosec-v4.pdf', summary: 'Device, credential and data handling rules.', requiresAcknowledgement: true, targetRoles: [], status: 'PUBLISHED', createdAt: new Date(), updatedAt: new Date() },
  ]);

  // Announcements
  await db.collection('announcements').insertMany([
    { title: 'Welcome to Replaice Team HRMS 🎉', body: 'Our new HRMS is live! Attendance, leave, WFH, reimbursements and more — all in one place. Please acknowledge the policies under Company Policies.', priority: 'HIGH', targetRoles: [], requireReadReceipt: true, attachments: [], createdBy: userIds[2], createdAt: new Date(), updatedAt: new Date() },
    { title: 'Diwali holidays announced', body: 'The office will be closed 20–21 Oct for Diwali. Bonus holiday on 8 Nov. Enjoy the festival with your families!', priority: 'NORMAL', targetRoles: [], requireReadReceipt: false, attachments: [], createdBy: userIds[2], createdAt: new Date(Date.now() - 86400000 * 3), updatedAt: new Date() },
    { title: 'Quarterly all-hands', body: 'Join us Friday 4 PM IST for the quarterly all-hands — roadmap, wins, and Q&A with leadership.', priority: 'NORMAL', targetRoles: [], requireReadReceipt: false, attachments: [], createdBy: userIds[0], createdAt: new Date(Date.now() - 86400000), updatedAt: new Date() },
  ]);

  // HR helpdesk sample
  await db.collection('helpdesk_tickets').insertMany([
    { ticketNumber: 'TK-0001', employeeId: employeeIds[16], category: 'DOCUMENT_REQUEST', subject: 'Need employment verification letter', description: 'My landlord needs an employment verification letter for the rental agreement.', attachments: [], priority: 'NORMAL', status: 'OPEN', slaHours: 48, comments: [], createdAt: new Date(), updatedAt: new Date() },
    { ticketNumber: 'TK-0002', employeeId: employeeIds[19], category: 'PAYROLL_QUERY', subject: 'PF deduction question', description: 'My PF deduction changed this month — can HR confirm the amount?', attachments: [], priority: 'NORMAL', status: 'IN_PROGRESS', assigneeUserId: userIds[2], slaHours: 48, comments: [{ byUserId: userIds[2], body: 'Checking with payroll, will revert by tomorrow.', internal: false, at: new Date() }], createdAt: new Date(Date.now() - 86400000), updatedAt: new Date() },
  ]);

  // One onboarding case in progress
  await db.collection('onboarding_cases').insertOne({
    caseNumber: `OB-${year}-0001`,
    referenceId: 'ONB-REF-A1B2C3',
    candidateName: 'Riya Kapoor',
    candidateEmail: 'riya.kapoor@example.com',
    candidatePhone: '+91 9876500011',
    designation: 'Backend Engineer',
    departmentId: deptIds.ENG,
    managerId: employeeIds[4],
    employmentType: 'FULL_TIME',
    proposedCtc: 2400000,
    joiningDate: plusDays(14),
    locationId: puneId,
    probationMonths: 6,
    recruitmentNotes: '3 rounds cleared. Strong Node.js + PostgreSQL background.',
    status: 'DOCS_PENDING',
    documents: [
      { type: 'CV', storageKey: 'replaice-team/documents/seed/cv-riya.pdf', fileName: 'riya-kapoor-cv.pdf', status: 'VERIFIED', uploadedAt: new Date() },
      { type: 'IDENTITY_PROOF', storageKey: 'replaice-team/documents/seed/pan-riya.pdf', fileName: 'pan-card.pdf', status: 'VERIFIED', uploadedAt: new Date() },
      { type: 'ADDRESS_PROOF', status: 'MISSING' },
      { type: 'EDUCATION_CERTIFICATES', status: 'MISSING' },
      { type: 'PREVIOUS_EMPLOYMENT', status: 'MISSING' },
    ],
    bgvChecks: [
      { check: 'IDENTITY', status: 'VERIFIED', at: new Date() },
      { check: 'EDUCATION', status: 'IN_PROGRESS' },
      { check: 'PREVIOUS_EMPLOYMENT', status: 'NOT_STARTED' },
      { check: 'REFERENCES', status: 'NOT_STARTED' },
      { check: 'ADDRESS', status: 'NOT_STARTED' },
      { check: 'ROLE_SPECIFIC', status: 'NOT_STARTED' },
    ],
    tasks: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  // ---- Team Vibes: recognition history across the last ~120 days ----
  const THEMES = ['BIG_THANKS', 'TEAM_PLAYER', 'YOU_CRUSHED_IT', 'PROBLEM_SOLVER', 'INNOVATION_STAR', 'ABOVE_BEYOND', 'LIFESAVER', 'ABSOLUTE_LEGEND'];
  const MESSAGES = [
    'Jumped in to unblock the release without being asked — the team felt the support.',
    'Made the client call feel effortless and handled every follow-up the same day.',
    'The design review comments were thoughtful and made the final build better.',
    'Stayed late to help QA reproduce the flaky test — genuinely appreciated.',
    'Owns every detail of the handover docs; nothing slipped through.',
    'Suggested the simplification that saved us a week of rework. Brilliant.',
    'Helped a new joiner feel at home from day one. That energy is contagious.',
    'Took complete ownership of the migration and delivered ahead of schedule.',
  ];
  const vibesCards: any[] = [];
  const vibesPoints: any[] = [];
  let pairTally = new Map<string, number>();
  for (let day = 118; day >= 0; day -= 2) {
    const when = new Date(Date.now() - day * 86400000);
    const count = 1 + (day % 3); // 1-3 cards every other day
    for (let k = 0; k < count; k++) {
      const senderIdx = (day * 7 + k * 11) % PEOPLE.length;
      let recipientIdx = (senderIdx + 3 + ((day + k) % 9)) % PEOPLE.length;
      if (recipientIdx === senderIdx) recipientIdx = (recipientIdx + 1) % PEOPLE.length;
      const pairKey = `${senderIdx}-${recipientIdx}`;
      // anti-gaming shape in seed data too: skip beyond 2 per pair per week window
      const wk = Math.floor(day / 7);
      const tallyKey = `${pairKey}:${wk}`;
      const tally = pairTally.get(tallyKey) || 0;
      if (tally >= 2) continue;
      pairTally.set(tallyKey, tally + 1);
      const isManagerSender = PEOPLE[recipientIdx].managerIdx === senderIdx;
      const type = isManagerSender && k === 0 ? 'GOOD_JOB' : 'THANK_YOU';
      const theme = THEMES[(day + k) % THEMES.length];
      const cardId = `vibes-card-${day}-${k}`;
      vibesCards.push({
        senderId: employeeIds[senderIdx],
        recipientId: employeeIds[recipientIdx],
        type,
        theme,
        category: theme,
        message: MESSAGES[(day + k * 3) % MESSAGES.length],
        status: 'PUBLISHED',
        reactions: [],
        comments: [],
        editHistory: [],
        createdAt: when,
        updatedAt: when,
      });
      const pts = type === 'GOOD_JOB' ? 30 : 10;
      vibesPoints.push({
        employeeId: employeeIds[recipientIdx],
        sourceType: type === 'GOOD_JOB' ? 'GOOD_JOB_CARD' : 'THANK_YOU_CARD',
        sourceId: cardId,
        points: pts,
        scoringPolicyVersion: 1,
        effectiveAt: when,
        status: 'ACTIVE',
        idempotencyKey: `${type === 'GOOD_JOB' ? 'GOOD_JOB_CARD' : 'THANK_YOU_CARD'}:${cardId}:${employeeIds[recipientIdx]}`,
        createdAt: when,
        updatedAt: when,
      });
    }
  }
  await db.collection('vibes_cards').insertMany(vibesCards);
  await db.collection('vibes_point_events').insertMany(vibesPoints);
  await db.collection('vibes_scoring_policies').insertOne({
    version: 1,
    active: true,
    weights: { thankYouReceived: 10, goodJobManager: 30, goodJobHr: 30, milestonePublished: 20, challengeVerified: 25 },
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.collection('vibes_challenges').insertOne({
    title: 'Appreciate a teammate this week',
    description: 'Send at least one meaningful Thank You card to a colleague you have not recognized before.',
    startDate: iso(today),
    endDate: plusDays(6),
    criteria: 'One Thank You card to a first-time recipient from you',
    points: 25,
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  // badge catalog (usually created at API boot — seed needs it now)
  await db.collection('vibes_badges').insertMany(
    DEFAULT_BADGES.map((b) => ({ ...b, active: true, createdAt: new Date(), updatedAt: new Date() })),
  );
  // badges for everyone based on the seeded history (deterministic thresholds)
  const received = new Map<string, { ty: number; senders: Set<string> }>();
  for (const c of vibesCards) {
    const cur = received.get(c.recipientId) || { ty: 0, senders: new Set() };
    if (c.type === 'THANK_YOU') cur.ty += 1;
    cur.senders.add(c.senderId);
    received.set(c.recipientId, cur);
  }
  const badgeDocs = await db.collection('vibes_badges').find().toArray();
  const badgeByCode = new Map(badgeDocs.map((b: any) => [b.code, b]));
  const empBadges: any[] = [];
  for (const [empId, v] of received) {
    const push = (code: string) => {
      const b = badgeByCode.get(code);
      if (b) empBadges.push({ employeeId: empId, badgeId: String(b._id), awardedAt: new Date(), createdAt: new Date(), updatedAt: new Date() });
    };
    if (v.ty >= 1) push('FIRST_THANKS');
    if (v.ty >= 5) push('TEAM_HERO');
    if (v.senders.size >= 5) push('COLLABORATION_PRO');
  }
  if (empBadges.length) await db.collection('vibes_employee_badges').insertMany(empBadges);

  console.log('\n✅ Seed complete:');
  console.log(`   Departments: ${DEPARTMENTS.length}, Locations: ${LOCATIONS.length}, Employees: ${PEOPLE.length}`);
  console.log(`   Attendance: ${sessions.length}, Ledger: ${ledger.length}, Goals: ${goals.length}, Vibes cards: ${vibesCards.length}, Badges: ${empBadges.length}`);
  console.log('\n   Demo logins (password: Password@123):');
  console.log('   • CEO / Super Admin : ananya.sharma@replaicetech.com');
  console.log('   • HR Admin          : sm@replaice.co');
  console.log('   • Manager           : shubhamb@replaice.co');
  console.log('   • Employee          : karan.malhotra@replaicetech.com');
  console.log('   • Finance           : sanjay.kulkarni@replaicetech.com');
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

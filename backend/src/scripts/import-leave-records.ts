/**
 * Import leave records from the attendance backfill JSON.
 * Creates approved leave requests + ledger USED entries.
 * Idempotent — skips if a request already exists for the same employee+type+start.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import * as fs from 'fs';

const DATA_PATH = '/Users/replaice/apps/replaice-team/data/replaice_team_attendance_backfill_v2.json';

async function main() {
  console.log('════════════════════════════════════════════');
  console.log('  LEAVE RECORD IMPORT');
  console.log('════════════════════════════════════════════\n');

  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  await mongoose.connect(
    (process.env.MONGODB_URI || '').replace(/\/[^/?]+(\?|$)/, `/${process.env.DB_NAME || 'replaice-team-db'}$1`),
  );
  const db = mongoose.connection.db!;

  const employees = await db.collection('employees').find().toArray();
  const empByEmail = new Map(employees.map((e: any) => [e.officialEmail?.toLowerCase(), e]));
  const leaveTypes = await db.collection('leave_types').find().toArray();
  const typeByCode = new Map(leaveTypes.map((t: any) => [t.code, t]));

  const leaveStatusMap: Record<string, string> = {
    SICK_LEAVE: 'SL',
    CASUAL_LEAVE: 'CL',
    PRIVILEGE_LEAVE: 'PL',
  };

  // Collect all leave day entries
  const allLeaves: { email: string; date: string; status: string }[] = [];
  for (const emp of raw.employees) {
    for (const [_m, month] of Object.entries<any>(emp.monthlyRecords || {})) {
      for (const day of month.recordedDays || []) {
        if (leaveStatusMap[day.status]) {
          allLeaves.push({ email: emp.email, date: day.date, status: day.status });
        }
      }
    }
  }

  // Group into consecutive ranges per employee + type
  const grouped = new Map<string, { email: string; code: string; days: string[] }>();
  for (const l of allLeaves) {
    const code = leaveStatusMap[l.status];
    const key = `${l.email}|${code}`;
    if (!grouped.has(key)) grouped.set(key, { email: l.email, code, days: [] });
    grouped.get(key)!.days.push(l.date);
  }

  let totalRequests = 0;
  let totalDays = 0;

  for (const group of grouped.values()) {
    group.days.sort();

    // Find consecutive ranges
    const ranges: { start: string; end: string; count: number }[] = [];
    let current = { start: group.days[0], end: group.days[0], count: 1 };
    for (let i = 1; i < group.days.length; i++) {
      const prev = new Date(current.end);
      prev.setUTCDate(prev.getUTCDate() + 1);
      if (prev.toISOString().slice(0, 10) === group.days[i]) {
        current.end = group.days[i];
        current.count++;
      } else {
        ranges.push(current);
        current = { start: group.days[i], end: group.days[i], count: 1 };
      }
    }
    ranges.push(current);

    const emp = empByEmail.get(group.email.toLowerCase());
    if (!emp) continue;
    const leaveType = typeByCode.get(group.code);
    if (!leaveType) continue;

    for (const range of ranges) {
      const existing = await db.collection('leave_requests').findOne({
        employeeId: String(emp._id),
        leaveTypeId: String(leaveType._id),
        startDate: range.start,
      });
      if (existing) {
        console.log(`  (exists) ${group.email} ${group.code} ${range.start}`);
        continue;
      }

      await db.collection('leave_requests').insertOne({
        employeeId: String(emp._id),
        leaveTypeId: String(leaveType._id),
        startDate: range.start,
        endDate: range.end,
        halfDay: false,
        days: range.count,
        reason: 'Historical leave (imported from attendance tracker)',
        status: 'APPROVED',
        approvals: [{
          stage: 'MANAGER',
          decision: 'APPROVED',
          comment: 'Historical import — HR confirmed',
          at: new Date(),
        }],
        createdAt: new Date(Date.parse(range.start)),
        updatedAt: new Date(),
      });

      await db.collection('leave_ledger').insertOne({
        employeeId: String(emp._id),
        leaveTypeId: String(leaveType._id),
        date: range.start,
        type: 'USED',
        days: -range.count,
        uniqueRef: `import:${emp._id}:${group.code}:${range.start}`,
        note: 'Historical leave import',
        createdBy: 'system',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      totalRequests++;
      totalDays += range.count;
      console.log(`  OK ${group.email.padEnd(32)} ${group.code} ${range.start}->${range.end} (${range.count}d)`);
    }
  }

  console.log(`\n  Leave requests created: ${totalRequests}`);
  console.log(`  Total leave days: ${totalDays}`);
  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });

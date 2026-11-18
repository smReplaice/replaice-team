/**
 * Historical Attendance Migration — v2
 * Reads replaice_team_attendance_backfill_v2.json and imports attendance records.
 * HR policy: unmarked weekdays = PRESENT (down-arrow indicator in original tracker).
 * Does NOT fabricate check-in/out timestamps. Idempotent. Dry-run first.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import * as fs from 'fs';
import * as path from 'path';

const DATA_PATH = process.env.BACKFILL_PATH || '/Users/replaice/apps/replaice-team/data/replaice_team_attendance_backfill_v2.json';
const DRY_RUN = process.argv.includes('--dry-run');
const PERIOD_START = '2026-07-01';
const PERIOD_END = '2026-11-08';
const SOURCE_TAG = 'LEGACY_BACKFILL_V2';

// Map JSON statuses to our attendance session format
const STATUS_MAP: Record<string, { sessionStatus?: string; workMode?: string; skip?: boolean }> = {
  PRESENT: { sessionStatus: 'ON_TIME' },
  WORK_FROM_HOME: { sessionStatus: 'ON_TIME', workMode: 'WFH' },
  WEEK_OFF: { skip: true },
  HOLIDAY: { skip: true },
  SICK_LEAVE: { skip: true }, // leave days are tracked in leave module, not attendance
  CASUAL_LEAVE: { skip: true },
  PRIVILEGE_LEAVE: { skip: true },
  HALF_DAY: { sessionStatus: 'HALF_DAY' },
  OUT_OF_OFFICE: { skip: true },
};

async function main() {
  console.log('════════════════════════════════════════════');
  console.log(`  ATTENDANCE BACKFILL V2 ${DRY_RUN ? '(DRY RUN)' : '(COMMIT)'}`);
  console.log(`  Period: ${PERIOD_START} → ${PERIOD_END}`);
  console.log('════════════════════════════════════════════\n');

  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, DATA_PATH), 'utf8'));
  await mongoose.connect(
    (process.env.MONGODB_URI || '').replace(/\/[^/?]+(\?|$)/, `/${process.env.DB_NAME || 'replaice-team-db'}$1`),
  );
  const db = mongoose.connection.db!;

  const employees = await db.collection('employees').find({}).toArray();
  const empByEmail = new Map(employees.map((e: any) => [e.officialEmail?.toLowerCase(), e]));

  const summary: {
    email: string; name: string; totalDays: number; created: number; skipped: number; existing: number; outOfRange: number;
    byMonth: Record<string, number>;
  }[] = [];

  let totalCreated = 0, totalSkipped = 0, totalExisting = 0, totalOutOfRange = 0, totalUnmarkedPresent = 0;

  for (const srcEmp of raw.employees) {
    const emp = empByEmail.get(srcEmp.email.toLowerCase());
    if (!emp) {
      console.log(`  ⚠️  No HRMS employee found for ${srcEmp.email} — skipping`);
      continue;
    }

    const joining = new Date(emp.joiningDate).toISOString().slice(0, 10);
    const exitDate = emp.exitedAt ? new Date(emp.exitedAt).toISOString().slice(0, 10) : null;
    const s: typeof summary[0] = {
      email: srcEmp.email, name: srcEmp.name || emp.fullName,
      totalDays: 0, created: 0, skipped: 0, existing: 0, outOfRange: 0, byMonth: {},
    };

    // Collect all recorded days into a map: date → status
    const recordedDays = new Map<string, string>();
    for (const [monthIdx, month] of Object.entries<any>(srcEmp.monthlyRecords || {})) {
      for (const day of month.recordedDays || []) {
        recordedDays.set(day.date, day.status);
      }
    }

    // Iterate all dates in the period
    const start = new Date(`${PERIOD_START}T00:00:00Z`);
    const end = new Date(`${PERIOD_END}T00:00:00Z`);
    const d = new Date(start);
    const batch: any[] = [];

    while (d <= end) {
      const dateKey = d.toISOString().slice(0, 10);
      const dow = d.getUTCDay();
      const isWeekend = dow === 0 || dow === 6;

      // Employment period check
      if (dateKey < joining) { d.setUTCDate(d.getUTCDate() + 1); s.outOfRange++; continue; }
      if (exitDate && dateKey > exitDate) { d.setUTCDate(d.getUTCDate() + 1); s.outOfRange++; continue; }

      const explicitStatus = recordedDays.get(dateKey);
      const mapped = explicitStatus ? STATUS_MAP[explicitStatus] : null;

      if (mapped?.skip) {
        s.skipped++;
        d.setUTCDate(d.getUTCDate() + 1);
        continue;
      }

      // For unmarked days: weekdays = PRESENT per HR; weekends = skip
      let finalStatus: string;
      let workMode: string = 'OFFICE';
      if (mapped?.sessionStatus) {
        finalStatus = mapped.sessionStatus;
        if (mapped.workMode) workMode = mapped.workMode;
      } else if (!explicitStatus && !isWeekend) {
        finalStatus = 'ON_TIME'; // HR policy: unmarked weekdays = PRESENT
        totalUnmarkedPresent++;
      } else if (!explicitStatus && isWeekend) {
        s.skipped++;
        d.setUTCDate(d.getUTCDate() + 1);
        continue;
      } else {
        // Unknown explicit status — skip
        s.skipped++;
        d.setUTCDate(d.getUTCDate() + 1);
        continue;
      }

      s.totalDays++;
      const monthKey = dateKey.slice(0, 7);
      s.byMonth[monthKey] = (s.byMonth[monthKey] || 0) + 1;

      // Check existing attendance (idempotency)
      const existing = await db.collection('attendance_sessions').findOne({
        employeeId: String(emp._id),
        date: dateKey,
      });
      if (existing) {
        s.existing++;
        d.setUTCDate(d.getUTCDate() + 1);
        continue;
      }

      batch.push({
        employeeId: String(emp._id),
        date: dateKey,
        workMode,
        checkInAt: null,
        checkOutAt: null,
        lateMinutes: 0,
        status: finalStatus,
        minutesWorked: null,
        source: 'HR_OVERRIDE',
        regularized: true,
        note: `${SOURCE_TAG}: HR-confirmed historical attendance${explicitStatus ? ` (${explicitStatus})` : ' (unmarked weekday = present per HR)'}`,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      s.created++;
      d.setUTCDate(d.getUTCDate() + 1);
    }

    if (!DRY_RUN && batch.length) {
      await db.collection('attendance_sessions').insertMany(batch);
    }

    totalCreated += s.created;
    totalSkipped += s.skipped;
    totalExisting += s.existing;
    totalOutOfRange += s.outOfRange;
    summary.push(s);
  }

  // Display summary
  console.log('\n── Employee Summary ──');
  for (const s of summary) {
    console.log(
      `  ${s.name.padEnd(32)} created:${String(s.created).padStart(3)}  existing:${String(s.existing).padStart(3)}  skipped:${String(s.skipped).padStart(3)}  outOfRange:${String(s.outOfRange).padStart(3)}  | ${Object.entries(s.byMonth).map(([m, c]) => `${m}:${c}`).join(' ')}`,
    );
  }

  console.log(`\n── Totals ──`);
  console.log(`  Records to create: ${totalCreated}`);
  console.log(`  Already existing: ${totalExisting}`);
  console.log(`  Skipped (weekend/holiday/leave): ${totalSkipped}`);
  console.log(`  Out of employment range: ${totalOutOfRange}`);
  console.log(`  Unmarked weekdays marked PRESENT: ${totalUnmarkedPresent}`);

  if (DRY_RUN) {
    console.log('\n⚠️  DRY RUN — no data written. Run without --dry-run to commit.');
  } else {
    console.log('\n✅ Migration committed.');
  }

  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });

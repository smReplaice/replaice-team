/**
 * Production cleanup — removes all test/dummy data while preserving
 * the employee master (from Excel) and system configuration.
 *
 * Run: npx ts-node-dev --transpile-only src/scripts/cleanup-test-data.ts
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const KEEP = new Set([
  'employees',           // real employees from Excel
  'users',               // linked accounts
  'departments',         // org structure
  'office_locations',    // real locations
  'attendance_policies', // system config
  'wfh_policies',        // system config
  'holiday_calendars',   // real holidays
  'leave_types',         // system config
  'expense_categories',  // system config
  'document_templates',  // system letter templates
  'email_templates',     // system email templates
  'vibes_badges',        // system badge catalog
  'vibes_scoring_policies', // system config
]);

async function main() {
  console.log('Connecting to MongoDB…');
  await mongoose.connect(
    (process.env.MONGODB_URI || '').replace(/\/[^/?]+(\?|$)/, `/${process.env.DB_NAME || 'replaice-team-db'}$1`),
  );
  const db = mongoose.connection.db!;

  const collections = await db.listCollections().toArray();
  console.log('\n── Cleanup Plan ──');
  const toKeep: string[] = [];
  const toDrop: string[] = [];

  for (const c of collections) {
    if (KEEP.has(c.name)) {
      toKeep.push(c.name);
    } else {
      toDrop.push(c.name);
    }
  }

  console.log(`  KEEPING (${toKeep.length}): ${toKeep.sort().join(', ')}`);
  console.log(`  DROPPING (${toDrop.length}): ${toDrop.sort().join(', ')}`);

  // Confirm employee count
  const empCount = await db.collection('employees').countDocuments();
  const userCount = await db.collection('users').countDocuments();
  console.log(`\n  Employees preserved: ${empCount}`);
  console.log(`  User accounts preserved: ${userCount}`);

  // Drop test collections
  for (const name of toDrop) {
    await db.dropCollection(name).catch(() => undefined);
    console.log(`  ✓ dropped ${name}`);
  }

  // Recreate the leave ledger with clean accruals (from joining date)
  console.log('\n── Rebuilding leave ledger ──');
  const leaveTypes = await db.collection('leave_types').find().toArray();
  const employees = await db.collection('employees').find({ status: { $ne: 'EXITED' } }).toArray();
  const now = new Date();
  const ledger: any[] = [];
  for (const emp of employees) {
    const joined = new Date(emp.joiningDate);
    for (const lt of leaveTypes) {
      const perMonth = (lt as any).accrualPerMonth || 1.5;
      let m = new Date(Date.UTC(joined.getUTCFullYear(), joined.getUTCMonth(), 1));
      while (m <= now) {
        const period = m.toISOString().slice(0, 7);
        let amount = perMonth;
        if (m.getTime() === Date.UTC(joined.getUTCFullYear(), joined.getUTCMonth(), 1)) {
          const daysInMonth = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0)).getUTCDate();
          amount = Math.round((perMonth * (daysInMonth - joined.getUTCDate() + 1)) / daysInMonth * 100) / 100;
        }
        ledger.push({
          employeeId: String((emp as any)._id),
          leaveTypeId: String((lt as any)._id),
          date: `${period}-01`,
          type: 'ACCRUAL',
          days: amount,
          uniqueRef: `${String((emp as any)._id)}:${(lt as any).code}:${period}`,
          note: `Accrual ${period}`,
          createdBy: 'cleanup',
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
      }
    }
  }
  if (ledger.length) {
    await db.collection('leave_ledger').insertMany(ledger);
    console.log(`  ✓ leave ledger rebuilt: ${ledger.length} entries`);
  }

  // Create a current performance cycle (clean)
  const now2 = new Date();
  const qm = Math.floor(now2.getUTCMonth() / 3) * 3;
  await db.collection('performance_cycles').insertOne({
    name: `Q${Math.floor(now2.getUTCMonth() / 3) + 1} ${now2.getUTCFullYear()}`,
    type: 'QUARTERLY',
    startDate: `${now2.getUTCFullYear()}-${String(qm + 1).padStart(2, '0')}-01`,
    endDate: now2.toISOString().slice(0, 10),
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
  console.log('  ✓ performance cycle created');

  console.log('\n✅ Cleanup complete. Production-ready database.');
  console.log(`   Employees: ${empCount} | Leave ledger: ${ledger.length} entries`);
  console.log('\n⚠️  Next steps on EC2:');
  console.log('   1. Update .env: APP_PUBLIC_URL=https://team.replaice.co, CORS_ORIGIN=https://team.replaice.co');
  console.log('   2. Restart the API');
  console.log('   3. Re-sync APM: POST /api/apm/integration/sync');
  console.log('   4. Send invites: Employee Directory → Send invite per employee');
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

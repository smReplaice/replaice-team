/**
 * Add Aradhna Kumari as HR Manager with HR_ADMIN role (same as Soniya).
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';

async function main() {
  console.log('Adding Aradhna Kumari as HR Manager...');
  await mongoose.connect(
    (process.env.MONGODB_URI || '').replace(/\/[^/?]+(\?|$)/, `/${process.env.DB_NAME || 'replaice-team-db'}$1`),
  );
  const db = mongoose.connection.db!;

  // Check if already exists
  const existing = await db.collection('employees').findOne({ employeeCode: 'RTPL0027' });
  if (existing) {
    console.log('Already exists — updating roles only.');
    const user = await db.collection('users').findOne({ employeeId: String(existing._id) });
    if (user) {
      await db.collection('users').updateOne(
        { _id: user._id },
        { $set: { roles: ['EMPLOYEE', 'HR_ADMIN'], updatedAt: new Date() } },
      );
      console.log('Roles updated to EMPLOYEE + HR_ADMIN');
    }
    await mongoose.disconnect();
    return;
  }

  const passwordHash = await bcrypt.hash('Password@123', 10);
  const activationToken = randomBytes(24).toString('hex');

  // Create employee
  const emp = await db.collection('employees').insertOne({
    employeeCode: 'RTPL0027',
    fullName: 'Aradhna Kumari',
    preferredName: 'Aradhna',
    personalEmail: 'aradhnak@replaice.co',
    officialEmail: 'aradhnak@replaice.co',
    mobile: null,
    designation: 'Human Resource Manager',
    departmentId: new mongoose.Types.ObjectId('6ae07d8ad03c040896e2dff2'), // HR
    employmentType: 'FULL_TIME',
    joiningDate: new Date('2026-11-18T00:00:00Z'),
    probationMonths: 3,
    probationEndDate: new Date('2027-02-18T00:00:00Z'),
    managerId: new mongoose.Types.ObjectId('6ae07d95d03c040896e2e012'), // Santu Maity
    locationId: new mongoose.Types.ObjectId('6ae07d8ad03c040896e2dff3'), // Bengaluru
    status: 'CONFIRMED',
    confidential: {},
    profileChangeRequests: [],
    archived: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  console.log('  Employee created:', String(emp.insertedId));

  // Create user with HR_ADMIN role (same as Soniya)
  const user = await db.collection('users').insertOne({
    email: 'aradhnak@replaice.co',
    passwordHash,
    name: 'Aradhna Kumari',
    roles: ['EMPLOYEE', 'HR_ADMIN'],
    employeeId: String(emp.insertedId),
    status: 'INVITED', // will receive invite email to set their password
    activationToken,
    preferences: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  console.log('  User created:', String(user.insertedId), '| roles: EMPLOYEE, HR_ADMIN');

  // Link employee to user
  await db.collection('employees').updateOne(
    { _id: emp.insertedId },
    { $set: { userId: String(user.insertedId) } },
  );

  console.log('\n  Employee Code: RTPL0027');
  console.log('  Name: Aradhna Kumari');
  console.log('  Designation: Human Resource Manager');
  console.log('  Department: HR');
  console.log('  Manager: Santu Maity');
  console.log('  Roles: EMPLOYEE + HR_ADMIN (same as Soniya)');
  console.log('  Status: INVITED (send invite to activate)');
  console.log('  Password (will be set via invite): Password@123');

  await mongoose.disconnect();
  console.log('\nDone.');
}

main().catch((e) => { console.error(e); process.exit(1); });

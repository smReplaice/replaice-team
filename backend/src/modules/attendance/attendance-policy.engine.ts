import { AttendancePolicy } from './attendance.schema';

export interface ShiftStatus {
  status: 'ON_TIME' | 'LATE_GRACE' | 'HALF_DAY';
  lateMinutes: number;
}

function parseHHmm(hhmm: string): { h: number; m: number } {
  const [h, m] = (hhmm || '09:30').split(':').map(Number);
  return { h: h || 0, m: m || 0 };
}

/** Minutes-of-day of the check-in in Asia/Kolkata local time. */
export function localMinutesOfDay(utcDate: Date): number {
  const ist = new Date(utcDate.getTime() + 5.5 * 3600_000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes() + ist.getUTCSeconds() / 60;
}

/**
 * Late-arrival policy (spec §7.3):
 *   shiftStart or earlier        → ON_TIME
 *   within graceMinutes after    → LATE_GRACE
 *   beyond halfDayAfterMinutes   → HALF_DAY
 */
export function evalCheckIn(checkInAt: Date, policy: AttendancePolicy): ShiftStatus {
  const { h, m } = parseHHmm(policy.shiftStart);
  const shiftStartMin = h * 60 + m;
  const checkInMin = localMinutesOfDay(checkInAt);
  const lateMinutes = Math.max(0, Math.round(checkInMin - shiftStartMin));
  const grace = policy.graceMinutes ?? 30;
  const halfAfter = policy.halfDayAfterMinutes ?? 60;
  let status: ShiftStatus['status'] = 'ON_TIME';
  if (lateMinutes > halfAfter) status = 'HALF_DAY';
  else if (lateMinutes > grace) status = 'HALF_DAY';
  else if (lateMinutes > 0) status = 'LATE_GRACE';
  return { status, lateMinutes };
}

export interface DayEval {
  status: string;
  minutesWorked: number | null;
}

/** Final day status once checked out (or treated as missing checkout). */
export function evalDay(
  checkInAt: Date,
  checkOutAt: Date | undefined,
  policy: AttendancePolicy,
): DayEval {
  if (!checkOutAt) {
    const inStatus = evalCheckIn(checkInAt, policy).status;
    return { status: inStatus === 'HALF_DAY' ? 'HALF_DAY' : 'MISSING_CHECKOUT', minutesWorked: null };
  }
  const minutesWorked = Math.max(
    0,
    Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60000),
  );
  let status = evalCheckIn(checkInAt, policy).status;
  if (
    policy.autoHalfDayBelowMinHours &&
    status === 'ON_TIME' &&
    minutesWorked < (policy.minHoursFullDay ?? 480)
  ) {
    status = 'HALF_DAY';
  }
  return { status, minutesWorked };
}

export function minutesBetween(a: Date, b: Date): number {
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));
}

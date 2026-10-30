/** True if the user holds any privileged role beyond plain employee self-service. */
export function isHr(userRoles: string[]): boolean {
  return userRoles.includes('HR_ADMIN') || userRoles.includes('SUPER_ADMIN');
}

export function isFinance(userRoles: string[]): boolean {
  return userRoles.includes('FINANCE') || userRoles.includes('SUPER_ADMIN');
}

export function isManager(userRoles: string[]): boolean {
  return userRoles.includes('MANAGER') || isHr(userRoles);
}

/**
 * IPv4 CIDR / single-IP membership check.
 * Handles "1.2.3.4", "1.2.3.0/24". Returns false for IPv6 or malformed input.
 */
export function ipInCidr(ip: string, cidr: string): boolean {
  const toInt = (s: string): number | null => {
    const parts = s.trim().split('.');
    if (parts.length !== 4) return null;
    let n = 0;
    for (const p of parts) {
      const v = Number(p);
      if (!Number.isInteger(v) || v < 0 || v > 255) return null;
      n = n * 256 + v;
    }
    return n;
  };
  const [base, prefixRaw] = cidr.split('/');
  const prefix = prefixRaw === undefined ? 32 : Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const ipInt = toInt(ip);
  const baseInt = toInt(base);
  if (ipInt === null || baseInt === null) return false;
  if (prefix === 0) return true;
  const mask = prefix === 32 ? 0xffffffff : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function ipInAnyRange(ip: string, ranges: string[]): boolean {
  return ranges.some((r) => ipInCidr(ip, r));
}

/** Normalise a request IP (strip ::ffff: IPv4-mapped prefix). */
export function normalizeIp(ip: string | undefined): string {
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  if (ip === '::1') return '127.0.0.1';
  return ip;
}

export function workingDaysBetween(start: Date, end: Date, workweek: number[] = [1, 2, 3, 4, 5]): Date[] {
  const days: Date[] = [];
  const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const stop = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  let guard = 0;
  while (d <= stop && guard < 400) {
    if (workweek.includes(d.getUTCDay())) days.push(new Date(d));
    d.setUTCDate(d.getUTCDate() + 1);
    guard++;
  }
  return days;
}

export function dateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

export function addDays(d: Date, days: number): Date {
  const n = new Date(d);
  n.setUTCDate(n.getUTCDate() + days);
  return n;
}

export function formatMoney(amount: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
}

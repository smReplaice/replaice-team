export type Role =
  | 'SUPER_ADMIN'
  | 'HR_ADMIN'
  | 'MANAGER'
  | 'EMPLOYEE'
  | 'FINANCE'
  | 'LEADERSHIP';

export const ALL_ROLES: Role[] = [
  'SUPER_ADMIN',
  'HR_ADMIN',
  'MANAGER',
  'EMPLOYEE',
  'FINANCE',
  'LEADERSHIP',
];

export interface AuthUser {
  userId: string;
  employeeId?: string;
  email: string;
  name: string;
  roles: Role[];
}

export const EMPLOYMENT_STATUSES = [
  'PROBATION',
  'CONFIRMED',
  'NOTICE_PERIOD',
  'EXITED',
] as const;

export const EMPLOYMENT_TYPES = [
  'FULL_TIME',
  'PART_TIME',
  'CONTRACT',
  'INTERN',
] as const;

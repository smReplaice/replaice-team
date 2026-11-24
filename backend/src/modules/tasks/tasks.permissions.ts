import { Role } from '../../common/constants';

/** Every granular task-planner permission (spec §1). */
export type TaskPermission =
  | 'task.create.own'
  | 'task.assign.to_employees'
  | 'task.view.own'
  | 'task.view.direct_reports'
  | 'task.view.all'
  | 'task.update.assigned'
  | 'task.complete.assigned'
  | 'task.reopen'
  | 'task.view.analytics'
  | 'task.manage.settings';

export const ALL_TASK_PERMISSIONS: TaskPermission[] = [
  'task.create.own',
  'task.assign.to_employees',
  'task.view.own',
  'task.view.direct_reports',
  'task.view.all',
  'task.update.assigned',
  'task.complete.assigned',
  'task.reopen',
  'task.view.analytics',
  'task.manage.settings',
];

export const TASK_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'ON_HOLD', 'CANCELLED'];
export const TASK_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
export const TASK_SOURCES = ['SELF', 'MANAGER', 'ADHOC', 'CARRIED_FORWARD', 'APM'];

/**
 * Role-level defaults — seeded into task_permissions on boot and editable
 * by admins afterwards (DB row wins; these only fill gaps).
 * Directors = LEADERSHIP, Product Manager/Line Manager = MANAGER here;
 * finer distinctions (org-wide vs reports scope) live in DB overrides.
 */
export const DEFAULT_ROLE_TASK_PERMISSIONS: Record<Role, { permissions: TaskPermission[]; assignScope: 'NONE' | 'REPORTS' | 'ALL' }> = {
  SUPER_ADMIN: { permissions: ALL_TASK_PERMISSIONS, assignScope: 'ALL' },
  LEADERSHIP: {
    permissions: [
      'task.create.own', 'task.assign.to_employees', 'task.view.own', 'task.view.direct_reports',
      'task.view.all', 'task.update.assigned', 'task.complete.assigned', 'task.reopen', 'task.view.analytics',
    ],
    assignScope: 'ALL',
  },
  MANAGER: {
    permissions: [
      'task.create.own', 'task.assign.to_employees', 'task.view.own', 'task.view.direct_reports',
      'task.update.assigned', 'task.complete.assigned', 'task.reopen', 'task.view.analytics',
    ],
    assignScope: 'REPORTS',
  },
  HR_ADMIN: {
    permissions: [
      'task.create.own', 'task.view.own', 'task.view.all', 'task.update.assigned',
      'task.complete.assigned', 'task.reopen', 'task.view.analytics', 'task.manage.settings',
    ],
    assignScope: 'NONE',
  },
  EMPLOYEE: {
    permissions: ['task.create.own', 'task.view.own', 'task.reopen'],
    assignScope: 'NONE',
  },
  FINANCE: {
    permissions: ['task.create.own', 'task.view.own'],
    assignScope: 'NONE',
  },
};

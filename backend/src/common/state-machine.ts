import { BadRequestException } from '@nestjs/common';

/**
 * Generic state-machine guard. Throws when `from -> to` is not an allowed edge.
 * Keyed by domain name; each domain registers its own transition map.
 */
const TRANSITIONS: Record<string, Record<string, string[]>> = {
  reimbursement: {
    DRAFT: ['SUBMITTED', 'CANCELLED'],
    SUBMITTED: ['PENDING_MANAGER', 'CANCELLED'],
    CLARIFICATION: ['SUBMITTED', 'CANCELLED'],
    PENDING_MANAGER: ['PENDING_HR', 'MANAGER_REJECTED', 'CLARIFICATION'],
    PENDING_HR: ['APPROVED', 'HR_REJECTED', 'CLARIFICATION'],
    APPROVED: ['PAYMENT_SCHEDULED'],
    PAYMENT_SCHEDULED: ['PAID', 'APPROVED'],
    PAID: [],
    MANAGER_REJECTED: [],
    HR_REJECTED: [],
    CANCELLED: [],
  },
  request: {
    PENDING: ['APPROVED', 'REJECTED', 'CANCELLED', 'WITHDRAWN'],
    APPROVED: ['CANCELLED'],
    REJECTED: [],
    CANCELLED: [],
    WITHDRAWN: [],
  },
  onboarding: {
    CREATED: ['DOCS_PENDING', 'WITHDRAWN'],
    DOCS_PENDING: ['BGV_IN_PROGRESS', 'DOCS_PENDING', 'WITHDRAWN'],
    BGV_IN_PROGRESS: ['BGV_CLEARED', 'DOCS_PENDING', 'WITHDRAWN'],
    BGV_CLEARED: ['LOI_SENT', 'WITHDRAWN'],
    LOI_SENT: ['LOI_ACCEPTED', 'LOI_DECLINED', 'WITHDRAWN'],
    LOI_ACCEPTED: ['JOINING_DAY', 'WITHDRAWN'],
    JOINING_DAY: ['ACTIVATED', 'WITHDRAWN'],
    ACTIVATED: [],
    WITHDRAWN: [],
    LOI_DECLINED: [],
  },
  offboarding: {
    PENDING: ['ACCEPTED', 'REJECTED'],
    ACCEPTED: ['IN_PROGRESS'],
    IN_PROGRESS: ['SETTLED', 'IN_PROGRESS'],
    SETTLED: ['COMPLETED'],
    COMPLETED: [],
    REJECTED: [],
  },
  ticket: {
    OPEN: ['ASSIGNED', 'CLOSED'],
    ASSIGNED: ['IN_PROGRESS', 'OPEN'],
    IN_PROGRESS: ['RESOLVED'],
    RESOLVED: ['CLOSED', 'IN_PROGRESS'],
    CLOSED: [],
  },
  assessment: {
    GOAL_SETTING: ['SELF_ASSESSMENT'],
    SELF_ASSESSMENT: ['MANAGER_REVIEW'],
    MANAGER_REVIEW: ['HR_REVIEW'],
    HR_REVIEW: ['PUBLISHED', 'MANAGER_REVIEW'],
    PUBLISHED: ['ACKNOWLEDGED'],
    ACKNOWLEDGED: [],
  },
};

export function assertTransition(domain: string, from: string, to: string): void {
  const map = TRANSITIONS[domain];
  if (!map) throw new BadRequestException(`Unknown workflow domain: ${domain}`);
  const allowed = map[from];
  if (!allowed) throw new BadRequestException(`Unknown status '${from}' for ${domain}`);
  if (!allowed.includes(to)) {
    throw new BadRequestException(`Invalid transition ${from} → ${to} for ${domain}`);
  }
}

export function assertNeverOwnRequest(actorId: string, requesterId: string): void {
  if (actorId && actorId === requesterId) {
    throw new BadRequestException('You cannot approve your own request');
  }
}

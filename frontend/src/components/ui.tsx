import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  Paper,
  Snackbar,
  Stack,
  Typography,
} from '@mui/material';
import type { ReactNode } from 'react';
import { useState } from 'react';

/** Page wrapper with title + actions */
export function Page({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Stack spacing={3}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'flex-start', sm: 'center' }}
        spacing={2}
      >
        <Box>
          <Typography variant="h5">{title}</Typography>
          {subtitle && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {subtitle}
            </Typography>
          )}
        </Box>
        {actions && <Stack direction="row" spacing={1}>{actions}</Stack>}
      </Stack>
      {children}
    </Stack>
  );
}

export function StatCard({
  label,
  value,
  hint,
  color = 'primary',
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  color?: 'primary' | 'success' | 'warning' | 'error' | 'default';
  icon?: ReactNode;
}) {
  const palette: Record<string, string> = {
    primary: 'primary.main',
    success: 'success.main',
    warning: 'warning.main',
    error: 'error.main',
    default: 'text.secondary',
  };
  return (
    <Paper sx={{ p: 2.5, height: '100%' }}>
      <Stack direction="row" alignItems="center" spacing={1.5}>
        {icon && <Box sx={{ color: palette[color] }}>{icon}</Box>}
        <Typography variant="overline" sx={{ lineHeight: 1, color: 'text.secondary' }}>
          {label}
        </Typography>
      </Stack>
      <Typography variant="h4" sx={{ mt: 1.5 }}>
        {value}
      </Typography>
      {hint && (
        <Typography variant="caption" color="text.secondary">
          {hint}
        </Typography>
      )}
    </Paper>
  );
}

const STATUS_COLORS: Record<string, 'success' | 'warning' | 'error' | 'info' | 'default' | 'primary'> = {
  // generic
  PENDING: 'warning',
  PENDING_MANAGER: 'warning',
  PENDING_HR: 'warning',
  APPROVED: 'success',
  PUBLISHED: 'success',
  PAID: 'success',
  VERIFIED: 'success',
  DONE: 'success',
  ACTIVE: 'success',
  CONFIRMED: 'success',
  RESOLVED: 'success',
  ACCEPTED: 'success',
  REJECTED: 'error',
  FAILED: 'error',
  CANCELLED: 'default',
  WITHDRAWN: 'default',
  CLOSED: 'default',
  ARCHIVED: 'default',
  MISSING: 'warning',
  MISSING_CHECKOUT: 'warning',
  CLARIFICATION: 'warning',
  IN_PROGRESS: 'info',
  DRAFT: 'default',
  SUBMITTED: 'info',
  ON_TIME: 'success',
  LATE_GRACE: 'warning',
  HALF_DAY: 'error',
  OPEN: 'info',
  ASSIGNED: 'info',
  PROBATION: 'info',
  NOTICE_PERIOD: 'warning',
  EXITED: 'default',
  // reimbursement chain
  MANAGER_REJECTED: 'error',
  HR_REJECTED: 'error',
  PAYMENT_SCHEDULED: 'info',
  // onboarding
  DOCS_PENDING: 'warning',
  BGV_IN_PROGRESS: 'info',
  BGV_CLEARED: 'success',
  LOI_SENT: 'info',
  LOI_ACCEPTED: 'success',
  LOI_DECLINED: 'error',
  JOINING_DAY: 'warning',
  ACTIVATED: 'success',
  UNDER_REVIEW: 'info',
  UPLOADED: 'info',
  NOT_STARTED: 'default',
};

export function prettyStatus(s?: string | null) {
  if (!s) return '—';
  return s
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function StatusChip({ status, size = 'small' }: { status?: string | null; size?: 'small' | 'medium' }) {
  return (
    <Chip
      label={prettyStatus(status)}
      size={size}
      color={STATUS_COLORS[status || ''] ?? 'default'}
      variant={status === 'PENDING' || status?.endsWith('PENDING') ? 'outlined' : 'filled'}
      sx={{ borderRadius: 2 }}
    />
  );
}

export function EmptyState({ title, hint, icon }: { title: string; hint?: string; icon?: ReactNode }) {
  return (
    <Stack alignItems="center" spacing={1} sx={{ py: 6, opacity: 0.8 }}>
      {icon}
      <Typography variant="subtitle1">{title}</Typography>
      {hint && (
        <Typography variant="body2" color="text.secondary">
          {hint}
        </Typography>
      )}
    </Stack>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <Stack alignItems="center" spacing={2} sx={{ py: 8 }}>
      <CircularProgress size={28} />
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </Stack>
  );
}

/** Small hook for snackbar-style feedback everywhere */
export function useFeedback() {
  const [state, setState] = useState<{ open: boolean; msg: string; error: boolean }>({
    open: false,
    msg: '',
    error: false,
  });
  const show = (msg: string, error = false) => setState({ open: true, msg, error });
  const node = (
    <Snackbar
      open={state.open}
      autoHideDuration={5000}
      onClose={() => setState((s) => ({ ...s, open: false }))}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
    >
      <Alert
        severity={state.error ? 'error' : 'success'}
        variant="filled"
        onClose={() => setState((s) => ({ ...s, open: false }))}
        sx={{ borderRadius: 3 }}
      >
        {state.msg}
      </Alert>
    </Snackbar>
  );
  return { show, node };
}

export function money(n?: number | null, currency = 'INR') {
  if (n === undefined || n === null) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(n);
}

export function fmtDate(d?: string | Date | null) {
  if (!d) return '—';
  const date = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtTime(d?: string | Date | null) {
  if (!d) return '—';
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

export function minutesToHm(mins?: number | null) {
  if (mins === null || mins === undefined) return '—';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

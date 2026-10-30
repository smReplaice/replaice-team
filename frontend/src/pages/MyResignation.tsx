import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent,
  DialogTitle, LinearProgress, Stack, TextField, Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';

export default function MyResignationPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [showForm, setShowForm] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [form, setForm] = useState({
    resignationDate: new Date().toISOString().slice(0, 10),
    proposedLastWorkingDay: '',
    reason: '',
    comments: '',
  });
  const [withdrawReason, setWithdrawReason] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['my-offboarding'],
    queryFn: () => api.get('/offboarding/my').then((r) => r.data),
  });

  const submit = useMutation({
    mutationFn: () => api.post('/offboarding/resignations', form),
    onSuccess: () => {
      feedback.show('Resignation submitted — your manager has been notified');
      setShowForm(false);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const withdraw = useMutation({
    mutationFn: () => api.post(`/offboarding/resignations/${data?.resignation?.id}/withdraw`, { reason: withdrawReason }),
    onSuccess: () => {
      feedback.show('Withdrawal requested — HR will review');
      setWithdrawOpen(false);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading />;
  if (!data?.resignation && !data?.offboardingCase) {
    return (
      <Page title="My Resignation" subtitle="Submit and track your resignation">
        {feedback.node}
        <Card sx={{ p: 4, textAlign: 'center', borderRadius: '20px' }}>
          <Typography variant="h5" gutterBottom>Thinking about moving on?</Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
            Your notice period is <strong>{data?.noticePeriodDays ?? 60} days</strong>.
            Submit your resignation and we'll guide you through the exit process.
          </Typography>
          <Button variant="contained" size="large" onClick={() => setShowForm(true)}>
            Submit Resignation
          </Button>
        </Card>

        <Dialog open={showForm} onClose={() => setShowForm(false)} maxWidth="sm" fullWidth>
          <DialogTitle>Submit Resignation</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Alert severity="info" sx={{ borderRadius: 3 }}>
                Notice period: <strong>{data?.noticePeriodDays ?? 60} days</strong>.
                Your proposed last working day should account for this.
              </Alert>
              <TextField label="Resignation date" type="date" value={form.resignationDate}
                onChange={(e) => setForm({ ...form, resignationDate: e.target.value })}
                InputLabelProps={{ shrink: true }} fullWidth />
              <TextField label="Proposed last working day" type="date" value={form.proposedLastWorkingDay}
                onChange={(e) => setForm({ ...form, proposedLastWorkingDay: e.target.value })}
                InputLabelProps={{ shrink: true }} fullWidth required />
              <TextField label="Reason" multiline minRows={3} value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })} fullWidth required />
              <TextField label="Additional comments (optional)" multiline minRows={2} value={form.comments}
                onChange={(e) => setForm({ ...form, comments: e.target.value })} fullWidth />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setShowForm(false)}>Cancel</Button>
            <Button variant="contained" color="error" disabled={submit.isPending || !form.reason || !form.proposedLastWorkingDay}
              onClick={() => submit.mutate()}>
              Submit Resignation
            </Button>
          </DialogActions>
        </Dialog>
      </Page>
    );
  }

  const r = data?.resignation;
  const c = data?.offboardingCase;
  const approvalStage = r?.managerAck
    ? r?.hrConfirm
      ? r?.directorApproval ? 'DIRECTOR_APPROVED' : 'DIRECTOR_PENDING'
      : 'HR_PENDING'
    : 'MANAGER_PENDING';

  return (
    <Page title="My Resignation" subtitle="Track your resignation and offboarding progress">
      {feedback.node}
      <Stack spacing={3}>
        {/* resignation status */}
        <Card sx={{ p: 3, borderRadius: '16px' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
            <Typography variant="h6">Resignation Status</Typography>
            <StatusChip status={r?.status || 'PENDING'} size="medium" />
          </Stack>
          <Stack spacing={1.5}>
            {[
              ['Resignation date', fmtDate(r?.resignationDate)],
              ['Proposed LWD', fmtDate(r?.proposedLastWorkingDay)],
              ['Notice period', `${data?.noticePeriodDays ?? 60} days`],
              ...(data?.noticeShortfallDays ? [['Notice shortfall', `${data.noticeShortfallDays} days`]] : []),
              ...(r?.hrConfirm?.confirmedLastWorkingDay ? [['Confirmed LWD', fmtDate(r.hrConfirm.confirmedLastWorkingDay)]] : []),
              ['Reporting manager', data?.managerName || '—'],
            ].map(([l, v]: any) => (
              <Stack key={l} direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">{l}</Typography>
                <Typography variant="body2" fontWeight={700}>{v}</Typography>
              </Stack>
            ))}
          </Stack>
          {/* approval pipeline */}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2 }}>
            {['MANAGER', 'HR', 'DIRECTOR'].map((stage) => {
              const current = approvalStage.startsWith(stage);
              const done = ['MANAGER_PENDING', 'HR_PENDING', 'DIRECTOR_PENDING', 'DIRECTOR_APPROVED'].indexOf(approvalStage) >
                ['MANAGER', 'HR', 'DIRECTOR'].indexOf(stage);
              return (
                <Chip
                  key={stage}
                  label={stage === 'MANAGER' ? 'Manager Review' : stage === 'HR' ? 'HR Validation' : 'Director Approval'}
                  color={done ? 'success' : current ? 'warning' : 'default'}
                  variant={current ? 'filled' : 'outlined'}
                  sx={{ borderRadius: 2, flex: 1 }}
                />
              );
            })}
          </Stack>
          {r?.status === 'PENDING' && !r?.hrConfirm && (
            <Button variant="outlined" color="warning" sx={{ mt: 2 }} onClick={() => setWithdrawOpen(true)}>
              Request Withdrawal
            </Button>
          )}
        </Card>

        {/* offboarding case */}
        {c && (
          <Card sx={{ p: 3, borderRadius: '16px' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
              <Typography variant="h6">Offboarding Checklist</Typography>
              <StatusChip status={c.status} size="medium" />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Case {c.caseNumber} · LWD {fmtDate(c.confirmedLastWorkingDay)} ·{' '}
              {(c.tasks || []).filter((t: any) => t.status === 'DONE').length}/{(c.tasks || []).length} tasks complete
            </Typography>
            <LinearProgress
              variant="determinate"
              value={((c.tasks || []).filter((t: any) => t.status === 'DONE').length / Math.max(1, (c.tasks || []).length)) * 100}
              sx={{ height: 8, borderRadius: 4, mb: 2 }}
            />
            <Stack spacing={0.75}>
              {(c.tasks || []).filter((t: any) => t.ownerRole === 'EMPLOYEE').map((t: any) => (
                <Stack key={t.code} direction="row" spacing={1} alignItems="center">
                  <StatusChip status={t.status} />
                  <Typography variant="body2" sx={{ flex: 1 }}>{t.title}</Typography>
                </Stack>
              ))}
            </Stack>
            {c.settlement && (
              <Alert severity="info" sx={{ mt: 2, borderRadius: 3 }}>
                Settlement recorded on {fmtDate(c.settlement.settledAt)}
              </Alert>
            )}
          </Card>
        )}
      </Stack>

      <Dialog open={withdrawOpen} onClose={() => setWithdrawOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Request Withdrawal</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ borderRadius: 3, mb: 2 }}>
            Withdrawal requires HR approval. Your resignation stays active until approved.
          </Alert>
          <TextField label="Reason for withdrawal" multiline minRows={2} value={withdrawReason}
            onChange={(e) => setWithdrawReason(e.target.value)} fullWidth required />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setWithdrawOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={withdraw.isPending || withdrawReason.length < 10} onClick={() => withdraw.mutate()}>
            Request Withdrawal
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

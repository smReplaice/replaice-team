import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, useFeedback, fmtTime, fmtDate, minutesToHm, prettyStatus } from '../components/ui';

const today = () => new Date().toISOString().slice(0, 10);

export default function AttendanceAdminPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [date, setDate] = useState(today());
  const [overrideFor, setOverrideFor] = useState<any | null>(null);
  const [ovForm, setOvForm] = useState({ checkInAt: '', checkOutAt: '', workMode: 'OFFICE', status: '', reason: '' });
  const [regComment, setRegComment] = useState<Record<string, string>>({});

  const { data: overview, isLoading } = useQuery({
    queryKey: ['att-overview', date],
    queryFn: () => api.get(`/attendance/overview?date=${date}`).then((r) => r.data),
  });
  const { data: regs } = useQuery({
    queryKey: ['att-regs-admin'],
    queryFn: () => api.get('/attendance/regularizations?status=PENDING').then((r) => r.data),
  });

  const override = useMutation({
    mutationFn: () =>
      api.post('/attendance/override', {
        employeeId: overrideFor.employee.id,
        date,
        patch: {
          ...(ovForm.checkInAt ? { checkInAt: new Date(`${date}T${ovForm.checkInAt}:00+05:30`).toISOString() } : {}),
          ...(ovForm.checkOutAt ? { checkOutAt: new Date(`${date}T${ovForm.checkOutAt}:00+05:30`).toISOString() } : {}),
          ...(ovForm.workMode ? { workMode: ovForm.workMode } : {}),
          ...(ovForm.status ? { status: ovForm.status } : {}),
        },
        reason: ovForm.reason,
      }),
    onSuccess: () => {
      feedback.show('Attendance overridden (audited)');
      setOverrideFor(null);
      setOvForm({ checkInAt: '', checkOutAt: '', workMode: 'OFFICE', status: '', reason: '' });
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const decideReg = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      api.post(`/attendance/regularizations/${id}/decision`, {
        decision,
        comment: regComment[id] || undefined,
      }),
    onSuccess: () => {
      feedback.show('Regularization decided');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const present = (overview || []).filter((r: any) => r.session).length;

  return (
    <Page
      title="Attendance Administration"
      subtitle={`${present} of ${overview?.length ?? 0} employees recorded on ${fmtDate(date)}`}
      actions={
        <TextField
          label="Date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          size="small"
          InputLabelProps={{ shrink: true }}
        />
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        <Card sx={{ p: 2 }}>
          <Stack spacing={1}>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              Day overview
            </Typography>
            {(overview || []).map((r: any) => (
              <Stack
                key={r.employee.id}
                direction={{ xs: 'column', sm: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', sm: 'center' }}
                spacing={1}
                sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1 }}
              >
                <Box sx={{ minWidth: 220 }}>
                  <Typography variant="body2" fontWeight={600}>
                    {r.employee.fullName}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {r.employee.designation}
                  </Typography>
                </Box>
                {r.session ? (
                  <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography variant="caption">in {fmtTime(r.session.checkInAt)}</Typography>
                    <Typography variant="caption">
                      out {r.session.checkOutAt ? fmtTime(r.session.checkOutAt) : '—'}
                    </Typography>
                    <Typography variant="caption">{minutesToHm(r.session.minutesWorked)}</Typography>
                    <Typography variant="caption">{r.session.workMode}</Typography>
                    {r.session.regularized && <StatusChip status="REGULARIZED" />}
                    <StatusChip status={r.session.checkOutAt ? r.session.status : 'MISSING_CHECKOUT'} />
                  </Stack>
                ) : (
                  <StatusChip status="ABSENT" />
                )}
                <Button
                  size="small"
                  onClick={() => {
                    setOverrideFor(r);
                    setOvForm({ checkInAt: '', checkOutAt: '', workMode: r.session?.workMode || 'OFFICE', status: '', reason: '' });
                  }}
                >
                  Override
                </Button>
              </Stack>
            ))}
            {isLoading && <Typography variant="body2">Loading…</Typography>}
          </Stack>
        </Card>

        <Card sx={{ p: 2 }}>
          <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
            Regularization queue ({regs?.length || 0})
          </Typography>
          <Stack spacing={2}>
            {(regs || []).map((r: any) => (
              <Stack key={r._id} spacing={1} sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 2 }}>
                <Stack direction="row" justifyContent="space-between" spacing={1}>
                  <Box>
                    <Typography variant="body2" fontWeight={700}>
                      {fmtDate(r.date)} · {prettyStatus(r.type)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {r.reason}
                    </Typography>
                  </Box>
                  <StatusChip status={r.status} />
                </Stack>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <TextField
                    label="Comment (optional)"
                    value={regComment[r._id] || ''}
                    onChange={(e) => setRegComment({ ...regComment, [r._id]: e.target.value })}
                    size="small"
                    fullWidth
                  />
                  <Button
                    variant="contained"
                    color="success"
                    onClick={() => decideReg.mutate({ id: String(r._id), decision: 'APPROVED' })}
                  >
                    Approve
                  </Button>
                  <Button
                    color="error"
                    onClick={() => decideReg.mutate({ id: String(r._id), decision: 'REJECTED' })}
                  >
                    Reject
                  </Button>
                </Stack>
              </Stack>
            ))}
            {(regs || []).length === 0 && (
              <Typography variant="body2" color="text.secondary">
                No pending regularizations.
              </Typography>
            )}
          </Stack>
        </Card>
      </Stack>

      <Dialog open={!!overrideFor} onClose={() => setOverrideFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Override attendance — {overrideFor?.employee?.fullName}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction="row" spacing={2}>
              <TextField
                label="Check-in (IST)"
                type="time"
                value={ovForm.checkInAt}
                onChange={(e) => setOvForm({ ...ovForm, checkInAt: e.target.value })}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
              <TextField
                label="Check-out (IST)"
                type="time"
                value={ovForm.checkOutAt}
                onChange={(e) => setOvForm({ ...ovForm, checkOutAt: e.target.value })}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
            </Stack>
            <Stack direction="row" spacing={2}>
              <TextField
                select
                label="Work mode"
                value={ovForm.workMode}
                onChange={(e) => setOvForm({ ...ovForm, workMode: e.target.value })}
                fullWidth
              >
                {['OFFICE', 'WFH', 'FIELD'].map((m) => (
                  <MenuItem key={m} value={m}>
                    {m}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                label="Status override (optional)"
                value={ovForm.status}
                onChange={(e) => setOvForm({ ...ovForm, status: e.target.value })}
                fullWidth
              >
                <MenuItem value="">Auto (by policy)</MenuItem>
                {['ON_TIME', 'LATE_GRACE', 'HALF_DAY', 'REGULARIZED'].map((s) => (
                  <MenuItem key={s} value={s}>
                    {prettyStatus(s)}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <TextField
              label="Reason (mandatory, audited)"
              multiline
              minRows={2}
              value={ovForm.reason}
              onChange={(e) => setOvForm({ ...ovForm, reason: e.target.value })}
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOverrideFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={override.isPending || ovForm.reason.trim().length < 5} onClick={() => override.mutate()}>
            Apply override
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

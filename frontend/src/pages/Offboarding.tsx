import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, prettyStatus, useFeedback, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

export default function OffboardingPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN'].includes(r));
  const [resignOpen, setResignOpen] = useState(false);
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [form, setForm] = useState({
    resignationDate: new Date().toISOString().slice(0, 10),
    proposedLastWorkingDay: '',
    reason: '',
  });
  const [hrForm, setHrForm] = useState({ confirmedLastWorkingDay: '', noticePeriodDays: '60' });
  const [caseId, setCaseId] = useState<string | null>(null);

  const { data: resignations } = useQuery({
    queryKey: ['resignations'],
    queryFn: () => api.get('/offboarding/resignations').then((r) => r.data),
  });
  const { data: cases, isLoading } = useQuery({
    queryKey: ['offboarding-cases'],
    queryFn: () => api.get('/offboarding/cases').then((r) => r.data),
    enabled: !!isHR,
  });
  const { data: caseDetail } = useQuery({
    queryKey: ['offboarding-case', caseId],
    queryFn: () => api.get(`/offboarding/cases/${caseId}`).then((r) => r.data),
    enabled: !!caseId,
  });

  const invalidate = () => queryClient.invalidateQueries();

  const resign = useMutation({
    mutationFn: () => api.post('/offboarding/resignations', form),
    onSuccess: () => {
      feedback.show('Resignation submitted — your manager has been notified');
      setResignOpen(false);
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: any }) => api.post(path, body || {}),
    onSuccess: () => {
      feedback.show('Done');
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (!isHR) {
    return (
      <Page title="Resignation" subtitle="Submit your resignation — your manager and HR will be notified">
        {feedback.node}
        <Card sx={{ p: 3, maxWidth: 560 }}>
          <Stack spacing={2}>
            <Alert severity="warning" sx={{ borderRadius: 3 }}>
              Standard notice period is 60 days. HR will confirm your final working date after manager acknowledgement.
            </Alert>
            <TextField
              label="Resignation date"
              type="date"
              value={form.resignationDate}
              onChange={(e) => setForm({ ...form, resignationDate: e.target.value })}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            <TextField
              label="Proposed last working day"
              type="date"
              value={form.proposedLastWorkingDay}
              onChange={(e) => setForm({ ...form, proposedLastWorkingDay: e.target.value })}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            <TextField
              label="Reason (min 10 chars)"
              multiline
              minRows={3}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              fullWidth
            />
            <Button
              variant="contained"
              color="error"
              disabled={resign.isPending || !form.proposedLastWorkingDay || form.reason.length < 10}
              onClick={() => resign.mutate()}
            >
              Submit resignation
            </Button>
            {(resignations || []).map((r: any) => (
              <Alert key={r.id} severity="info" sx={{ borderRadius: 3 }}>
                Your resignation ({fmtDate(r.resignationDate)}) is <strong>{prettyStatus(r.status)}</strong>
              </Alert>
            ))}
          </Stack>
        </Card>
      </Page>
    );
  }

  return (
    <Page title="Offboarding" subtitle="Resignations → notice period → clearance → settlement → deactivation">
      {feedback.node}
      <Stack spacing={3}>
        <Card>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Resignations</Typography>
            <Stack spacing={1.5}>
              {(resignations || []).map((r: any) => (
                <Stack key={r.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1 }}>
                  <Box>
                    <Typography variant="subtitle2">
                      {r.employeeName} · proposed LWD {fmtDate(r.proposedLastWorkingDay)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {r.reason}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <StatusChip status={r.status} />
                    {r.status === 'PENDING' && (
                      <Button
                        size="small"
                        variant="contained"
                        onClick={() =>
                          action.mutate({
                            path: `/offboarding/resignations/${r.id}/manager-ack`,
                            body: { comment: 'Acknowledged' },
                          })
                        }
                      >
                        Manager ack
                      </Button>
                    )}
                    {r.status === 'ACCEPTED' && !r.hrConfirm && (
                      <Button size="small" variant="contained" onClick={() => { setConfirmFor(r.id); setHrForm({ ...hrForm, confirmedLastWorkingDay: r.proposedLastWorkingDay }); }}>
                        Confirm LWD
                      </Button>
                    )}
                  </Stack>
                </Stack>
              ))}
              {(resignations || []).length === 0 && (
                <Typography variant="body2" color="text.secondary">No resignations.</Typography>
              )}
            </Stack>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Offboarding cases</Typography>
            <Stack spacing={1.5}>
              {(cases || []).map((c: any) => (
                <Stack key={c.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                  <Box sx={{ cursor: 'pointer' }} onClick={() => setCaseId(c.id === caseId ? null : c.id)}>
                    <Typography variant="subtitle2">
                      {c.employeeName} · {c.caseNumber} · LWD {fmtDate(c.confirmedLastWorkingDay)}
                    </Typography>
                    {caseId === c.id && (
                      <Box sx={{ mt: 1.5, maxHeight: 300, overflowY: 'auto' }}>
                        <Stack spacing={0.75}>
                          {(caseDetail?.tasks || []).map((t: any) => (
                            <Stack key={t.code} direction="row" justifyContent="space-between" alignItems="center">
                              <Typography variant="body2">
                                <strong>{t.ownerRole}</strong> · {t.title}
                              </Typography>
                              {t.status === 'DONE' ? (
                                <StatusChip status="DONE" />
                              ) : (
                                <Button
                                  size="small"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    action.mutate({ path: `/offboarding/cases/${c.id}/tasks/${t.code}/complete` });
                                  }}
                                >
                                  Complete
                                </Button>
                              )}
                            </Stack>
                          ))}
                        </Stack>
                      </Box>
                    )}
                  </Box>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <StatusChip status={c.status} />
                    {c.status === 'IN_PROGRESS' && (
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={() => action.mutate({ path: `/offboarding/cases/${c.id}/settle`, body: { leaveEncashmentDays: 5, pendingReimbursements: 0, recoveries: 0, notes: 'F&F per policy' } })}
                      >
                        Record settlement
                      </Button>
                    )}
                    {c.status === 'SETTLED' && (
                      <Button
                        size="small"
                        variant="contained"
                        color="error"
                        onClick={() => action.mutate({ path: `/offboarding/cases/${c.id}/deactivate` })}
                      >
                        Deactivate & issue letters
                      </Button>
                    )}
                  </Stack>
                </Stack>
              ))}
              {isLoading || (cases || []).length === 0 ? (
                <Typography variant="body2" color="text.secondary">No offboarding cases.</Typography>
              ) : null}
            </Stack>
          </CardContent>
        </Card>
      </Stack>

      <Dialog open={!!confirmFor} onClose={() => setConfirmFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Confirm final working day</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Confirmed last working day"
              type="date"
              value={hrForm.confirmedLastWorkingDay}
              onChange={(e) => setHrForm({ ...hrForm, confirmedLastWorkingDay: e.target.value })}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            <TextField
              label="Notice period (days)"
              type="number"
              value={hrForm.noticePeriodDays}
              onChange={(e) => setHrForm({ ...hrForm, noticePeriodDays: e.target.value })}
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmFor(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={!hrForm.confirmedLastWorkingDay}
            onClick={() =>
              confirmFor &&
              action.mutate({
                path: `/offboarding/resignations/${confirmFor}/hr-confirm`,
                body: { confirmedLastWorkingDay: hrForm.confirmedLastWorkingDay, noticePeriodDays: Number(hrForm.noticePeriodDays) },
              })
            }
          >
            Create offboarding case
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Stepper,
  Step,
  StepLabel,
  StepButton,
  TextField,
  Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, prettyStatus, useFeedback, Loading } from '../components/ui';

export default function OnboardingPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState({
    candidateName: '',
    candidateEmail: '',
    candidatePhone: '',
    designation: '',
    departmentId: '',
    managerId: '',
    employmentType: 'FULL_TIME',
    proposedCtc: '',
    joiningDate: '',
    locationId: '',
    probationMonths: '6',
    recruitmentNotes: '',
  });

  const { data: cases, isLoading } = useQuery({
    queryKey: ['onboarding-cases'],
    queryFn: () => api.get('/onboarding/cases').then((r) => r.data),
  });
  const { data: departments } = useQuery({
    queryKey: ['departments'],
    queryFn: () => api.get('/departments').then((r) => r.data),
  });
  const { data: locations } = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get('/locations').then((r) => r.data),
  });
  const { data: managers } = useQuery({
    queryKey: ['managers'],
    queryFn: () => api.get('/employees?status=CONFIRMED').then((r) => r.data),
  });
  const { data: selected } = useQuery({
    queryKey: ['onboarding-case', selectedId],
    queryFn: () => api.get(`/onboarding/cases/${selectedId}`).then((r) => r.data),
    enabled: !!selectedId,
  });

  const invalidate = () => queryClient.invalidateQueries();

  const create = useMutation({
    mutationFn: () =>
      api.post('/onboarding/cases', {
        ...form,
        proposedCtc: Number(form.proposedCtc),
        probationMonths: Number(form.probationMonths),
      }),
    onSuccess: () => {
      feedback.show('Onboarding case created');
      setCreateOpen(false);
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: any }) => api.post(path, body || {}),
    onSuccess: (r, { path }) => {
      feedback.show(path.includes('activate') ? 'Employee activated!' : 'Done');
      if (path.includes('loi/send') && r.data?.candidateLink) {
        feedback.show(`LOI link: ${r.data.candidateLink}`);
        navigator.clipboard?.writeText(r.data.candidateLink).catch(() => undefined);
      }
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const uploadDoc = async (caseId: string, type: string) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,.jpg,.jpeg,.png';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const presign = await api.post('/uploads/presign', {
          fileName: f.name,
          contentType: f.type,
          purpose: 'documents',
          context: caseId,
        });
        if (presign.data.url) {
          await fetch(presign.data.url, { method: 'PUT', body: f, headers: { 'Content-Type': f.type } });
        }
        await action.mutateAsync({
          path: `/onboarding/cases/${caseId}/documents`,
          body: { type, storageKey: presign.data.key, fileName: f.name },
        });
      } catch (e) {
        feedback.show(apiError(e), true);
      }
    };
    input.click();
  };

  if (isLoading) return <Loading label="Loading onboarding cases…" />;

  const detail = selected as any;

  return (
    <Page
      title="Pre-Onboarding"
      subtitle="Candidate → documents → BGV → LOI → provisioning → activation"
      actions={
        <Button variant="contained" onClick={() => setCreateOpen(true)}>
          New candidate
        </Button>
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        <Stack spacing={1.5}>
          {(cases || []).map((c: any) => (
            <Card
              key={c._id || c.id}
              sx={{
                p: 2,
                cursor: 'pointer',
                outline: selectedId === (c._id || c.id) ? '2px solid' : undefined,
                outlineColor: 'primary.main',
              }}
              onClick={() => setSelectedId(c._id || c.id)}
            >
              <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="subtitle1">{c.candidateName}</Typography>
                    <Chip label={c.caseNumber} size="small" variant="outlined" />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {c.designation} · joins {fmtDate(c.joiningDate)} · ref {c.referenceId}
                  </Typography>
                </Box>
                <StatusChip status={c.status} size="medium" />
              </Stack>
            </Card>
          ))}
          {(cases || []).length === 0 && (
            <Typography variant="body2" color="text.secondary">
              No onboarding cases.
            </Typography>
          )}
        </Stack>

        {detail && (
          <Card>
            <CardContent>
              <Stepper non-linear activeStep={
                ['DOCS_PENDING', 'BGV_IN_PROGRESS', 'BGV_CLEARED', 'LOI_SENT', 'LOI_ACCEPTED', 'JOINING_DAY', 'ACTIVATED'].indexOf(detail.status)
              } sx={{ mb: 3, overflowX: 'auto' }}>
                {['Documents', 'BGV', 'LOI', 'Acceptance', 'Joining day', 'Activated'].map((label) => (
                  <Step key={label}>
                    <StepButton>{label}</StepButton>
                  </Step>
                ))}
              </Stepper>

              <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
                {/* Documents */}
                <Stack spacing={1} sx={{ flex: 1 }}>
                  <Typography variant="subtitle1">Documents</Typography>
                  {(detail.documents || []).map((d: any) => (
                    <Stack key={d.type} direction="row" justifyContent="space-between" alignItems="center">
                      <Typography variant="body2">{prettyStatus(d.type)}</Typography>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <StatusChip status={d.status} />
                        {d.status === 'MISSING' && (
                          <Button size="small" onClick={() => uploadDoc(detail._id, d.type)}>
                            Upload
                          </Button>
                        )}
                        {d.status === 'UPLOADED' && (
                          <Button
                            size="small"
                            onClick={() =>
                              action.mutate({
                                path: `/onboarding/cases/${detail._id}/documents/review`,
                                body: { type: d.type, decision: 'VERIFIED' },
                              })
                            }
                          >
                            Verify
                          </Button>
                        )}
                      </Stack>
                    </Stack>
                  ))}
                </Stack>

                {/* BGV */}
                <Stack spacing={1} sx={{ flex: 1 }}>
                  <Typography variant="subtitle1">Background verification</Typography>
                  {(detail.bgvChecks || []).map((c: any) => (
                    <Stack key={c.check} direction="row" justifyContent="space-between" alignItems="center">
                      <Typography variant="body2">{prettyStatus(c.check)}</Typography>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <StatusChip status={c.status} />
                        {['NOT_STARTED', 'IN_PROGRESS'].includes(c.status) && (
                          <>
                            <Button
                              size="small"
                              color="success"
                              onClick={() =>
                                action.mutate({
                                  path: `/onboarding/cases/${detail._id}/bgv`,
                                  body: { check: c.check, status: 'VERIFIED', comment: 'Verified by HR' },
                                })
                              }
                            >
                              Clear
                            </Button>
                            <Button
                              size="small"
                              color="error"
                              onClick={() =>
                                action.mutate({
                                  path: `/onboarding/cases/${detail._id}/bgv`,
                                  body: { check: c.check, status: 'FAILED', comment: 'Discrepancy found' },
                                })
                              }
                            >
                              Fail
                            </Button>
                          </>
                        )}
                      </Stack>
                    </Stack>
                  ))}
                </Stack>

                {/* Tasks + actions */}
                <Stack spacing={1.5} sx={{ flex: 1 }}>
                  <Typography variant="subtitle1">Workflow actions</Typography>
                  <Stack spacing={1}>
                    <Button
                      variant="outlined"
                      disabled={!['BGV_CLEARED', 'LOI_SENT'].includes(detail.status)}
                      onClick={() => action.mutate({ path: `/onboarding/cases/${detail._id}/loi/send` })}
                    >
                      1. Generate & send LOI
                    </Button>
                    <Button
                      variant="outlined"
                      disabled={!['LOI_ACCEPTED', 'JOINING_DAY'].includes(detail.status)}
                      onClick={() => action.mutate({ path: `/onboarding/cases/${detail._id}/joining-email` })}
                    >
                      2. Send joining email
                    </Button>
                    <Button
                      variant="contained"
                      color="success"
                      disabled={detail.status !== 'JOINING_DAY'}
                      onClick={() => action.mutate({ path: `/onboarding/cases/${detail._id}/activate` })}
                    >
                      3. Activate employee
                    </Button>
                  </Stack>
                  {(detail.tasks || []).length > 0 && (
                    <>
                      <Typography variant="subtitle1" sx={{ mt: 1 }}>
                        Tasks ({detail.tasks.filter((t: any) => t.status === 'DONE').length}/{detail.tasks.length})
                      </Typography>
                      <Stack spacing={0.5} sx={{ maxHeight: 220, overflowY: 'auto' }}>
                        {detail.tasks.map((t: any) => (
                          <Stack key={t.code} direction="row" justifyContent="space-between" alignItems="center">
                            <Typography variant="body2">
                              <Chip label={t.assigneeRole} size="small" sx={{ mr: 1 }} />
                              {t.title}
                            </Typography>
                            {t.status === 'DONE' ? (
                              <StatusChip status="DONE" />
                            ) : (
                              <Button
                                size="small"
                                onClick={() =>
                                  action.mutate({ path: `/onboarding/cases/${detail._id}/tasks/${t.code}/complete` })
                                }
                              >
                                Complete
                              </Button>
                            )}
                          </Stack>
                        ))}
                      </Stack>
                    </>
                  )}
                  {detail.activation?.activationLink && (
                    <Alert severity="success" sx={{ borderRadius: 3, wordBreak: 'break-all' }}>
                      Activation link (sent to candidate): {detail.activation.activationLink}
                    </Alert>
                  )}
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        )}
      </Stack>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>New pre-joining candidate</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Full name" value={form.candidateName} onChange={(e) => setForm({ ...form, candidateName: e.target.value })} fullWidth required />
              <TextField label="Personal email" type="email" value={form.candidateEmail} onChange={(e) => setForm({ ...form, candidateEmail: e.target.value })} fullWidth required />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Phone" value={form.candidatePhone} onChange={(e) => setForm({ ...form, candidatePhone: e.target.value })} fullWidth />
              <TextField label="Designation" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} fullWidth required />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select label="Department" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} fullWidth>
                {(departments || []).map((d: any) => (
                  <MenuItem key={d.id || d._id} value={d.id || d._id}>
                    {d.name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select label="Reporting manager" value={form.managerId} onChange={(e) => setForm({ ...form, managerId: e.target.value })} fullWidth>
                {(managers || []).map((m: any) => (
                  <MenuItem key={m.id} value={m.id}>
                    {m.fullName} — {m.designation}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select label="Employment type" value={form.employmentType} onChange={(e) => setForm({ ...form, employmentType: e.target.value })} fullWidth>
                {['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'].map((t) => (
                  <MenuItem key={t} value={t}>
                    {prettyStatus(t)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField label="Proposed CTC (₹/yr)" type="number" value={form.proposedCtc} onChange={(e) => setForm({ ...form, proposedCtc: e.target.value })} fullWidth required />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Joining date" type="date" value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth required />
              <TextField select label="Work location" value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} fullWidth>
                {(locations || []).map((l: any) => (
                  <MenuItem key={l.id || l._id} value={l.id || l._id}>
                    {l.name}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <TextField label="Recruitment notes" multiline minRows={2} value={form.recruitmentNotes} onChange={(e) => setForm({ ...form, recruitmentNotes: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={create.isPending || !form.candidateName || !form.candidateEmail || !form.designation || !form.departmentId || !form.managerId || !form.joiningDate || !form.locationId || !form.proposedCtc}
            onClick={() => create.mutate()}
          >
            Create case
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

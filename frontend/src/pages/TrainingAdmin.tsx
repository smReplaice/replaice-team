import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, useFeedback, prettyStatus, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const CATS = ['COMPANY_INDUCTION', 'INFORMATION_SECURITY', 'DATA_PRIVACY', 'TECHNICAL_SKILLS', 'PRODUCT_TRAINING', 'ENGINEERING_PRACTICES', 'HR_POLICIES', 'LEADERSHIP', 'COMPLIANCE', 'SOFT_SKILLS', 'OTHER'];
const TABS = ['ALL', 'DRAFT', 'READY', 'PUBLISHED', 'ARCHIVED'];

export default function TrainingAdminPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [tab, setTab] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ title: '', category: 'OTHER', description: '', mandatory: false, minViewSecondsPerSlide: 0, requireAcknowledgment: true, enableCertificate: false, estimatedMinutes: 10, contentType: 'SLIDES', videoUrl: '', videoMinWatchSeconds: 0 });
  const [uploadFor, setUploadFor] = useState<any | null>(null);
  const [assignFor, setAssignFor] = useState<any | null>(null);
  const [assignForm, setAssignForm] = useState({ departmentId: 'ALL', dueDate: '', priority: 'NORMAL' });
  const [empQuery, setEmpQuery] = useState('');
  const [selectedEmps, setSelectedEmps] = useState<any[]>([]);
  const [polling, setPolling] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));

  const { data: trainings, isLoading } = useQuery({
    queryKey: ['trainings', tab],
    queryFn: () => api.get(`/learning/trainings${tab !== 'ALL' ? `?status=${tab}` : ''}`).then((r) => r.data),
    refetchInterval: polling ? 3000 : false,
  });
  const { data: analytics } = useQuery({
    queryKey: ['learning-analytics'],
    queryFn: () => api.get('/learning/analytics').then((r) => r.data),
  });
  const { data: departments } = useQuery({
    queryKey: ['departments'],
    queryFn: () => api.get('/departments').then((r) => r.data),
  });
  const { data: allEmployees } = useQuery({
    queryKey: ['learning-employees'],
    queryFn: () => api.get('/employees').then((r) => r.data.filter((e: any) => e.status !== 'EXITED')),
    enabled: !!assignFor,
  });
  const { data: conversion } = useQuery({
    queryKey: ['conversion', polling],
    queryFn: () => api.get(`/learning/trainings/${polling}/conversion`).then((r) => r.data),
    enabled: !!polling,
    refetchInterval: 2000,
  });

  if (conversion?.status === 'READY' || conversion?.status === 'FAILED') {
    if (polling) {
      if (conversion.status === 'READY') feedback.show(`✅ ${conversion.totalSlides} slides converted — ready to publish`);
      else feedback.show(`Conversion failed: ${conversion.error}`, true);
      setPolling(null);
      queryClient.invalidateQueries({ queryKey: ['trainings'] });
    }
  }

  const create = useMutation({
    mutationFn: () => api.post('/learning/trainings', form),
    onSuccess: async (r: any) => {
      if (form.contentType === 'VIDEO') {
        try {
          await api.post(`/learning/trainings/${r.data?.id || r.data?._id}/publish-video`);
          feedback.show('Video training created & published — assign it below');
        } catch (e: any) { feedback.show(apiError(e), true); }
      } else {
        feedback.show('Training created — upload the presentation next');
      }
      setCreateOpen(false);
      setUploadFor({ id: r.data.id || r.data._id, title: form.title });
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return api.post(`/learning/trainings/${uploadFor.id}/upload`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
    },
    onSuccess: (r) => {
      feedback.show(`Uploaded — version ${r.data.version} processing (${r.data.status})`);
      setUploadFor(null);
      setPolling(r.data.versionId);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const publish = useMutation({
    mutationFn: (id: string) => api.post(`/learning/trainings/${id}/publish`),
    onSuccess: () => { feedback.show('Training published'); queryClient.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const remind = useMutation({
    mutationFn: (id: string) => api.post(`/learning/trainings/${id}/remind`).then((r) => r.data),
    onSuccess: (d) => feedback.show(`Reminder sent to ${d.sent} employee(s) with pending training`),
    onError: (e) => feedback.show(apiError(e), true),
  });
  const assign = useMutation({
    mutationFn: () => {
      const mode = selectedEmps.length > 0 ? 'INDIVIDUAL' : assignForm.departmentId;
      return api.post(`/learning/trainings/${assignFor.id}/assign`, {
        dueDate: assignForm.dueDate || undefined,
        priority: assignForm.priority,
        ...(mode === 'INDIVIDUAL'
          ? { employeeIds: selectedEmps.map((e) => e.id) }
          : mode === 'ALL'
            ? { allActive: true }
            : { departmentId: mode }),
      });
    },
    onSuccess: (r) => {
      feedback.show(`Assigned to ${r.data.created} employees`);
      void 0;
      setAssignFor(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading label="Loading training programs…" />;

  return (
    <Page
      title="Training Programs"
      subtitle="Create, upload, publish and assign training"
      actions={<Button variant="contained" onClick={() => setCreateOpen(true)}>+ New Training</Button>}
    >
      {feedback.node}
      <Stack spacing={3}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(6, 1fr)' }, gap: 2 }}>
          <StatCard label="Trainings" value={analytics?.kpis?.totalTrainings ?? '—'} />
          <StatCard label="Assigned" value={analytics?.kpis?.totalAssigned ?? '—'} />
          <StatCard label="Completed" value={analytics?.kpis?.completed ?? '—'} color="success" />
          <StatCard label="In progress" value={analytics?.kpis?.inProgress ?? '—'} color="warning" />
          <StatCard label="Not started" value={analytics?.kpis?.notStarted ?? '—'} />
          <StatCard label="Completion rate" value={`${analytics?.kpis?.completionRate ?? 0}%`} />
        </Box>

        {analytics?.byTraining?.length > 0 && (
          <Card sx={{ p: 2.5 }}>
            <Typography variant="subtitle1" gutterBottom>Completion by training</Typography>
            <Stack spacing={1.5}>
              {analytics.byTraining.map((t: any) => (
                <Stack key={t.trainingId} direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" justifyContent="space-between">
                      <Typography variant="body2" fontWeight={700} noWrap>{t.title}</Typography>
                      <Typography variant="body2">{t.completionRate}% ({t.completed}/{t.assigned})</Typography>
                    </Stack>
                    <LinearProgress variant="determinate" value={t.completionRate} sx={{ mt: 0.5, height: 7, borderRadius: 4 }} />
                  </Box>
                </Stack>
              ))}
            </Stack>
          </Card>
        )}

        <Card>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
            {TABS.map((t) => <Tab key={t} value={t} label={t === 'ALL' ? 'All' : prettyStatus(t)} />)}
          </Tabs>
          <CardContent>
            <Stack spacing={1.5}>
              {(trainings || []).map((t: any) => (
                <Card key={t.id} variant="outlined" sx={{ p: 2, borderRadius: '14px' }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="subtitle1" fontWeight={700} noWrap>{t.title}</Typography>
                        <Chip label={t.trainingCode} size="small" variant="outlined" />
                        {t.mandatory && <Chip label="Mandatory" size="small" color="primary" sx={{ height: 20, fontSize: 10 }} />}
                      </Stack>
                      <Typography variant="caption" color="text.secondary">
                        {prettyStatus(t.category)} · v{t.currentVersion} · {t.totalSlides} slides · {t.assignedCount} assigned · {t.completedCount} completed
                      </Typography>
                    </Box>
                    <StatusChip status={t.status} />
                    <Stack direction="row" spacing={1}>
                      {t.status === 'DRAFT' && (
                        <Button size="small" variant="outlined" startIcon={<CloudUploadIcon />} onClick={() => setUploadFor(t)}>
                          Upload PPT
                        </Button>
                      )}
                      {t.status === 'READY' && isHR && (
                        <Button size="small" variant="contained" color="success" onClick={() => publish.mutate(t.id)}>
                          Publish
                        </Button>
                      )}
                      {t.status === 'PUBLISHED' && (
                        <>
                          <Button size="small" variant="contained" onClick={() => { setAssignFor(t); setSelectedEmps([]); setEmpQuery(''); setAssignForm({ departmentId: 'ALL', dueDate: '', priority: 'NORMAL' }); }}>
                            Assign
                          </Button>
                          <Button size="small" variant="outlined" onClick={() => remind.mutate(t.id)}>
                            Remind
                          </Button>
                        </>
                      )}
                    </Stack>
                  </Stack>
                </Card>
              ))}
              {(trainings || []).length === 0 && (
                <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                  No training programs yet.
                </Typography>
              )}
            </Stack>
          </CardContent>
        </Card>
      </Stack>

      {/* create dialog */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>New training program</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} fullWidth required />
            <TextField select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} fullWidth>
              {CATS.map((c) => <MenuItem key={c} value={c}>{prettyStatus(c)}</MenuItem>)}
            </TextField>
            <TextField label="Description" multiline minRows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} fullWidth />
            <TextField label="Estimated duration (minutes)" type="number" value={form.estimatedMinutes} onChange={(e) => setForm({ ...form, estimatedMinutes: Number(e.target.value) })} fullWidth />
            <TextField label="Min viewing seconds per slide (0 = none)" type="number" value={form.minViewSecondsPerSlide} onChange={(e) => setForm({ ...form, minViewSecondsPerSlide: Number(e.target.value) })} fullWidth />
            <TextField select label="Require acknowledgment" value={form.requireAcknowledgment ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, requireAcknowledgment: e.target.value === 'yes' })} fullWidth>
              <MenuItem value="yes">Yes</MenuItem>
              <MenuItem value="no">No</MenuItem>
            </TextField>
            <TextField select label="Completion certificate" value={form.enableCertificate ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, enableCertificate: e.target.value === 'yes' })} fullWidth>
              <MenuItem value="yes">Generate certificate</MenuItem>
              <MenuItem value="no">No certificate</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <TextField select label="Content type" value={form.contentType} onChange={(e) => setForm({ ...form, contentType: e.target.value })} fullWidth>
            <MenuItem value="SLIDES">PowerPoint presentation</MenuItem>
            <MenuItem value="VIDEO">YouTube video</MenuItem>
          </TextField>
          {form.contentType === 'VIDEO' && (
            <>
              <TextField label="YouTube URL" value={form.videoUrl} onChange={(e) => setForm({ ...form, videoUrl: e.target.value })} fullWidth placeholder="https://www.youtube.com/watch?v=…" />
              <TextField label="Required watch time (seconds)" type="number" value={form.videoMinWatchSeconds} onChange={(e) => setForm({ ...form, videoMinWatchSeconds: Number(e.target.value) })} fullWidth helperText="Completion requires this much cumulative viewing — skipping ahead doesn't count" />
            </>
          )}
          <Button variant="contained" disabled={create.isPending || !form.title} onClick={() => create.mutate()}>
            Create & upload
          </Button>
        </DialogActions>
      </Dialog>

      {/* upload dialog */}
      <Dialog open={!!uploadFor} onClose={() => setUploadFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Upload presentation — {uploadFor?.title}</DialogTitle>
        <DialogContent>
          <Button variant="outlined" component="label" fullWidth sx={{ py: 3, borderStyle: 'dashed', mt: 1 }}>
            {uploadFor?.file ? uploadFor.file.name : 'Choose PPTX / PPT / PDF'}
            <input ref={fileRef} type="file" hidden accept=".pptx,.ppt,.pdf" onChange={(e) => setUploadFor({ ...uploadFor, file: e.target.files?.[0] })} />
          </Button>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Slides are converted server-side (LibreOffice + poppler). Macros are never executed. Conversion may take a minute.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUploadFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={!uploadFor?.file || upload.isPending} onClick={() => uploadFor?.file && upload.mutate(uploadFor.file)}>
            {upload.isPending ? 'Uploading…' : 'Upload & convert'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* assign dialog */}
      <Dialog open={!!assignFor} onClose={() => setAssignFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Assign — {assignFor?.title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {/* individual employee search */}
            <TextField
              label="Search employees by name"
              value={empQuery}
              onChange={(e) => setEmpQuery(e.target.value)}
              fullWidth
              helperText={selectedEmps.length ? `${selectedEmps.length} selected` : 'Search and click to add — leave empty to assign by department or everyone'}
            />
            {empQuery && (
              <Stack spacing={0.5} sx={{ maxHeight: 200, overflowY: 'auto' }}>
                {(allEmployees || [])
                  .filter((e: any) =>
                    e.fullName.toLowerCase().includes(empQuery.toLowerCase()) &&
                    !selectedEmps.some((s) => s.id === e.id))
                  .slice(0, 8)
                  .map((e: any) => (
                    <Chip
                      key={e.id}
                      label={`${e.fullName} — ${e.designation || ''}`}
                      onClick={() => { setSelectedEmps([...selectedEmps, e]); setEmpQuery(''); }}
                      sx={{ justifyContent: 'flex-start', borderRadius: 2, py: 0.5 }}
                    />
                  ))}
              </Stack>
            )}
            {selectedEmps.length > 0 && (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {selectedEmps.map((e) => (
                  <Chip
                    key={e.id}
                    label={e.fullName}
                    color="primary"
                    onDelete={() => setSelectedEmps(selectedEmps.filter((s) => s.id !== e.id))}
                    sx={{ borderRadius: 2 }}
                  />
                ))}
                <Chip label="Clear all" variant="outlined" onClick={() => setSelectedEmps([])} sx={{ borderRadius: 2 }} />
              </Stack>
            )}
            <TextField
              select
              label={selectedEmps.length ? 'Assignment mode: individual (selected above)' : 'Assign to'}
              value={assignForm.departmentId}
              onChange={(e) => setAssignForm({ ...assignForm, departmentId: e.target.value })}
              disabled={selectedEmps.length > 0}
              fullWidth
            >
              <MenuItem value="ALL">All active employees</MenuItem>
              {(departments || []).map((d: any) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </TextField>
            <TextField label="Due date" type="date" value={assignForm.dueDate} onChange={(e) => setAssignForm({ ...assignForm, dueDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
            <TextField select label="Priority" value={assignForm.priority} onChange={(e) => setAssignForm({ ...assignForm, priority: e.target.value })} fullWidth>
              {['LOW', 'NORMAL', 'HIGH'].map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAssignFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={assign.isPending} onClick={() => assign.mutate()}>
            Assign
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

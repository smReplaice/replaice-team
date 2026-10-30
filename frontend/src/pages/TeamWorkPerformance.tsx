import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';

/** Manager: Team Work Performance — APM delivery metrics + task-level feedback. */
export default function TeamWorkPerformancePage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [detailFor, setDetailFor] = useState<any | null>(null);
  const [fbFor, setFbFor] = useState<any | null>(null);
  const [fbForm, setFbForm] = useState({
    quality: '4', timeliness: '4', technicalExecution: '4', ownership: '4', collaboration: '4',
    comments: '', improvementSuggestions: '', positiveRecognition: '',
  });

  const { data: team, isLoading } = useQuery({
    queryKey: ['apm-team-performance'],
    queryFn: () => api.get('/apm/team-performance').then((r) => r.data),
  });
  const { data: detail } = useQuery({
    queryKey: ['apm-emp-tasks', detailFor?.employeeId],
    queryFn: () => api.get(`/apm/employees/${detailFor.employeeId}/tasks`).then((r) => r.data),
    enabled: !!detailFor,
  });

  const saveFeedback = useMutation({
    mutationFn: (submit: boolean) =>
      api.post(`/apm/tasks/${fbFor.apmWorkItemId}/feedback`, {
        employeeId: fbFor.employeeId,
        ratings: {
          quality: Number(fbForm.quality),
          timeliness: Number(fbForm.timeliness),
          technicalExecution: Number(fbForm.technicalExecution),
          ownership: Number(fbForm.ownership),
          collaboration: Number(fbForm.collaboration),
        },
        comments: fbForm.comments || undefined,
        improvementSuggestions: fbForm.improvementSuggestions || undefined,
        positiveRecognition: fbForm.positiveRecognition || undefined,
        submit,
      }),
    onSuccess: (_r, submit) => {
      feedback.show(submit ? 'Feedback submitted — employee notified' : 'Draft saved');
      setFbFor(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading label="Loading team work performance…" />;

  const columns: GridColDef[] = [
    { field: 'employeeName', headerName: 'Team member', flex: 1 },
    { field: 'designation', headerName: 'Designation', width: 180 },
    { field: 'assigned', headerName: 'Assigned', width: 90, type: 'number' },
    { field: 'active', headerName: 'Active', width: 80, type: 'number' },
    { field: 'completed', headerName: 'Completed', width: 100, type: 'number' },
    {
      field: 'onTimeRate', headerName: 'On-time', width: 100,
      renderCell: (p: GridRenderCellParams) => (
        <Chip
          label={p.value !== null ? `${p.value}%` : '—'}
          size="small"
          color={p.value === null ? 'default' : p.value >= 50 ? 'success' : 'warning'}
          sx={{ borderRadius: 1.5 }}
        />
      ),
    },
    { field: 'overdue', headerName: 'Overdue', width: 90, type: 'number' },
    {
      field: '_', headerName: '', width: 160, sortable: false,
      renderCell: (p: any) => (
        <Button size="small" variant="outlined" onClick={() => setDetailFor(p.row)}>
          Tasks & feedback
        </Button>
      ),
    },
  ];

  return (
    <Page title="Team Work Performance" subtitle="APM delivery metrics — objective evidence, human judgement">
      {feedback.node}
      <Stack spacing={3}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4,1fr)' }, gap: 2 }}>
          <StatCard label="Team members with APM data" value={(team || []).filter((t: any) => t.assigned > 0).length} />
          <StatCard label="Total assigned" value={(team || []).reduce((a: number, t: any) => a + t.assigned, 0)} />
          <StatCard label="Total completed" value={(team || []).reduce((a: number, t: any) => a + t.completed, 0)} />
          <StatCard
            label="Avg on-time rate"
            value={`${
              Math.round(
                (team || []).filter((t: any) => t.onTimeRate !== null).reduce((a: number, t: any, _i: number, arr: any[]) => a + t.onTimeRate / arr.length, 0) || 0,
              )
            }%`}
          />
        </Box>

        <Card sx={{ height: 560 }}>
          <DataGrid
            rows={(team || []).map((t: any) => ({ ...t, id: t.employeeId }))}
            columns={columns}
            disableRowSelectionOnClick
            onRowClick={(p) => setDetailFor(p.row)}
            sx={{ border: 0, cursor: 'pointer' }}
          />
        </Card>

        <Typography variant="caption" color="text.secondary">
          Task counts measure activity, not competence. Large complex tasks are not equivalent to small administrative ones —
          use qualitative feedback alongside these metrics. Cancelled tasks are excluded from delivery rates.
        </Typography>
      </Stack>

      {/* employee detail drawer-style dialog */}
      <Dialog open={!!detailFor} onClose={() => setDetailFor(null)} maxWidth="lg" fullWidth>
        <DialogTitle>
          {detailFor?.employeeName} — APM work items
        </DialogTitle>
        <DialogContent sx={{ p: 0 }}>
          <div style={{ height: 560, width: '100%' }}>
            <DataGrid
              rows={(detail || []).map((t: any) => ({
                id: t._id || t.id,
                identifier: t.workItemIdentifier || '—',
                subject: t.subject,
                project: t.projectName || '—',
                dueDate: t.dueDate || null,
                completedAt: t.completedAt ? fmtDate(t.completedAt) : null,
                deliveryStatus: t.deliveryStatus || '',
                feedbackStatus: t.feedback?.status || null,
                taskUrl: t.taskUrl,
                raw: t,
              }))}
              columns={[
                {
                  field: 'identifier', headerName: 'Item', width: 130,
                  renderCell: (p: any) => p.row.taskUrl ? (
                    <Typography component="a" href={p.row.taskUrl} target="_blank" variant="caption" fontWeight={800} noWrap
                      sx={{ color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                      {p.value}
                    </Typography>
                  ) : (
                    <Typography variant="caption" fontWeight={800} noWrap>{p.value}</Typography>
                  ),
                },
                {
                  field: 'subject', headerName: 'Subject', flex: 1, minWidth: 200,
                  renderCell: (p: any) => (
                    <Typography variant="body2" noWrap sx={{ lineHeight: '52px' }}>{p.value}</Typography>
                  ),
                },
                {
                  field: 'project', headerName: 'Project', width: 130,
                  renderCell: (p: any) => (
                    <Typography variant="caption" noWrap sx={{ lineHeight: '52px' }}>{p.value}</Typography>
                  ),
                },
                {
                  field: 'dueDate', headerName: 'Due', width: 100,
                  renderCell: (p: any) => (
                    <Typography variant="caption" noWrap sx={{ lineHeight: '52px' }}>{p.value || '—'}</Typography>
                  ),
                },
                {
                  field: 'completedAt', headerName: 'Completed', width: 100,
                  renderCell: (p: any) => (
                    <Typography variant="caption" noWrap sx={{ lineHeight: '52px' }}>{p.value || '—'}</Typography>
                  ),
                },
                {
                  field: 'deliveryStatus', headerName: 'Delivery', width: 130,
                  renderCell: (p: any) => <StatusChip status={p.value} />,
                },
                {
                  field: 'feedbackStatus', headerName: 'Feedback', width: 110,
                  renderCell: (p: any) => p.value ? <StatusChip status={p.value} /> : (
                    <Typography variant="caption" color="text.secondary" sx={{ lineHeight: '52px' }}>—</Typography>
                  ),
                },
                {
                  field: 'actions', headerName: '', width: 140, sortable: false,
                  renderCell: (p: any) => {
                    const t = p.row.raw;
                    return (
                      <Button
                        size="small"
                        variant={t.feedback ? 'outlined' : 'contained'}
                        onClick={() => {
                          setFbFor({ ...t, employeeId: detailFor.employeeId });
                          if (t.feedback?.ratings) {
                            setFbForm((f) => ({
                              ...f,
                              ...Object.fromEntries(Object.entries(t.feedback.ratings).map(([k, v]) => [k, String(v)])),
                            }));
                          } else {
                            setFbForm({ quality: '4', timeliness: '4', technicalExecution: '4', ownership: '4', collaboration: '4', comments: '', improvementSuggestions: '', positiveRecognition: '' });
                          }
                        }}
                      >
                        {t.feedback ? 'Edit' : 'Feedback'}
                      </Button>
                    );
                  },
                },
              ]}
              rowHeight={52}
              disableRowSelectionOnClick
              sx={{
                border: 0,
                '& .MuiDataGrid-cell': { display: 'flex', alignItems: 'center', py: 0 },
                '& .MuiDataGrid-columnHeaders': { position: 'sticky', top: 0, zIndex: 1, bgcolor: 'background.paper' },
              }}
            />
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDetailFor(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* task feedback form */}
      <Dialog open={!!fbFor} onClose={() => setFbFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          Task feedback — {fbFor?.workItemIdentifier}: {(fbFor?.subject || '').slice(0, 40)}…
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} flexWrap="wrap" useFlexGap>
              {(['quality', 'timeliness', 'technicalExecution', 'ownership', 'collaboration'] as const).map((k) => (
                <TextField
                  key={k} select label={prettyStatus(k)} value={fbForm[k]}
                  onChange={(e) => setFbForm({ ...fbForm, [k]: e.target.value })} size="small" sx={{ minWidth: 130 }}
                >
                  {[1, 2, 3, 4, 5].map((n) => <MenuItem key={n} value={String(n)}>{n}</MenuItem>)}
                </TextField>
              ))}
            </Stack>
            <TextField label="Feedback comments" multiline minRows={2} value={fbForm.comments} onChange={(e) => setFbForm({ ...fbForm, comments: e.target.value })} fullWidth />
            <TextField label="Improvement suggestions" multiline minRows={1} value={fbForm.improvementSuggestions} onChange={(e) => setFbForm({ ...fbForm, improvementSuggestions: e.target.value })} fullWidth />
            <TextField label="Positive recognition" multiline minRows={1} value={fbForm.positiveRecognition} onChange={(e) => setFbForm({ ...fbForm, positiveRecognition: e.target.value })} fullWidth />
            <Typography variant="caption" color="text.secondary">
              Ratings are human judgement — never auto-derived from completion dates. Stored in Replaice Team only (never written to APM).
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFbFor(null)}>Cancel</Button>
          <Button disabled={saveFeedback.isPending} onClick={() => saveFeedback.mutate(false)}>Save draft</Button>
          <Button variant="contained" disabled={saveFeedback.isPending} onClick={() => saveFeedback.mutate(true)}>Submit</Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

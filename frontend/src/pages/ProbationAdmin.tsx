import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const TABS = ['ALL', 'ON_PROBATION', 'EXTENDED', 'CONFIRMED'];

export default function ProbationAdminPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const { user } = useAuth();
  const [tab, setTab] = useState('ALL');
  const [detailFor, setDetailFor] = useState<any | null>(null);
  const [decisionFor, setDecisionFor] = useState<any | null>(null);
  const [decisionForm, setDecisionForm] = useState({ decision: 'CONFIRM', reason: '', extensionMonths: '' });
  const [cpFor, setCpFor] = useState<any | null>(null);
  const [cpForm, setCpForm] = useState({ rating: '4', comments: '', recommendation: 'ON_TRACK' });

  const isHRorDir = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));

  const { data: records, isLoading } = useQuery({
    queryKey: ['probation-records', tab],
    queryFn: () => api.get(`/probation/records${tab !== 'ALL' ? `?status=${tab}` : ''}`).then((r) => r.data),
  });
  const { data: policies } = useQuery({
    queryKey: ['probation-policies'],
    queryFn: () => api.get('/probation/policies').then((r) => r.data),
  });

  const completeCP = useMutation({
    mutationFn: () =>
      api.post(`/probation/records/${cpFor.employeeId}/checkpoints/${cpFor.index}/complete`, {
        rating: Number(cpForm.rating), comments: cpForm.comments, recommendation: cpForm.recommendation,
      }),
    onSuccess: () => { feedback.show('Checkpoint completed'); setCpFor(null); queryClient.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const decide = useMutation({
    mutationFn: () =>
      api.post(`/probation/records/${decisionFor.employeeId}/decision`, {
        decision: decisionForm.decision, reason: decisionForm.reason,
        extensionMonths: decisionForm.decision === 'EXTEND' ? Number(decisionForm.extensionMonths) : undefined,
      }),
    onSuccess: (r) => {
      feedback.show(r.data?.status === 'CONFIRMED' ? '🎉 Probation confirmed — employee notified' : 'Decision recorded');
      setDecisionFor(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading label="Loading probation records…" />;

  const stats = {
    onProbation: (records || []).filter((r: any) => r.status === 'ON_PROBATION').length,
    extended: (records || []).filter((r: any) => r.status === 'EXTENDED').length,
    confirmed: (records || []).filter((r: any) => r.status === 'CONFIRMED').length,
    pendingCheckpoints: (records || []).reduce((a: number, r: any) =>
      a + (r.checkpointRecords || []).filter((c: any) => c.status === 'PENDING' && c.dueDate <= new Date().toISOString().slice(0, 10)).length, 0),
  };

  const columns: GridColDef[] = [
    { field: 'employeeName', headerName: 'Employee', flex: 1 },
    { field: 'designation', headerName: 'Designation', width: 180 },
    { field: 'policyName', headerName: 'Policy', width: 160 },
    { field: 'startDate', headerName: 'Started', width: 110, renderCell: (p) => fmtDate(p.value) },
    { field: 'endDate', headerName: 'Probation ends', width: 120, renderCell: (p) => fmtDate(p.value) },
    { field: 'status', headerName: 'Status', width: 130, renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} /> },
    {
      field: '_', headerName: 'Actions', width: 180, sortable: false,
      renderCell: (p: any) => (
        <Stack direction="row" spacing={0.5}>
          <Button size="small" onClick={() => setDetailFor(p.row)}>Details</Button>
          {p.row.status !== 'CONFIRMED' && isHRorDir && (
            <Button size="small" variant="contained" onClick={() => { setDecisionFor(p.row); setDecisionForm({ decision: 'CONFIRM', reason: '', extensionMonths: '' }); }}>
              Decide
            </Button>
          )}
        </Stack>
      ),
    },
  ];

  return (
    <Page title="Probation & Confirmation" subtitle="Track probation timelines, checkpoints and confirmations">
      {feedback.node}
      <Stack spacing={3}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4,1fr)' }, gap: 2 }}>
          <StatCard label="On probation" value={stats.onProbation} color="warning" />
          <StatCard label="Extended" value={stats.extended} color="error" />
          <StatCard label="Confirmed" value={stats.confirmed} color="success" />
          <StatCard label="Overdue checkpoints" value={stats.pendingCheckpoints} color={stats.pendingCheckpoints ? 'error' : 'default'} />
        </Box>

        <Card>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
            {TABS.map((t) => <Tab key={t} value={t} label={t === 'ALL' ? 'All' : prettyStatus(t)} />)}
          </Tabs>
          <CardContent sx={{ height: 520 }}>
            <DataGrid
              rows={(records || []).map((r: any) => ({ ...r, id: r.id || r._id }))}
              columns={columns}
              disableRowSelectionOnClick
              onRowClick={(p) => setDetailFor(p.row)}
              sx={{ border: 0, cursor: 'pointer' }}
            />
          </CardContent>
        </Card>
      </Stack>

      {/* detail dialog with checkpoints */}
      <Dialog open={!!detailFor} onClose={() => setDetailFor(null)} maxWidth="md" fullWidth>
        {detailFor && (
          <>
            <DialogTitle>
              {detailFor.employeeName} — {detailFor.policyName}
            </DialogTitle>
            <DialogContent>
              <Stack spacing={2} sx={{ mt: 1 }}>
                <Stack direction="row" spacing={2}>
                  <Chip label={`Start: ${fmtDate(detailFor.startDate)}`} variant="outlined" />
                  <Chip label={`End: ${fmtDate(detailFor.endDate)}`} variant="outlined" color="primary" />
                  {detailFor.extendedToDate && <Chip label={`Extended to: ${fmtDate(detailFor.extendedToDate)}`} color="warning" />}
                  <StatusChip status={detailFor.status} />
                </Stack>
                <Typography variant="subtitle2">Checkpoints</Typography>
                <Stack spacing={1}>
                  {(detailFor.checkpointRecords || []).map((cp: any, i: number) => (
                    <Card key={i} variant="outlined" sx={{ p: 1.5, borderRadius: '10px' }}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Typography variant="body2" fontWeight={700}>{cp.name}</Typography>
                            <StatusChip status={cp.status === 'DONE' ? 'DONE' : cp.dueDate < new Date().toISOString().slice(0, 10) ? 'OVERDUE' : 'PENDING'} />
                          </Stack>
                          <Typography variant="caption" color="text.secondary">
                            Due {fmtDate(cp.dueDate)} · Reviewers: {(cp.reviewers || []).join(', ')}
                            {cp.rating ? ` · Rated ${cp.rating}/5` : ''}
                            {cp.recommendation ? ` · ${prettyStatus(cp.recommendation)}` : ''}
                          </Typography>
                          {cp.comments && <Typography variant="caption" color="text.secondary" display="block">"{cp.comments}"</Typography>}
                        </Box>
                        {cp.status !== 'DONE' && (
                          <Button size="small" variant="contained" onClick={() => { setCpFor({ ...detailFor, index: i }); setCpForm({ rating: '4', comments: '', recommendation: 'ON_TRACK' }); }}>
                            Complete
                          </Button>
                        )}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
                {detailFor.finalDecision && (
                  <Card variant="outlined" sx={{ p: 2, borderRadius: '12px', border: '1px solid', borderColor: 'success.main' }}>
                    <Typography variant="subtitle2" color="success.main">
                      Final decision: {prettyStatus(detailFor.finalDecision.decision)}
                    </Typography>
                    <Typography variant="body2">{detailFor.finalDecision.reason}</Typography>
                  </Card>
                )}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDetailFor(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* checkpoint completion */}
      <Dialog open={!!cpFor} onClose={() => setCpFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Complete checkpoint — {cpFor?.checkpointRecords?.[cpFor?.index]?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Rating (1-5)" value={cpForm.rating} onChange={(e) => setCpForm({ ...cpForm, rating: e.target.value })} fullWidth>
              {[1, 2, 3, 4, 5].map((n) => <MenuItem key={n} value={String(n)}>{n}</MenuItem>)}
            </TextField>
            <TextField select label="Recommendation" value={cpForm.recommendation} onChange={(e) => setCpForm({ ...cpForm, recommendation: e.target.value })} fullWidth>
              {['EXCEEDS', 'ON_TRACK', 'AT_RISK', 'CONCERN'].map((r) => <MenuItem key={r} value={r}>{prettyStatus(r)}</MenuItem>)}
            </TextField>
            <TextField label="Comments" multiline minRows={2} value={cpForm.comments} onChange={(e) => setCpForm({ ...cpForm, comments: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCpFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={completeCP.isPending} onClick={() => completeCP.mutate()}>
            Complete checkpoint
          </Button>
        </DialogActions>
      </Dialog>

      {/* final decision */}
      <Dialog open={!!decisionFor} onClose={() => setDecisionFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Final decision — {decisionFor?.employeeName}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="info" sx={{ borderRadius: 3 }}>
              Probation ends {fmtDate(decisionFor?.endDate)}. This decision is final and audited.
            </Alert>
            <TextField select label="Decision" value={decisionForm.decision} onChange={(e) => setDecisionForm({ ...decisionForm, decision: e.target.value })} fullWidth>
              <MenuItem value="CONFIRM">✅ Confirm Employment</MenuItem>
              <MenuItem value="EXTEND">📅 Extend Probation</MenuItem>
              <MenuItem value="ADDITIONAL_REVIEW">🔍 Request Additional Review</MenuItem>
              <MenuItem value="SEPARATION">🚪 Initiate Separation Workflow</MenuItem>
            </TextField>
            {decisionForm.decision === 'EXTEND' && (
              <TextField
                label="Extension duration (months)" type="number" value={decisionForm.extensionMonths}
                onChange={(e) => setDecisionForm({ ...decisionForm, extensionMonths: e.target.value })} fullWidth required
              />
            )}
            <TextField
              label="Reason (mandatory)" multiline minRows={2} value={decisionForm.reason}
              onChange={(e) => setDecisionForm({ ...decisionForm, reason: e.target.value })} fullWidth required
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDecisionFor(null)}>Cancel</Button>
          <Button
            variant="contained"
            color={decisionForm.decision === 'CONFIRM' ? 'success' : decisionForm.decision === 'SEPARATION' ? 'error' : 'primary'}
            disabled={decide.isPending || decisionForm.reason.trim().length < 5 || (decisionForm.decision === 'EXTEND' && !decisionForm.extensionMonths)}
            onClick={() => decide.mutate()}
          >
            Record decision
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}


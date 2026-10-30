import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent,
  DialogTitle, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const TABS = ['ALL', 'PENDING', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED'];

export default function OffboardingDashboardPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const { user } = useAuth();
  const [tab, setTab] = useState('ALL');
  const [detailFor, setDetailFor] = useState<any | null>(null);
  const [decisionFor, setDecisionFor] = useState<any | null>(null);
  const [decisionForm, setDecisionForm] = useState({ comment: '', lwd: '' });

  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN'].includes(r));
  const isDirector = user?.roles.some((r) => ['SUPER_ADMIN', 'LEADERSHIP'].includes(r));

  const { data: dash, isLoading } = useQuery({
    queryKey: ['offboarding-dash'],
    queryFn: () => api.get('/offboarding/dashboard').then((r) => r.data),
    enabled: isHR || isDirector,
  });
  const { data: resignations } = useQuery({
    queryKey: ['offboarding-resignations'],
    queryFn: () => api.get('/offboarding/resignations').then((r) => r.data),
  });
  const { data: cases } = useQuery({
    queryKey: ['offboarding-cases'],
    queryFn: () => api.get('/offboarding/cases').then((r) => r.data),
  });

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: any }) => api.post(path, body),
    onSuccess: () => { feedback.show('Done'); setDecisionFor(null); queryClient.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading label="Loading offboarding…" />;

  const filtered = (dash?.recent || []).filter((r: any) => {
    if (tab === 'ALL') return true;
    if (tab === 'PENDING') return r.type === 'RESIGNATION' && r.status === 'PENDING';
    if (tab === 'ACCEPTED') return r.type === 'RESIGNATION' && r.status === 'ACCEPTED';
    if (tab === 'IN_PROGRESS') return r.type === 'OFFBOARDING_CASE' && r.status === 'IN_PROGRESS';
    if (tab === 'COMPLETED') return r.type === 'OFFBOARDING_CASE' && r.status === 'COMPLETED';
    return true;
  });

  const columns: GridColDef[] = [
    { field: 'employeeName', headerName: 'Employee', flex: 1 },
    { field: 'type', headerName: 'Type', width: 130, renderCell: (p) => (
      <Chip label={p.value === 'RESIGNATION' ? '📋 Resignation' : '🔄 Offboarding'} size="small" variant="outlined" sx={{ borderRadius: 1.5 }} />
    )},
    { field: 'resignationDate', headerName: 'Resigned', width: 110, renderCell: (p) => p.value ? fmtDate(p.value) : '—' },
    { field: 'proposedLwd', headerName: 'Proposed LWD', width: 120, renderCell: (p) => p.value ? fmtDate(p.value) : '—' },
    { field: 'confirmedLwd', headerName: 'Confirmed LWD', width: 120, renderCell: (p) => p.value ? fmtDate(p.value) : '—' },
    { field: 'approvalStage', headerName: 'Stage', width: 140, renderCell: (p) => <StatusChip status={p.value || '—'} /> },
    { field: 'status', headerName: 'Status', width: 120, renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} /> },
    {
      field: '_', headerName: 'Actions', width: 220, sortable: false,
      renderCell: (p: any) => (
        <Stack direction="row" spacing={0.5}>
          {p.row.type === 'RESIGNATION' && p.row.status === 'PENDING' && (
            <>
              <Button size="small" variant="outlined" onClick={() => act.mutate({ path: `/offboarding/resignations/${p.row.id}/manager-ack`, body: { comment: 'Acknowledged' } })}>
                Ack
              </Button>
              {isHR && (
                <Button size="small" variant="contained" onClick={() => {
                  setDecisionFor({ ...p.row, type: 'HR_CONFIRM' });
                  setDecisionForm({ comment: '', lwd: p.row.proposedLwd || '' });
                }}>
                  HR Confirm
                </Button>
              )}
            </>
          )}
          {p.row.type === 'RESIGNATION' && p.row.approvalStage === 'DIRECTOR_PENDING' && isDirector && (
            <>
              <Button size="small" variant="contained" color="success"
                onClick={() => act.mutate({ path: `/offboarding/resignations/${p.row.id}/director-approve`, body: { approve: true } })}>
                Approve
              </Button>
              <Button size="small" color="error"
                onClick={() => act.mutate({ path: `/offboarding/resignations/${p.row.id}/director-approve`, body: { approve: false, comment: 'Not approved' } })}>
                Reject
              </Button>
            </>
          )}
          {p.row.type === 'OFFBOARDING_CASE' && (
            <Button size="small" onClick={() => setDetailFor(p.row)}>Checklist</Button>
          )}
        </Stack>
      ),
    },
  ];

  return (
    <Page title="Offboarding" subtitle="Resignation approvals, notice period tracking, clearance and settlement">
      {feedback.node}
      <Stack spacing={3}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(6,1fr)' }, gap: 2 }}>
          <StatCard label="Pending approvals" value={dash?.pendingApprovals ?? '—'} color="warning" />
          <StatCard label="Serving notice" value={dash?.servingNotice ?? '—'} />
          <StatCard label="Upcoming LWD ≤14d" value={dash?.upcomingLwd ?? '—'} color="primary" />
          <StatCard label="Pending clearance" value={dash?.pendingClearance ?? '—'} color="warning" />
          <StatCard label="Settlement pending" value={dash?.settlementPending ?? '—'} color="error" />
          <StatCard label="Completed" value={dash?.completed ?? '—'} color="success" />
        </Box>

        <Card>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
            {TABS.map((t) => <Tab key={t} value={t} label={t === 'ALL' ? 'All' : prettyStatus(t)} />)}
          </Tabs>
          <CardContent sx={{ height: 520 }}>
            <DataGrid
              rows={filtered.map((r: any, i: number) => ({ ...r, id: r.id || `row-${i}` }))}
              columns={columns}
              disableRowSelectionOnClick
              sx={{ border: 0 }}
            />
          </CardContent>
        </Card>
      </Stack>

      {/* HR confirm dialog */}
      <Dialog open={!!decisionFor && decisionFor.type === 'HR_CONFIRM'} onClose={() => setDecisionFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>HR Confirm — {decisionFor?.employeeName}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="info" sx={{ borderRadius: 3 }}>
              Confirming the LWD initiates the offboarding workflow. Director approval follows.
            </Alert>
            <TextField label="Confirmed last working day" type="date" value={decisionForm.lwd}
              onChange={(e) => setDecisionForm({ ...decisionForm, lwd: e.target.value })}
              InputLabelProps={{ shrink: true }} fullWidth />
            <TextField label="Comment" multiline minRows={2} value={decisionForm.comment}
              onChange={(e) => setDecisionForm({ ...decisionForm, comment: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDecisionFor(null)}>Cancel</Button>
          <Button variant="contained"
            disabled={!decisionForm.lwd || act.isPending}
            onClick={() => act.mutate({
              path: `/offboarding/resignations/${decisionFor.id}/hr-confirm`,
              body: { confirmedLastWorkingDay: decisionForm.lwd, noticePeriodDays: 60 },
            })}>
            Confirm LWD
          </Button>
        </DialogActions>
      </Dialog>

      {/* offboarding checklist detail */}
      <Dialog open={!!detailFor} onClose={() => setDetailFor(null)} maxWidth="md" fullWidth>
        {detailFor && (
          <>
            <DialogTitle>{detailFor.employeeName} — {detailFor.caseNumber}</DialogTitle>
            <DialogContent>
              <Stack spacing={1} sx={{ mt: 1, maxHeight: 480, overflowY: 'auto' }}>
                {(cases || []).filter((c: any) => c.id === detailFor.id).flatMap((c: any) =>
                  (c.tasks || []).map((t: any) => (
                    <Card key={t.code} variant="outlined" sx={{ p: 1.5, borderRadius: '10px' }}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
                        <Chip label={t.ownerRole} size="small" variant="outlined" sx={{ borderRadius: 1.5, minWidth: 70 }} />
                        <Typography variant="body2" sx={{ flex: 1 }}>{t.title}</Typography>
                        <StatusChip status={t.status} />
                        {t.status !== 'DONE' && (
                          <Button size="small" onClick={() => act.mutate({ path: `/offboarding/cases/${detailFor.id}/tasks/${t.code}/complete`, body: {} })}>
                            Complete
                          </Button>
                        )}
                      </Stack>
                    </Card>
                  ))
                )}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDetailFor(null)}>Close</Button>
              {detailFor.status === 'IN_PROGRESS' && isHR && (
                <>
                  <Button variant="outlined" onClick={() => act.mutate({ path: `/offboarding/cases/${detailFor.id}/settle`, body: { leaveEncashmentDays: 0, pendingReimbursements: 0, recoveries: 0, notes: 'F&F' } })}>
                    Record Settlement
                  </Button>
                  <Button variant="contained" color="error" onClick={() => act.mutate({ path: `/offboarding/cases/${detailFor.id}/deactivate`, body: {} })}>
                    Deactivate & Issue Letters
                  </Button>
                </>
              )}
            </DialogActions>
          </>
        )}
      </Dialog>
    </Page>
  );
}

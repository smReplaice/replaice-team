import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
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
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const REQ_TABS = ['ALL', 'DRAFT', 'SUBMITTED', 'APPROVED', 'OPEN', 'FILLED', 'CLOSED'];

export default function RecruitmentPage() {
  const nav = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [tab, setTab] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    jobTitle: '', departmentId: '', positions: '1', employmentType: 'FULL_TIME',
    workMode: 'ON_SITE', expectedJoiningDate: '', priority: 'MEDIUM',
    hiringReason: 'EXPANSION', businessJustification: '',
    requiredSkills: '', minExperienceYears: '', maxExperienceYears: '',
    salaryMin: '', salaryMax: '',
  });

  const { data: dash } = useQuery({
    queryKey: ['rec-dash'],
    queryFn: () => api.get('/recruitment/dashboard').then((r) => r.data),
  });
  const { data: reqs, isLoading } = useQuery({
    queryKey: ['rec-reqs', tab],
    queryFn: () => api.get(`/recruitment/requisitions${tab !== 'ALL' ? `?status=${tab}` : ''}`).then((r) => r.data),
  });
  const { data: departments } = useQuery({
    queryKey: ['departments'],
    queryFn: () => api.get('/departments').then((r) => r.data),
  });

  const create = useMutation({
    mutationFn: () =>
      api.post('/recruitment/requisitions', {
        ...form,
        positions: Number(form.positions),
        requiredSkills: form.requiredSkills.split(',').map((s) => s.trim()).filter(Boolean),
        minExperienceYears: form.minExperienceYears ? Number(form.minExperienceYears) : undefined,
        maxExperienceYears: form.maxExperienceYears ? Number(form.maxExperienceYears) : undefined,
        salaryRange: { min: form.salaryMin ? Number(form.salaryMin) : undefined, max: form.salaryMax ? Number(form.salaryMax) : undefined },
      }),
    onSuccess: () => {
      feedback.show('Hiring request created as draft');
      setCreateOpen(false);
      setForm({ ...form, jobTitle: '', businessJustification: '', requiredSkills: '' });
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const transition = useMutation({
    mutationFn: ({ id, action, comment }: { id: string; action: string; comment?: string }) =>
      api.post(`/recruitment/requisitions/${id}/transition`, { action, comment }),
    onSuccess: (r) => {
      feedback.show(`Requisition ${r.data?.status?.toLowerCase() || 'updated'}`);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const columns: GridColDef[] = [
    { field: 'requisitionNumber', headerName: 'Req #', width: 130 },
    { field: 'jobTitle', headerName: 'Role', flex: 1 },
    { field: 'hiringManagerName', headerName: 'Hiring manager', width: 160 },
    { field: 'positions', headerName: 'Pos', width: 70, type: 'number' },
    { field: 'priority', headerName: 'Priority', width: 100, renderCell: (p) => <StatusChip status={p.value} /> },
    { field: 'createdAt', headerName: 'Created', width: 120, renderCell: (p) => fmtDate(p.value) },
    {
      field: 'status',
      headerName: 'Status',
      width: 140,
      renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} />,
    },
    {
      field: '_',
      headerName: 'Actions',
      width: 260,
      sortable: false,
      renderCell: (p: any) => (
        <Stack direction="row" spacing={0.5}>
          <Button size="small" onClick={() => nav(`/recruitment/requisitions/${p.row.id || p.row._id}`)}>
            Open
          </Button>
          {p.row.status === 'DRAFT' && (
            <Button size="small" variant="contained" onClick={() => transition.mutate({ id: p.row.id || p.row._id, action: 'SUBMIT' })}>
              Submit
            </Button>
          )}
          {['SUBMITTED', 'PENDING_APPROVAL'].includes(p.row.status) && (
            <>
              <Button size="small" variant="contained" color="success" onClick={() => transition.mutate({ id: p.row.id || p.row._id, action: 'APPROVE', comment: 'Approved' })}>
                Approve
              </Button>
              <Button size="small" color="error" onClick={() => transition.mutate({ id: p.row.id || p.row._id, action: 'REJECT', comment: 'Not now' })}>
                Reject
              </Button>
            </>
          )}
          {p.row.status === 'APPROVED' && (
            <Button size="small" onClick={() => transition.mutate({ id: p.row.id || p.row._id, action: 'OPEN' })}>
              Open
            </Button>
          )}
        </Stack>
      ),
    },
  ];

  if (isLoading) return <Loading label="Loading recruitment…" />;

  return (
    <Page
      title="Talent Acquisition"
      subtitle="Resource requirement → approval → sourcing → selection → onboarding"
      actions={
        <Button variant="contained" onClick={() => setCreateOpen(true)}>
          + Request New Resource
        </Button>
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5, 1fr)' }, gap: 2 }}>
          <StatCard label="Open requisitions" value={dash?.openRequisitions ?? '—'} />
          <StatCard label="Candidates" value={dash?.totalCandidates ?? '—'} />
          <StatCard label="Interviews this week" value={dash?.interviewsThisWeek ?? '—'} />
          <StatCard label="Offers pending" value={dash?.offersPending ?? '—'} />
          <StatCard
            label="In screening"
            value={dash?.pipelineByStage?.find((s: any) => s._id === 'SCREENING')?.count ?? 0}
          />
        </Box>

        <Card>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
            {REQ_TABS.map((t) => (
              <Tab key={t} value={t} label={t === 'ALL' ? 'All' : prettyStatus(t)} />
            ))}
          </Tabs>
          <CardContent sx={{ height: 520 }}>
            <DataGrid
              rows={(reqs || []).map((r: any) => ({ ...r, id: r.id || r._id }))}
              columns={columns}
              disableRowSelectionOnClick
              onRowClick={(p) => nav(`/recruitment/requisitions/${p.id}`)}
              sx={{ border: 0, cursor: 'pointer' }}
            />
          </CardContent>
        </Card>
      </Stack>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Request new resource</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Job title" value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} fullWidth required />
              <TextField select label="Department" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} fullWidth required>
                {(departments || []).map((d: any) => (
                  <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
                ))}
              </TextField>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Positions" type="number" value={form.positions} onChange={(e) => setForm({ ...form, positions: e.target.value })} />
              <TextField select label="Employment type" value={form.employmentType} onChange={(e) => setForm({ ...form, employmentType: e.target.value })}>
                {['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'].map((t) => (
                  <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>
                ))}
              </TextField>
              <TextField select label="Work mode" value={form.workMode} onChange={(e) => setForm({ ...form, workMode: e.target.value })}>
                {['ON_SITE', 'HYBRID', 'REMOTE'].map((t) => (
                  <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>
                ))}
              </TextField>
              <TextField select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((t) => (
                  <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>
                ))}
              </TextField>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Expected joining" type="date" value={form.expectedJoiningDate} onChange={(e) => setForm({ ...form, expectedJoiningDate: e.target.value })} InputLabelProps={{ shrink: true }} />
              <TextField select label="Reason" value={form.hiringReason} onChange={(e) => setForm({ ...form, hiringReason: e.target.value })}>
                {['REPLACEMENT', 'EXPANSION', 'PROJECT', 'OTHER'].map((t) => (
                  <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>
                ))}
              </TextField>
              <TextField label="Min experience (yrs)" type="number" value={form.minExperienceYears} onChange={(e) => setForm({ ...form, minExperienceYears: e.target.value })} />
              <TextField label="Max experience (yrs)" type="number" value={form.maxExperienceYears} onChange={(e) => setForm({ ...form, maxExperienceYears: e.target.value })} />
            </Stack>
            <TextField label="Required skills (comma-separated)" value={form.requiredSkills} onChange={(e) => setForm({ ...form, requiredSkills: e.target.value })} fullWidth />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Salary min (₹/yr)" type="number" value={form.salaryMin} onChange={(e) => setForm({ ...form, salaryMin: e.target.value })} fullWidth />
              <TextField label="Salary max (₹/yr)" type="number" value={form.salaryMax} onChange={(e) => setForm({ ...form, salaryMax: e.target.value })} fullWidth />
            </Stack>
            <TextField label="Business justification" multiline minRows={2} value={form.businessJustification} onChange={(e) => setForm({ ...form, businessJustification: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={create.isPending || !form.jobTitle || !form.departmentId}
            onClick={() => create.mutate()}
          >
            Create draft
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

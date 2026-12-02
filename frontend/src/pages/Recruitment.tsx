import React, { useState } from 'react';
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
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import Stepper from '@mui/material/Stepper';
import Step from '@mui/material/Step';
import StepLabel from '@mui/material/StepLabel';
import { Autocomplete, Checkbox, FormControlLabel, LinearProgress, StepContent } from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import UploadFileIcon from '@mui/icons-material/UploadFile';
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
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({
    jobTitle: '', departmentId: '', project: '', positions: '1', employmentType: 'FULL_TIME',
    workMode: 'ON_SITE', expectedJoiningDate: '', priority: 'MEDIUM',
    hiringReason: 'EXPANSION', businessJustification: '',
    requiredSkills: '', minExperienceYears: '', maxExperienceYears: '',
    salaryMin: '', salaryMax: '',
    jobDescriptionText: '',
  });
  const [plan, setPlan] = useState<any[]>([{ roundNumber: 1, roundName: 'Technical Interview', interviewerEmployeeId: '', criteria: '', mandatory: true }]);
  const { data: employees } = useQuery({ queryKey: ['interviewers'], queryFn: () => api.get('/employees').then((r) => r.data) });
  const jdRef = React.useRef<HTMLInputElement>(null);

  const generateJd = useMutation({
    mutationFn: () =>
      api.post('/recruitment/requisitions/generate-jd', {
        jobTitle: form.jobTitle,
        department: (departments || []).find((d: any) => d.id === form.departmentId || String(d._id) === form.departmentId)?.name,
        requiredSkills: form.requiredSkills.split(',').map((x) => x.trim()).filter(Boolean),
        minExperienceYears: form.minExperienceYears ? Number(form.minExperienceYears) : undefined,
      }).then((r) => r.data),
    onSuccess: (d) => { setForm({ ...form, jobDescriptionText: d.jd }); feedback.show(d.source === 'AI' ? 'JD generated with AI ✨' : 'Template JD generated'); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const uploadJd = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return api.post('/recruitment/requisitions/extract-jd', fd).then((r) => r.data);
    },
    onSuccess: (d) => { setForm({ ...form, jobDescriptionText: d.text }); feedback.show(`Loaded ${d.fileName}`); },
    onError: (e) => feedback.show(apiError(e), true),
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
        project: form.project || undefined,
        jobDescriptionText: form.jobDescriptionText || undefined,
        interviewPlan: plan.filter((p) => p.roundName?.trim()).map((p, i) => ({
          roundNumber: i + 1, roundName: p.roundName, interviewerEmployeeId: p.interviewerEmployeeId || undefined,
          criteria: (p.criteria || '').split(',').map((x: string) => x.trim()).filter(Boolean),
          mandatory: p.mandatory !== false,
        })),
      }),
    onSuccess: (r: any) => {
      feedback.show(r.data?.autoApproved ? 'Requirement auto-approved (HR) — ready to open and source 🎉' : 'Hiring request created as draft');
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
          <Stepper activeStep={step} alternativeLabel sx={{ mt: 1, mb: 2 }}>
            {['Requirement', 'Job description', 'Interview plan', 'Review'].map((l) => <Step key={l}><StepLabel>{l}</StepLabel></Step>)}
          </Stepper>

          {step === 0 && (
            <Stack spacing={2}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="Job title" value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} fullWidth required />
                <TextField select label="Department" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} fullWidth required>
                  {(departments || []).map((d: any) => (
                    <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
                  ))}
                </TextField>
                <TextField label="Product / project" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} fullWidth />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="Positions" type="number" value={form.positions} onChange={(e) => setForm({ ...form, positions: e.target.value })} />
                <TextField select label="Employment type" value={form.employmentType} onChange={(e) => setForm({ ...form, employmentType: e.target.value })}>
                  {['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'].map((t) => <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>)}
                </TextField>
                <TextField select label="Work mode" value={form.workMode} onChange={(e) => setForm({ ...form, workMode: e.target.value })}>
                  {['ON_SITE', 'HYBRID', 'REMOTE'].map((t) => <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>)}
                </TextField>
                <TextField select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                  {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((t) => <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>)}
                </TextField>
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="Expected joining" type="date" value={form.expectedJoiningDate} onChange={(e) => setForm({ ...form, expectedJoiningDate: e.target.value })} InputLabelProps={{ shrink: true }} />
                <TextField select label="Reason" value={form.hiringReason} onChange={(e) => setForm({ ...form, hiringReason: e.target.value })}>
                  {['REPLACEMENT', 'EXPANSION', 'PROJECT', 'OTHER'].map((t) => <MenuItem key={t} value={t}>{prettyStatus(t)}</MenuItem>)}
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
          )}

          {step === 1 && (
            <Stack spacing={2}>
              <Stack direction="row" spacing={1}>
                <Button variant="outlined" startIcon={<AutoAwesomeIcon />} disabled={!form.jobTitle || generateJd.isPending} onClick={() => generateJd.mutate()}>
                  {generateJd.isPending ? 'Generating…' : 'Generate JD with AI'}
                </Button>
                <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => jdRef.current?.click()}>Upload JD (PDF/DOCX/TXT)</Button>
                <input ref={jdRef} type="file" hidden accept=".pdf,.doc,.docx,.txt"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadJd.mutate(f); }} />
              </Stack>
              {(generateJd.isPending || uploadJd.isPending) && <LinearProgress sx={{ borderRadius: 1 }} />}
              <TextField
                label="Job description"
                multiline minRows={14} fullWidth value={form.jobDescriptionText}
                onChange={(e) => setForm({ ...form, jobDescriptionText: e.target.value })}
                placeholder={`${'Job title'}\n\nAbout the role\nDescribe the role and its objectives…\n\nKey responsibilities\nDefine day-to-day responsibilities…\n\nRequired qualifications and skills\nDefine mandatory and desirable skills…\n\nExpected deliverables\nDefine measurable outcomes…`}
              />
              <Typography variant="caption" color="text.secondary">
                This JD is used automatically for candidate screening, interview evaluation and AI resume matching once approved.
              </Typography>
            </Stack>
          )}

          {step === 2 && (
            <Stack spacing={1.5}>
              {plan.map((r, i) => (
                <Paper key={i} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                    <TextField label={`Round ${i + 1} name`} value={r.roundName} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, roundName: e.target.value } : x)))} fullWidth />
                    <TextField select label="Interviewer" value={r.interviewerEmployeeId} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, interviewerEmployeeId: e.target.value } : x)))} fullWidth>
                      <MenuItem value="">Assign later</MenuItem>
                      {(employees || []).filter((e: any) => e.status !== 'EXITED').map((e: any) => (
                        <MenuItem key={e.id} value={e.id}>{e.fullName} — {e.designation || ''}</MenuItem>
                      ))}
                    </TextField>
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1 }} alignItems="center">
                    <TextField label="Evaluation criteria (comma-separated)" value={r.criteria} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, criteria: e.target.value } : x)))} fullWidth />
                    <FormControlLabel control={<Checkbox checked={r.mandatory !== false} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, mandatory: e.target.checked } : x)))} />} label="Mandatory" />
                    {plan.length > 1 && <Button color="error" size="small" onClick={() => setPlan(plan.filter((_, j) => j !== i))}>Remove</Button>}
                  </Stack>
                </Paper>
              ))}
              <Button onClick={() => setPlan([...plan, { roundNumber: plan.length + 1, roundName: '', interviewerEmployeeId: '', criteria: '', mandatory: true }])}>+ Add round</Button>
            </Stack>
          )}

          {step === 3 && (
            <Stack spacing={1.5}>
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                <Typography variant="subtitle2" fontWeight={800}>{form.jobTitle || '—'} · {form.positions} position(s) · {prettyStatus(form.priority)} priority</Typography>
                <Typography variant="body2" color="text.secondary">
                  Department: {(departments || []).find((d: any) => d.id === form.departmentId)?.name || '—'} · Experience {form.minExperienceYears || '—'}–{form.maxExperienceYears || '—'} yrs ·
                  Budget {form.salaryMin ? `₹${(+form.salaryMin / 100000).toFixed(0)}L` : '—'}–{form.salaryMax ? `₹${(+form.salaryMax / 100000).toFixed(0)}L` : '—'} · Joining {form.expectedJoiningDate || '—'}
                </Typography>
                <Typography variant="body2" color="text.secondary">Interview plan: {plan.filter((p) => p.roundName?.trim()).length} round(s)</Typography>
                <Typography variant="body2" color="text.secondary">JD: {form.jobDescriptionText ? `${form.jobDescriptionText.length} chars ✓` : 'not provided'}</Typography>
                {form.businessJustification && <Typography variant="body2" color="text.secondary">Justification: {form.businessJustification}</Typography>}
              </Paper>
              <Typography variant="caption" color="text.secondary">
                Submitting as HR auto-approves this request. Manager requests auto-approve after 24h without a decision.
              </Typography>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button disabled={step === 0} onClick={() => setStep(step - 1)}>Back</Button>
          {step < 3 ? (
            <Button variant="contained" disabled={step === 0 && (!form.jobTitle || !form.departmentId)} onClick={() => setStep(step + 1)}>Next</Button>
          ) : (
            <Button variant="contained" disabled={create.isPending || !form.jobTitle} onClick={() => create.mutate()}>Submit for approval</Button>
          )}
        </DialogActions>
      </Dialog>
    </Page>
  );
}

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  IconButton,
  Box,
  Button,
  Card,
  CardContent,
  MenuItem,
  Stack,
  Tooltip,
  TextField,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import EditIcon from '@mui/icons-material/Edit';
import HistoryIcon from '@mui/icons-material/History';
import PublishedWithChangesIcon from '@mui/icons-material/PublishedWithChanges';
import ManageAccountsIcon from '@mui/icons-material/ManageAccounts';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, Loading, prettyStatus, useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';
import { EmployeeLeaveDrawer } from '../components/leave';
import { EmployeeDocumentsDrawer } from '../components/employeeDocuments';
import FolderSharedIcon from '@mui/icons-material/FolderShared';
import BeachAccessIcon from '@mui/icons-material/BeachAccess';

export default function DirectoryPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE'); // ACTIVE | NOTICE_PERIOD | EXITED | ALL

  const statusFilterFn = (e: any) => {
    if (!isHR || statusFilter === 'ALL') return true;
    if (statusFilter === 'ACTIVE') return e.status === 'PROBATION' || e.status === 'CONFIRMED';
    return e.status === statusFilter;
  };

  const { data: employees, isLoading } = useQuery({
    queryKey: ['directory'],
    queryFn: () => api.get('/employees').then((r) => r.data),
  });
  const { data: departments } = useQuery({
    queryKey: ['departments'],
    queryFn: () => api.get('/departments').then((r) => r.data),
  });

  // Pending protected-field change requests (HR approves/rejects)
  const changeRequests = useMemo(() => {
    const out: any[] = [];
    (employees || []).forEach((e: any) =>
      (e.profileChangeRequests || [])
        .filter((r: any) => r.status === 'PENDING')
        .forEach((r: any) => out.push({ ...r, reqId: r._id, employeeId: e.id, employeeName: e.fullName })),
    );
    return out;
  }, [employees]);

  // ---- employee master management (HR/directors) ----
  const [editFor, setEditFor] = useState<any | null>(null);
  const [editForm, setEditForm] = useState<any>({});
  const [statusFor, setStatusFor] = useState<any | null>(null);
  const [statusForm, setStatusForm] = useState({ status: 'CONFIRMED', reason: '', effectiveDate: new Date().toISOString().slice(0, 10) });
  const [mgrFor, setMgrFor] = useState<any | null>(null);
  const [mgrForm, setMgrForm] = useState<any>({});
  const [historyFor, setHistoryFor] = useState<any | null>(null);
  const [leaveFor, setLeaveFor] = useState<any | null>(null);
  const [docsFor, setDocsFor] = useState<any | null>(null);

  const openEdit = async (row: any) => {
    const full = await api.get(`/employees/${row.id}`).then((r) => r.data);
    setEditForm({
      fullName: full.fullName || '',
      preferredName: full.preferredName || '',
      personalEmail: full.personalEmail || '',
      mobile: full.mobile || '',
      officialEmail: full.officialEmail || '',
      designation: full.designation || '',
      departmentId: full.departmentId || '',
      employmentType: full.employmentType || 'FULL_TIME',
      joiningDate: full.joiningDate ? String(full.joiningDate).slice(0, 10) : '',
      probationMonths: full.probationMonths ?? 6,
      locationId: full.locationId || '',
    });
    setEditFor({ ...row, status: full.status });
  };

  const saveEdit = useMutation({
    mutationFn: () => api.post(`/employees/${editFor.id}/hr-update`, { patch: editForm }),
    onSuccess: () => {
      feedback.show('Employee record updated (audited)');
      setEditFor(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const changeStatus = useMutation({
    mutationFn: () => api.post(`/employees/${statusFor.id}/status-transition`, statusForm),
    onSuccess: (r) => {
      feedback.show(r.data?.success ? `Status → ${statusForm.status}` : apiError({ response: { data: r.data } }));
      setStatusFor(null);
      setStatusForm({ status: 'CONFIRMED', reason: '', effectiveDate: new Date().toISOString().slice(0, 10) });
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const changeManager = useMutation({
    mutationFn: () => api.post(`/employees/${mgrFor.id}/manager`, { managerId: mgrForm.managerId }),
    onSuccess: () => {
      feedback.show('Reporting manager updated (circular-hierarchy checked)');
      setMgrFor(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const { data: history, isLoading: historyLoading } = useQuery({
    queryKey: ['emp-audit', historyFor?.id],
    queryFn: () => api.get(`/audit?entityId=${historyFor.id}&limit=50`).then((r) => r.data),
    enabled: !!historyFor,
  });

  const inviteAll = useMutation({
    mutationFn: () => api.post('/employees/invite-all').then((r) => r.data),
    onSuccess: (d) => {
      feedback.show(`Sent ${d.invited}/${d.total} invitations via email`);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const invite = useMutation({
    mutationFn: (employeeId: string) => api.post(`/employees/${employeeId}/invite`).then((r) => r.data),
    onSuccess: (d) => {
      navigator.clipboard?.writeText(d.activationLink).catch(() => undefined);
      feedback.show(`Invitation sent to ${d.emailedTo} — activation link copied`);
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const decideChange = useMutation({
    mutationFn: ({ employeeId, reqId, approve }: { employeeId: string; reqId: string; approve: boolean }) =>
      api.post(`/employees/profile-changes/${employeeId}/${reqId}/decision`, { approve }),
    onSuccess: () => {
      feedback.show('Change request decided');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (!isHR) {
    return (
      <Page title="Employee Directory" subtitle="HR access only">
        <Alert severity="info" sx={{ borderRadius: 3 }}>
          The employee directory is available to HR administrators only. Ask HR if you need colleague details.
        </Alert>
      </Page>
    );
  }
  if (isLoading) return <Loading label="Loading directory…" />;

  const filtered = (employees || []).filter(statusFilterFn).filter(
    (e: any) =>
      (!q || e.fullName.toLowerCase().includes(q.toLowerCase()) || e.employeeCode.toLowerCase().includes(q.toLowerCase())) &&
      (!dept || e.departmentId === dept),
  );

  const columns: GridColDef[] = [
    {
      field: 'fullName',
      headerName: 'Name',
      flex: 1,
      renderCell: (p) => (
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ height: '100%', py: 0.5 }}>
          <Avatar sx={{ width: 34, height: 34, fontSize: 14, bgcolor: 'secondary.main', flexShrink: 0 }}>
            {String(p.value).slice(0, 1)}
          </Avatar>
          <Box sx={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <Typography variant="body2" fontWeight={600} noWrap sx={{ lineHeight: 1.3 }}>
              {p.value}
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap component="div" sx={{ lineHeight: 1.3 }}>
              <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>
                {p.row.employeeCode} · {p.row.officialEmail}
              </Box>
            </Typography>
          </Box>
        </Stack>
      ),
    },
    {
      field: 'designation',
      headerName: 'Designation',
      width: 220,
      renderCell: (p) => (
        <Typography variant="body2" noWrap sx={{ lineHeight: '52px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {p.value || '—'}
        </Typography>
      ),
    },
    {
      field: 'departmentId',
      headerName: 'Department',
      width: 150,
      renderCell: (p) => departments?.find((d: any) => d.id === p.value)?.name || '—',
    },
    { field: 'joiningDate', headerName: 'Joined', width: 120, renderCell: (p) => fmtDate(p.value) },
    ...(isHR
      ? [{
          field: 'exitedAt', headerName: 'Exited', width: 120,
          renderCell: (p: any) => p.value ? fmtDate(p.value) : '—',
        }]
      : []),
    {
      field: 'status',
      headerName: 'Status',
      width: 140,
      renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} />,
    },
    ...(isHR
      ? [
          {
            field: 'invite',
            headerName: 'Portal',
            width: 120,
            sortable: false,
            renderCell: (p: any) => (
              <Button
                size="small"
                variant={p.row.status === 'EXITED' ? 'text' : 'outlined'}
                disabled={p.row.status === 'EXITED' || invite.isPending}
                onClick={() => invite.mutate(p.row.id)}
              >
                Send invite
              </Button>
            ),
          },
          {
            field: 'actions',
            headerName: 'Manage',
            width: 210,
            sortable: false,
            renderCell: (p: any) => (
              <Stack direction="row" spacing={0.25}>
                <Tooltip title="Edit employee"><IconButton size="small" onClick={() => openEdit(p.row)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                <Tooltip title="Change employment status"><IconButton size="small" onClick={() => { setStatusFor(p.row); setStatusForm({ ...statusForm, status: p.row.status === 'PROBATION' ? 'CONFIRMED' : 'NOTICE_PERIOD' }); }}><PublishedWithChangesIcon fontSize="small" /></IconButton></Tooltip>
                <Tooltip title="Change reporting manager"><IconButton size="small" onClick={() => { setMgrFor(p.row); setMgrForm({ managerId: '' }); }}><ManageAccountsIcon fontSize="small" /></IconButton></Tooltip>
                <Tooltip title="Audit history"><IconButton size="small" onClick={() => setHistoryFor(p.row)}><HistoryIcon fontSize="small" /></IconButton></Tooltip>
                {(user?.roles || []).some((r: string) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r)) && (
                  <Tooltip title="Leave management"><IconButton size="small" onClick={() => setLeaveFor(p.row)}><BeachAccessIcon fontSize="small" /></IconButton></Tooltip>
                )}
                {(user?.roles || []).some((r: string) => ['HR_ADMIN', 'SUPER_ADMIN'].includes(r)) && (
                  <Tooltip title="Share documents"><IconButton size="small" onClick={() => setDocsFor(p.row)}><FolderSharedIcon fontSize="small" /></IconButton></Tooltip>
                )}
              </Stack>
            ),
          },
        ]
      : []),
  ];

  return (
    <Page title="Employee Directory" subtitle={`${filtered.length} colleagues`}>
      {feedback.node}
      <Stack spacing={3}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField
            label="Search name or code"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            sx={{ maxWidth: 320 }}
            fullWidth
          />
          {isHR && (
            <TextField
              select
              label="Employment status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              sx={{ maxWidth: 200 }}
              fullWidth
            >
              <MenuItem value="ACTIVE">Active</MenuItem>
              <MenuItem value="NOTICE_PERIOD">Serving Notice</MenuItem>
              <MenuItem value="EXITED">Former Employees</MenuItem>
              <MenuItem value="ALL">All Employees</MenuItem>
            </TextField>
          )}
          <TextField
            select
            label="Department"
            value={dept}
            onChange={(e) => setDept(e.target.value)}
            sx={{ maxWidth: 220 }}
            fullWidth
          >
            <MenuItem value="">All</MenuItem>
            {(departments || []).map((d: any) => (
              <MenuItem key={d.id} value={d.id}>
                {d.name}
              </MenuItem>
            ))}
          </TextField>
        </Stack>

        {isHR && changeRequests.length > 0 && (
          <Card>
            <CardContent>
              <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
                Profile change requests ({changeRequests.length})
              </Typography>
              <Stack spacing={2}>
                {changeRequests.map((r: any) => (
                  <Stack key={r.reqId} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1.5 }}>
                    <Box>
                      <Typography variant="subtitle2">{r.employeeName}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {Object.entries(r.fields || {}).map(([k, v]) => `${prettyStatus(k)}: ${String(v)}`).join(' · ')}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Reason: {r.reason} · {fmtDate(r.requestedAt)}
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={1}>
                      <Button
                        size="small"
                        variant="contained"
                        color="success"
                        onClick={() => decideChange.mutate({ employeeId: r.employeeId, reqId: r.reqId, approve: true })}
                      >
                        Approve
                      </Button>
                      <Button
                        size="small"
                        color="error"
                        onClick={() => decideChange.mutate({ employeeId: r.employeeId, reqId: r.reqId, approve: false })}
                      >
                        Reject
                      </Button>
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            </CardContent>
          </Card>
        )}

        <Card sx={{ height: 600 }}>
          <DataGrid
            rows={filtered}
            columns={columns}
            disableRowSelectionOnClick
            rowHeight={68}
            sx={{
              border: 0,
              '& .MuiDataGrid-cell': { display: 'flex', alignItems: 'center', py: 0 },
              '& .MuiDataGrid-columnHeaders': { borderBottom: '1px solid', borderColor: 'divider' },
            }}
          />
        </Card>
      </Stack>

      {/* ---- edit employee (HR/director) ---- */}
      <Dialog open={!!editFor} onClose={() => setEditFor(null)} maxWidth="md" fullWidth>
        <DialogTitle>Edit employee — {editFor?.fullName}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Full name" value={editForm.fullName || ''} onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} fullWidth />
              <TextField label="Preferred name" value={editForm.preferredName || ''} onChange={(e) => setEditForm({ ...editForm, preferredName: e.target.value })} fullWidth />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Official email" value={editForm.officialEmail || ''} onChange={(e) => setEditForm({ ...editForm, officialEmail: e.target.value })} fullWidth />
              <TextField label="Personal email" value={editForm.personalEmail || ''} onChange={(e) => setEditForm({ ...editForm, personalEmail: e.target.value })} fullWidth />
              <TextField label="Mobile" value={editForm.mobile || ''} onChange={(e) => setEditForm({ ...editForm, mobile: e.target.value })} fullWidth />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Designation" value={editForm.designation || ''} onChange={(e) => setEditForm({ ...editForm, designation: e.target.value })} fullWidth />
              <TextField select label="Department" value={editForm.departmentId || ''} onChange={(e) => setEditForm({ ...editForm, departmentId: e.target.value })} fullWidth>
                {(departments || []).map((d: any) => (
                  <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
                ))}
              </TextField>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select label="Employment type" value={editForm.employmentType || 'FULL_TIME'} onChange={(e) => setEditForm({ ...editForm, employmentType: e.target.value })} fullWidth>
                {['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'].map((t) => (
                  <MenuItem key={t} value={t}>{t.replace('_', ' ')}</MenuItem>
                ))}
              </TextField>
              <TextField label="Joining date" type="date" value={editForm.joiningDate || ''} onChange={(e) => setEditForm({ ...editForm, joiningDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
              <TextField label="Probation (months)" type="number" value={editForm.probationMonths ?? 6} onChange={(e) => setEditForm({ ...editForm, probationMonths: Number(e.target.value) })} fullWidth />
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={saveEdit.isPending} onClick={() => saveEdit.mutate()}>
            Save changes
          </Button>
        </DialogActions>
      </Dialog>

      {/* ---- status transition (validated workflow) ---- */}
      <Dialog open={!!statusFor} onClose={() => setStatusFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Employment status — {statusFor?.fullName}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="info" sx={{ borderRadius: 3 }}>
              Current status: <strong>{statusFor?.status}</strong>. Separation must go through the offboarding workflow — direct EXIT is blocked.
            </Alert>
            <TextField select label="New status" value={statusForm.status} onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })} fullWidth>
              {(statusFor?.status === 'PROBATION' ? ['CONFIRMED', 'NOTICE_PERIOD'] : statusFor?.status === 'CONFIRMED' ? ['NOTICE_PERIOD'] : statusFor?.status === 'NOTICE_PERIOD' ? ['EXITED', 'CONFIRMED'] : []).map((st: string) => (
                <MenuItem key={st} value={st}>{st.replace('_', ' ')}</MenuItem>
              ))}
            </TextField>
            <TextField label="Effective date" type="date" value={statusForm.effectiveDate} onChange={(e) => setStatusForm({ ...statusForm, effectiveDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
            <TextField label="Reason (mandatory)" multiline minRows={2} value={statusForm.reason} onChange={(e) => setStatusForm({ ...statusForm, reason: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStatusFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={changeStatus.isPending || statusForm.reason.trim().length < 5} onClick={() => changeStatus.mutate()}>
            Confirm change
          </Button>
        </DialogActions>
      </Dialog>

      {/* ---- change reporting manager ---- */}
      <Dialog open={!!mgrFor} onClose={() => setMgrFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Reporting manager — {mgrFor?.fullName}</DialogTitle>
        <DialogContent>
          <TextField select label="New primary manager" value={mgrForm.managerId || ''} onChange={(e) => setMgrForm({ managerId: e.target.value })} fullWidth sx={{ mt: 1 }}>
            {(employees || []).filter((e: any) => e.id !== mgrFor?.id && e.status !== 'EXITED').map((e: any) => (
              <MenuItem key={e.id} value={e.id}>{e.fullName} — {e.designation}</MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMgrFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={!mgrForm.managerId || changeManager.isPending} onClick={() => changeManager.mutate()}>
            Update manager
          </Button>
        </DialogActions>
      </Dialog>

      {/* ---- audit history ---- */}
      <Drawer open={!!historyFor} onClose={() => setHistoryFor(null)} anchor="right" sx={{ '& .MuiDrawer-paper': { width: { xs: '100%', sm: 420 } } }}>
        <Box sx={{ p: 3 }}>
          <Typography variant="h6" gutterBottom>Audit history</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{historyFor?.fullName}</Typography>
          {historyLoading && <Typography variant="body2">Loading…</Typography>}
          <Stack spacing={1.5}>
            {(history || []).map((h: any) => (
              <Card key={h._id || h.id} variant="outlined" sx={{ p: 1.5 }}>
                <Typography variant="body2" fontWeight={700}>{h.action}</Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                  {new Date(h.createdAt).toLocaleString('en-IN')}
                </Typography>
                {h.after?.reason && (
                  <Typography variant="caption" display="block">Reason: {h.after.reason}</Typography>
                )}
                {h.before && h.after && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    {JSON.stringify(h.before)} → {JSON.stringify(h.after).slice(0, 120)}
                  </Typography>
                )}
              </Card>
            ))}
            {!historyLoading && (history || []).length === 0 && (
              <Typography variant="body2" color="text.secondary">No audit events yet.</Typography>
            )}
          </Stack>
        </Box>
      </Drawer>
          {leaveFor && <EmployeeLeaveDrawer employeeId={leaveFor.id} employeeName={leaveFor.fullName} onClose={() => setLeaveFor(null)} />}
      {docsFor && <EmployeeDocumentsDrawer employeeId={docsFor.id} employeeName={docsFor.fullName} onClose={() => setDocsFor(null)} />}
    </Page>
  );
}

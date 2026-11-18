import { useState, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Stack,
  Typography,
  TextField,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import BeachAccessIcon from '@mui/icons-material/BeachAccess';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback } from '../components/ui';

export default function LeavePage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    leaveTypeId: '',
    startDate: '',
    endDate: '',
    halfDay: false,
    reason: '',
    backupContactId: '',
  });

  const { data: balances } = useQuery({
    queryKey: ['leave-balance'],
    queryFn: () => api.get('/leave/balance').then((r) => r.data),
  });
  const { data: types } = useQuery({
    queryKey: ['leave-types'],
    queryFn: () => api.get('/leave/types').then((r) => r.data),
  });
  const { data: eligibility } = useQuery({
    queryKey: ['leave-eligibility'],
    queryFn: () => api.get('/leave/eligibility').then((r) => r.data),
  });
  const [sandwichPreview, setSandwichPreview] = useState<any>(null);

  // Fetch sandwich analysis when dates change
  const checkSandwich = async (typeCode: string, startDate: string, endDate: string) => {
    if (!typeCode || !startDate || !endDate) return setSandwichPreview(null);
    try {
      const r = await api.post('/leave/sandwich/analyze', { leaveTypeCode: typeCode, startDate, endDate });
      setSandwichPreview(r.data);
    } catch {
      setSandwichPreview(null);
    }
  };

  // Trigger sandwich check when form dates/type change
  useEffect(() => {
    const typeCode = types?.find((t: any) => t.id === form.leaveTypeId)?.code;
    if (typeCode) checkSandwich(typeCode, form.startDate, form.endDate);
    else setSandwichPreview(null);
  }, [form.leaveTypeId, form.startDate, form.endDate]);

  const { data: requests, isLoading } = useQuery({
    queryKey: ['leave-requests'],
    queryFn: () => api.get('/leave/requests?scope=mine').then((r) => r.data),
  });

  const create = useMutation({
    mutationFn: () =>
      api.post('/leave/requests', {
        ...form,
        halfDay: form.halfDay === true,
        backupContactId: form.backupContactId || undefined,
      }),
    onSuccess: () => {
      feedback.show('Leave request submitted');
      setOpen(false);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/leave/requests/${id}/cancel`),
    onSuccess: () => {
      feedback.show('Request cancelled');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const columns: GridColDef[] = [
    { field: 'leaveTypeName', headerName: 'Type', width: 130 },
    { field: 'startDate', headerName: 'From', width: 120, renderCell: (p) => fmtDate(p.value) },
    { field: 'endDate', headerName: 'To', width: 120, renderCell: (p) => fmtDate(p.value) },
    { field: 'days', headerName: 'Days', width: 80, type: 'number' },
    { field: 'reason', headerName: 'Reason', flex: 1, renderCell: (p) => (
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.value}</span>
    )},
    {
      field: 'status',
      headerName: 'Status',
      width: 150,
      renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} />,
    },
    {
      field: '_',
      headerName: '',
      width: 100,
      sortable: false,
      renderCell: (p: any) =>
        ['PENDING_MANAGER', 'PENDING_HR', 'APPROVED'].includes(p.row.status) ? (
          <Button size="small" color="error" onClick={() => cancel.mutate(p.row.id)}>
            Cancel
          </Button>
        ) : null,
    },
  ];

  return (
    <Page
      title="Leave"
      subtitle="Accrual: 1.5 privilege days per completed month · approvals go to your manager"
      actions={
        <Button variant="contained" startIcon={<BeachAccessIcon />} onClick={() => setOpen(true)}>
          Request Leave
        </Button>
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
          {(balances || []).map((b: any) => (
            <Card key={b.code} sx={{ minWidth: 240, flex: 1 }}>
              <Stack sx={{ p: 2.5 }} spacing={1}>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="subtitle2">{b.name}</Typography>
                  <StatusChip status={b.available > 0 ? 'AVAILABLE' : 'EXHAUSTED'} />
                </Stack>
                <Typography variant="h4">{b.available}d</Typography>
                <LinearProgress
                  variant="determinate"
                  value={Math.min(100, (b.available / (b.annualQuota || 1)) * 100)}
                  sx={{ height: 8, borderRadius: 5 }}
                />
                <Typography variant="caption" color="text.secondary">
                  {b.accrued}d accrued · {b.used}d used · {b.pending}d pending
                </Typography>
              </Stack>
            </Card>
          ))}
        </Stack>
        <Card sx={{ height: 480 }}>
          <DataGrid
            rows={requests || []}
            columns={columns}
            loading={isLoading}
            disableRowSelectionOnClick
            sx={{ border: 0 }}
          />
        </Card>
      </Stack>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Request leave</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label="Leave type"
              value={form.leaveTypeId}
              onChange={(e) => setForm({ ...form, leaveTypeId: e.target.value })}
              fullWidth
            >
              {(types || []).map((t: any) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.name} — available{' '}
                  {balances?.find((b: any) => b.leaveTypeId === t.id)?.available ?? 0}d
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField
                label="From"
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
              <TextField
                label="To"
                type="date"
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
            </Stack>
            <TextField
              select
              label="Duration"
              value={form.halfDay ? 'half' : 'full'}
              onChange={(e) => setForm({ ...form, halfDay: e.target.value === 'half' })}
              fullWidth
            >
              <MenuItem value="full">Full day</MenuItem>
              <MenuItem value="half">Half day</MenuItem>
            </TextField>
            {eligibility && form.leaveTypeId && types?.find((t: any) => t.id === form.leaveTypeId)?.code === 'PL' && (
              <Alert severity={eligibility.canApplyEl ? 'info' : 'warning'} sx={{ borderRadius: 3, fontSize: 13 }}>
                <strong>EL Eligibility ({eligibility.tier.replace('_', ' ').toLowerCase()})</strong> —
                Max {eligibility.maxElDaysPerApplication}d per application, {eligibility.minNoticeDays}d notice.
                {!eligibility.canApplyEl && ' EL unavailable during probation — HR override available for emergencies.'}
              </Alert>
            )}
            {sandwichPreview && sandwichPreview.applicable && (
              <Alert severity="warning" sx={{ borderRadius: 3, fontSize: 13 }}>
                <strong>Sandwich leave detected</strong> —
                Requested working days + {sandwichPreview.sandwichDates.length} intervening day(s) = {' '}
                <strong>{sandwichPreview.sandwichDates.length + 1} total deduction days</strong>.
                <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                  Sandwich dates: {sandwichPreview.sandwichDates.join(', ')}
                </Typography>
              </Alert>
            )}
            <TextField
              label="Reason"
              multiline
              minRows={2}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={create.isPending || !form.leaveTypeId || !form.startDate || form.reason.length < 5}
            onClick={() => create.mutate()}
          >
            Submit
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

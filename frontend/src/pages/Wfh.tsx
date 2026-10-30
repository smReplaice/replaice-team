import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import HomeWorkIcon from '@mui/icons-material/HomeWork';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback } from '../components/ui';

export default function WfhPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ startDate: '', endDate: '', reason: '' });

  const { data: summary } = useQuery({
    queryKey: ['wfh-summary'],
    queryFn: () => api.get('/wfh/summary').then((r) => r.data),
  });
  const { data: requests, isLoading } = useQuery({
    queryKey: ['wfh-requests'],
    queryFn: () => api.get('/wfh/requests?scope=mine').then((r) => r.data),
  });

  const create = useMutation({
    mutationFn: () => api.post('/wfh/requests', form),
    onSuccess: () => {
      feedback.show('WFH request submitted');
      setOpen(false);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/wfh/requests/${id}/cancel`),
    onSuccess: () => {
      feedback.show('Request cancelled');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const columns: GridColDef[] = [
    { field: 'startDate', headerName: 'From', width: 130, renderCell: (p) => fmtDate(p.value) },
    { field: 'endDate', headerName: 'To', width: 130, renderCell: (p) => fmtDate(p.value) },
    { field: 'days', headerName: 'Days', width: 90, type: 'number' },
    { field: 'reason', headerName: 'Reason', flex: 1 },
    {
      field: 'status',
      headerName: 'Status',
      width: 140,
      renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} />,
    },
    {
      field: '_',
      headerName: '',
      width: 100,
      sortable: false,
      renderCell: (p: any) =>
        ['PENDING', 'APPROVED'].includes(p.row.status) ? (
          <Button size="small" color="error" onClick={() => cancel.mutate(p.row.id)}>
            Cancel
          </Button>
        ) : null,
    },
  ];

  return (
    <Page
      title="Work From Home"
      subtitle={`${summary?.maxConsecutiveWorkingDays ?? 3} consecutive working days max · manager approval required`}
      actions={
        <Button variant="contained" startIcon={<HomeWorkIcon />} onClick={() => setOpen(true)}>
          Request WFH
        </Button>
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
          <StatCard label="Annual entitlement" value={`${summary?.annualEntitlement ?? '—'}d`} />
          <StatCard label="Used" value={`${summary?.used ?? 0}d`} color="success" />
          <StatCard label="Pending" value={`${summary?.pending ?? 0}d`} color="warning" />
          <StatCard label="Remaining" value={`${summary?.remaining ?? 0}d`} color="primary" />
        </Stack>
        <Card sx={{ height: 460 }}>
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
        <DialogTitle>Request work from home</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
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
            disabled={create.isPending || !form.startDate || form.reason.length < 5}
            onClick={() => create.mutate()}
          >
            Submit
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, money, fmtDate, useFeedback } from '../components/ui';

export default function FinancePage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [payFor, setPayFor] = useState<any | null>(null);
  const [payForm, setPayForm] = useState({ paymentDate: new Date().toISOString().slice(0, 10), paymentReference: '' });

  const { data: approved } = useQuery({
    queryKey: ['finance-approved'],
    queryFn: () => api.get('/reimbursements/claims?scope=approved').then((r) => r.data),
  });
  const { data: all } = useQuery({
    queryKey: ['finance-all'],
    queryFn: () => api.get('/reimbursements/claims?scope=all').then((r) => r.data),
  });
  const { data: stats } = useQuery({
    queryKey: ['reimb-stats'],
    queryFn: () => api.get('/reimbursements/stats').then((r) => r.data),
  });

  const act = useMutation({
    mutationFn: ({ id, body }: { id: string; body: any }) => api.post(`/reimbursements/claims/${id}/finance`, body),
    onSuccess: () => {
      feedback.show('Payment updated');
      setPayFor(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const columns: GridColDef[] = [
    { field: 'claimNumber', headerName: 'Claim #', width: 130 },
    { field: 'employeeName', headerName: 'Employee', width: 160 },
    { field: 'title', headerName: 'Title', flex: 1 },
    {
      field: 'approvedAmount',
      headerName: 'Approved',
      width: 120,
      renderCell: (p) => money(p.value ?? p.row.claimedAmount),
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 170,
      renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} />,
    },
    {
      field: '_',
      headerName: '',
      width: 220,
      sortable: false,
      renderCell: (p: any) => (
        <Stack direction="row" spacing={0.5}>
          {p.row.status === 'APPROVED' && (
            <Button size="small" onClick={() => act.mutate({ id: p.row.id, body: { action: 'schedule' } })}>
              Schedule
            </Button>
          )}
          {p.row.status === 'PAYMENT_SCHEDULED' && (
            <Button size="small" variant="contained" onClick={() => setPayFor(p.row)}>
              Mark paid
            </Button>
          )}
        </Stack>
      ),
    },
  ];

  const unpaid = (approved || []).length;

  return (
    <Page title="Finance — Reimbursements" subtitle="HR-approved claims → schedule → pay with reference">
      {feedback.node}
      <Stack spacing={3}>
        {stats?.scope === 'company' && (
          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
            <StatCard label="Approved unpaid" value={unpaid} color="warning" />
            <StatCard label="Pending HR review" value={stats.byStatus.find((s: any) => s._id === 'PENDING_HR')?.count ?? 0} color="warning" />
            <StatCard
              label="Total paid"
              value={money(stats.byStatus.find((s: any) => s._id === 'PAID')?.amount ?? 0)}
              color="success"
            />
            <StatCard label="Total claims" value={stats.byStatus.reduce((a: number, s: any) => a + s.count, 0)} />
          </Stack>
        )}
        <Card sx={{ height: 520 }}>
          <DataGrid
            rows={all || []}
            columns={columns}
            disableRowSelectionOnClick
            sx={{ border: 0 }}
          />
        </Card>
      </Stack>

      <Dialog open={!!payFor} onClose={() => setPayFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Record payment — {payFor?.claimNumber}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Amount: {money(payFor?.approvedAmount ?? payFor?.claimedAmount)} to {payFor?.employeeName}
            </Typography>
            <TextField
              label="Payment date"
              type="date"
              value={payForm.paymentDate}
              onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            <TextField
              label="Payment reference (UTR / transfer id)"
              value={payForm.paymentReference}
              onChange={(e) => setPayForm({ ...payForm, paymentReference: e.target.value })}
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPayFor(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={!payForm.paymentDate || !payForm.paymentReference}
            onClick={() => payFor && act.mutate({ id: payFor.id, body: { action: 'paid', ...payForm } })}
          >
            Mark paid
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  LinearProgress,
  MenuItem,
  Stack,
  Step,
  Stepper,
  StepLabel,
  TextField,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, money, fmtDate, prettyStatus, useFeedback } from '../components/ui';

const STEPS = ['Expense details', 'Invoice upload', 'Review & submit'];

export default function ReimbursementsPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [wizardOpen, setWizardOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<{ storageKey: string; fileName: string; mimeType: string; fileSize?: number }[]>([]);
  const [form, setForm] = useState({
    categoryId: '',
    title: '',
    reason: '',
    expenseDate: '',
    claimedAmount: '',
    vendorName: '',
    invoiceNumber: '',
    paymentMethod: 'PERSONAL_CARD',
    notes: '',
  });

  const { data: categories } = useQuery({
    queryKey: ['reimb-categories'],
    queryFn: () => api.get('/reimbursements/categories').then((r) => r.data),
  });
  const { data: stats } = useQuery({
    queryKey: ['reimb-stats'],
    queryFn: () => api.get('/reimbursements/stats').then((r) => r.data),
  });
  const { data: claims, isLoading } = useQuery({
    queryKey: ['reimb-claims'],
    queryFn: () => api.get('/reimbursements/claims?scope=mine').then((r) => r.data),
  });
  const { data: detail } = useQuery({
    queryKey: ['reimb-claim', detailId],
    queryFn: () => api.get(`/reimbursements/claims/${detailId}`).then((r) => r.data),
    enabled: !!detailId,
  });

  const uploadFile = async (file: File) => {
    const presign = await api.post('/uploads/presign', {
      fileName: file.name,
      contentType: file.type,
      purpose: 'invoices',
    });
    if (presign.data.url) {
      await fetch(presign.data.url, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': file.type },
      });
    }
    setAttachments((a) => [
      ...a,
      { storageKey: presign.data.key, fileName: file.name, mimeType: file.type, fileSize: file.size },
    ]);
  };

  const submit = useMutation({
    mutationFn: (asDraft: boolean) =>
      api.post('/reimbursements/claims', {
        ...form,
        claimedAmount: Number(form.claimedAmount),
        attachments,
        submit: !asDraft,
      }),
    onSuccess: (_r, asDraft) => {
      feedback.show(asDraft ? 'Draft saved' : 'Claim submitted — sent to your manager');
      resetWizard();
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const cancelClaim = useMutation({
    mutationFn: (id: string) => api.post(`/reimbursements/claims/${id}/cancel`),
    onSuccess: () => {
      feedback.show('Claim cancelled');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const resetWizard = () => {
    setWizardOpen(false);
    setStep(0);
    setAttachments([]);
    setForm({ categoryId: '', title: '', reason: '', expenseDate: '', claimedAmount: '', vendorName: '', invoiceNumber: '', paymentMethod: 'PERSONAL_CARD', notes: '' });
  };

  const activeCat = categories?.find((c: any) => c.id === form.categoryId || String(c._id) === form.categoryId);
  const canSubmitStep0 = form.categoryId && form.title.length > 2 && form.expenseDate && Number(form.claimedAmount) > 0;

  const columns: GridColDef[] = [
    { field: 'claimNumber', headerName: 'Claim #', width: 130 },
    { field: 'title', headerName: 'Title', flex: 1 },
    { field: 'categoryName', headerName: 'Category', width: 140 },
    { field: 'expenseDate', headerName: 'Date', width: 120, renderCell: (p) => fmtDate(p.value) },
    {
      field: 'claimedAmount',
      headerName: 'Claimed',
      width: 120,
      renderCell: (p) => money(p.value),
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
      width: 90,
      sortable: false,
      renderCell: (p: any) => (
        <Button size="small" onClick={() => setDetailId(p.row.id)}>
          View
        </Button>
      ),
    },
  ];

  return (
    <Page
      title="Reimbursements"
      subtitle="Employee → Manager → HR → Finance payment"
      actions={
        <Button variant="contained" startIcon={<AttachFileIcon />} onClick={() => setWizardOpen(true)}>
          New Reimbursement
        </Button>
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        {stats?.scope === 'self' && (
          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
            <StatCard label="Submitted" value={stats.totalSubmitted} />
            <StatCard label="Pending approval" value={stats.pending} color="warning" />
            <StatCard label="Approved" value={money(stats.approvedAmount)} color="success" />
            <StatCard label="Paid" value={money(stats.paidAmount)} color="success" />
            <StatCard label="Rejected" value={stats.rejected} color="error" />
          </Stack>
        )}
        <Card sx={{ height: 460 }}>
          <DataGrid
            rows={claims || []}
            columns={columns}
            loading={isLoading}
            onRowClick={(p) => setDetailId(String(p.id))}
            disableRowSelectionOnClick
            sx={{ border: 0, cursor: 'pointer' }}
          />
        </Card>
      </Stack>

      {/* ---------- 3-step wizard (spec §10.2) ---------- */}
      <Dialog open={wizardOpen} onClose={resetWizard} maxWidth="md" fullWidth>
        <DialogTitle>New reimbursement</DialogTitle>
        <DialogContent>
          <Stepper activeStep={step} sx={{ my: 2 }}>
            {STEPS.map((s) => (
              <Step key={s}>
                <StepLabel>{s}</StepLabel>
              </Step>
            ))}
          </Stepper>
          {step === 0 && (
            <Stack spacing={2}>
              <TextField
                select
                label="Expense category"
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                helperText={
                  activeCat
                    ? `Limit: ${activeCat.perClaimLimit ? money(activeCat.perClaimLimit) : 'no cap'} per claim${
                        activeCat.monthlyLimit ? ` · ${money(activeCat.monthlyLimit)}/month` : ''
                      }${activeCat.requiresInvoice ? ' · invoice required' : ''}`
                    : ''
                }
                fullWidth
              >
                {(categories || []).map((c: any) => (
                  <MenuItem key={c.id || c._id} value={c.id || c._id}>
                    {c.name}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="Expense title"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                fullWidth
              />
              <Stack direction="row" spacing={2}>
                <TextField
                  label="Expense date"
                  type="date"
                  value={form.expenseDate}
                  onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
                  InputLabelProps={{ shrink: true }}
                  fullWidth
                />
                <TextField
                  label="Amount (₹)"
                  type="number"
                  value={form.claimedAmount}
                  onChange={(e) => setForm({ ...form, claimedAmount: e.target.value })}
                  fullWidth
                />
              </Stack>
              <Stack direction="row" spacing={2}>
                <TextField
                  label="Vendor"
                  value={form.vendorName}
                  onChange={(e) => setForm({ ...form, vendorName: e.target.value })}
                  fullWidth
                />
                <TextField
                  label="Invoice number"
                  value={form.invoiceNumber}
                  onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })}
                  fullWidth
                />
              </Stack>
              <TextField
                select
                label="Payment method"
                value={form.paymentMethod}
                onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
                fullWidth
              >
                {['PERSONAL_CARD', 'PERSONAL_UPI', 'CASH', 'COMPANY_CARD'].map((m) => (
                  <MenuItem key={m} value={m}>
                    {m.replace('_', ' ')}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="Reason / business justification"
                multiline
                minRows={2}
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                fullWidth
              />
            </Stack>
          )}
          {step === 1 && (
            <Stack spacing={2}>
              <Button
                variant="outlined"
                component="label"
                sx={{ py: 3, borderStyle: 'dashed' }}
              >
                Upload invoice / receipt (PDF, JPG, PNG)
                <input
                  type="file"
                  hidden
                  accept=".pdf,.jpg,.jpeg,.png"
                  multiple
                  onChange={async (e) => {
                    for (const f of e.target.files || []) {
                      try {
                        await uploadFile(f);
                      } catch (err) {
                        feedback.show(apiError(err), true);
                      }
                    }
                  }}
                />
              </Button>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {attachments.map((a) => (
                  <Chip key={a.storageKey} label={a.fileName} color="primary" variant="outlined" />
                ))}
              </Stack>
              {activeCat?.requiresInvoice && attachments.length === 0 && (
                <Alert severity="warning">
                  "{activeCat.name}" requires at least one invoice/receipt attachment before submission.
                </Alert>
              )}
            </Stack>
          )}
          {step === 2 && (
            <Stack spacing={2}>
              <Card variant="outlined">
                <Stack sx={{ p: 2 }} spacing={1}>
                  {[
                    ['Category', activeCat?.name],
                    ['Title', form.title],
                    ['Date', form.expenseDate],
                    ['Amount', money(Number(form.claimedAmount))],
                    ['Vendor / Invoice', `${form.vendorName || '—'} / ${form.invoiceNumber || '—'}`],
                    ['Attachments', attachments.map((a) => a.fileName).join(', ') || '—'],
                  ].map(([k, v]) => (
                    <Stack key={k as string} direction="row" justifyContent="space-between">
                      <Typography variant="body2" color="text.secondary">
                        {k}
                      </Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {String(v)}
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              </Card>
              <Alert severity="info">
                Workflow: Line Manager → HR Review → Finance Payment. Your manager confirms business
                justification; HR verifies policy &amp; documents; Finance records payment.
              </Alert>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={resetWizard}>Cancel</Button>
          {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
          {step < 2 && (
            <Button variant="contained" disabled={!canSubmitStep0} onClick={() => setStep(step + 1)}>
              Next
            </Button>
          )}
          {step === 2 && (
            <>
              <Button disabled={submit.isPending} onClick={() => submit.mutate(true)}>
                Save draft
              </Button>
              <Button
                variant="contained"
                disabled={submit.isPending || (activeCat?.requiresInvoice && attachments.length === 0)}
                onClick={() => submit.mutate(false)}
              >
                Submit claim
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>

      {/* ---------- detail drawer ---------- */}
      <Drawer open={!!detailId} onClose={() => setDetailId(null)} anchor="right" sx={{ '& .MuiDrawer-paper': { width: { xs: '100%', sm: 440 }, p: 0 } }}>
        <Box sx={{ p: 3 }}>
          {detail ? (
            <Stack spacing={2}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="h6">{detail.claimNumber}</Typography>
                <StatusChip status={detail.status} size="medium" />
              </Stack>
              <Typography variant="body1" fontWeight={600}>
                {detail.title}
              </Typography>
              <Stack spacing={1}>
                {[
                  ['Employee', detail.employeeName],
                  ['Category', detail.categoryName],
                  ['Expense date', fmtDate(detail.expenseDate)],
                  ['Claimed', money(detail.claimedAmount, detail.currency)],
                  ['Approved', detail.approvedAmount ? money(detail.approvedAmount, detail.currency) : '—'],
                  ['Vendor', detail.vendorName || '—'],
                  ['Invoice', detail.invoiceNumber || '—'],
                  ...(detail.payment ? [['Payment ref', detail.payment.paymentReference || '—'], ['Paid on', detail.payment.paymentDate ? fmtDate(detail.payment.paymentDate) : '—']] : []),
                ].map(([k, v]) => (
                  <Stack key={k as string} direction="row" justifyContent="space-between">
                    <Typography variant="body2" color="text.secondary">
                      {k}
                    </Typography>
                    <Typography variant="body2" fontWeight={600}>
                      {String(v)}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
              {detail.reason && (
                <Alert severity="info" sx={{ borderRadius: 3 }}>
                  {detail.reason}
                </Alert>
              )}
              <Typography variant="subtitle2">Approval history</Typography>
              <Stack spacing={1.5}>
                {(detail.approvals || []).map((a: any, i: number) => (
                  <Box key={i} sx={{ borderLeft: 3, borderColor: 'primary.main', pl: 1.5 }}>
                    <Typography variant="body2" fontWeight={700}>
                      {prettyStatus(a.stage)} — {prettyStatus(a.action)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {fmtDate(a.at)} {a.comment ? `· ${a.comment}` : ''}
                    </Typography>
                  </Box>
                ))}
                {(detail.approvals || []).length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    No actions yet.
                  </Typography>
                )}
              </Stack>
              {['DRAFT', 'CLARIFICATION'].includes(detail.status) && (
                <Button color="error" onClick={() => cancelClaim.mutate(detail.id)}>
                  Cancel claim
                </Button>
              )}
            </Stack>
          ) : (
            <LinearProgress />
          )}
        </Box>
      </Drawer>
    </Page>
  );
}

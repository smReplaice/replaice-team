import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogTitle,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, money, useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';

export default function ApprovalsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN'].includes(r));
  const [tab, setTab] = useState(0);
  const [commentFor, setCommentFor] = useState<{ kind: string; id: string; action: string } | null>(null);
  const [comment, setComment] = useState('');
  const [hrReimbFor, setHrReimbFor] = useState<any | null>(null);
  const [hrForm, setHrForm] = useState({ approvedAmount: '', comment: '' });

  const { data: leave } = useQuery({
    queryKey: ['approvals-leave'],
    queryFn: () => api.get('/leave/requests?scope=team&status=PENDING_MANAGER').then((r) => r.data),
  });
  const { data: wfh } = useQuery({
    queryKey: ['approvals-wfh'],
    queryFn: () => api.get('/wfh/requests?scope=team').then((r) => r.data.filter((x: any) => x.status === 'PENDING')),
  });
  const { data: reimb } = useQuery({
    queryKey: ['approvals-reimb'],
    queryFn: () => api.get('/reimbursements/claims?scope=pending-manager').then((r) => r.data),
  });
  const { data: regs } = useQuery({
    queryKey: ['approvals-regs'],
    queryFn: () => api.get('/attendance/regularizations?status=PENDING').then((r) => r.data),
  });
  const { data: hrLeave } = useQuery({
    queryKey: ['hr-leave-pending'],
    queryFn: () => api.get('/leave/requests?scope=all&status=PENDING_HR').then((r) => r.data),
    enabled: !!isHR,
  });
  const { data: hrReimb } = useQuery({
    queryKey: ['hr-reimb-pending'],
    queryFn: () => api.get('/reimbursements/claims?scope=pending-hr').then((r) => r.data),
    enabled: !!isHR,
  });

  // Duplicate-invoice checks for every claim awaiting HR review (spec §10.6.6)
  const { data: dupChecks } = useQuery({
    queryKey: ['hr-reimb-dups', hrReimb?.map((c: any) => c.id).join(',')],
    queryFn: async () => {
      const rows = hrReimb || [];
      const results = await Promise.all(
        rows
          .filter((c: any) => c.vendorName && c.invoiceNumber)
          .map((c: any) =>
            api
              .get('/reimbursements/invoices/check', {
                params: { vendorName: c.vendorName, invoiceNumber: c.invoiceNumber, excludeClaimId: c.id },
              })
              .then((r) => ({ id: c.id, ...r.data }))
              .catch(() => ({ id: c.id, duplicate: false, existingClaim: null })),
          ),
      );
      return results;
    },
    enabled: !!isHR && !!hrReimb?.length,
  });

  const invalidate = () => queryClient.invalidateQueries();

  const act = useMutation({
    mutationFn: async ({ kind, id, action, comment }: { kind: string; id: string; action: string; comment?: string }) => {
      if (kind === 'leave') return api.post(`/leave/requests/${id}/decision`, { approve: action === 'approve', comment });
      if (kind === 'wfh') return api.post(`/wfh/requests/${id}/decision`, { approve: action === 'approve', comment });
      if (kind === 'reimb')
        return api.post(`/reimbursements/claims/${id}/manager-decision`, {
          approve: action === 'approve',
          clarify: action === 'clarify',
          comment,
        });
      if (kind === 'reg')
        return api.post(`/attendance/regularizations/${id}/decision`, {
          decision: action === 'approve' ? 'APPROVED' : 'REJECTED',
          comment,
        });
      throw new Error('unknown');
    },
    onSuccess: () => {
      feedback.show('Done');
      setCommentFor(null);
      setComment('');
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const hrReimbDecision = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      api.post(`/reimbursements/claims/${id}/hr-decision`, {
        approve,
        approvedAmount: hrForm.approvedAmount ? Number(hrForm.approvedAmount) : undefined,
        comment: hrForm.comment || undefined,
      }),
    onSuccess: () => {
      feedback.show('HR decision recorded');
      setHrReimbFor(null);
      setHrForm({ approvedAmount: '', comment: '' });
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const ActionButtons = ({ kind, id }: { kind: string; id: string }) => (
    <Stack direction="row" spacing={1} alignItems="center">
      <Button size="small" variant="contained" color="success" onClick={() => act.mutate({ kind, id, action: 'approve' })}>
        Approve
      </Button>
      <Button size="small" variant="outlined" color="warning" onClick={() => setCommentFor({ kind, id, action: 'clarify' })}>
        Clarify
      </Button>
      <Button size="small" color="error" onClick={() => setCommentFor({ kind, id, action: 'reject' })}>
        Reject
      </Button>
    </Stack>
  );

  const counts = [
    leave?.length || 0,
    wfh?.length || 0,
    reimb?.length || 0,
    regs?.length || 0,
    (hrLeave?.length || 0) + (hrReimb?.length || 0),
  ];

  return (
    <Page title="Approval Inbox" subtitle="Requests awaiting your action">
      {feedback.node}
      <Card>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: 1, borderColor: 'divider', px: 2, pt: 1 }}>
          <Tab label={`Leave (${counts[0]})`} />
          <Tab label={`WFH (${counts[1]})`} />
          <Tab label={`Reimbursements (${counts[2]})`} />
          <Tab label={`Attendance (${counts[3]})`} />
          {isHR && <Tab label={`HR Review (${counts[4]})`} />}
        </Tabs>
        <CardContent>
          {tab === 0 &&
            (leave || []).map((r: any) => (
              <Stack key={r.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Box>
                  <Typography variant="subtitle2">
                    {r.employeeName} · {r.leaveTypeName} · {r.days}d
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {fmtDate(r.startDate)} → {fmtDate(r.endDate)} · {r.reason}
                  </Typography>
                </Box>
                <ActionButtons kind="leave" id={r.id} />
              </Stack>
            ))}
          {tab === 1 &&
            (wfh || []).map((r: any) => (
              <Stack key={r.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Box>
                  <Typography variant="subtitle2">
                    {r.employeeName} · {r.days}d WFH
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {fmtDate(r.startDate)} → {fmtDate(r.endDate)} · {r.reason}
                  </Typography>
                </Box>
                <ActionButtons kind="wfh" id={r.id} />
              </Stack>
            ))}
          {tab === 2 &&
            (reimb || []).map((r: any) => (
              <Stack key={r.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Box>
                  <Typography variant="subtitle2">
                    {r.employeeName} · {money(r.claimedAmount)} · {r.categoryName}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {r.claimNumber} · {r.title} · {fmtDate(r.expenseDate)} · invoice {r.invoiceNumber || '—'}
                  </Typography>
                </Box>
                <ActionButtons kind="reimb" id={r.id} />
              </Stack>
            ))}
          {tab === 3 &&
            (regs || []).map((r: any) => (
              <Stack key={r._id || r.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Box>
                  <Typography variant="subtitle2">
                    {fmtDate(r.date)} · {(r.type || '').replace(/_/g, ' ')}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {r.reason}
                  </Typography>
                </Box>
                <ActionButtons kind="reg" id={String(r._id || r.id)} />
              </Stack>
            ))}

          {tab === 4 && isHR && (
            <Stack spacing={3}>
              <Box>
                <Typography variant="subtitle1" sx={{ mb: 1 }}>
                  Leave requests at HR stage ({hrLeave?.length || 0})
                </Typography>
                {(hrLeave || []).map((r: any) => (
                  <Stack key={r.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                    <Box>
                      <Typography variant="subtitle2">
                        {r.employeeName} · {r.leaveTypeName} · {r.days}d
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {fmtDate(r.startDate)} → {fmtDate(r.endDate)} · manager approved
                      </Typography>
                    </Box>
                    <ActionButtons kind="leave" id={r.id} />
                  </Stack>
                ))}
                {(hrLeave || []).length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    Nothing at HR stage.
                  </Typography>
                )}
              </Box>

              <Box>
                <Typography variant="subtitle1" sx={{ mb: 1 }}>
                  Reimbursements awaiting HR review ({hrReimb?.length || 0})
                </Typography>
                {(hrReimb || []).map((r: any) => {
                  const dup = dupChecks?.find((d: any) => d.id === r.id);
                  return (
                    <Stack key={r.id} spacing={1} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                        <Box>
                          <Typography variant="subtitle2">
                            {r.employeeName} · {money(r.claimedAmount)} · {r.categoryName}
                          </Typography>
                          <Typography variant="body2" color="text.secondary">
                            {r.claimNumber} · {r.title} · {fmtDate(r.expenseDate)} · {r.vendorName || '—'} / {r.invoiceNumber || '—'}
                          </Typography>
                        </Box>
                        <Stack direction="row" spacing={1}>
                          <Button size="small" variant="contained" color="success" onClick={() => { setHrReimbFor(r); setHrForm({ approvedAmount: String(r.claimedAmount), comment: '' }); }}>
                            Review
                          </Button>
                        </Stack>
                      </Stack>
                      {dup?.duplicate && (
                        <Alert severity="warning" icon={<WarningAmberIcon fontSize="inherit" />}>
                          Duplicate invoice! Also claimed in <strong>{dup.existingClaim?.claimNumber}</strong> ({dup.existingClaim?.status}).
                        </Alert>
                      )}
                    </Stack>
                  );
                })}
                {(hrReimb || []).length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    Nothing awaiting HR review.
                  </Typography>
                )}
              </Box>
            </Stack>
          )}

          {counts[tab] === 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
              Nothing pending here. All caught up! 🎉
            </Typography>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!commentFor} onClose={() => setCommentFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {commentFor?.action === 'clarify' ? 'Request clarification' : 'Add a comment (optional) & confirm'}
        </DialogTitle>
        <DialogContent>
          <TextField
            label="Comment"
            multiline
            minRows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            fullWidth
            autoFocus
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <Stack direction="row" spacing={1} sx={{ p: 2, justifyContent: 'flex-end' }}>
          <Button onClick={() => setCommentFor(null)}>Cancel</Button>
          <Button
            variant="contained"
            color={commentFor?.action === 'clarify' ? 'warning' : commentFor?.action === 'reject' ? 'error' : 'primary'}
            disabled={commentFor?.action === 'clarify' && comment.trim().length < 5}
            onClick={() => commentFor && act.mutate({ ...commentFor, comment })}
          >
            Confirm
          </Button>
        </Stack>
      </Dialog>

      {/* HR reimbursement review: approve (optionally reduced amount) / reject / clarify */}
      <Dialog open={!!hrReimbFor} onClose={() => setHrReimbFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>HR review — {hrReimbFor?.claimNumber}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {hrReimbFor?.employeeName} claimed {money(hrReimbFor?.claimedAmount)} for "{hrReimbFor?.title}".
              Verify policy eligibility, category limits and documentation before approving for payment.
            </Typography>
            <TextField
              label="Approved amount (₹)"
              type="number"
              value={hrForm.approvedAmount}
              onChange={(e) => setHrForm({ ...hrForm, approvedAmount: e.target.value })}
              helperText="Reducing the amount requires a justification comment (min 10 chars)."
              fullWidth
            />
            <TextField
              label="Comment"
              multiline
              minRows={2}
              value={hrForm.comment}
              onChange={(e) => setHrForm({ ...hrForm, comment: e.target.value })}
              fullWidth
            />
          </Stack>
        </DialogContent>
        <Stack direction="row" spacing={1} sx={{ p: 2, justifyContent: 'flex-end' }}>
          <Button
            variant="outlined"
            color="warning"
            onClick={async () => {
              try {
                await api.post(`/reimbursements/claims/${hrReimbFor.id}/hr-decision`, {
                  approve: false,
                  clarify: true,
                  comment: hrForm.comment || 'Clarification requested by HR',
                });
                feedback.show('Clarification requested');
                setHrReimbFor(null);
                invalidate();
              } catch (e) {
                feedback.show(apiError(e), true);
              }
            }}
          >
            Request clarification
          </Button>
          <Button
            color="error"
            onClick={async () => {
              try {
                await api.post(`/reimbursements/claims/${hrReimbFor.id}/hr-decision`, {
                  approve: false,
                  comment: hrForm.comment,
                });
                feedback.show('Claim rejected');
                setHrReimbFor(null);
                invalidate();
              } catch (e) {
                feedback.show(apiError(e), true);
              }
            }}
          >
            Reject
          </Button>
          <Button
            variant="contained"
            color="success"
            disabled={
              hrReimbDecision.isPending ||
              !hrForm.approvedAmount ||
              (Number(hrForm.approvedAmount) !== hrReimbFor?.claimedAmount && hrForm.comment.trim().length < 10)
            }
            onClick={() => hrReimbFor && hrReimbDecision.mutate({ id: hrReimbFor.id, approve: true })}
          >
            Approve for payment
          </Button>
        </Stack>
      </Dialog>
    </Page>
  );
}

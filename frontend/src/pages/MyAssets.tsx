import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box,
  Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Stack, TextField, Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';

export default function MyAssetsPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [ackFor, setAckFor] = useState<any | null>(null);
  const [signature, setSignature] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['my-assets'],
    queryFn: () => api.get('/assets/my').then((r) => r.data),
  });

  const ack = useMutation({
    mutationFn: () => api.post(`/assets/${ackFor.id}/acknowledge`, { signatureName: signature }),
    onSuccess: () => {
      feedback.show('Asset receipt acknowledged');
      setAckFor(null); setSignature('');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading />;

  return (
    <Page title="My Assets" subtitle="Devices and licenses assigned to you">
      {feedback.node}
      {data?.pendingAck > 0 && (
        <Card sx={{ p: 2, mb: 2, border: '1px solid', borderColor: 'warning.main', borderRadius: '14px' }}>
          <Typography variant="body2" color="warning.main" fontWeight={700}>
            ⚠️ You have {data.pendingAck} asset{data.pendingAck > 1 ? 's' : ''} pending acknowledgment
          </Typography>
        </Card>
      )}
      <Stack spacing={2}>
        {(data?.assigned || []).map((a: any) => (
          <Card key={a.id} sx={{ p: 2.5, borderRadius: '14px' }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="subtitle1" fontWeight={700}>{a.name}</Typography>
                  <Chip label={prettyStatus(a.type)} size="small" variant="outlined" />
                  {a.pendingAck && <Chip label="Ack needed" size="small" color="warning" />}
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {a.assetTag}{a.serialNumber ? ` · S/N: ${a.serialNumber}` : ''}
                  {a.model ? ` · ${a.model}` : ''}
                  {a.assignedAt ? ` · assigned ${fmtDate(a.assignedAt)}` : ''}
                  {a.warrantyExpiry ? ` · warranty to ${fmtDate(a.warrantyExpiry)}` : ''}
                </Typography>
              </Box>
              <StatusChip status={a.status} />
              {a.pendingAck && (
                <Button size="small" variant="contained" onClick={() => { setAckFor(a); setSignature(''); }}>
                  Acknowledge receipt
                </Button>
              )}
            </Stack>
          </Card>
        ))}
        {(data?.assigned || []).length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
            No assets currently assigned to you.
          </Typography>
        )}
      </Stack>

      <Dialog open={!!ackFor} onClose={() => setAckFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Acknowledge asset receipt</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            I confirm that I have received <strong>{ackFor?.name}</strong>
            {ackFor?.serialNumber ? ` (S/N: ${ackFor.serialNumber})` : ''} in working condition.
          </Typography>
          <TextField
            label="Type your full name as digital signature"
            value={signature}
            onChange={(e) => setSignature(e.target.value)}
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAckFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={signature.trim().length < 3 || ack.isPending} onClick={() => ack.mutate()}>
            I acknowledge
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

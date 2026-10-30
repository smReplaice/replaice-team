import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Stack, Typography } from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';

export default function PoliciesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN'].includes(r));

  const { data: policies } = useQuery({
    queryKey: ['policies'],
    queryFn: () => api.get('/policies').then((r) => r.data),
  });

  const ack = useMutation({
    mutationFn: (id: string) => api.post(`/policies/${id}/acknowledge`),
    onSuccess: () => {
      feedback.show('Policy acknowledged');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const pending = (policies || []).filter((p: any) => p.requiresAcknowledgement && !p.acknowledged);

  return (
    <Page title="Company Policies" subtitle={`${pending.length} awaiting your acknowledgement`}>
      {feedback.node}
      {pending.length > 0 && (
        <Alert severity="warning" sx={{ borderRadius: 3 }}>
          Please acknowledge {pending.length} policy {pending.length === 1 ? 'document' : 'documents'}.
        </Alert>
      )}
      <Stack spacing={2}>
        {(policies || []).map((p: any) => (
          <Card key={p.id} sx={{ p: 2.5 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1.5}>
              <Stack spacing={0.5}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="subtitle1">{p.title}</Typography>
                  {p.acknowledgementCurrent ? (
                    <StatusChip status="ACKNOWLEDGED" />
                  ) : p.acknowledged ? (
                    <StatusChip status="UPDATED_VERSION" />
                  ) : p.requiresAcknowledgement ? (
                    <StatusChip status="PENDING" />
                  ) : null}
                </Stack>
                {p.summary && (
                  <Typography variant="body2" color="text.secondary">
                    {p.summary}
                  </Typography>
                )}
                <Typography variant="caption" color="text.secondary">
                  v{p.version} · effective {fmtDate(p.effectiveDate)}
                </Typography>
              </Stack>
              <Stack direction="row" spacing={1} alignItems="center">
                {p.storageKey?.startsWith('replaice-team') && (
                  <Button size="small" onClick={() => api.get(`/uploads/url/${encodeURIComponent(p.storageKey)}`).then((r) => window.open(r.data.url, '_blank')).catch(() => feedback.show('Preview unavailable (S3 not reachable)', true))}>
                    View
                  </Button>
                )}
                {(!p.acknowledgementCurrent || (p.requiresAcknowledgement && !p.acknowledged)) && p.requiresAcknowledgement && (
                  <Button size="small" variant="contained" onClick={() => ack.mutate(p.id)}>
                    Acknowledge
                  </Button>
                )}
              </Stack>
            </Stack>
          </Card>
        ))}
        {(policies || []).length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No published policies.
          </Typography>
        )}
      </Stack>
    </Page>
  );
}

import { useQuery } from '@tanstack/react-query';
import { Box, Card, Chip, Stack, Typography } from '@mui/material';
import { api } from '../api/client';
import { Page, StatusChip, Loading, prettyStatus } from '../components/ui';
import { useAuth } from '../store/auth';

export default function InterviewCalendarPage() {
  const { user } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['rec-interviews'],
    queryFn: () => api.get('/recruitment/interviews').then((r) => r.data),
  });
  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));
  return (
    <Page
      title="Interview Calendar"
      subtitle={isHR ? 'All upcoming interviews' : 'Your assigned interviews — submit feedback after each round'}
    >
      {isLoading && <Loading />}
      <Stack spacing={1.5}>
        {(data || []).map((iv: any) => (
          <Card key={iv.id} sx={{ p: 2 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={700}>
                  R{iv.roundNumber} {iv.roundName} — {iv.candidate?.fullName || '—'}
                </Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                  {new Date(iv.scheduledAt).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  {' · '}{prettyStatus(iv.mode)}{iv.meetingLinkOrLocation ? ` · ${iv.meetingLinkOrLocation}` : ''}
                </Typography>
              </Box>
              <StatusChip status={iv.status} />
              {iv.feedback?.recommendation && (
                <Chip label={prettyStatus(iv.feedback.recommendation)} size="small" color="primary" variant="outlined" />
              )}
            </Stack>
          </Card>
        ))}
        {(data || []).length === 0 && !isLoading && (
          <Typography variant="body2" color="text.secondary">No interviews scheduled.</Typography>
        )}
      </Stack>
    </Page>
  );
}

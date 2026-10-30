import { useQuery } from '@tanstack/react-query';
import { Card, Stack, Typography, Chip } from '@mui/material';
import { api } from '../api/client';
import { Page, fmtDate, Loading } from '../components/ui';

export default function CalendarPage() {
  const year = new Date().getFullYear();
  const { data: holidays, isLoading } = useQuery({
    queryKey: ['holidays', year],
    queryFn: () => api.get(`/holidays?year=${year}`).then((r) => r.data),
  });

  if (isLoading) return <Loading />;
  const now = new Date().toISOString().slice(0, 10);
  const upcoming = (holidays || []).filter((h: any) => h.date >= now);
  const past = (holidays || []).filter((h: any) => h.date < now);

  return (
    <Page title="Holiday Calendar" subtitle={`${(holidays || []).length} holidays in ${year}`}>
      <Stack spacing={3}>
        <Card sx={{ p: 3 }}>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            Upcoming
          </Typography>
          <Stack spacing={1.5}>
            {upcoming.map((h: any) => (
              <Stack key={h.date} direction="row" spacing={2} alignItems="center">
                <Chip label={fmtDate(h.date)} color="primary" variant="outlined" sx={{ minWidth: 130 }} />
                <Typography variant="body1">{h.name}</Typography>
              </Stack>
            ))}
            {upcoming.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                No upcoming holidays this year.
              </Typography>
            )}
          </Stack>
        </Card>
        <Card sx={{ p: 3 }}>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            Passed
          </Typography>
          <Stack spacing={1.5} sx={{ opacity: 0.6 }}>
            {past.map((h: any) => (
              <Stack key={h.date} direction="row" spacing={2} alignItems="center">
                <Chip label={fmtDate(h.date)} variant="outlined" sx={{ minWidth: 130 }} />
                <Typography>{h.name}</Typography>
              </Stack>
            ))}
          </Stack>
        </Card>
      </Stack>
    </Page>
  );
}

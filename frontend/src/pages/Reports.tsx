import { useQuery } from '@tanstack/react-query';
import { Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { api } from '../api/client';
import { Page, Loading, StatCard } from '../components/ui';

export default function ReportsPage() {
  const { data: headcount } = useQuery({
    queryKey: ['report-headcount'],
    queryFn: () => api.get('/reports/headcount').then((r) => r.data),
  });
  const { data: reimb } = useQuery({
    queryKey: ['report-reimb'],
    queryFn: () => api.get('/reports/reimbursements').then((r) => r.data),
  });
  const { data: lifecycle } = useQuery({
    queryKey: ['report-lifecycle'],
    queryFn: () => api.get('/reports/lifecycle').then((r) => r.data),
  });

  if (!headcount) return <Loading label="Crunching numbers…" />;

  const exportCsv = (report: string) =>
    api
      .get(`/reports/export/${report}`, { responseType: 'blob' })
      .then((r) => {
        const url = URL.createObjectURL(r.data);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${report}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      });

  return (
    <Page
      title="Reports & Analytics"
      subtitle="Organization-wide workforce and expense insights"
      actions={
        <>
          <Button onClick={() => exportCsv('employees')} variant="outlined" size="small">Employees CSV</Button>
          <Button onClick={() => exportCsv('attendance')} variant="outlined" size="small">Attendance CSV</Button>
          <Button onClick={() => exportCsv('reimbursements')} variant="outlined" size="small">Reimbursements CSV</Button>
        </>
      }
    >
      <Stack spacing={3}>
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
          <StatCard label="Active headcount" value={headcount.total} />
          <StatCard
            label="Probation"
            value={headcount.byStatus.find((s: any) => s._id === 'PROBATION')?.count ?? 0}
            color="warning"
          />
          <StatCard
            label="On notice"
            value={headcount.byStatus.find((s: any) => s._id === 'NOTICE_PERIOD')?.count ?? 0}
            color="error"
          />
          <StatCard
            label="Onboarding in flight"
            value={lifecycle?.onboardingByStatus?.filter((s: any) => !['ACTIVATED', 'WITHDRAWN', 'LOI_DECLINED'].includes(s._id)).reduce((a: number, s: any) => a + s.count, 0) ?? 0}
          />
        </Stack>

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
          <Card sx={{ flex: 1 }}>
            <CardContent>
              <Typography variant="subtitle1" gutterBottom>Headcount by department</Typography>
              <Stack spacing={1}>
                {headcount.byDept.map((d: any) => (
                  <Stack key={d.department} direction="row" justifyContent="space-between">
                    <Typography variant="body2">{d.department}</Typography>
                    <Typography variant="body2" fontWeight={700}>{d.count}</Typography>
                  </Stack>
                ))}
              </Stack>
            </CardContent>
          </Card>
          <Card sx={{ flex: 1 }}>
            <CardContent>
              <Typography variant="subtitle1" gutterBottom>Claims by status</Typography>
              <Stack spacing={1}>
                {(reimb?.byStatus || []).map((s: any) => (
                  <Stack key={s._id} direction="row" justifyContent="space-between">
                    <Typography variant="body2">{s._id.replace(/_/g, ' ').toLowerCase()}</Typography>
                    <Typography variant="body2" fontWeight={700}>
                      {s.count} · ₹{s.amount.toLocaleString('en-IN')}
                    </Typography>
                  </Stack>
                ))}
                {(reimb?.byStatus || []).length === 0 && (
                  <Typography variant="body2" color="text.secondary">No claims yet.</Typography>
                )}
              </Stack>
            </CardContent>
          </Card>
        </Stack>
      </Stack>
    </Page>
  );
}

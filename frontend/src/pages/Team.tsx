import { useQuery } from '@tanstack/react-query';
import { Avatar, Box, Card, CardContent, Stack, Typography } from '@mui/material';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import { api } from '../api/client';
import { Page, StatusChip, fmtTime, minutesToHm, Loading } from '../components/ui';

export default function TeamPage() {
  const { data: me } = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get('/auth/me').then((r) => r.data),
  });
  const { data: attendance } = useQuery({
    queryKey: ['team-attendance'],
    queryFn: () => api.get('/attendance/team').then((r) => r.data),
    enabled: !!me?.employeeId,
  });
  const { data: teamList } = useQuery({
    queryKey: ['team-list', me?.employeeId],
    queryFn: () =>
      api.get(`/employees?managerId=${me?.employeeId}`).then((r) => r.data),
    enabled: !!me?.employeeId,
  });

  if (!me) return <Loading />;

  const present = (attendance || []).filter((r: any) => r.session).length;

  const columns: GridColDef[] = [
    {
      field: 'name',
      headerName: 'Member',
      flex: 1,
      renderCell: (p) => (
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Avatar sx={{ width: 30, height: 30, fontSize: 13, bgcolor: 'secondary.main' }}>
            {String(p.value).slice(0, 1)}
          </Avatar>
          <Box>
            <Typography variant="body2" fontWeight={600}>
              {p.value}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {p.row.designation}
            </Typography>
          </Box>
        </Stack>
      ),
    },
    {
      field: 'checkIn',
      headerName: 'In',
      width: 90,
      renderCell: (p) => (p.value ? fmtTime(p.value) : '—'),
    },
    {
      field: 'checkOut',
      headerName: 'Out',
      width: 90,
      renderCell: (p) => (p.value ? fmtTime(p.value) : '—'),
    },
    {
      field: 'hours',
      headerName: 'Hours',
      width: 90,
      renderCell: (p) => minutesToHm(p.value),
    },
    { field: 'mode', headerName: 'Mode', width: 90 },
    {
      field: 'status',
      headerName: 'Status',
      width: 150,
      renderCell: (p) => <StatusChip status={p.value} />,
    },
  ];

  const rows = (attendance || []).map((r: any) => ({
    id: r.employee.id,
    name: r.employee.fullName,
    designation: r.employee.designation,
    checkIn: r.session?.checkInAt,
    checkOut: r.session?.checkOutAt,
    hours: r.session?.minutesWorked,
    mode: r.session?.workMode || '—',
    status: r.session ? r.session.status : 'ABSENT',
  }));

  return (
    <Page
      title="Team Dashboard"
      subtitle={`${(teamList || []).length} direct reports · ${present} present today`}
    >
      <Stack spacing={3}>
        <Card sx={{ height: 460 }}>
          <DataGrid rows={rows} columns={columns} loading={false} disableRowSelectionOnClick sx={{ border: 0 }} />
        </Card>
        <Card>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              Team directory
            </Typography>
            <Stack spacing={1}>
              {(teamList || []).map((t: any) => (
                <Stack key={t.id} direction="row" spacing={2} alignItems="center">
                  <Avatar sx={{ width: 28, height: 28, fontSize: 12, bgcolor: 'secondary.main' }}>
                    {t.fullName.slice(0, 1)}
                  </Avatar>
                  <Box sx={{ flex: 1 }}>
                    <Typography variant="body2" fontWeight={600}>
                      {t.fullName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t.designation} · {t.employeeCode}
                    </Typography>
                  </Box>
                  <StatusChip status={t.status} />
                </Stack>
              ))}
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Page>
  );
}

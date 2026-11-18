import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  Tooltip,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import EditCalendarIcon from '@mui/icons-material/EditCalendar';
import { api, apiError } from '../api/client';
import { Page, StatusChip, useFeedback, fmtTime, minutesToHm } from '../components/ui';

function isoDaysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

export default function AttendancePage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [range, setRange] = useState<'7' | '30' | 'today'>('7');
  const [regOpen, setRegOpen] = useState(false);
  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    type: 'TECHNICAL',
    reason: '',
    checkInAt: '',
    checkOutAt: '',
  });

  const days = range === 'today' ? 1 : Number(range);
  const { data: history, isLoading } = useQuery({
    queryKey: ['attendance-history', range],
    queryFn: () =>
      api
        .get(`/attendance/history?from=${isoDaysAgo(days)}&to=${new Date().toISOString().slice(0, 10)}`)
        .then((r) => r.data),
  });

  const { data: today } = useQuery({
    queryKey: ['attendance-today'],
    queryFn: () => api.get('/attendance/today').then((r) => r.data),
    refetchInterval: 60_000,
  });

  const clock = useMutation({
    mutationFn: async (mode: 'in' | 'out') => {
      if (mode === 'out') return api.post('/attendance/check-out');
      const body: Record<string, any> = { workMode: 'OFFICE' };
      // Try to get GPS location
      if (navigator.geolocation) {
        const loc = await new Promise<any>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => resolve({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              gpsAccuracy: pos.coords.accuracy,
            }),
            () => resolve(null),
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
          );
        });
        if (loc) Object.assign(body, loc);
      }
      return api.post('/attendance/check-in', body);
    },
    onSuccess: () => {
      feedback.show('Done');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const regularize = useMutation({
    mutationFn: () =>
      api.post('/attendance/regularize', {
        date: form.date,
        type: form.type,
        reason: form.reason,
        corrections:
          form.checkInAt || form.checkOutAt
            ? {
                ...(form.checkInAt ? { checkInAt: new Date(`${form.date}T${form.checkInAt}:00+05:30`).toISOString() } : {}),
                ...(form.checkOutAt ? { checkOutAt: new Date(`${form.date}T${form.checkOutAt}:00+05:30`).toISOString() } : {}),
              }
            : undefined,
      }),
    onSuccess: () => {
      feedback.show('Regularization request sent to your manager');
      setRegOpen(false);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const columns: GridColDef[] = useMemo(
    () => [
      { field: 'date', headerName: 'Date', width: 120 },
      {
        field: 'dayType',
        headerName: 'Day',
        width: 100,
        renderCell: (p: GridRenderCellParams) => (
          <StatusChip status={p.value === 'WORKDAY' ? null : p.value} />
        ),
      },
      {
        field: 'checkInAt',
        headerName: 'Check in',
        width: 100,
        renderCell: (p) => (p.value ? fmtTime(p.value) : '—'),
      },
      {
        field: 'checkOutAt',
        headerName: 'Check out',
        width: 100,
        renderCell: (p) => (p.value ? fmtTime(p.value) : '—'),
      },
      {
        field: 'minutesWorked',
        headerName: 'Hours',
        width: 90,
        renderCell: (p) => minutesToHm(p.value),
      },
      { field: 'workMode', headerName: 'Mode', width: 90 },
      {
        field: 'status',
        headerName: 'Status',
        width: 140,
        renderCell: (p) => <StatusChip status={p.value} />,
      },
    ],
    [],
  );

  const session = today?.session;
  const shift = today?.shift;

  return (
    <Page
      title="My Attendance"
      subtitle={`Shift starts ${shift?.shiftStart || '09:30'} · grace ${shift?.graceMinutes ?? 30} min · after ${shift?.halfDayAfterMinutes ?? 60} min late = half day`}
      actions={
        <>
          <Button
            variant="outlined"
            startIcon={<EditCalendarIcon />}
            onClick={() => setRegOpen(true)}
          >
            Regularize
          </Button>
          {!session && (
            <Button variant="contained" onClick={() => clock.mutate('in')} disabled={clock.isPending}>
              Clock In (Office)
            </Button>
          )}
          {session && !session.checkOutAt && (
            <Button variant="contained" color="warning" onClick={() => clock.mutate('out')} disabled={clock.isPending}>
              Clock Out
            </Button>
          )}
        </>
      }
    >
      {feedback.node}
      <Stack spacing={2}>
        {history?.stats && (
          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
            {Object.entries(history.stats).map(([k, v]) => (
              <Card key={k} sx={{ px: 2, py: 1.2 }}>
                <Typography variant="overline" color="text.secondary">
                  {k.replace(/([A-Z])/g, ' $1')}
                </Typography>
                <Typography variant="h6">{String(v)}</Typography>
              </Card>
            ))}
          </Stack>
        )}
        <ToggleButtonGroup
          size="small"
          value={range}
          exclusive
          onChange={(_, v) => v && setRange(v)}
        >
          <ToggleButton value="today">Today</ToggleButton>
          <ToggleButton value="7">7 days</ToggleButton>
          <ToggleButton value="30">30 days</ToggleButton>
        </ToggleButtonGroup>
        <Card sx={{ height: 520 }}>
          <DataGrid
            rows={(history?.days || []).map((d: any) => ({ id: d.date, ...d }))}
            columns={columns}
            loading={isLoading}
            disableRowSelectionOnClick
            sx={{ border: 0 }}
          />
        </Card>
      </Stack>

      <Dialog open={regOpen} onClose={() => setRegOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Request attendance regularization</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Date"
              type="date"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              InputLabelProps={{ shrink: true }}
            />
            <TextField
              select
              label="Type"
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
            >
              {[
                ['LATE_CORRECTION', 'Late arrival correction'],
                ['MISSING_CHECK_IN', 'Missed check-in'],
                ['MISSING_CHECK_OUT', 'Missed check-out'],
                ['WRONG_HALF_DAY', 'Incorrect half-day'],
                ['WRONG_LOCATION', 'Incorrect location/mode'],
                ['TECHNICAL', 'Technical issue'],
              ].map(([v, l]) => (
                <MenuItem key={v} value={v}>
                  {l}
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <Tooltip title="Optional corrected time">
                <TextField
                  label="Check-in (correct)"
                  type="time"
                  value={form.checkInAt}
                  onChange={(e) => setForm({ ...form, checkInAt: e.target.value })}
                  InputLabelProps={{ shrink: true }}
                  fullWidth
                />
              </Tooltip>
              <TextField
                label="Check-out (correct)"
                type="time"
                value={form.checkOutAt}
                onChange={(e) => setForm({ ...form, checkOutAt: e.target.value })}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
            </Stack>
            <TextField
              label="Reason (min 10 chars)"
              multiline
              minRows={2}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRegOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={regularize.isPending || form.reason.trim().length < 10}
            onClick={() => regularize.mutate()}
          >
            Submit request
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

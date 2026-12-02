/**
 * Shared employee leave drawer — the single Leave Management surface for
 * HR and Directors, reused wherever an employee is inspected.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert, Box, Button, Chip, Divider, Drawer, Grid, Paper, Stack, Tab, Tabs, Table, TableBody,
  TableCell, TableHead, TableRow, TableContainer, Typography,
} from '@mui/material';
import { api } from '../api/client';

const pretty = (s?: string) => (s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const fmtDate = (d?: string | Date) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export function EmployeeLeaveDrawer({ employeeId, employeeName, onClose }: { employeeId: string; employeeName?: string; onClose: () => void }) {
  const [tab, setTab] = useState(0);

  const { data: dash } = useQuery({
    queryKey: ['leave-dashboard', employeeId],
    queryFn: () => api.get('/leave/balance-dashboard', { params: { employeeId } }).then((r) => r.data),
  });
  const { data: ledger } = useQuery({
    queryKey: ['leave-ledger', employeeId],
    queryFn: () => api.get('/leave/ledger', { params: { employeeId } }).then((r) => r.data),
  });
  const { data: historical } = useQuery({
    queryKey: ['leave-historical', employeeId],
    queryFn: () => api.get('/leave/historical', { params: { employeeId } }).then((r) => r.data),
  });
  const { data: encashment } = useQuery({
    queryKey: ['leave-encashment', employeeId],
    queryFn: () => api.get('/leave/encashment', { params: { employeeId } }).then((r) => r.data),
    enabled: !!dash?.resignation,
  });

  return (
    <Drawer open onClose={onClose} anchor="right" sx={{ '& .MuiDrawer-paper': { width: { xs: '100%', sm: 680 }, p: 3 } }}>
      <Stack spacing={2} sx={{ p: 1 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box sx={{ flex: 1 }}>
            <Typography variant="h6" fontWeight={800}>Leave management — {employeeName || dash?.employee?.name || '…'}</Typography>
            <Typography variant="body2" color="text.secondary">
              Joined {fmtDate(dash?.employee?.joiningDate)} · {dash?.serviceMonths ?? '—'} months service · {pretty(dash?.employee?.status)}
              {dash?.resignation ? ` · ⚠️ serving notice (LWD ${fmtDate(dash.resignation.lastWorkingDay)})` : ''}
            </Typography>
          </Box>
          <Button onClick={onClose}>Close</Button>
        </Stack>

        {dash?.resignation && encashment && (
          <Alert severity="info" sx={{ borderRadius: 2 }}>
            <b>F&F encashment projection:</b> {encashment.earnedLeaveBalance} earned PL · {encashment.encashableDays} encashable ·
            ₹{encashment.perDayRate}/day → <b>₹{encashment.projectedEncashment?.toLocaleString('en-IN')}</b>
          </Alert>
        )}

        <Grid container spacing={1}>
          <Grid item xs={6} sm={3}><Paper sx={{ p: 1.5, borderRadius: 2 }}><Typography variant="caption" color="text.secondary">Qualifying workdays</Typography><Typography variant="h6">{dash?.qualifyingWorkdays ?? '—'}</Typography></Paper></Grid>
          <Grid item xs={6} sm={3}><Paper sx={{ p: 1.5, borderRadius: 2 }}><Typography variant="caption" color="text.secondary">PL accrued so far</Typography><Typography variant="h6">{dash?.plAccrual?.projectedDaysThisMonth ?? '—'}d</Typography></Paper></Grid>
          <Grid item xs={6} sm={3}><Paper sx={{ p: 1.5, borderRadius: 2 }}><Typography variant="caption" color="text.secondary">Next PL day in</Typography><Typography variant="h6">{dash?.plAccrual?.daysToNextAccrual ?? '—'}d</Typography></Paper></Grid>
          <Grid item xs={6} sm={3}><Paper sx={{ p: 1.5, borderRadius: 2 }}><Typography variant="caption" color="text.secondary">Pending requests</Typography><Typography variant="h6">{dash?.pendingRequests ?? 0}</Typography></Paper></Grid>
        </Grid>

        <Grid container spacing={1}>
          {(dash?.balances || []).map((b: any) => (
            <Grid item xs={6} sm={3} md={2} key={b.leaveTypeId}>
              <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                <Typography variant="caption" fontWeight={800}>{b.code}</Typography>
                <Typography variant="h6">{b.available}</Typography>
                <Typography variant="caption" color="text.secondary">accrued {b.accrued} · used {b.used}</Typography>
              </Paper>
            </Grid>
          ))}
        </Grid>

        <Divider />
        <Tabs value={tab} onChange={(_, v) => setTab(v)}>
          <Tab label={`Ledger (${ledger?.length || 0})`} />
          <Tab label={`Historical (${historical?.length || 0})`} />
        </Tabs>

        {tab === 0 && (
          <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 420, borderRadius: 2 }}>
            <Table size="small" stickyHeader>
              <TableHead><TableRow>{['Date', 'Type', 'Leave', 'Credit', 'Debit', 'Balance', 'Source'].map((h) => <TableCell key={h}><b>{h}</b></TableCell>)}</TableRow></TableHead>
              <TableBody>
                {(ledger || []).map((r: any) => (
                  <TableRow key={r.id}>
                    <TableCell>{fmtDate(r.date)}</TableCell>
                    <TableCell><Chip size="small" label={pretty(r.type)} /></TableCell>
                    <TableCell>{r.leaveTypeCode}</TableCell>
                    <TableCell style={{ color: r.days > 0 ? 'green' : undefined }}>{r.days > 0 ? `+${r.days}` : ''}</TableCell>
                    <TableCell style={{ color: r.days < 0 ? '#d32f2f' : undefined }}>{r.days < 0 ? r.days : ''}</TableCell>
                    <TableCell><b>{r.runningBalance}</b></TableCell>
                    <TableCell style={{ fontSize: 11, maxWidth: 200 }}>{r.note}</TableCell>
                  </TableRow>
                ))}
                {!ledger?.length && <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary">No ledger transactions yet.</Typography></TableCell></TableRow>}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {tab === 1 && (
          <Stack spacing={1}>
            {(historical || []).map((h: any) => (
              <Paper key={h.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip size="small" color={h.status === 'REVERSED' ? 'default' : 'primary'} label={h.leaveTypeCode} />
                  <Typography variant="body2" sx={{ flex: 1 }}>
                    {h.startDate} → {h.endDate} ({h.days}d{h.paid ? '' : ', unpaid'})
                  </Typography>
                  <Chip size="small" label={pretty(h.status)} color={h.status === 'ACTIVE' ? 'success' : 'default'} />
                </Stack>
                {h.reason && <Typography variant="caption" color="text.secondary">{h.reason}</Typography>}
                {h.reversal && <Typography variant="caption" color="error">Reversed: {h.reversal.reason}</Typography>}
              </Paper>
            ))}
            {!historical?.length && (
              <Alert severity="info" sx={{ borderRadius: 2 }}>
                No historical (pre-HRMS) leave recorded. Import from Administration → Leave types → Historical leave import.
              </Alert>
            )}
          </Stack>
        )}
      </Stack>
    </Drawer>
  );
}

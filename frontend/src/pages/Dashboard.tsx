import { useState } from 'react';
import { getBestLocationFix } from '../utils/geo';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  LinearProgress,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import LoginIcon from '@mui/icons-material/Login';
import LogoutIcon from '@mui/icons-material/Logout';
import EventIcon from '@mui/icons-material/Event';
import CakeIcon from '@mui/icons-material/Cake';
import WorkHistoryIcon from '@mui/icons-material/WorkHistory';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { useNavigate } from 'react-router-dom';
import { Chip } from '@mui/material';
import { api, apiError } from '../api/client';
import {
  StatCard,
  fmtTime,
  minutesToHm,
  StatusChip,
  useFeedback,
} from '../components/ui';
import { useAuth } from '../store/auth';

export default function Dashboard() {
  const { user } = useAuth();
  const nav = useNavigate();
  const queryClient = useQueryClient();
  const feedback = useFeedback();

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get('/dashboard/me').then((r) => r.data),
  });
  const { data: policiesAll } = useQuery({
    queryKey: ['policies'],
    queryFn: () => api.get('/policies').then((r) => r.data),
  });
  const policiesPending = (policiesAll || []).filter(
    (p: any) => p.requiresAcknowledgement && !p.acknowledgementCurrent,
  );
  const { data: apmTasks } = useQuery({
    queryKey: ['apm-my-tasks'],
    queryFn: () => api.get('/apm/my-tasks').then((r) => r.data),
  });
  const { data: briefing } = useQuery({
    queryKey: ['apm-briefing'],
    queryFn: () => api.get('/apm/my-briefing').then((r) => r.data),
  });
  const dismissBriefing = useMutation({
    mutationFn: () => api.post('/apm/my-briefing/dismiss'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['apm-briefing'] }),
  });
  const { data: myFeedback } = useQuery({
    queryKey: ['apm-my-feedback'],
    queryFn: () => api.get('/apm/my-task-feedback').then((r) => r.data),
  });
  const { data: apmPerf } = useQuery({
    queryKey: ['apm-my-performance'],
    queryFn: () => api.get('/apm/my-performance').then((r) => r.data),
  });
  const { data: myLearning } = useQuery({
    queryKey: ['my-trainings'],
    queryFn: () => api.get('/learning/my-trainings').then((r) => r.data),
  });
  const { data: pendingTraining } = useQuery({
    queryKey: ['my-trainings-dash'],
    queryFn: () => api.get('/learning/my-trainings').then((r) => r.data),
  });
  const openTrainings = (pendingTraining || []).filter((t: any) => t.status !== 'COMPLETED');
  const overdueTrainings = openTrainings.filter((t: any) => t.status === 'OVERDUE');
  const { data: vibe } = useQuery({
    queryKey: ['daily-greeting'],
    queryFn: () => api.get('/team-vibes/daily-greeting').then((r) => r.data),
  });
  const { data: vibesFeed } = useQuery({
    queryKey: ['vibes-preview'],
    queryFn: () => api.get('/team-vibes/feed?tab=ALL&limit=3').then((r) => r.data.items || r.data),
  });

  const [locationState, setLocationState] = useState<{ loading: boolean; error?: string }>({ loading: false });

  const getLocation = (): Promise<{ latitude: number; longitude: number; gpsAccuracy: number } | null> => {
    setLocationState({ loading: true });
    return getBestLocationFix(3, (msg) => setLocationState((prev) => ({ ...prev, error: msg }))).finally(() =>
      setLocationState((s) => ({ ...s, loading: false })),
    );
  };

  const clockIn = useMutation({
    mutationFn: async (mode: 'OFFICE' | 'WFH' | 'FIELD') => {
      const body: Record<string, any> = { workMode: mode };
      if (mode === 'OFFICE') {
        const loc = await getLocation();
        if (loc) {
          body.latitude = loc.latitude;
          body.longitude = loc.longitude;
          body.gpsAccuracy = loc.gpsAccuracy;
        }
        // Continue without location — backend will reject if geofence enforced
      }
      return api.post('/attendance/check-in', body);
    },
    onSuccess: () => {
      feedback.show('Checked in. Have a great day!');
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => {
      const msg = apiError(e);
      feedback.show(msg, true);
      if (locationState.error) {
        setTimeout(() => feedback.show(locationState.error!, true), 100);
      }
    },
  });
  const clockOut = useMutation({
    mutationFn: () => api.post('/attendance/check-out'),
    onSuccess: (r) => {
      feedback.show(`Checked out · ${minutesToHm(r.data.minutesWorked)} worked`);
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <CircularProgress sx={{ display: 'block', mx: 'auto', mt: 8 }} />;
  if (!data?.profile) return <Alert severity="info">No employee profile linked to this account.</Alert>;

  const p = data.profile;
  const att = data.attendance;
  const hasActiveSession = !!att.today?.checkInAt && !att.today?.checkOutAt;
  const doneForDay = !!att.today?.checkOutAt;

  return (
    <Stack spacing={3}>
      {feedback.node}
      {/* Daily AI Work Briefing — dismissible */}
      {briefing?.summary && (
        <Alert
          severity={briefing.stats?.overdue > 0 ? 'warning' : 'info'}
          sx={{
            borderRadius: '16px',
            border: '1px solid',
            borderColor: briefing.stats?.overdue > 0 ? 'warning.main' : 'info.main',
            '& .MuiAlert-message': { width: '100%' },
          }}
          onClose={() => dismissBriefing.mutate()}
        >
          <Stack spacing={0.5}>
            <Typography variant="body1" fontWeight={600}>{briefing.message || briefing.summary}</Typography>
            {(briefing.highlights || []).slice(0, 4).map((h: any, i: number) => (
              <Typography key={i} variant="caption" color="text.secondary">
                {h.classification === 'OVERDUE' ? '⚠️' : '📋'} {h.identifier} — {h.subject} ({h.project}){h.daysOverdue ? ` · ${h.daysOverdue}d overdue` : ''}
              </Typography>
            ))}
          </Stack>
        </Alert>
      )}
      {openTrainings.length > 0 && (
        <Alert severity={overdueTrainings.length ? 'warning' : 'info'} sx={{ borderRadius: '16px' }} icon={false}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
            <Box sx={{ flex: 1 }}>
              <Typography variant="body2" fontWeight={700}>
                📚 {overdueTrainings.length ? `${overdueTrainings.length} overdue · ` : ''}{openTrainings.length - overdueTrainings.length} pending training{openTrainings.length - overdueTrainings.length === 1 ? '' : 's'}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {openTrainings.slice(0, 2).map((t: any) => t.title).join(' · ')}{openTrainings.length > 2 ? ` +${openTrainings.length - 2} more` : ''}
              </Typography>
            </Box>
            {(overdueTrainings[0] || openTrainings[0]) && (
              <Button
                variant={overdueTrainings.length ? 'contained' : 'outlined'}
                size="small"
                sx={{ borderRadius: 2 }}
                href={`#/my-learning/${(overdueTrainings[0] || openTrainings[0]).assignmentId}`}
              >
                {overdueTrainings[0] ? 'Start training' : (overdueTrainings[0] || openTrainings[0]).status === 'IN_PROGRESS' ? 'Resume training' : 'Start training'}
              </Button>
            )}
          </Stack>
        </Alert>
      )}

      {/* AI daily vibe */}
      {vibe?.generationStatus === 'READY' && (
        <Card
          sx={{
            p: { xs: 2.5, md: 3.5 },
            borderRadius: '24px',
            background: 'linear-gradient(120deg,#0B1220 0%,#152443 50%,#1D3A6E 100%)',
            color: '#fff',
            border: '1px solid rgba(96,165,250,0.25)',
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <Stack direction="row" spacing={2} alignItems="center">
            <Box sx={{ fontSize: 44 }} aria-hidden>{vibe.emoji || '✨'}</Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                <Typography variant="h5" fontWeight={800}>{vibe.headline}</Typography>
                <Chip label={(vibe.occasion || 'REGULAR').replace(/_/g, ' ').toLowerCase()} size="small" sx={{ borderRadius: 2, bgcolor: 'rgba(96,165,250,0.25)', color: '#DBEAFE' }} />
              </Stack>
              <Typography variant="body1" sx={{ mt: 0.75, opacity: 0.92, lineHeight: 1.6 }}>{vibe.message}</Typography>
            </Box>
          </Stack>
        </Card>
      )}
      {/* Welcome + clock in/out */}
      <Card>
        <CardContent sx={{ p: 3 }}>
          <Stack
            direction={{ xs: 'column', md: 'row' }}
            justifyContent="space-between"
            spacing={2}
            alignItems={{ xs: 'flex-start', md: 'center' }}
          >
            <Box>
              <Typography variant="h5">Good day, {p.name.split(' ')[0]} 👋</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {p.designation} · {p.employeeCode} · Reporting to{' '}
                <strong>{p.managerName || '—'}</strong> · <StatusChip status={p.status} />
              </Typography>
              {att.today ? (
                <Stack direction="row" spacing={2} sx={{ mt: 1.5, flexWrap: 'wrap', gap: 1 }}>
                  <Typography variant="body2">
                    In: <strong>{fmtTime(att.today.checkInAt)}</strong>
                  </Typography>
                  <Typography variant="body2">
                    Out: <strong>{att.today.checkOutAt ? fmtTime(att.today.checkOutAt) : '—'}</strong>
                  </Typography>
                  <StatusChip status={att.today.status} />
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                  {att.isWorkingDay ? 'You have not checked in today.' : 'Today is not a working day. Enjoy!'}
                </Typography>
              )}
            </Box>
            <Stack direction="row" spacing={1.5}>
              {!doneForDay && (
                <Button
                  variant={hasActiveSession ? 'outlined' : 'contained'}
                  size="large"
                  startIcon={hasActiveSession ? <LogoutIcon /> : <LoginIcon />}
                  disabled={clockIn.isPending || clockOut.isPending || !att.isWorkingDay}
                  onClick={() => (hasActiveSession ? clockOut.mutate() : clockIn.mutate('OFFICE'))}
                >
                  {hasActiveSession ? 'Clock Out' : 'Clock In'}
                </Button>
              )}
              {doneForDay && <StatusChip status={att.today!.status} size="medium" />}
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      {/* Stats row */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
          gap: 2,
        }}
      >
        <StatCard
          label="Attendance (month)"
          value={`${att.stats.attendancePercentage}%`}
          hint={`${att.stats.presentDays}/${att.stats.workingDays} days · ${att.stats.lateArrivals} late`}
          icon={<EventIcon />}
        />
        <StatCard
          label="Avg. hours worked"
          value={minutesToHm(att.stats.avgMinutesWorked)}
          hint={`${att.stats.halfDays} half days`}
          color="success"
          icon={<WorkHistoryIcon />}
        />
        <StatCard
          label="Leave available"
          value={(data.leave.find((l: any) => l.code === 'PL')?.available ?? 0) + 'd'}
          hint={`of ${(data.leave.find((l: any) => l.code === 'PL')?.accrued ?? 0)}d accrued PL`}
          color="warning"
          icon={<EventIcon />}
        />
        <StatCard
          label="WFH remaining"
          value={`${data.wfh.remaining}/${data.wfh.annualEntitlement}d`}
          hint={`${data.wfh.used} used · ${data.wfh.pending} pending`}
          icon={<EventIcon />}
        />
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
        {/* Leave balances */}
        <Paper sx={{ p: 2.5 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
            <Typography variant="subtitle1">Leave & WFH</Typography>
            <Button size="small" endIcon={<ArrowForwardIcon />} onClick={() => nav('/leave')}>
              Request leave
            </Button>
          </Stack>
          <Stack spacing={2}>
            {data.leave.map((l: any) => (
              <Box key={l.code}>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="body2" fontWeight={600}>
                    {l.name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {l.available}d available · {l.used}d used
                  </Typography>
                </Stack>
                <LinearProgress
                  variant="determinate"
                  value={Math.min(100, (l.available / (l.annualQuota || 1)) * 100)}
                  sx={{ mt: 0.75, height: 8, borderRadius: 5 }}
                />
              </Box>
            ))}
          </Stack>
        </Paper>

        {/* Reimbursements */}
        <Paper sx={{ p: 2.5 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
            <Typography variant="subtitle1">Reimbursements</Typography>
            <Button size="small" variant="contained" onClick={() => nav('/reimbursements')}>
              Submit expense
            </Button>
          </Stack>
          {data.reimbursements.scope === 'self' ? (
            <Stack spacing={1.5}>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">Pending approval</Typography>
                <Typography variant="body2" fontWeight={700}>{data.reimbursements.pending}</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">Approved for payment</Typography>
                <Typography variant="body2" fontWeight={700}>₹{data.reimbursements.approvedAmount.toLocaleString('en-IN')}</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">Paid</Typography>
                <Typography variant="body2" fontWeight={700}>₹{data.reimbursements.paidAmount.toLocaleString('en-IN')}</Typography>
              </Stack>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">Rejected</Typography>
                <Typography variant="body2" fontWeight={700}>{data.reimbursements.rejected}</Typography>
              </Stack>
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {data.reimbursements.byStatus?.length || 0} company claims in the system.
            </Typography>
          )}
        </Paper>
      </Box>

      {/* Approvals (manager) */}
      {data.approvals && data.approvals.total > 0 && (
        <Card>
          <CardContent sx={{ p: 2.5 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Box>
                <Typography variant="subtitle1">Awaiting your approval</Typography>
                <Typography variant="body2" color="text.secondary">
                  {data.approvals.leave} leave · {data.approvals.wfh} WFH · {data.approvals.reimbursements} reimbursements
                </Typography>
              </Box>
              <Button variant="contained" onClick={() => nav('/approvals')}>
                Review ({data.approvals.total})
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}

      {/* Policy alerts — persist in the feed until acknowledged */}
      {policiesPending?.length > 0 && (
        <Card
          sx={{
            p: 0, overflow: 'hidden', borderRadius: '20px',
            border: '1px solid', borderColor: 'warning.main',
          }}
        >
          <Box sx={{ height: 6, background: 'linear-gradient(90deg,#F59E0B,#F5B942)' }} />
          <Stack sx={{ p: 2.5 }} spacing={1.5}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Typography variant="subtitle1">📋 New policies need your attention</Typography>
              <Button size="small" onClick={() => nav('/policies')}>Review policies →</Button>
            </Stack>
            {policiesPending.map((p: any) => (
              <Stack key={p.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }}>
                <Box>
                  <Typography variant="body2" fontWeight={700}>{p.title} · v{p.version}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Effective {p.effectiveDate} — acknowledgement required
                  </Typography>
                </Box>
                <Button size="small" variant="contained" onClick={() => nav('/policies')}>
                  Read & acknowledge
                </Button>
              </Stack>
            ))}
          </Stack>
        </Card>
      )}

      {/* Company feed */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.4fr 1fr' }, gap: 2 }}>
        <Paper sx={{ p: 2.5 }}>
          <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
            Company feed
          </Typography>
          <Stack spacing={2}>
            {data.announcements.map((a: any) => (
              <Box key={a.id} sx={{ borderLeft: 3, borderColor: 'primary.main', pl: 2 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="subtitle2">{a.title}</Typography>
                  {!a.read && <StatusChip status="NEW" />}
                </Stack>
                <Typography variant="body2" color="text.secondary" noWrap>
                  {a.body}
                </Typography>
              </Box>
            ))}
            {data.announcements.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                No announcements.
              </Typography>
            )}
          </Stack>
        </Paper>
        <Stack spacing={2}>
          <Paper sx={{ p: 2.5 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <CakeIcon fontSize="small" color="primary" />
              <Typography variant="subtitle1">Celebrations this month</Typography>
            </Stack>
            <Stack spacing={0.5}>
              {data.celebration.birthdays.map((b: any) => (
                <Typography key={`b${b.name}`} variant="body2">
                  🎂 {b.name} — {b.day}th
                </Typography>
              ))}
              {data.celebration.anniversaries.map((a: any) => (
                <Typography key={`a${a.name}`} variant="body2">
                  🎉 {a.name} — {a.years}y work anniversary
                </Typography>
              ))}
              {data.celebration.birthdays.length + data.celebration.anniversaries.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  Nothing this month.
                </Typography>
              )}
            </Stack>
          </Paper>
          <Paper sx={{ p: 2.5 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
              <Typography variant="subtitle1">Team Love 💙</Typography>
              <Button size="small" onClick={() => nav('/team-vibes')}>
                Explore Team Vibes →
              </Button>
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
              Here's what's happening with your crew today.
            </Typography>
            <Stack spacing={1.5}>
              {(vibesFeed || []).map((c: any) => (
                <Box key={c.id} sx={{ borderLeft: 3, borderColor: 'primary.main', pl: 1.5 }}>
                  <Typography variant="body2" fontWeight={700}>
                    {c.themeMeta?.emoji} {c.sender.fullName} → {c.recipient.fullName}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" noWrap display="block">
                    {c.message}
                  </Typography>
                </Box>
              ))}
              {(vibesFeed || []).length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  No recognition yet — be the first to make someone's day!
                </Typography>
              )}
            </Stack>
          </Paper>
          {apmTasks?.tasks?.length > 0 && (
            <Paper sx={{ p: 2.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography variant="subtitle1">My Active Tasks 📋</Typography>
                <Typography variant="caption" color="text.secondary">
                  {apmTasks.stale ? '⚠️ last sync ' : 'synced '}
                  {apmTasks.lastSyncAt ? new Date(apmTasks.lastSyncAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'}
                </Typography>
              </Stack>
              <Stack direction="row" spacing={2} sx={{ mb: 1.5 }}>
                {[
                  ['Assigned', apmTasks.summary.assigned],
                  ['Active', apmTasks.summary.active],
                  ['Due ≤7d', apmTasks.summary.dueSoon],
                  ['Overdue', apmTasks.summary.overdue],
                ].map(([l, v]: any) => (
                  <Box key={l}>
                    <Typography variant="caption" color="text.secondary">{l}</Typography>
                    <Typography variant="h6">{v}</Typography>
                  </Box>
                ))}
              </Stack>
              <Stack spacing={0.75}>
                {apmTasks.tasks.slice(0, 4).map((t: any) => (
                  <Stack key={t.id} direction="row" spacing={1} alignItems="center">
                    <Chip
                      label={t.dueStatus === 'OVERDUE' ? 'Overdue' : t.dueStatus === 'DUE_TODAY' ? 'Today' : t.dueDate ? t.dueDate.slice(5) : '—'}
                      size="small"
                      color={t.dueStatus === 'OVERDUE' ? 'error' : t.dueStatus === 'DUE_TODAY' ? 'warning' : 'default'}
                      sx={{ minWidth: 64, borderRadius: 1.5, fontSize: 11 }}
                    />
                    <Typography variant="caption" fontWeight={700} sx={{ width: 72 }}>{t.identifier}</Typography>
                    <Typography variant="caption" noWrap sx={{ flex: 1 }}>{t.subject}</Typography>
                    {t.taskUrl && (
                      <Button size="small" sx={{ minWidth: 0, px: 1 }} onClick={() => window.open(t.taskUrl, '_blank')}>↗</Button>
                    )}
                  </Stack>
                ))}
              </Stack>
            </Paper>
          )}
          {(myFeedback || []).length > 0 && (
            <Paper sx={{ p: 2.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography variant="subtitle1">My Work Feedback 💬</Typography>
                <Button size="small" onClick={() => nav('/performance')}>View All Feedback →</Button>
              </Stack>
              <Stack spacing={1.5}>
                {myFeedback.slice(0, 3).map((f: any) => (
                  <Card key={f._id} variant="outlined" sx={{ p: 1.5, borderRadius: '12px' }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
                      <Stack sx={{ width: 56, textAlign: 'center' }}>
                        <Typography variant="h5" fontWeight={800} color="primary.main">
                          {Math.round((Object.values(f.ratings || {}) as number[]).reduce((a, v) => a + v, 0) / Math.max(1, Object.values(f.ratings || {}).length))}
                          <Typography component="span" variant="caption" color="text.secondary">/5</Typography>
                        </Typography>
                      </Stack>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Typography variant="caption" fontWeight={800}>{f.workItemIdentifier}</Typography>
                          <Typography variant="caption" color="text.secondary" noWrap sx={{ flex: 1 }}>{f.workItemSubject}</Typography>
                        </Stack>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">
                          {f.projectName} · {f.reviewerName || 'Manager'} · {f.comments?.slice(0, 60) || ''}
                        </Typography>
                      </Box>
                    </Stack>
                  </Card>
                ))}
              </Stack>
            </Paper>
          )}
          {apmPerf?.projects?.filter((p: any) => p.activeTasks > 0).length > 0 && (
            <Paper sx={{ p: 2.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
                <Typography variant="subtitle1">My Current Projects 🚀</Typography>
                <Button size="small" onClick={() => nav('/performance')}>View All Projects →</Button>
              </Stack>
              <Stack spacing={1}>
                {apmPerf.projects.filter((p: any) => p.activeTasks > 0).slice(0, 3).map((p: any) => (
                  <Stack key={p.projectId} direction="row" spacing={1.5} alignItems="center">
                    <Chip label={p.projectIdentifier || '—'} size="small" color="primary" variant="outlined" sx={{ borderRadius: 1.5 }} />
                    <Typography variant="body2" fontWeight={700} noWrap sx={{ flex: 1 }}>{p.projectName}</Typography>
                    <Typography variant="caption" color="text.secondary">{p.activeTasks} active</Typography>
                    {p.overdueTasks > 0 && (
                      <Chip label={`${p.overdueTasks} overdue`} size="small" color="error" sx={{ height: 20, fontSize: 10, borderRadius: 1 }} />
                    )}
                    {p.onTimeRate !== null && (
                      <Chip label={`${p.onTimeRate}% on-time`} size="small" color={p.onTimeRate >= 50 ? 'success' : 'warning'} variant="outlined" sx={{ height: 20, fontSize: 10, borderRadius: 1 }} />
                    )}
                  </Stack>
                ))}
              </Stack>
            </Paper>
          )}
          {myLearning && myLearning.length > 0 && (
            <Paper sx={{ p: 2.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="subtitle1">My Learning 🎓</Typography>
                <Button size="small" onClick={() => nav('/my-learning')}>Continue Learning →</Button>
              </Stack>
              {myLearning
                .filter((t: any) => ['IN_PROGRESS', 'NOT_STARTED', 'OVERDUE'].includes(t.status))
                .slice(0, 3)
                .map((t: any) => (
                  <Stack key={t.assignmentId} direction="row" spacing={1} alignItems="center" sx={{ py: 0.5 }}>
                    <Typography variant="body2" noWrap sx={{ flex: 1 }}>{t.title}</Typography>
                    {t.dueDate && (
                      <Typography variant="caption" color="text.secondary">due {t.dueDate.slice(5)}</Typography>
                    )}
                    <Chip label={t.completionPercentage > 0 ? `${t.completionPercentage}%` : t.status === 'OVERDUE' ? 'Overdue' : 'Not started'} size="small" color={t.status === 'OVERDUE' ? 'error' : t.completionPercentage > 0 ? 'primary' : 'default'} />
                  </Stack>
                ))}
            </Paper>
          )}
          {data.performance.current && (
            <Paper sx={{ p: 2.5 }}>
              <Typography variant="subtitle1">Latest review</Typography>
              <Typography variant="h4" sx={{ mt: 1 }}>
                {data.performance.current.weightedScore ?? '—'}
                <Typography component="span" variant="body2" color="text.secondary">
                  /5
                </Typography>
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Goal completion: {data.performance.goalCompletion}%
              </Typography>
            </Paper>
          )}
        </Stack>
      </Box>
    </Stack>
  );
}

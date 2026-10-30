import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Box,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Chip,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, useFeedback, prettyStatus } from '../components/ui';
import { useAuth } from '../store/auth';

export default function PerformancePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const isManager = user?.roles.some((r) => ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'].includes(r));
  const [scope, setScope] = useState<'mine' | 'team'>('mine');
  const [selfText, setSelfText] = useState('');
  const [selfId, setSelfId] = useState<string | null>(null);

  const [workTab, setWorkTab] = useState(false);
  const [projectFilter, setProjectFilter] = useState('ALL');
  const { data: reportCard } = useQuery({
    queryKey: ['apm-report-card'],
    queryFn: () => api.get('/apm/my-report-card').then((r) => r.data),
  });
  const { data: workPerf } = useQuery({
    queryKey: ['apm-my-performance'],
    queryFn: () => api.get('/apm/my-performance').then((r) => r.data),
  });
  const { data: dashboard } = useQuery({
    queryKey: ['perf-dashboard'],
    queryFn: () => api.get('/performance/assessments/me/dashboard').then((r) => r.data),
  });
  const { data: goals } = useQuery({
    queryKey: ['perf-goals'],
    queryFn: () => api.get('/performance/goals').then((r) => r.data),
  });
  const { data: assessments } = useQuery({
    queryKey: ['perf-assessments', scope],
    queryFn: () => api.get(`/performance/assessments?scope=${scope}`).then((r) => r.data),
    enabled: true,
  });

  const updateProgress = useMutation({
    mutationFn: ({ id, progress }: { id: string; progress: number }) =>
      api.post(`/performance/goals/${id}/progress`, { progress }),
    onSuccess: () => {
      feedback.show('Progress updated');
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const submitSelf = useMutation({
    mutationFn: (id: string) => api.post(`/performance/assessments/${id}/self`, { text: selfText }),
    onSuccess: () => {
      feedback.show('Self-assessment submitted');
      setSelfId(null);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  return (
    <Page
      title="My Performance"
      subtitle="Weighted scorecard: Quality 25 · Delivery 25 · Competency 20 · Collaboration 15 · Ownership 15"
      actions={
        <>
          <Button variant={workTab ? 'outlined' : 'contained'} onClick={() => setWorkTab(!workTab)}>
            {workTab ? '← Performance Overview' : 'Work Delivery 📋'}
          </Button>
          {isManager && (
          <Button variant={scope === 'team' ? 'contained' : 'outlined'} onClick={() => setScope(scope === 'mine' ? 'team' : 'mine')}>
            {scope === 'mine' ? 'View team reviews' : 'View my reviews'}
          </Button>
          )}
        </>
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        {scope === 'mine' && workPerf?.projects && workPerf.projects.length > 0 && (
          <Box>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
              <Box>
                <Typography variant="h6">My Projects</Typography>
                <Typography variant="body2" color="text.secondary">
                  See where you're contributing and how work is progressing.
                </Typography>
              </Box>
              <TextField
                select
                size="small"
                label="Filter by project"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                sx={{ minWidth: 200 }}
              >
                <MenuItem value="ALL">All Projects</MenuItem>
                {workPerf.projects.map((p: any) => (
                  <MenuItem key={p.projectId} value={p.projectId}>{p.projectName}</MenuItem>
                ))}
              </TextField>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3,1fr)' }, gap: 2 }}>
              {workPerf.projects.map((p: any) => (
                <Card key={p.projectId} sx={{ p: 2.5, borderRadius: '16px', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                    <Box>
                      <Typography variant="subtitle1" fontWeight={800} noWrap>{p.projectName}</Typography>
                      <Typography variant="caption" color="text.secondary">Project: {p.projectIdentifier || '—'}</Typography>
                    </Box>
                    <Chip
                      label={p.activeTasks > 0 ? 'Active' : 'Past work'}
                      size="small"
                      color={p.activeTasks > 0 ? 'primary' : 'default'}
                      sx={{ borderRadius: 1.5 }}
                    />
                  </Stack>
                  <Stack direction="row" spacing={2}>
                    {[
                      ['Active', p.activeTasks, 'primary'],
                      ['Completed', p.completedTasks, 'success'],
                      ['Overdue', p.overdueTasks, 'error'],
                    ].map(([l, v]: any, c: any) => (
                      <Box key={l}>
                        <Typography variant="caption" color="text.secondary">{l}</Typography>
                        <Typography variant="h6" color={c === 'error' && v > 0 ? 'error.main' : 'text.primary'}>{v}</Typography>
                      </Box>
                    ))}
                    <Box>
                      <Typography variant="caption" color="text.secondary">On-time</Typography>
                      <Typography variant="h6" color={p.onTimeRate !== null && p.onTimeRate >= 50 ? 'success.main' : 'text.primary'}>
                        {p.onTimeRate !== null ? `${p.onTimeRate}%` : '—'}
                      </Typography>
                    </Box>
                  </Stack>
                  <Box sx={{ flex: 1 }} />
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => { setWorkTab(true); setProjectFilter(p.projectId); }}
                  >
                    View Work Items
                  </Button>
                </Card>
              ))}
            </Box>
          </Box>
        )}

        {scope === 'mine' && reportCard?.employee && (
          <Card sx={{ p: 0, overflow: 'hidden', borderRadius: '20px' }}>
            <Box sx={{ height: 6, background: 'linear-gradient(90deg,#8B5CF6,#2563EB)' }} />
            <Box sx={{ p: 3 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems="center" sx={{ mb: 2.5 }}>
                <Box>
                  <Typography variant="h6">Performance Report Card</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {reportCard.period.from} → {reportCard.period.to} · {reportCard.disclaimer}
                  </Typography>
                </Box>
                <Chip label={reportCard.formalAppraisal.status === 'NONE' ? 'Work Performance Summary — Not a Final Appraisal' : `Formal: ${reportCard.formalAppraisal.weightedScore}/5`} color={reportCard.formalAppraisal.status === 'NONE' ? 'default' : 'success'} sx={{ borderRadius: 2 }} />
              </Stack>
              {/* KPI row */}
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4,1fr)' }, gap: 2, mb: 3 }}>
                <Paper sx={{ p: 2, textAlign: 'center' }}>
                  <Typography variant="overline" color="text.secondary">Assigned</Typography>
                  <Typography variant="h4">{reportCard.workDelivery?.totalAssigned ?? 0}</Typography>
                </Paper>
                <Paper sx={{ p: 2, textAlign: 'center' }}>
                  <Typography variant="overline" color="text.secondary">Completed</Typography>
                  <Typography variant="h4">{reportCard.workDelivery?.completed ?? 0}</Typography>
                </Paper>
                <Paper sx={{ p: 2, textAlign: 'center' }}>
                  <Typography variant="overline" color="text.secondary">On-Time</Typography>
                  <Typography variant="h4">{reportCard.workDelivery?.onTimeDeliveryRate !== null ? `${reportCard.workDelivery?.onTimeDeliveryRate}%` : '—'}</Typography>
                </Paper>
                <Paper sx={{ p: 2, textAlign: 'center' }}>
                  <Typography variant="overline" color="text.secondary">Feedback Score</Typography>
                  <Typography variant="h4">{reportCard.taskFeedback?.feedbackScore ?? '—'}{reportCard.taskFeedback?.feedbackScore ? <Typography component="span" variant="caption">/5</Typography> : null}</Typography>
                  {reportCard.taskFeedback?.publishedCount === 0 && (
                    <Typography variant="caption" color="text.secondary">Awaiting manager feedback</Typography>
                  )}
                </Paper>
              </Box>
              {/* Feedback categories + recent feedback cards */}
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 3 }}>
                <Paper sx={{ p: 2.5 }}>
                  <Typography variant="subtitle2" gutterBottom>Task Feedback Categories</Typography>
                  {(reportCard.taskFeedback?.categoryAverages && Object.keys(reportCard.taskFeedback.categoryAverages).some((k: string) => reportCard.taskFeedback.categoryAverages[k] !== null)) ? (
                    Object.entries(reportCard.taskFeedback.categoryAverages).map(([cat, avg]: any) => (
                      <Box key={cat} sx={{ mb: 1.5 }}>
                        <Stack direction="row" justifyContent="space-between">
                          <Typography variant="caption">{cat.replace(/([A-Z])/g, ' $1').replace(/^./, (c: string) => c.toUpperCase())}</Typography>
                          <Typography variant="caption" fontWeight={700}>{avg !== null ? `${avg}/5` : '—'}</Typography>
                        </Stack>
                        <LinearProgress variant="determinate" value={((avg || 0) / 5) * 100} sx={{ mt: 0.5, height: 7, borderRadius: 4 }} />
                      </Box>
                    ))
                  ) : (
                    <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
                      Awaiting manager feedback
                    </Typography>
                  )}
                  {reportCard.taskFeedback?.publishedCount === 1 && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                      Based on 1 reviewed task — limited sample size
                    </Typography>
                  )}
                </Paper>
                <Paper sx={{ p: 2.5 }}>
                  <Typography variant="subtitle2" gutterBottom>Recent Manager Feedback</Typography>
                  {(reportCard.taskFeedback?.recent || []).length > 0 ? (
                    <Stack spacing={1.5}>
                      {reportCard.taskFeedback.recent.map((f: any) => (
                        <Box key={f.id} sx={{ borderLeft: 3, borderColor: 'primary.main', pl: 1.5 }}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Typography variant="caption" fontWeight={800}>{f.workItemIdentifier}</Typography>
                            <Typography variant="caption" color="text.secondary" noWrap sx={{ flex: 1 }}>{f.workItemSubject}</Typography>
                            <Chip label={`${(Object.values(f.ratings || {}) as number[]).reduce((a, v) => a + v, 0) / Math.max(1, Object.values(f.ratings || {}).length)}/5`} size="small" color="primary" sx={{ height: 20, fontSize: 10, borderRadius: 1 }} />
                          </Stack>
                          {f.comments && <Typography variant="caption" color="text.secondary" display="block">{f.comments}</Typography>}
                          {f.strengths && <Typography variant="caption" color="success.main" display="block">👍 {f.strengths}</Typography>}
                          {f.improvementAreas && <Typography variant="caption" color="warning.main" display="block">💡 {f.improvementAreas}</Typography>}
                        </Box>
                      ))}
                    </Stack>
                  ) : (
                    <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
                      No published feedback yet
                    </Typography>
                  )}
                </Paper>
              </Box>
            </Box>
          </Card>
        )}
        {workTab && workPerf && (
          <Card sx={{ p: 0, overflow: 'hidden', borderRadius: '20px' }}>
            <Box sx={{ height: 6, background: 'linear-gradient(90deg,#2563EB,#06B6D4)' }} />
            <Box sx={{ p: 3 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Typography variant="h6">
                  Work Delivery — {projectFilter === 'ALL' ? 'All Projects' : workPerf.projects?.find((p: any) => p.projectId === projectFilter)?.projectName || 'Project'}
                </Typography>
                <TextField
                  select
                  size="small"
                  label="Project"
                  value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)}
                  sx={{ minWidth: 200 }}
                >
                  <MenuItem value="ALL">All Projects</MenuItem>
                  {(workPerf.projects || []).map((p: any) => (
                    <MenuItem key={p.projectId} value={p.projectId}>{p.projectName}</MenuItem>
                  ))}
                </TextField>
              </Stack>
              {(() => {
                const selProject = workPerf.projects?.find((p: any) => p.projectId === projectFilter);
                const m = projectFilter === 'ALL' ? workPerf.metrics : {
                  totalAssigned: (selProject?.activeTasks ?? 0) + (selProject?.completedTasks ?? 0),
                  completed: selProject?.completedTasks ?? 0,
                  onTimeDeliveryRate: selProject?.onTimeRate ?? null,
                  overdueActive: selProject?.overdueTasks ?? 0,
                  avgDaysOverdue: null,
                };
                return (
                  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5,1fr)' }, gap: 2, mb: 3 }}>
                    {[
                      ['Assigned', m?.totalAssigned ?? 0],
                      ['Completed', m?.completed ?? 0],
                      ['On-time rate', m?.onTimeDeliveryRate !== null && m?.onTimeDeliveryRate !== undefined ? `${m.onTimeDeliveryRate}%` : '—'],
                      ['Overdue active', m?.overdueActive ?? 0],
                      ['Avg days late', m?.avgDaysOverdue ?? 0],
                    ].map(([l, v]: any) => (
                      <Paper key={l} sx={{ p: 2, textAlign: 'center' }}>
                        <Typography variant="overline" color="text.secondary">{l}</Typography>
                        <Typography variant="h5" fontWeight={800}>{v}</Typography>
                      </Paper>
                    ))}
                  </Box>
                );
              })()}
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                On-time = completed ≤ due-date end-of-day (IST). Denominator: tasks with both a due date and a verifiable completion timestamp.
              </Typography>
              <Stack spacing={0.75} sx={{ maxHeight: 520, overflowY: 'auto' }}>
                {(workPerf.tasks || [])
                  .filter((t: any) => {
                    if (projectFilter === 'ALL') return true;
                    const pname = workPerf.projects?.find((p: any) => p.projectId === projectFilter)?.projectName;
                    return String(t.project) === String(pname);
                  })
                  .sort((a: any, b: any) => {
                    const rank = (t: any) => (t.deliveryStatus === 'OVERDUE' ? 0 : t.deliveryStatus === 'IN_PROGRESS' ? 1 : 2);
                    return rank(a) - rank(b);
                  })
                  .slice(0, 100)
                  .map((t: any) => (
                    <Stack key={t.id} direction="row" spacing={1} alignItems="center" sx={{ borderBottom: '1px solid', borderColor: 'divider', py: 0.75 }}>
                      {t.taskUrl ? (
                        <Typography
                          component="a" href={t.taskUrl} target="_blank"
                          variant="caption" fontWeight={700}
                          sx={{ width: 84, color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
                        >
                          {t.identifier || '—'}
                        </Typography>
                      ) : (
                        <Typography variant="caption" fontWeight={700} sx={{ width: 84 }}>{t.identifier || '—'}</Typography>
                      )}
                      <Typography variant="caption" noWrap sx={{ flex: 1 }}>{t.subject}</Typography>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ width: 100 }}>{t.project || '—'}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ width: 72 }}>{t.startDate || '—'}</Typography>
                      <Typography
                        variant="caption"
                        sx={{ width: 72, fontWeight: t.deliveryStatus === 'OVERDUE' ? 800 : 400 }}
                        color={t.deliveryStatus === 'OVERDUE' ? 'error.main' : 'text.secondary'}
                      >
                        {t.dueDate || '—'}
                      </Typography>
                      <Chip
                        label={(t.deliveryStatus || '').toLowerCase().replace(/_/g, ' ')}
                        size="small"
                        color={t.deliveryStatus?.includes('ON_TIME') ? 'success' : t.deliveryStatus?.includes('LATE') || t.deliveryStatus === 'OVERDUE' ? 'error' : 'default'}
                        sx={{ borderRadius: 1.5, fontSize: 10 }}
                      />
                    </Stack>
                  ))}
              </Stack>
            </Box>
          </Card>
        )}
        {scope === 'mine' && (
          <>
            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
              <Card sx={{ minWidth: 200, flex: 1 }}>
                <CardContent>
                  <Typography variant="overline" color="text.secondary">Current score</Typography>
                  <Typography variant="h3">{dashboard?.current?.weightedScore ?? '—'}<Typography component="span" variant="body1" color="text.secondary">/5</Typography></Typography>
                </CardContent>
              </Card>
              <Card sx={{ minWidth: 200, flex: 1 }}>
                <CardContent>
                  <Typography variant="overline" color="text.secondary">Previous score</Typography>
                  <Typography variant="h3">{dashboard?.previous?.weightedScore ?? '—'}<Typography component="span" variant="body1" color="text.secondary">/5</Typography></Typography>
                </CardContent>
              </Card>
              <Card sx={{ minWidth: 200, flex: 1 }}>
                <CardContent>
                  <Typography variant="overline" color="text.secondary">Goal completion</Typography>
                  <Typography variant="h3">{dashboard?.goalCompletion ?? 0}%</Typography>
                  <LinearProgress variant="determinate" value={dashboard?.goalCompletion ?? 0} sx={{ mt: 1, height: 8, borderRadius: 5 }} />
                </CardContent>
              </Card>
            </Stack>

            {dashboard?.pendingSelfAssessment && (
              <Card>
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Box>
                      <Typography variant="subtitle1">Self-assessment pending</Typography>
                      <Typography variant="body2" color="text.secondary">
                        Status: {prettyStatus(dashboard.pendingSelfAssessment.status)}
                      </Typography>
                    </Box>
                    <Button variant="contained" onClick={() => setSelfId(dashboard.pendingSelfAssessment.id)}>
                      Write self-assessment
                    </Button>
                  </Stack>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardContent>
                <Typography variant="subtitle1" sx={{ mb: 2 }}>My goals</Typography>
                <Stack spacing={2.5}>
                  {(goals || []).map((g: any) => (
                    <Box key={g.id || g._id}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography variant="body2" fontWeight={600}>{g.title}</Typography>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Typography variant="caption" color="text.secondary">{g.progress}%</Typography>
                          <Button
                            size="small"
                            onClick={() =>
                              updateProgress.mutate({ id: g.id || g._id, progress: Math.min(100, g.progress + 25) })
                            }
                          >
                            +25%
                          </Button>
                        </Stack>
                      </Stack>
                      <LinearProgress variant="determinate" value={g.progress} sx={{ mt: 0.75, height: 8, borderRadius: 5 }} />
                    </Box>
                  ))}
                  {(goals || []).length === 0 && (
                    <Typography variant="body2" color="text.secondary">No active goals yet.</Typography>
                  )}
                </Stack>
              </CardContent>
            </Card>
          </>
        )}

        <Card>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 2 }}>
              {scope === 'mine' ? 'My reviews' : 'Team reviews'}
            </Typography>
            <Stack spacing={1.5}>
              {(assessments || []).map((a: any) => (
                <Stack key={a.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1} sx={{ py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
                  <Box>
                    <Typography variant="subtitle2">
                      {scope === 'team' ? `${a.employeeName} · ` : ''}Score: {a.weightedScore ?? '—'}/5
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {prettyStatus(a.status)}
                      {a.managerFeedback?.summary ? ` · ${a.managerFeedback.summary.slice(0, 80)}` : ''}
                    </Typography>
                  </Box>
                  <StatusChip status={a.status} />
                </Stack>
              ))}
              {(assessments || []).length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  No assessments in this view.
                </Typography>
              )}
            </Stack>
          </CardContent>
        </Card>
      </Stack>

      <Dialog open={!!selfId} onClose={() => setSelfId(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Self-assessment</DialogTitle>
        <DialogContent>
          <TextField
            label="Describe your achievements, challenges and support needed (min 20 chars)"
            multiline
            minRows={6}
            value={selfText}
            onChange={(e) => setSelfText(e.target.value)}
            fullWidth
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSelfId(null)}>Cancel</Button>
          <Button variant="contained" disabled={submitSelf.isPending || selfText.length < 20} onClick={() => selfId && submitSelf.mutate(selfId)}>
            Submit for manager review
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

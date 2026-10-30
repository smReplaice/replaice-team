import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Card, CardContent, Chip, CircularProgress,
  LinearProgress, Stack, Tab, Tabs, Typography,
} from '@mui/material';
import SchoolIcon from '@mui/icons-material/School';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { api } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const TABS = ['ALL', 'NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE'];
const CAT_EMOJI: Record<string, string> = {
  INFORMATION_SECURITY: '🔐', DATA_PRIVACY: '🛡️', COMPANY_INDUCTION: '🏢', TECHNICAL_SKILLS: '💻',
  PRODUCT_TRAINING: '📦', ENGINEERING_PRACTICES: '⚙️', HR_POLICIES: '📋', LEADERSHIP: '🎯',
  COMPLIANCE: '⚖️', SOFT_SKILLS: '💬', OTHER: '📚',
};

export default function MyLearningPage() {
  const nav = useNavigate();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [tab, setTab] = useState('ALL');

  const { data: trainings, isLoading } = useQuery({
    queryKey: ['my-trainings'],
    queryFn: () => api.get('/learning/my-trainings').then((r) => r.data),
    refetchInterval: 30_000,
  });

  if (isLoading) return <Loading label="Loading your learning…" />;

  const filtered = (trainings || []).filter((t: any) => tab === 'ALL' || t.status === tab);
  const stats = {
    assigned: (trainings || []).length,
    inProgress: (trainings || []).filter((t: any) => t.status === 'IN_PROGRESS').length,
    completed: (trainings || []).filter((t: any) => t.status === 'COMPLETED').length,
    overdue: (trainings || []).filter((t: any) => t.status === 'OVERDUE').length,
  };
  const continueItem = (trainings || []).find((t: any) => t.status === 'IN_PROGRESS');

  return (
    <Page title="My Learning" subtitle="Learn. Grow. Level up. 🚀">
      {feedback.node}
      <Stack spacing={3}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 2 }}>
          <StatCard label="Assigned" value={stats.assigned} icon={<SchoolIcon />} />
          <StatCard label="In progress" value={stats.inProgress} color="warning" />
          <StatCard label="Completed" value={stats.completed} color="success" />
          <StatCard label="Overdue" value={stats.overdue} color={stats.overdue ? 'error' : 'default'} />
        </Box>

        {continueItem && (
          <Card sx={{ p: 0, overflow: 'hidden', borderRadius: '20px' }}>
            <Box sx={{ height: 6, background: 'linear-gradient(90deg,#2563EB,#8B5CF6)' }} />
            <CardContent sx={{ p: 3 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
                <Avatar sx={{ width: 56, height: 56, bgcolor: 'primary.main', fontSize: 26 }}>
                  {CAT_EMOJI[continueItem.category] || '📚'}
                </Avatar>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="h6">{continueItem.title}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Welcome back! You're {continueItem.completionPercentage}% through this training.
                  </Typography>
                  <LinearProgress
                    variant="determinate"
                    value={continueItem.completionPercentage}
                    sx={{ mt: 1.5, height: 8, borderRadius: 5, maxWidth: 380 }}
                  />
                </Box>
                <Stack direction="row" spacing={1}>
                  <Button
                    variant="contained"
                    size="large"
                    startIcon={<PlayArrowIcon />}
                    onClick={() => nav(`/my-learning/${continueItem.assignmentId}`)}
                  >
                    Continue from Slide {continueItem.highestCompletedSlide + 1}
                  </Button>
                  <Button
                    variant="outlined"
                    onClick={() => nav(`/my-learning/${continueItem.assignmentId}?review=1`)}
                  >
                    Review from Beginning
                  </Button>
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        )}

        <Card>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
            {TABS.map((t) => (
              <Tab key={t} value={t} label={t === 'ALL' ? 'All' : t === 'NOT_STARTED' ? 'To Do' : prettyStatus(t)} />
            ))}
          </Tabs>
          <CardContent>
            <Stack spacing={1.5}>
              {filtered.map((t: any) => (
                <Card key={t.assignmentId} variant="outlined" sx={{ p: 2, borderRadius: '14px' }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
                    <Avatar sx={{ width: 42, height: 42, bgcolor: 'action.selected', fontSize: 20 }}>
                      {CAT_EMOJI[t.category] || '📚'}
                    </Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="subtitle1" fontWeight={700} noWrap>{t.title}</Typography>
                        {t.mandatory && <Chip label="Mandatory" size="small" color="primary" sx={{ height: 20, fontSize: 10, borderRadius: 1.5 }} />}
                      </Stack>
                      <Typography variant="caption" color="text.secondary">
                        {prettyStatus(t.category)} · {t.totalSlides} slides
                        {t.dueDate ? ` · due ${fmtDate(t.dueDate)}` : ''}
                        {t.certificateId ? ` · ${t.certificateId}` : ''}
                      </Typography>
                      <LinearProgress
                        variant="determinate"
                        value={t.completionPercentage}
                        sx={{ mt: 1, height: 6, borderRadius: 4, maxWidth: 260 }}
                      />
                    </Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <StatusChip status={t.status} />
                      {t.status !== 'COMPLETED' && (
                        <Button
                          size="small"
                          variant="contained"
                          onClick={() => nav(`/my-learning/${t.assignmentId}`)}
                        >
                          {t.status === 'IN_PROGRESS' ? 'Continue' : 'Start'}
                        </Button>
                      )}
                    </Stack>
                  </Stack>
                </Card>
              ))}
              {filtered.length === 0 && (
                <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                  Nothing here — all caught up! 🎉
                </Typography>
              )}
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Page>
  );
}

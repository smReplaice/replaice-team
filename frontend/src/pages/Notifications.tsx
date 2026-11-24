import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  FormControlLabel,
  IconButton,
  InputAdornment,
  MenuItem,
  Pagination,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import { api, apiError } from '../api/client';
import { Page, Loading, StatusChip, useFeedback, prettyStatus } from '../components/ui';
import { useNavigate } from 'react-router-dom';

const CATEGORIES = ['ALL', 'UNREAD', 'APPROVALS', 'TASKS', 'HR_UPDATES', 'ATTENDANCE', 'REIMBURSEMENTS', 'LEAVE', 'PERFORMANCE', 'SECURITY'];

export default function NotificationsPage() {
  const nav = useNavigate();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'all' | 'archived'>('all');

  const { data, isLoading } = useQuery({
    queryKey: ['notifications-page', tab, q, page, view],
    queryFn: () =>
      api
        .get('/notifications', {
          params: {
            filter: tab === 1 ? 'unread' : view,
            category: tab > 1 ? CATEGORIES[tab] : undefined,
            q: q || undefined,
            page,
            limit: 15,
          },
        })
        .then((r) => r.data),
  });
  const { data: prefs } = useQuery({
    queryKey: ['notification-prefs'],
    queryFn: () => api.get('/notifications/preferences').then((r) => r.data),
  });

  const act = useMutation({
    mutationFn: ({ path, method }: { path: string; method: 'patch' | 'post' }) => api[method](path),
    onSuccess: () => {
      queryClient.invalidateQueries();
      feedback.show('Done');
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const updatePref = useMutation({
    mutationFn: (entries: { eventType: string; emailEnabled?: boolean; inAppEnabled?: boolean }[]) =>
      api.patch('/notifications/preferences', { entries }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notification-prefs'] });
      feedback.show('Preferences saved');
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  return (
    <Page
      title="Notifications"
      subtitle="Complete history, filters and your delivery preferences"
      actions={
        <>
          <Button
            size="small"
            variant={view === 'archived' ? 'contained' : 'outlined'}
            onClick={() => { setView(view === 'all' ? 'archived' : 'all'); setPage(1); }}
          >
            {view === 'archived' ? 'Viewing archived' : 'Archived'}
          </Button>
          <Button
            size="small"
            startIcon={<DoneAllIcon />}
            onClick={() => act.mutate({ path: '/notifications/read-all', method: 'patch' })}
          >
            Mark all read
          </Button>
        </>
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        <Card>
          <Tabs value={tab} onChange={(_, v) => { setTab(v); setPage(1); }} variant="scrollable" sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
            {CATEGORIES.map((c) => (
              <Tab key={c} label={c === 'ALL' ? 'All' : c === 'UNREAD' ? 'Unread' : c.replace('_', ' ')} />
            ))}
          </Tabs>
          <CardContent>
            <TextField
              placeholder="Search notifications…"
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              size="small"
              sx={{ maxWidth: 360, mb: 2, display: 'block' }}
              InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>) }}
            />
            {isLoading ? (
              <Loading />
            ) : (
              <Stack spacing={1}>
                {(data?.items || []).map((n: any) => (
                  <Stack
                    key={n.id}
                    direction={{ xs: 'column', sm: 'row' }}
                    justifyContent="space-between"
                    spacing={1}
                    sx={{
                      p: 1.5,
                      borderRadius: 3,
                      bgcolor: n.readAt ? 'transparent' : 'action.hover',
                      border: '1px solid',
                      borderColor: 'divider',
                      cursor: n.actionUrl ? 'pointer' : 'default',
                    }}
                    onClick={() => {
                      if (!n.readAt) act.mutate({ path: `/notifications/${n.id}/read`, method: 'patch' });
                      if (n.actionUrl) nav(n.actionUrl);
                    }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography variant="subtitle2">{n.title}</Typography>
                      <Typography variant="body2" color="text.secondary">{n.message}</Typography>
                      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                        <StatusChip status={n.category} />
                        <Typography variant="caption" color="text.secondary">
                          {new Date(n.createdAt).toLocaleString('en-IN')}
                        </Typography>
                      </Stack>
                    </Box>
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      {!n.readAt && (
                        <Button size="small" onClick={(e) => { e.stopPropagation(); act.mutate({ path: `/notifications/${n.id}/read`, method: 'patch' }); }}>
                          Mark read
                        </Button>
                      )}
                      <Tooltip title="Archive">
                        <IconButton size="small" onClick={(e) => { e.stopPropagation(); act.mutate({ path: `/notifications/${n.id}/archive`, method: 'patch' }); }}>
                          <ArchiveOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </Stack>
                ))}
                {(data?.items || []).length === 0 && (
                  <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
                    Nothing here.
                  </Typography>
                )}
              </Stack>
            )}
            {data?.total > data?.limit && (
              <Pagination
                count={Math.ceil(data.total / data.limit)}
                page={data.page}
                onChange={(_, p) => setPage(p)}
                sx={{ mt: 2, justifyContent: 'center', display: 'flex' }}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            <Typography variant="subtitle1" gutterBottom>Notification preferences</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Choose what lands in your inbox. Security and employment notices are always delivered.
            </Typography>
            <Stack spacing={0.5}>
              {(prefs || []).map((p: any) => (
                <Stack key={p.eventType} direction="row" justifyContent="space-between" alignItems="center" sx={{ borderBottom: '1px solid', borderColor: 'divider', py: 1 }}>
                  <Typography variant="body2">{p.label}</Typography>
                  <Stack direction="row" spacing={1} alignItems="center">
                    {p.mandatory && <StatusChip status="MANDATORY" />}
                    <FormControlLabel
                      control={
                        <Checkbox
                          size="small"
                          checked={p.emailEnabled}
                          disabled={p.mandatory}
                          onChange={(e) => updatePref.mutate([{ eventType: p.eventType, emailEnabled: e.target.checked }])}
                        />
                      }
                      label={<Typography variant="caption">Email</Typography>}
                    />
                    <FormControlLabel
                      control={
                        <Checkbox
                          size="small"
                          checked={p.inAppEnabled}
                          disabled={p.mandatory}
                          onChange={(e) => updatePref.mutate([{ eventType: p.eventType, inAppEnabled: e.target.checked }])}
                        />
                      }
                      label={<Typography variant="caption">In-app</Typography>}
                    />
                  </Stack>
                </Stack>
              ))}
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Page>
  );
}


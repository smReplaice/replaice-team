import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Box,
  Button,
  Chip,
  Divider,
  Drawer,
  IconButton,
  Stack,
  Tab,
  Tabs,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import NotificationsIcon from '@mui/icons-material/Notifications';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import { api, apiBase, getAccessToken } from '../api/client';

const CATEGORY_FILTERS = ['ALL', 'UNREAD', 'APPROVALS', 'TASKS', 'HR_UPDATES', 'ATTENDANCE', 'REIMBURSEMENTS', 'LEAVE'];

const CATEGORY_ICON: Record<string, string> = {
  APPROVALS: '📝',
  TASKS: '✅',
  HR_UPDATES: '🏢',
  ATTENDANCE: '🕒',
  REIMBURSEMENTS: '💳',
  LEAVE: '🏖️',
  PERFORMANCE: '📈',
  SECURITY: '🔐',
};

function groupLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, today)) return 'Today';
  if (same(d, yesterday)) return 'Yesterday';
  return 'Earlier';
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/**
 * Header bell + notification drawer with realtime updates.
 * Subscribes to the SSE stream (/notifications/stream) and falls back to
 * 30s polling automatically when the connection drops.
 */
export default function NotificationBell() {
  const nav = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(0);

  const unread = useQuery({
    queryKey: ['notifications-unread'],
    queryFn: () => api.get('/notifications/unread-count').then((r) => r.data),
    refetchInterval: 30_000,
  });

  const { data } = useQuery({
    queryKey: ['notifications-drawer'],
    queryFn: () => api.get('/notifications?limit=40').then((r) => r.data),
    enabled: open,
    refetchInterval: open ? 15_000 : false,
  });

  // SSE realtime stream (auto-reconnects; polling above is the fallback)
  useEffect(() => {
    const token = getAccessToken();
    if (!token || typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let closed = false;
    const connect = () => {
      es = new EventSource(`${apiBase()}/notifications/stream?access_token=${encodeURIComponent(token)}`);
      es.addEventListener('notification', () => {
        queryClient.invalidateQueries({ queryKey: ['notifications-unread'] });
        queryClient.invalidateQueries({ queryKey: ['notifications-drawer'] });
      });
      es.onerror = () => {
        es?.close();
        if (!closed) setTimeout(connect, 8000); // retry; polling covers gaps
      };
    };
    connect();
    return () => {
      closed = true;
      es?.close();
    };
  }, [queryClient]);

  const markRead = useMutation({
    mutationFn: (id: string) => api.patch(`/notifications/${id}/read`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-unread'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-drawer'] });
    },
  });
  const markAll = useMutation({
    mutationFn: () => api.patch('/notifications/read-all'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-unread'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-drawer'] });
    },
  });
  const archive = useMutation({
    mutationFn: (id: string) => api.patch(`/notifications/${id}/archive`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications-drawer'] }),
  });

  const filter = tab === 1 ? 'unread' : tab > 1 ? CATEGORY_FILTERS[tab].toLowerCase() : undefined;
  const items = (data?.items || []).filter((n: any) => {
    if (filter === 'unread') return !n.readAt;
    if (filter) return n.category === filter;
    return true;
  });
  const groups = useMemo(() => {
    const out = new Map<string, any[]>();
    for (const n of items) {
      const g = groupLabel(n.createdAt);
      if (!out.has(g)) out.set(g, []);
      out.get(g)!.push(n);
    }
    return [...out.entries()];
  }, [items]);

  return (
    <>
      <Tooltip title="Notifications">
        <IconButton aria-label={`Notifications (${unread.data?.count ?? 0} unread)`} onClick={() => setOpen(true)}>
          <Badge badgeContent={unread.data?.count ?? 0} color="error">
            <NotificationsIcon />
          </Badge>
        </IconButton>
      </Tooltip>

      <Drawer
        anchor="right"
        open={open}
        onClose={() => setOpen(false)}
        sx={{ '& .MuiDrawer-paper': { width: isMobile ? '100%' : 400 } }}
      >
        <Stack sx={{ height: '100%' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 2.5, pt: 2.5, pb: 1 }}>
            <Typography variant="h6">Notifications</Typography>
            <Stack direction="row" spacing={0.5}>
              <Tooltip title="Mark all as read">
                <IconButton size="small" onClick={() => markAll.mutate()} disabled={!unread.data?.count}>
                  <DoneAllIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Button size="small" onClick={() => { setOpen(false); nav('/notifications'); }}>
                View all
              </Button>
            </Stack>
          </Stack>
          <Tabs
            value={tab}
            onChange={(_, v) => setTab(v)}
            variant="scrollable"
            scrollButtons={false}
            sx={{ px: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}
          >
            {CATEGORY_FILTERS.map((f) => (
              <Tab key={f} label={f === 'ALL' ? 'All' : f === 'UNREAD' ? 'Unread' : f.replace('_', ' ')} sx={{ minHeight: 44 }} />
            ))}
          </Tabs>
          <Box sx={{ overflowY: 'auto', flex: 1, px: 2, py: 1.5 }}>
            {groups.map(([label, list]) => (
              <Box key={label} sx={{ mb: 1.5 }}>
                <Typography variant="overline" color="text.secondary">{label}</Typography>
                {list.map((n: any) => (
                  <Stack
                    key={n.id}
                    direction="row"
                    spacing={1.5}
                    sx={{
                      p: 1.5,
                      my: 0.75,
                      borderRadius: 3,
                      cursor: n.actionUrl ? 'pointer' : 'default',
                      bgcolor: n.readAt ? 'transparent' : 'action.hover',
                      border: '1px solid',
                      borderColor: 'divider',
                      transition: 'background-color .2s',
                      '&:hover': { bgcolor: 'action.selected' },
                    }}
                    onClick={() => {
                      if (!n.readAt) markRead.mutate(n.id);
                      if (n.actionUrl) {
                        setOpen(false);
                        nav(n.actionUrl);
                      }
                    }}
                  >
                    <Box sx={{ fontSize: 20, lineHeight: 1.4 }}>{CATEGORY_ICON[n.category] || '🔔'}</Box>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        {!n.readAt && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main', flexShrink: 0 }} />}
                        <Typography variant="subtitle2" noWrap sx={{ flex: 1 }}>{n.title}</Typography>
                      </Stack>
                      <Typography variant="body2" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {n.message}
                      </Typography>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                        <Chip label={n.category.replace('_', ' ')} size="small" variant="outlined" sx={{ height: 20, fontSize: 10 }} />
                        <Typography variant="caption" color="text.secondary">{timeAgo(n.createdAt)}</Typography>
                        <Box sx={{ flex: 1 }} />
                        <IconButton
                          size="small"
                          aria-label="Archive notification"
                          onClick={(e) => { e.stopPropagation(); archive.mutate(n.id); }}
                        >
                          <ArchiveOutlinedIcon sx={{ fontSize: 15 }} />
                        </IconButton>
                      </Stack>
                    </Box>
                  </Stack>
                ))}
              </Box>
            ))}
            {items.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
                No notifications here 🎉
              </Typography>
            )}
          </Box>
          <Divider />
          <Typography variant="caption" color="text.secondary" sx={{ p: 1.5, textAlign: 'center' }}>
            Realtime via SSE · polling fallback every 30s
          </Typography>
        </Stack>
      </Drawer>
    </>
  );
}

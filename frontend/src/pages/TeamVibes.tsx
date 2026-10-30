import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Fab,
  IconButton,
  InputAdornment,
  MenuItem,
  Skeleton,
  Snackbar,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import LinkIcon from '@mui/icons-material/Link';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import { api, apiBase, apiError, getAccessToken } from '../api/client';
import { Page, useFeedback, EmptyState } from '../components/ui';
import heroBanner from '../assets/team-vibes-hero.jpg';
import { useAuth } from '../store/auth';

const TABS = [
  ['ALL', 'All Vibes'],
  ['THANK_YOU', 'Thank You'],
  ['GOOD_JOB', 'Good Job'],
  ['CELEBRATION', 'Celebrations'],
  ['MY_TEAM', 'My Team'],
  ['MINE', 'Received'],
  ['SENT', 'My Sent'],
];

const THEMES = [
  ['BIG_THANKS', '💙 Big Thanks'],
  ['ABSOLUTE_LEGEND', '🏆 Absolute Legend'],
  ['TEAM_PLAYER', '🤝 Team Player'],
  ['YOU_CRUSHED_IT', '🎉 You Crushed It'],
  ['PROBLEM_SOLVER', '⚡ Problem Solver'],
  ['INNOVATION_STAR', '✨ Innovation Star'],
  ['ABOVE_BEYOND', '🎗️ Above and Beyond'],
  ['LIFESAVER', '🛟 Lifesaver'],
];

const EMOJI_REACTIONS = ['👏', '❤️', '🎉', '🔥', '🙌'];
const THEME_GRADIENTS: Record<string, string> = {
  BIG_THANKS: 'linear-gradient(135deg,#2563EB,#60A5FA)',
  ABSOLUTE_LEGEND: 'linear-gradient(135deg,#B45309,#F5B942)',
  TEAM_PLAYER: 'linear-gradient(135deg,#7C3AED,#8B5CF6)',
  YOU_CRUSHED_IT: 'linear-gradient(135deg,#DB2777,#F472B6)',
  PROBLEM_SOLVER: 'linear-gradient(135deg,#1D4ED8,#3B82F6)',
  INNOVATION_STAR: 'linear-gradient(135deg,#0891B2,#06B6D4)',
  ABOVE_BEYOND: 'linear-gradient(135deg,#92400E,#F5B942)',
  LIFESAVER: 'linear-gradient(135deg,#DB2777,#2563EB)',
};
const THEME_LABELS: Record<string, string> = Object.fromEntries(THEMES);
const PAGE_SIZE = 10;

function relTime(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function PostSkeleton() {
  return (
    <Card sx={{ mb: 2 }}>
      <Box sx={{ height: 6, background: 'linear-gradient(135deg,#2563EB,#60A5FA)' }} />
      <CardContent>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Skeleton variant="circular" width={38} height={38} />
          <Box sx={{ flex: 1 }}>
            <Skeleton height={18} width="45%" />
            <Skeleton height={14} width="30%" />
          </Box>
        </Stack>
        <Skeleton height={16} sx={{ mt: 2 }} />
        <Skeleton height={16} width="80%" />
        <Skeleton height={26} sx={{ mt: 1.5 }} />
      </CardContent>
    </Card>
  );
}

export default function TeamVibesPage() {
  const nav = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [tab, setTab] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [sendOpen, setSendOpen] = useState(false);
  const [sendType, setSendType] = useState<'THANK_YOU' | 'GOOD_JOB'>('THANK_YOU');
  const [commentFor, setCommentFor] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [newCount, setNewCount] = useState(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const canGoodJob = user?.roles.some((r) => ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'].includes(r));

  const feed = useInfiniteQuery({
    queryKey: ['vibes-feed', tab, category],
    queryFn: ({ pageParam }) =>
      api
        .get('/team-vibes/feed', {
          params: { tab, category, limit: PAGE_SIZE, cursor: pageParam || undefined },
        })
        .then((r) => r.data),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  // dedupe across pages (guards against cursor edge overlaps)
  const posts = useMemo(() => {
    const seen = new Set<string>();
    const out: any[] = [];
    for (const page of feed.data?.pages || []) {
      for (const item of page.items || []) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  }, [feed.data]);

  // infinite scroll
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && feed.hasNextPage && !feed.isFetchingNextPage) {
          feed.fetchNextPage();
        }
      },
      { rootMargin: '300px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [feed.hasNextPage, feed.isFetchingNextPage, feed.fetchNextPage, feed.data]);

  // live updates: SSE 'vibes' events increment the pill; user opts in to load
  useEffect(() => {
    const token = getAccessToken();
    if (!token || typeof EventSource === 'undefined') return;
    let closed = false;
    let es: EventSource | null = null;
    const connect = () => {
      es = new EventSource(`${apiBase()}/notifications/stream?access_token=${encodeURIComponent(token)}`);
      const onVibes = () => setNewCount((c) => c + 1);
      es.addEventListener('vibes', onVibes);
      es.onerror = () => {
        es?.close();
        if (!closed) setTimeout(connect, 8000);
      };
    };
    connect();
    return () => {
      closed = true;
      es?.close();
    };
  }, []);
  const loadNew = () => {
    setNewCount(0);
    feed.refetch();
  };

  const { data: ideaLeaderboard } = useQuery({
    queryKey: ['idea-leaderboard'],
    queryFn: () => api.get('/ideas/leaderboard').then((r) => r.data),
  });
  const { data: ideaWinners } = useQuery({
    queryKey: ['idea-winners'],
    queryFn: () => api.get('/ideas/awards/winners').then((r) => r.data),
  });
  const { data: spark } = useQuery({
    queryKey: ['daily-motivation'],
    queryFn: () => api.get('/team-vibes/daily-motivation').then((r) => r.data),
    staleTime: 10 * 60_000,
  });
  const { data: leaderboard } = useQuery({
    queryKey: ['vibes-lb-preview'],
    queryFn: () => api.get('/team-vibes/leaderboard?period=month').then((r) => r.data),
  });
  const { data: challenges } = useQuery({
    queryKey: ['vibes-challenges'],
    queryFn: () => api.get('/team-vibes/challenges').then((r) => r.data),
  });
  const { data: dash } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get('/dashboard/me').then((r) => r.data),
  });
  const { data: people } = useQuery({
    queryKey: ['vibes-people'],
    queryFn: () => api.get('/employees').then((r) => r.data.filter((e: any) => e.id !== user?.employeeId && e.status !== 'EXITED')),
    enabled: sendOpen,
  });

  const [form, setForm] = useState({ recipientId: '', theme: 'BIG_THANKS', message: '' });
  const send = useMutation({
    mutationFn: () => api.post('/team-vibes/cards', { ...form, type: sendType }),
    onSuccess: () => {
      feedback.show('🎉 Recognition sent!');
      setSendOpen(false);
      setForm({ recipientId: '', theme: 'BIG_THANKS', message: '' });
      queryClient.invalidateQueries({ queryKey: ['vibes-feed'] });
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  // optimistic reaction with rollback
  const react = useMutation({
    mutationFn: ({ id, emoji }: { id: string; emoji: string }) =>
      api.post(`/team-vibes/cards/${id}/react`, { emoji }),
    onMutate: async ({ id, emoji }) => {
      const key = ['vibes-feed', tab, category];
      const prev = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old: any) => {
        if (!old?.pages) return old;
        return {
          ...old,
          pages: old.pages.map((p: any) => ({
            ...p,
            items: p.items.map((c: any) => {
              if (c.id !== id) return c;
              const mine = (c.reactions || []).find((r: any) => r.userId === user?.id);
              let reactions = c.reactions || [];
              if (mine?.emoji === emoji) reactions = reactions.filter((r: any) => r.userId !== user?.id);
              else if (mine) reactions = reactions.map((r: any) => (r.userId === user?.id ? { ...r, emoji } : r));
              else reactions = [...reactions, { userId: user?.id, emoji }];
              return { ...c, reactions };
            }),
          })),
        };
      });
      return { prev, key };
    },
    onError: (e, _v, ctx) => {
      if (ctx) queryClient.setQueryData(ctx.key, ctx.prev);
      feedback.show(apiError(e), true);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['vibes-feed'] }),
  });

  const comment = useMutation({
    mutationFn: (id: string) => api.post(`/team-vibes/cards/${id}/comments`, { body: commentText }),
    onSuccess: () => {
      setCommentFor(null);
      setCommentText('');
      queryClient.invalidateQueries({ queryKey: ['vibes-feed'] });
      feedback.show('Comment posted');
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const aiSuggest = useMutation({
    mutationFn: () =>
      api
        .get('/team-vibes/ai/suggest', {
          params: {
            recipientName: people?.find((p: any) => p.id === form.recipientId)?.fullName || 'your teammate',
            theme: form.theme,
          },
        })
        .then((r) => r.data),
    onSuccess: (d) => {
      setForm((f) => ({ ...f, message: d.suggestions[0] || f.message }));
      feedback.show(d.source === 'deepseek' ? 'AI suggestion added ✨' : 'Suggestion template added');
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const participate = useMutation({
    mutationFn: (id: string) => api.post(`/team-vibes/challenges/${id}/participate`),
    onSuccess: () => feedback.show('You are in! 🏅'),
    onError: (e) => feedback.show(apiError(e), true),
  });

  const report = async (c: any) => {
    try {
      await api.post('/helpdesk/tickets', {
        category: 'GENERAL',
        subject: `Reported recognition post (${c.id.slice(-6)})`,
        description: `Reported post: "${c.message.slice(0, 120)}…" — please review for appropriateness.`,
      });
      feedback.show('Reported to HR — thank you for keeping vibes healthy');
    } catch (e) {
      feedback.show(apiError(e), true);
    }
  };

  const copyLink = (c: any) => {
    const url = `${window.location.origin}/team-vibes?post=${c.id}`;
    navigator.clipboard?.writeText(url);
    feedback.show('Post link copied');
  };

  const podium = leaderboard?.categories?.TOP_RECOGNIZED?.slice(0, 3) || [];
  const medals = ['🥇', '🥈', '🥉'];
  const celebrations = [
    ...(dash?.celebration?.birthdays || []).map((b: any) => ({ icon: '🎂', name: b.name, note: 'Birthday this month', day: b.day })),
    ...(dash?.celebration?.anniversaries || []).map((a: any) => ({ icon: '🚀', name: a.name, note: a.years >= 1 ? `${a.years}-year work anniversary` : 'Work anniversary this month', day: a.day })),
  ].slice(0, 4);

  const Sidebar = (
    <Stack spacing={2} sx={{ position: 'sticky', top: 84, display: { xs: 'none', md: 'flex' } }}>
      <Card>
        <CardContent>
          <Typography variant="subtitle1" gutterBottom>🏆 This month's podium</Typography>
          <Stack spacing={1.25}>
            {podium.map((p: any, i: number) => (
              <Stack key={p.id} direction="row" spacing={1.25} alignItems="center" sx={{ cursor: 'pointer' }} onClick={() => nav(`/team-vibes/people/${p.employeeId}`)}>
                <Typography variant="h6">{medals[i]}</Typography>
                <Avatar sx={{ width: 32, height: 32, bgcolor: i === 0 ? '#F5B942' : i === 1 ? '#94A3B8' : '#CD7F32', color: '#0B1220', fontWeight: 800 }}>{p.name?.[0]}</Avatar>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={700} noWrap>{p.name}</Typography>
                  <Typography variant="caption" color="text.secondary">{p.score} pts</Typography>
                </Box>
              </Stack>
            ))}
            {podium.length === 0 && (
              <Stack spacing={1} alignItems="center" sx={{ py: 1.5, textAlign: 'center' }}>
                <Box sx={{ fontSize: 34 }} aria-hidden>🏆</Box>
                <Typography variant="body2" fontWeight={700}>
                  Your next team champion is waiting to be discovered 🏆
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Recognize someone today and start the celebration.
                </Typography>
                <Button size="small" variant="contained" onClick={() => { setSendType('THANK_YOU'); setSendOpen(true); }}>
                  Send Thanks
                </Button>
              </Stack>
            )}
          </Stack>
          <Button fullWidth size="small" sx={{ mt: 2 }} onClick={() => nav('/team-vibes/leaderboard')}>Full leaderboard</Button>
        </CardContent>
      </Card>
      {(challenges || []).length > 0 && (
        <Card>
          <CardContent>
            <Typography variant="subtitle1" gutterBottom>🎯 This Week's Challenge</Typography>
            {challenges.slice(0, 1).map((ch: any) => (
              <Stack key={ch._id || ch.id} spacing={1}>
                <Typography variant="body2" fontWeight={700}>{ch.title}</Typography>
                <Typography variant="caption" color="text.secondary">{ch.description}</Typography>
                <Chip label={`+${ch.points} pts`} color="primary" size="small" sx={{ alignSelf: 'flex-start', borderRadius: 2 }} />
                <Button size="small" variant="contained" onClick={() => participate.mutate(String(ch._id || ch.id))}>I'm in!</Button>
              </Stack>
            ))}
          </CardContent>
        </Card>
      )}
      {(ideaLeaderboard || []).length > 0 && (
        <Card>
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
              <Typography variant="subtitle1">💡 Innovation Corner</Typography>
              <Button size="small" onClick={() => nav('/ideas')}>Submit Your Idea</Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontStyle: 'italic' }}>
              Every great innovation starts with an idea. What's yours?
            </Typography>
            {(ideaWinners || []).length > 0 && (
              <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
                {ideaWinners.map((w: any) => (
                  <Stack key={w._id} alignItems="center" spacing={0.5} sx={{ flex: 1 }}>
                    <Typography sx={{ fontSize: 24 }}>{w.rank === 1 ? '🥇' : w.rank === 2 ? '🥈' : '🥉'}</Typography>
                    <Avatar sx={{ width: 36, height: 36, bgcolor: w.rank === 1 ? '#F5B942' : '#94A3B8', color: '#0B1220', fontWeight: 800 }}>
                      {w.employeeName?.[0]}
                    </Avatar>
                    <Typography variant="caption" fontWeight={700} noWrap>{w.employeeName}</Typography>
                  </Stack>
                ))}
              </Stack>
            )}
            <Stack spacing={0.75}>
              {(ideaLeaderboard || []).slice(0, 5).map((l: any, i: number) => (
                <Stack key={l.employeeId} direction="row" spacing={1} alignItems="center">
                  <Typography variant="caption" fontWeight={800} sx={{ width: 18 }}>{i + 1}.</Typography>
                  <Avatar sx={{ width: 22, height: 22, fontSize: 10, bgcolor: 'secondary.main' }}>{l.employeeName?.[0]}</Avatar>
                  <Typography variant="caption" noWrap sx={{ flex: 1 }}>{l.employeeName}</Typography>
                  <Chip label={`${l.submittedCount} ideas`} size="small" variant="outlined" sx={{ height: 18, fontSize: 10, borderRadius: 1 }} />
                </Stack>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}
      {celebrations.length > 0 && (
        <Card>
          <CardContent>
            <Typography variant="subtitle1" gutterBottom>🎉 Upcoming celebrations</Typography>
            <Stack spacing={0.75}>
              {celebrations.map((c, i) => (
                <Typography key={i} variant="body2" noWrap>{c.icon} <strong>{c.name}</strong> — {c.note}</Typography>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}
    </Stack>
  );

  return (
    <Page title="" subtitle="">
      {feedback.node}
      {/* hero — celebration banner, light overlay, dark text */}
      <Box
        sx={{
          position: 'relative',
          mb: 3,
          minHeight: { xs: 360, md: 300 },
          borderRadius: '24px',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          isolation: 'isolate',
          border: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Box
          component="img"
          src={heroBanner}
          alt=""
          aria-hidden="true"
          sx={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            objectPosition: { xs: '68% center', md: 'center center' },
            zIndex: -2,
          }}
        />
        <Box
          aria-hidden
          sx={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(90deg, rgba(240,246,255,0.96) 0%, rgba(240,246,255,0.88) 30%, rgba(240,246,255,0.30) 58%, transparent 85%)',
            zIndex: -1,
          }}
        />
        <Box sx={{ position: 'relative', width: { xs: '100%', md: '55%' }, p: { xs: 3, md: 4 } }}>
          <Typography variant="overline" sx={{ color: 'primary.main', fontWeight: 800, letterSpacing: 3, display: 'block' }}>
            TEAM VIBES 💙
          </Typography>
          <Typography variant="h3" fontWeight={800} sx={{ letterSpacing: '-0.5px', color: '#14213D' }}>
            Great Teams. Great Vibes. Epic Wins. 🚀
          </Typography>
          <Typography variant="h6" sx={{ mt: 1, fontWeight: 400, color: '#334155' }}>
            Appreciate the teamwork, celebrate the wins, and keep the good vibes going.
          </Typography>
          <Stack direction="row" spacing={1.5} sx={{ mt: 3 }} flexWrap="wrap" useFlexGap>
            <Button variant="contained" size="large" onClick={() => { setSendType('THANK_YOU'); setSendOpen(true); }}>
              💙 Send Thanks
            </Button>
            <Button variant="outlined" size="large" onClick={() => nav('/team-vibes/leaderboard')}>
              🏆 View Leaderboard
            </Button>
          </Stack>
          {spark && (
            <Card
              sx={{
                mt: 2.5,
                maxWidth: 480,
                px: 2,
                py: 1.25,
                borderRadius: '14px',
                bgcolor: 'rgba(255,255,255,0.82)',
                backdropFilter: 'blur(6px)',
                border: '1px solid rgba(37,99,235,0.25)',
              }}
            >
              <Typography variant="overline" sx={{ color: 'primary.main', fontWeight: 800, letterSpacing: 1.5 }}>
                Today's Spark ✨
              </Typography>
              <Typography variant="body2" sx={{ color: '#1E293B', mt: 0.25 }}>
                {spark.text}
              </Typography>
            </Card>
          )}
        </Box>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '2.2fr 1fr' }, gap: 3, alignItems: 'start' }}>
        <Stack spacing={2}>
          {/* composer */}
          <Card sx={{ p: 2 }}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Avatar sx={{ bgcolor: 'primary.main', width: 42, height: 42 }}>{user?.name?.[0]}</Avatar>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body1" fontWeight={600}>Who deserves a shoutout today? 💙</Typography>
                <Typography variant="caption" color="text.secondary">Make someone's day in 30 seconds</Typography>
              </Box>
              <Button variant="contained" onClick={() => { setSendType('THANK_YOU'); setSendOpen(true); }}>
                Send Thanks 💙
              </Button>
              {canGoodJob && (
                <Button variant="outlined" onClick={() => { setSendType('GOOD_JOB'); setSendOpen(true); }}>
                  Good Job 🏆
                </Button>
              )}
            </Stack>
          </Card>

          {/* filters */}
          <Card>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons={false} sx={{ px: 1.5, pt: 1 }}>
              {TABS.map(([k, label]) => (
                <Tab key={k} value={k} label={label} />
              ))}
            </Tabs>
            <TextField
              select
              size="small"
              label="Theme"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              sx={{ minWidth: 190, m: 1.5 }}
            >
              <MenuItem value="ALL">All themes</MenuItem>
              {THEMES.map(([k, l]) => (
                <MenuItem key={k} value={k}>{l}</MenuItem>
              ))}
            </TextField>
          </Card>

          {/* new posts pill */}
          {newCount > 0 && (
            <Box sx={{ position: 'sticky', top: 70, zIndex: 5, display: 'flex', justifyContent: 'center' }}>
              <Fab
                variant="extended"
                size="medium"
                color="primary"
                onClick={loadNew}
                sx={{ boxShadow: 6 }}
              >
                <AutoAwesomeIcon sx={{ mr: 1 }} /> New vibes ✨ {newCount}
              </Fab>
            </Box>
          )}

          {/* feed */}
          {feed.isLoading && <><PostSkeleton /><PostSkeleton /><PostSkeleton /></>}
          {posts.map((c: any) => {
            const visibleComments = (c.comments || []).filter((cm: any) => cm.status !== 'HIDDEN');
            const shown = expanded[c.id] ? visibleComments : visibleComments.slice(-2);
            return (
              <Card key={c.id}>
                <Box sx={{ height: 6, background: c.themeMeta?.gradient || 'linear-gradient(135deg,#2563EB,#60A5FA)' }} />
                <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <Avatar sx={{ bgcolor: c.sender.id === 'SYSTEM' ? 'secondary.main' : 'primary.main', width: 38, height: 38 }}>
                      {c.sender.fullName?.[0]}
                    </Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={700}>
                        <Box component="span" sx={{ cursor: 'pointer' }} onClick={() => c.sender.id !== 'SYSTEM' && nav(`/team-vibes/people/${c.sender.id}`)}>
                          {c.sender.fullName}
                        </Box>
                        {c.sender.id !== 'SYSTEM' && (
                          <>
                            {' → '}
                            <Box component="span" sx={{ cursor: 'pointer', color: 'primary.main' }} onClick={() => nav(`/team-vibes/people/${c.recipient.id}`)}>
                              {c.recipient.fullName}
                            </Box>
                          </>
                        )}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {relTime(c.publishedAt)} · {c.sender.designation}
                      </Typography>
                    </Box>
                    <Chip label={`${c.themeMeta?.emoji || ''} ${c.themeMeta?.label || c.theme}`} size="small" sx={{ borderRadius: 2, background: c.themeMeta?.gradient, color: '#fff' }} />
                  </Stack>
                  <Typography variant="body1" sx={{ my: 1.5, lineHeight: 1.6 }}>{c.message}</Typography>
                  <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                    {EMOJI_REACTIONS.map((e) => {
                      const count = (c.reactions || []).filter((r: any) => r.emoji === e).length;
                      const mine = (c.reactions || []).some((r: any) => r.emoji === e && r.userId === user?.id);
                      return (
                        <Chip
                          key={e}
                          label={`${e}${count ? ` ${count}` : ''}`}
                          size="small"
                          onClick={() => react.mutate({ id: c.id, emoji: e })}
                          sx={{ mr: 0.5, mb: 0.5, borderRadius: 2, transition: 'transform .15s', '&:hover': { transform: 'scale(1.1)' }, ...(mine ? { outline: '2px solid', outlineColor: 'primary.main' } : {}) }}
                        />
                      );
                    })}
                    <Box sx={{ flex: 1 }} />
                    <Tooltip title="Comments">
                      <IconButton size="small" onClick={() => { setCommentFor(c.id); setExpanded((x) => ({ ...x, [c.id]: true })); }}>
                        <ChatBubbleOutlineIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Typography variant="caption" color="text.secondary">{visibleComments.length}</Typography>
                    <Tooltip title="Copy link">
                      <IconButton size="small" onClick={() => copyLink(c)}>
                        <LinkIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Report to HR">
                      <IconButton size="small" onClick={() => report(c)}>
                        <FlagOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                  <Collapse in={!!expanded[c.id] && visibleComments.length > 0}>
                    <Stack spacing={0.5} sx={{ mt: 1.5 }}>
                      {shown.map((cm: any, i: number) => (
                        <Stack key={i} direction="row" spacing={1} alignItems="center">
                          <Avatar sx={{ width: 20, height: 20, fontSize: 11, bgcolor: 'secondary.main' }}>{cm.authorName?.[0]}</Avatar>
                          <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                            <strong>{cm.authorName}</strong> {cm.body}
                          </Typography>
                        </Stack>
                      ))}
                    </Stack>
                  </Collapse>
                </CardContent>
              </Card>
            );
          })}
          {!feed.isLoading && posts.length === 0 && (
            <Card sx={{ p: { xs: 3, md: 5 }, textAlign: 'center', borderRadius: '20px' }}>
              <Box sx={{ fontSize: 56, mb: 1 }} aria-hidden>🎉</Box>
              <Typography variant="h5" fontWeight={800} gutterBottom>
                Every great vibe starts somewhere 💙
              </Typography>
              <Typography variant="body1" color="text.secondary" sx={{ mb: 2.5 }}>
                Be the first to appreciate someone who made your day easier.
              </Typography>
              <Button variant="contained" size="large" onClick={() => { setSendType('THANK_YOU'); setSendOpen(true); }}>
                Send the First Thanks
              </Button>
            </Card>
          )}

          {/* infinite scroll sentinel */}
          <div ref={sentinelRef} style={{ height: 8 }} />
          {feed.isFetchingNextPage && <><PostSkeleton /><PostSkeleton /></>}
          {!feed.hasNextPage && posts.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
              You're all caught up — that's every vibe so far 💙
            </Typography>
          )}
        </Stack>

        {Sidebar}
      </Box>

      {/* mobile compact podium above feed */}
      <Box sx={{ display: { xs: 'block', md: 'none' }, mt: 2 }}>
        {podium.length > 0 && (
          <Card sx={{ p: 2 }}>
            <Stack direction="row" justifyContent="space-around">
              {podium.map((p: any, i: number) => (
                <Stack key={p.id} alignItems="center" spacing={0.5} onClick={() => nav(`/team-vibes/people/${p.employeeId}`)} sx={{ cursor: 'pointer' }}>
                  <Typography>{medals[i]}</Typography>
                  <Avatar sx={{ width: 34, height: 34, bgcolor: i === 0 ? '#F5B942' : '#94A3B8', color: '#0B1220', fontWeight: 800 }}>{p.name?.[0]}</Avatar>
                  <Typography variant="caption" fontWeight={700}>{p.name?.split(' ')[0]}</Typography>
                  <Typography variant="caption" color="text.secondary">{p.score} pts</Typography>
                </Stack>
              ))}
            </Stack>
          </Card>
        )}
      </Box>

      {/* composer dialog */}
      <Dialog open={sendOpen} onClose={() => setSendOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {sendType === 'THANK_YOU' ? 'Send some love 💙' : 'Give a Good Job 🏆'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Recognize" value={form.recipientId} onChange={(e) => setForm({ ...form, recipientId: e.target.value })} fullWidth>
              {(people || []).map((p: any) => (
                <MenuItem key={p.id} value={p.id}>{p.fullName} — {p.designation}</MenuItem>
              ))}
            </TextField>
            <TextField select label="Card design" value={form.theme} onChange={(e) => setForm({ ...form, theme: e.target.value })} fullWidth>
              {THEMES.map(([k, l]) => (
                <MenuItem key={k} value={k}>{l}</MenuItem>
              ))}
            </TextField>
            <TextField
              label="Your message (min 10 chars)"
              multiline
              minRows={3}
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
              fullWidth
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <Tooltip title="Suggest wording (AI)">
                      <IconButton size="small" onClick={() => aiSuggest.mutate()} disabled={aiSuggest.isPending}>
                        <AutoAwesomeIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </InputAdornment>
                ),
              }}
            />
            {sendType === 'GOOD_JOB' && (
              <Alert severity="info" sx={{ borderRadius: 3 }}>
                Good Job cards are formal manager/HR recognition and award leaderboard points.
              </Alert>
            )}
            {/* live preview — mirrors the published feed card */}
            <Box>
              <Typography variant="overline" color="text.secondary">Live preview</Typography>
              <Card sx={{ mt: 0.5 }}>
                <Box sx={{ height: 6, background: THEME_GRADIENTS[form.theme] || 'linear-gradient(135deg,#2563EB,#60A5FA)' }} />
                <CardContent sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1.25} alignItems="center">
                    <Avatar sx={{ bgcolor: 'primary.main', width: 36, height: 36 }}>{user?.name?.[0]}</Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={700} noWrap>
                        {user?.name} →{' '}
                        {people?.find((p: any) => p.id === form.recipientId)?.fullName || 'Select recipient'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {THEME_LABELS[form.theme] || form.theme} · preview
                      </Typography>
                    </Box>
                  </Stack>
                  <Typography variant="body2" sx={{ mt: 1.5, minHeight: 40, fontStyle: form.message ? 'normal' : 'italic' }}>
                    {form.message || 'Your appreciation message will appear here…'}
                  </Typography>
                  <Stack direction="row" spacing={0.5} sx={{ mt: 1, opacity: 0.5 }}>
                    {EMOJI_REACTIONS.map((e) => (
                      <Chip key={e} label={e} size="small" sx={{ borderRadius: 2 }} />
                    ))}
                  </Stack>
                </CardContent>
              </Card>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSendOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={send.isPending || !form.recipientId || form.message.trim().length < 10}
            onClick={() => send.mutate()}
          >
            Send 🎉
          </Button>
        </DialogActions>
      </Dialog>

      {/* comment dialog */}
      <Dialog open={!!commentFor} onClose={() => setCommentFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Add a comment</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth multiline minRows={2} value={commentText} onChange={(e) => setCommentText(e.target.value)} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCommentFor(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={commentText.trim().length < 1 || comment.isPending}
            onClick={() => commentFor && comment.mutate(commentFor)}
          >
            Post
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

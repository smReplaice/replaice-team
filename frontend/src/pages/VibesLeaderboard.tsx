import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Stack,
  Tab,
  Tabs,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { api } from '../api/client';
import { Page, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const CATEGORY_TABS = [
  ['TOP_RECOGNIZED', '🏅 Top Recognized'],
  ['TEAM_CHAMPIONS', '🤝 Team Champions'],
  ['CULTURE_CHAMPIONS', '💙 Culture Champions'],
];

const MEDALS = ['🥇', '🥈', '🥉'];
const PODIUM_COLORS = ['#F5B942', '#94A3B8', '#CD7F32'];

export default function VibesLeaderboardPage() {
  const nav = useNavigate();
  const { user } = useAuth();
  const [period, setPeriod] = useState<'month' | 'quarter' | 'year'>('month');
  const [category, setCategory] = useState('TOP_RECOGNIZED');

  const { data, isLoading } = useQuery({
    queryKey: ['vibes-lb', period],
    queryFn: () => api.get(`/team-vibes/leaderboard?period=${period}`).then((r) => r.data),
  });
  const { data: history } = useQuery({
    queryKey: ['vibes-lb-history'],
    queryFn: () => api.get('/team-vibes/leaderboard/history').then((r) => r.data),
  });

  if (isLoading || !data) return <Loading label="Tallying the vibes…" />;

  const rows = data.categories[category] || [];
  const podium = rows.slice(0, 3).filter((r: any) => r.employeeId || r.teamName);
  const myRow = rows.find((r: any) => r.employeeId === user?.employeeId);
  const isTeamCategory = category === 'TEAM_CHAMPIONS';

  return (
    <Page title="Leaderboard 🏆" subtitle="Recognition points reset per period — recognition never replaces performance reviews">
      <Stack spacing={3}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between">
          <ToggleButtonGroup
            exclusive
            value={period}
            onChange={(_, v) => v && setPeriod(v)}
            size="small"
          >
            <ToggleButton value="month">This Month</ToggleButton>
            <ToggleButton value="quarter">This Quarter</ToggleButton>
            <ToggleButton value="year">This Year</ToggleButton>
          </ToggleButtonGroup>
          <Card sx={{ px: 2, py: 1, bgcolor: myRow ? 'primary.main' : 'background.paper', color: myRow ? '#fff' : 'text.primary' }}>
            {myRow ? (
              <Typography variant="body2" fontWeight={700}>
                You're #{myRow.rank} this {period}. Keep making an impact! 🚀
              </Typography>
            ) : (
              <Typography variant="body2">
                Your next big moment could be around the corner. Keep showing up for your team! 💪
              </Typography>
            )}
          </Card>
        </Stack>

        <Card>
          <Tabs value={category} onChange={(_, v) => setCategory(v)} variant="scrollable" sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
            {CATEGORY_TABS.map(([k, label]) => (
              <Tab key={k} value={k} label={label} />
            ))}
          </Tabs>
          <CardContent>
            {podium.length > 0 && !isTeamCategory && (
              <Stack
                direction="row"
                justifyContent="center"
                alignItems="flex-end"
                spacing={3}
                sx={{
                  mb: 4,
                  p: 3,
                  borderRadius: '20px',
                  background: 'linear-gradient(180deg,rgba(245,185,66,0.10),rgba(11,18,32,0.05))',
                }}
              >
                {[1, 0, 2].map((displayIdx) => {
                  const p: any = podium[displayIdx];
                  if (!p) return null;
                  const heights = [120, 92, 76];
                  return (
                    <Stack key={p.id} alignItems="center" spacing={1} sx={{ cursor: 'pointer' }} onClick={() => p.employeeId && nav(`/team-vibes/people/${p.employeeId}`)}>
                      <Typography sx={{ fontSize: 30 }}>{MEDALS[displayIdx]}</Typography>
                      <Avatar
                        sx={{
                          width: displayIdx === 0 ? 74 : 58,
                          height: displayIdx === 0 ? 74 : 58,
                          fontSize: 26,
                          fontWeight: 800,
                          bgcolor: PODIUM_COLORS[displayIdx],
                          color: '#0B1220',
                          boxShadow: displayIdx === 0 ? '0 0 28px rgba(245,185,66,0.55)' : 'none',
                        }}
                      >
                        {p.name?.[0]}
                      </Avatar>
                      <Typography variant="body2" fontWeight={800} noWrap sx={{ maxWidth: 130 }}>{p.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{p.designation}</Typography>
                      <Box
                        sx={{
                          width: 92,
                          height: heights[displayIdx],
                          borderRadius: '12px 12px 0 0',
                          background: `linear-gradient(180deg,${PODIUM_COLORS[displayIdx]},rgba(11,18,32,0.15))`,
                          display: 'grid',
                          placeItems: 'center',
                        }}
                      >
                        <Typography fontWeight={800} color="#0B1220">{p.score}</Typography>
                      </Box>
                    </Stack>
                  );
                })}
              </Stack>
            )}

            <Stack spacing={1}>
              {rows.map((r: any) => {
                const mine = r.employeeId === user?.employeeId;
                return (
                  <Stack
                    key={r.id}
                    direction="row"
                    spacing={2}
                    alignItems="center"
                    sx={{
                      p: 1.5,
                      borderRadius: 3,
                      border: '1px solid',
                      borderColor: mine ? 'primary.main' : 'divider',
                      bgcolor: mine ? 'action.selected' : 'transparent',
                      cursor: !isTeamCategory && r.employeeId ? 'pointer' : 'default',
                    }}
                    onClick={() => !isTeamCategory && r.employeeId && nav(`/team-vibes/people/${r.employeeId}`)}
                  >
                    <Typography sx={{ width: 36, fontWeight: 800, color: r.rank <= 3 ? PODIUM_COLORS[r.rank - 1] : 'text.secondary' }}>
                      {r.rank <= 3 ? MEDALS[r.rank - 1] : `#${r.rank}`}
                    </Typography>
                    {!isTeamCategory && <Avatar sx={{ width: 34, height: 34, bgcolor: 'secondary.main' }}>{r.name?.[0]}</Avatar>}
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={700} noWrap>{isTeamCategory ? r.teamName : r.name}{mine ? ' (you)' : ''}</Typography>
                      {!isTeamCategory && (
                        <Typography variant="caption" color="text.secondary">{r.designation}</Typography>
                      )}
                    </Box>
                    {!isTeamCategory && (
                      <Stack direction="row" spacing={0.5}>
                        <Chip size="small" variant="outlined" label={`💙 ${r.thankYouCount || 0}`} sx={{ borderRadius: 2 }} />
                        <Chip size="small" variant="outlined" label={`🏆 ${r.goodJobCount || 0}`} sx={{ borderRadius: 2 }} />
                      </Stack>
                    )}
                    <Typography variant="body2" fontWeight={800} sx={{ minWidth: 64, textAlign: 'right' }}>
                      {r.score} pts
                    </Typography>
                  </Stack>
                );
              })}
              {rows.length === 0 && (
                <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
                  No {category === 'TEAM_CHAMPIONS' ? 'teams' : 'colleagues'} on the board yet — send some recognition!
                </Typography>
              )}
            </Stack>
          </CardContent>
        </Card>

        {(history || []).length > 0 && (
          <Card>
            <CardContent>
              <Typography variant="subtitle1" gutterBottom>📜 Hall of fame (finalized periods)</Typography>
              <Stack spacing={1}>
                {(history || []).slice(0, 8).map((h: any) => (
                  <Stack key={h.id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between">
                    <Typography variant="body2">
                      {new Date(h.startDate).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })} · {h.category.replace(/_/g, ' ').toLowerCase()}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {h.winners.map((w: any) => `${MEDALS[w.rank - 1]} ${w.name}`).join(' · ')}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </CardContent>
          </Card>
        )}
      </Stack>
    </Page>
  );
}

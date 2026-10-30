import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { Avatar, Box, Button, Card, CardContent, Chip, Stack, Typography } from '@mui/material';
import { api } from '../api/client';
import { Page, Loading, fmtDate } from '../components/ui';

export default function VibesProfilePage() {
  const { employeeId } = useParams();
  const nav = useNavigate();

  const { data, isLoading } = useQuery({
    queryKey: ['vibes-profile', employeeId],
    queryFn: () => api.get(`/team-vibes/recognition-profile/${employeeId}`).then((r) => r.data),
    enabled: !!employeeId,
  });

  if (isLoading || !data) return <Loading label="Loading recognition profile…" />;

  const p = data;
  const rarityColor: Record<string, string> = {
    COMMON: 'default',
    RARE: 'primary',
    EPIC: 'secondary',
    LEGENDARY: 'warning',
  };

  return (
    <Page
      title={p.employee.fullName}
      subtitle={`${p.employee.designation || '—'} · Recognition profile`}
      actions={
        <Button variant="contained" onClick={() => nav(`/team-vibes?send=${employeeId}`)}>
          Send Thanks 💙
        </Button>
      }
    >
      <Stack spacing={3}>
        <Card>
          <CardContent>
            <Stack direction="row" spacing={2} alignItems="center">
              <Avatar sx={{ width: 64, height: 64, fontSize: 26, bgcolor: 'primary.main' }}>
                {p.employee.fullName?.[0]}
              </Avatar>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4,1fr)' }, gap: 2, flex: 1 }}>
                {[
                  ['Total points', p.stats.total],
                  ['This month', p.stats.month],
                  ['This quarter', p.stats.quarter],
                  ['This year', p.stats.year],
                ].map(([label, v]) => (
                  <Box key={label as string}>
                    <Typography variant="overline" color="text.secondary">{label}</Typography>
                    <Typography variant="h5" fontWeight={800}>{String(v)}<Typography component="span" variant="caption" color="text.secondary"> pts</Typography></Typography>
                  </Box>
                ))}
              </Box>
            </Stack>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            <Typography variant="subtitle1" gutterBottom>🎖️ Badges ({p.badges.length})</Typography>
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
              {p.badges.map((b: any) => (
                <Card key={b.id} variant="outlined" sx={{ p: 1.5, minWidth: 150, textAlign: 'center' }}>
                  <Typography sx={{ fontSize: 34 }}>{b.emoji}</Typography>
                  <Typography variant="body2" fontWeight={800}>{b.name}</Typography>
                  <Chip size="small" color={rarityColor[b.rarity] as any} label={b.rarity} sx={{ mt: 0.5, borderRadius: 2 }} />
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                    {fmtDate(b.awardedAt)}
                  </Typography>
                </Card>
              ))}
              {p.badges.length === 0 && (
                <Typography variant="body2" color="text.secondary">No badges yet — the first one is always the sweetest.</Typography>
              )}
            </Stack>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            <Typography variant="subtitle1" gutterBottom>💌 Recent recognition received</Typography>
            <Stack spacing={1.5}>
              {p.cards.map((c: any) => (
                <Box key={c.id} sx={{ p: 1.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Chip
                      size="small"
                      label={`${c.themeMeta?.emoji} ${c.themeMeta?.label}`}
                      sx={{ borderRadius: 2, background: c.themeMeta?.gradient, color: '#fff' }}
                    />
                    <Typography variant="caption" color="text.secondary">
                      from {c.sender.fullName} · {fmtDate(c.createdAt)}
                    </Typography>
                  </Stack>
                  <Typography variant="body2" sx={{ mt: 1 }}>{c.message}</Typography>
                </Box>
              ))}
              {p.cards.length === 0 && (
                <Typography variant="body2" color="text.secondary">No public recognition yet.</Typography>
              )}
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </Page>
  );
}

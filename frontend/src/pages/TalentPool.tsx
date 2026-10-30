import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Box, Card, CardContent, Chip, Stack, TextField, Typography } from '@mui/material';
import { api } from '../api/client';
import { Page, Loading, prettyStatus } from '../components/ui';

export default function TalentPoolPage() {
  const [q, setQ] = useState('');
  const [skill, setSkill] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['talent-pool', q, skill],
    queryFn: () =>
      api.get('/recruitment/candidates', { params: { q: q || undefined, skill: skill || undefined } }).then((r) => r.data),
  });
  return (
    <Page title="Talent Pool" subtitle="Searchable candidate database — reuse past candidates for new roles">
      <Stack spacing={2} direction={{ xs: 'column', sm: 'row' }} sx={{ mb: 2 }}>
        <TextField label="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} sx={{ maxWidth: 320 }} fullWidth />
        <TextField label="Filter by skill" value={skill} onChange={(e) => setSkill(e.target.value)} sx={{ maxWidth: 220 }} fullWidth />
      </Stack>
      {isLoading && <Loading />}
      <Stack spacing={1.5}>
        {(data || []).map((c: any) => (
          <Card key={c.id}>
            <CardContent sx={{ p: 2 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
                <Avatar sx={{ bgcolor: 'secondary.main' }}>{c.fullName?.[0]}</Avatar>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={700}>{c.fullName}</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {c.currentDesignation || '—'} · {c.totalExperienceYears ?? '—'}y · {c.location || '—'}
                  </Typography>
                  <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                    {(c.skills || []).slice(0, 6).map((s: string) => (
                      <Chip key={s} label={s} size="small" variant="outlined" sx={{ height: 20, fontSize: 10 }} />
                    ))}
                  </Stack>
                </Box>
                <Stack alignItems="flex-end" spacing={0.5}>
                  <Chip label={prettyStatus(c.consentStatus)} size="small" />
                  <Typography variant="caption" color="text.secondary">
                    {c.applicationCount} application{c.applicationCount === 1 ? '' : 's'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {c.resumeVersions?.length || 0} resume(s) · source: {prettyStatus(c.sourceHistory?.[c.sourceHistory?.length - 1]?.sourceType || 'UNKNOWN')}
                  </Typography>
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        ))}
        {!isLoading && (data || []).length === 0 && (
          <Typography variant="body2" color="text.secondary">No candidates match.</Typography>
        )}
      </Stack>
    </Page>
  );
}

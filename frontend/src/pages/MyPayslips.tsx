import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogContent, DialogTitle, Grid, MenuItem,
  Paper, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import CreditCardIcon from '@mui/icons-material/CreditCard';
import { api, apiError } from '../api/client';
import { Page, useFeedback } from '../components/ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fmtDate = (d?: string | Date) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '—');

export default function MyPayslipsPage() {
  const feedback = useFeedback();
  const now = new Date();
  const [year, setYear] = useState<string>(String(now.getFullYear()));
  const [month, setMonth] = useState<string>('');
  const [previewId, setPreviewId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['my-payslips', year],
    queryFn: () => api.get('/payslips/mine', { params: { year: year || undefined } }).then((r) => r.data),
  });

  const getUrl = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'preview' | 'download' }) =>
      api.get(`/payslips/url/${id}`, { params: { action } }).then((r) => r.data),
    onSuccess: (d, v) => {
      if (v.action === 'download') {
        const a = document.createElement('a');
        a.href = d.url; a.download = d.fileName;
        document.body.appendChild(a); a.click(); a.remove();
      }
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const years = data?.grouped ? Object.keys(data.grouped).sort((a, b) => Number(b) - Number(a)) : [];

  return (
    <Page title="My Payslips" subtitle="Your published salary documents — preview, download, always private to you">
      <Stack spacing={3}>
        {isLoading ? (
          <Skeleton variant="rounded" height={160} />
        ) : data?.latest ? (
          <Card sx={{ borderRadius: 3, background: 'linear-gradient(120deg,#0B1220 0%,#152443 60%,#1D3A6E 100%)', color: '#fff' }}>
            <CardContent sx={{ p: 3 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                <CreditCardIcon sx={{ fontSize: 44 }} />
                <Box sx={{ flex: 1 }}>
                  <Typography variant="overline" sx={{ opacity: 0.8 }}>Latest payslip</Typography>
                  <Typography variant="h5" fontWeight={800}>{data.latest.monthName} {data.latest.year}</Typography>
                  <Typography variant="body2" sx={{ opacity: 0.85 }}>
                    Published {fmtDate(data.latest.publishedAt)} · {data.latest.fileName} · v{data.latest.version}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1}>
                  <Button variant="contained" startIcon={<PictureAsPdfIcon />} onClick={() => { setPreviewId(data.latest.id); getUrl.mutate({ id: data.latest.id, action: 'preview' }); }}>
                    Preview
                  </Button>
                  <Button variant="outlined" sx={{ color: '#fff', borderColor: 'rgba(255,255,255,.4)' }} startIcon={<DownloadIcon />}
                    onClick={() => getUrl.mutate({ id: data.latest.id, action: 'download' })}>
                    Download
                  </Button>
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        ) : (
          <Alert severity="info" sx={{ borderRadius: 3 }}>
            No payslips have been published for you yet. You'll get an email and notification the moment one is available —
            nothing is required from you.
          </Alert>
        )}

        <Stack direction="row" spacing={2} alignItems="center">
          <TextField select label="Year" value={year} onChange={(e) => { setYear(e.target.value); setMonth(''); }} sx={{ minWidth: 140 }} size="small">
            <MenuItem value="">All years</MenuItem>
            {years.map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
          </TextField>
          <TextField select label="Month" value={month} onChange={(e) => setMonth(e.target.value)} sx={{ minWidth: 150 }} size="small">
            <MenuItem value="">All months</MenuItem>
            {MONTHS.map((m, i) => <MenuItem key={m} value={i + 1}>{m}</MenuItem>)}
          </TextField>
        </Stack>

        {years.map((y) => (
          <Stack key={y} spacing={1.5}>
            <Typography variant="subtitle1" fontWeight={800}>{y}</Typography>
            <Grid container spacing={1.5}>
              {data.grouped[y].filter((p: any) => !month || String(p.month) === month).map((p: any) => (
                <Grid item xs={12} sm={6} md={4} lg={3} key={p.id}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <PictureAsPdfIcon color="error" />
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={800}>{p.monthName} {p.year}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">
                          Published {fmtDate(p.publishedAt)} · v{p.version}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">{p.fileName}</Typography>
                      </Box>
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                      <Button size="small" variant="outlined" onClick={() => { setPreviewId(p.id); getUrl.mutate({ id: p.id, action: 'preview' }); }}>Preview</Button>
                      <Button size="small" startIcon={<DownloadIcon />} onClick={() => getUrl.mutate({ id: p.id, action: 'download' })}>Download</Button>
                    </Stack>
                  </Paper>
                </Grid>
              ))}
            </Grid>
          </Stack>
        ))}

        {!isLoading && !years.length && year && (
          <Alert severity="info" sx={{ borderRadius: 3 }}>No published payslips for {year}.</Alert>
        )}
      </Stack>

      <Dialog open={!!previewId} onClose={() => setPreviewId(null)} maxWidth="lg" fullWidth>
        <DialogTitle>Payslip preview</DialogTitle>
        <DialogContent>
          {getUrl.data?.url && previewId ? (
            <Box component="iframe" src={getUrl.data.url} title="payslip" sx={{ width: '100%', height: '78vh', borderRadius: 2, border: '1px solid', borderColor: 'divider' }} />
          ) : (
            <Skeleton variant="rounded" height={500} />
          )}
        </DialogContent>
      </Dialog>
    </Page>
  );
}

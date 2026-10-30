import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridRenderCellParams } from '@mui/x-data-grid';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, prettyStatus, useFeedback } from '../components/ui';

export default function EmailAdminPage() {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [tab, setTab] = useState(0);
  const [editTpl, setEditTpl] = useState<any | null>(null);
  const [tplForm, setTplForm] = useState({ subject: '', html: '' });
  const [testTo, setTestTo] = useState('');
  const [deliveryQ, setDeliveryQ] = useState('');

  const { data: templates } = useQuery({
    queryKey: ['email-templates'],
    queryFn: () => api.get('/admin/email/templates').then((r) => r.data),
  });
  const { data: deliveries, isLoading: delLoading } = useQuery({
    queryKey: ['email-deliveries', deliveryQ],
    queryFn: () => api.get('/admin/email/deliveries', { params: { q: deliveryQ || undefined, limit: 50 } }).then((r) => r.data),
  });

  const saveTpl = useMutation({
    mutationFn: () => api.patch(`/admin/email/templates/${editTpl.id || editTpl._id}`, tplForm),
    onSuccess: () => {
      feedback.show('New template version saved');
      setEditTpl(null);
      queryClient.invalidateQueries({ queryKey: ['email-templates'] });
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const testSend = useMutation({
    mutationFn: () => api.post(`/admin/email/templates/${editTpl.id || editTpl._id}/test`, { to: testTo }),
    onSuccess: (r) => {
      feedback.show(`Test send → ${r.data.status}${r.data.error ? ` (${r.data.error})` : ''}`);
      queryClient.invalidateQueries({ queryKey: ['email-deliveries'] });
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const retry = useMutation({
    mutationFn: (id: string) => api.post(`/admin/email/deliveries/${id}/retry`),
    onSuccess: (r) => {
      feedback.show(`Retry → ${r.data.status}${r.data.error ? ` (${r.data.error})` : ''}`);
      queryClient.invalidateQueries({ queryKey: ['email-deliveries'] });
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const deliveryColumns: GridColDef[] = [
    { field: 'createdAt', headerName: 'When', width: 150, renderCell: (p) => new Date(p.value).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) },
    { field: 'recipientEmail', headerName: 'To', width: 210 },
    { field: 'templateKey', headerName: 'Template', width: 200, renderCell: (p) => prettyStatus(p.value || '—') },
    { field: 'subject', headerName: 'Subject', flex: 1, renderCell: (p) => <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.value}</span> },
    { field: 'attemptCount', headerName: 'Tries', width: 70, type: 'number' },
    {
      field: 'status',
      headerName: 'Status',
      width: 150,
      renderCell: (p: GridRenderCellParams) => <StatusChip status={p.value} />,
    },
    {
      field: '_',
      headerName: '',
      width: 100,
      sortable: false,
      renderCell: (p: any) =>
        ['FAILED', 'FAILED_TRANSIENT', 'SENDING', 'QUEUED'].includes(p.row.status) ? (
          <Button size="small" onClick={() => retry.mutate(p.row.id)}>
            Retry
          </Button>
        ) : null,
    },
  ];

  return (
    <Page
      title="Email Administration"
      subtitle="Beacon delivery pipeline · templates, versions, delivery log and retries"
    >
      {feedback.node}
      <Card>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
          <Tab label={`Templates (${templates?.length || 0})`} />
          <Tab label={`Deliveries (${deliveries?.total || 0})`} />
        </Tabs>
        <CardContent>
          {tab === 0 && (
            <Stack spacing={1.5}>
              <Alert severity="info" sx={{ borderRadius: 3 }}>
                Editing subject/body creates a new version — history is preserved. Test sends go through Beacon to the
                address you enter (recipient allowlist still applies in dev).
              </Alert>
              {(templates || []).map((t: any) => (
                <Stack key={t.id || t._id} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ borderBottom: '1px solid', borderColor: 'divider', pb: 1.5 }}>
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="subtitle2">{t.name}</Typography>
                      <Chip label={`v${t.version}`} size="small" variant="outlined" />
                      {!t.isActive && <StatusChip status="ARCHIVED" />}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {prettyStatus(t.templateKey)} · {t.subject}
                    </Typography>
                  </Box>
                  <Button
                    size="small"
                    onClick={() => {
                      setEditTpl(t);
                      setTplForm({ subject: t.subject, html: t.html });
                      setTestTo('');
                    }}
                  >
                    Edit / test
                  </Button>
                </Stack>
              ))}
            </Stack>
          )}
          {tab === 1 && (
            <Stack spacing={2}>
              <TextField
                label="Search by email, subject or template"
                value={deliveryQ}
                onChange={(e) => setDeliveryQ(e.target.value)}
                size="small"
                sx={{ maxWidth: 380 }}
              />
              <Box sx={{ height: 560 }}>
                <DataGrid
                  rows={deliveries?.items || []}
                  columns={deliveryColumns}
                  loading={delLoading}
                  disableRowSelectionOnClick
                  sx={{ border: 0 }}
                />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Statuses: Queued → Sending → Accepted (by Beacon — not proof of inbox delivery) / Skipped / Failed.
                Rendered email bodies are never exposed through this API.
              </Typography>
            </Stack>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editTpl} onClose={() => setEditTpl(null)} maxWidth="md" fullWidth>
        <DialogTitle>
          {editTpl?.name} — v{editTpl?.version}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Subject" value={tplForm.subject} onChange={(e) => setTplForm({ ...tplForm, subject: e.target.value })} fullWidth />
            <TextField
              label="HTML body"
              multiline
              minRows={12}
              value={tplForm.html}
              onChange={(e) => setTplForm({ ...tplForm, html: e.target.value })}
              fullWidth
              slotProps={{ input: { style: { fontFamily: 'monospace', fontSize: 12.5 } } }}
            />
            <Typography variant="caption" color="text.secondary">
              Variables: {(editTpl?.variables || []).map((v: string) => `{{${v}}}`).join(' · ')} — values are HTML-escaped at render time.
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField label="Send test to" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} size="small" sx={{ maxWidth: 300 }} />
              <Button variant="outlined" disabled={testSend.isPending || !testTo.includes('@')} onClick={() => testSend.mutate()}>
                Test send
              </Button>
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditTpl(null)}>Close</Button>
          <Button
            variant="contained"
            disabled={saveTpl.isPending || (tplForm.html === editTpl?.html && tplForm.subject === editTpl?.subject)}
            onClick={() => saveTpl.mutate()}
          >
            Save as new version
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}


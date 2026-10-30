import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';

export default function AnnouncementsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN'].includes(r));
  const [composerOpen, setComposerOpen] = useState(false);
  const [openPost, setOpenPost] = useState<any | null>(null);
  const [form, setForm] = useState({ title: '', body: '', priority: 'NORMAL' });

  const { data: announcements } = useQuery({
    queryKey: ['announcements'],
    queryFn: () => api.get('/announcements').then((r) => r.data),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => api.post(`/announcements/${id}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['announcements'] }),
  });

  const create = useMutation({
    mutationFn: () => api.post('/announcements', form),
    onSuccess: () => {
      feedback.show('Announcement published');
      setComposerOpen(false);
      setForm({ title: '', body: '', priority: 'NORMAL' });
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  return (
    <Page
      title="Announcements"
      subtitle="Company news, policy updates and events"
      actions={
        isHR && (
          <Button variant="contained" onClick={() => setComposerOpen(true)}>
            New announcement
          </Button>
        )
      }
    >
      {feedback.node}
      <Stack spacing={2}>
        {(announcements || []).map((a: any) => (
          <Card key={a.id} sx={{ p: 2.5, borderLeft: a.priority === 'HIGH' ? 4 : undefined, borderColor: a.priority === 'HIGH' ? 'error.main' : undefined }}>
            <Stack direction="row" justifyContent="space-between" spacing={2}>
              <Stack spacing={0.5} sx={{ flex: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="subtitle1">{a.title}</Typography>
                  {a.priority === 'HIGH' && <StatusChip status="HIGH" />}
                  {!a.read && <StatusChip status="NEW" />}
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>
                  {a.body}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {fmtDate(a.createdAt)}
                </Typography>
              </Stack>
              {a.requireReadReceipt && !a.read && (
                <Button size="small" variant="contained" onClick={() => markRead.mutate(a.id)}>
                  Mark as read
                </Button>
              )}
            </Stack>
          </Card>
        ))}
        {(announcements || []).length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No announcements yet.
          </Typography>
        )}
      </Stack>

      <Dialog open={composerOpen} onClose={() => setComposerOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>New announcement</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} fullWidth />
            <TextField select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} fullWidth>
              {['LOW', 'NORMAL', 'HIGH'].map((p) => (
                <MenuItem key={p} value={p}>
                  {p}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Message" multiline minRows={4} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setComposerOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={create.isPending || form.title.length < 3 || form.body.length < 5} onClick={() => create.mutate()}>
            Publish
          </Button>
        </DialogActions>
      </Dialog>
      {openPost && null}
    </Page>
  );
}

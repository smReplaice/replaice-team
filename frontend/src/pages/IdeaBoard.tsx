import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Avatar, Box, Button, Card, CardContent, Chip, Dialog, DialogActions,
  DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, Tab, Tabs,
  TextField, Tooltip, Typography,
} from '@mui/material';
import LightbulbIcon from '@mui/icons-material/Lightbulb';
// banner served from public directory — drop ideaboard.png into frontend/public/
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const CATEGORIES = ['AI_ML', 'PRODUCT_INNOVATION', 'PROCESS_IMPROVEMENT', 'AUTOMATION', 'CUSTOMER_EXPERIENCE', 'COST_OPTIMIZATION', 'OTHER'];
const TABS = [
  { key: 'ALL', label: 'All' },
  { key: 'SUBMITTED', label: 'New' },
  { key: 'UNDER_REVIEW', label: 'Under Review' },
  { key: 'CHANGES_REQUESTED', label: 'Changes Needed' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'IMPLEMENTED', label: 'Implemented' },
  { key: 'DRAFT', label: 'My Drafts' },
];

export default function IdeaBoardPage() {
  const nav = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [tab, setTab] = useState('ALL');
  const [submitOpen, setSubmitOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<{ storageKey: string; fileName: string; mimeType: string }[]>([]);
  const [form, setForm] = useState({
    title: '', problemStatement: '', proposedSolution: '', businessValue: '',
    category: 'OTHER', relatedProject: '', prototypeUrl: '', referenceUrls: '',
  });

  const isReviewer = user?.roles.some((r) => ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));
  const isDirector = user?.roles.some((r) => ['SUPER_ADMIN', 'LEADERSHIP'].includes(r));

  const { data: stats } = useQuery({ queryKey: ['idea-stats'], queryFn: () => api.get('/ideas/stats').then((r) => r.data) });
  const { data: ideas, isLoading } = useQuery({
    queryKey: ['ideas', tab],
    queryFn: () => api.get(`/ideas${tab !== 'ALL' ? `?status=${tab}` : ''}`).then((r) => r.data),
  });
  const { data: detail } = useQuery({
    queryKey: ['idea', detailId],
    queryFn: () => api.get(`/ideas/${detailId}`).then((r) => r.data),
    enabled: !!detailId,
  });
  const { data: winners } = useQuery({
    queryKey: ['idea-winners'],
    queryFn: () => api.get('/ideas/awards/winners').then((r) => r.data),
  });

  const uploadPdf = async (file: File) => {
    if (file.type !== 'application/pdf') {
      feedback.show('Only PDF files are supported', true);
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      feedback.show('Maximum file size is 20MB', true);
      return;
    }
    try {
      const presign = await api.post('/uploads/presign', {
        fileName: file.name, contentType: 'application/pdf', purpose: 'documents',
      });
      if (presign.data.url) {
        await fetch(presign.data.url, { method: 'PUT', body: file, headers: { 'Content-Type': 'application/pdf' } });
      }
      setAttachments((a) => [...a, { storageKey: presign.data.key, fileName: file.name, mimeType: 'application/pdf' }]);
      feedback.show(`📎 ${file.name} attached`);
    } catch (e) {
      feedback.show(apiError(e), true);
    }
  };

  const submit = useMutation({
    mutationFn: (publish: boolean) => api.post('/ideas', { ...form, attachments, referenceUrls: form.referenceUrls.split(',').map((s) => s.trim()).filter(Boolean), submit: publish }),
    onSuccess: (_r, publish) => {
      feedback.show(publish ? '🎉 Idea submitted for review!' : 'Draft saved');
      setSubmitOpen(false);
      setForm({ title: '', problemStatement: '', proposedSolution: '', businessValue: '', category: 'OTHER', relatedProject: '', prototypeUrl: '', referenceUrls: '' });
      setAttachments([]);
      queryClient.invalidateQueries();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const act = useMutation({
    mutationFn: ({ id, action, comment }: { id: string; action: string; comment?: string }) =>
      api.post(`/ideas/${id}/transition`, { action, comment }),
    onSuccess: () => { feedback.show('Done'); queryClient.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const resubmit = useMutation({
    mutationFn: (id: string) => api.post(`/ideas/${id}/resubmit`),
    onSuccess: () => { feedback.show('Resubmitted for review'); queryClient.invalidateQueries(); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading) return <Loading label="Loading ideas…" />;

  return (
    <Page title="" subtitle=""
      actions={
        <Button variant="contained" size="large" startIcon={<LightbulbIcon />} onClick={() => setSubmitOpen(true)}>
          Submit Your Idea
        </Button>
      }
    >
      {feedback.node}
      <Stack spacing={3}>
        {/* banner */}
        <Box
          sx={{
            position: 'relative', mb: 3, minHeight: { xs: 280, md: 240 }, borderRadius: '24px',
            overflow: 'hidden', display: 'flex', alignItems: 'center', isolation: 'isolate',
            border: '1px solid', borderColor: 'divider',
          }}
        >
          <Box component="img" src='/ideaboard.png?v=2' alt="" aria-hidden
            sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', zIndex: -2 }} />
          <Box aria-hidden sx={{
            position: 'absolute', inset: 0, zIndex: -1,
            background: 'linear-gradient(90deg, rgba(240,246,255,0.97) 0%, rgba(240,246,255,0.90) 35%, rgba(240,246,255,0.35) 65%, transparent 90%)',
          }} />
          <Box sx={{ position: 'relative', width: { xs: '100%', md: '55%' }, p: { xs: 3, md: 4 } }}>
            <Typography variant="overline" sx={{ color: 'primary.main', fontWeight: 800, letterSpacing: 3, display: 'block' }}>
              IDEA BOARD 💡
            </Typography>
            <Typography variant="h3" fontWeight={800} sx={{ color: '#14213D', letterSpacing: '-0.5px' }}>
              Every great innovation starts with an idea. What's yours?
            </Typography>
            <Typography variant="h6" sx={{ mt: 1, fontWeight: 400, color: '#334155' }}>
              Share your ideas, get feedback, and shape the future of Replaice.
            </Typography>
            <Button variant="contained" size="large" startIcon={<LightbulbIcon />} sx={{ mt: 2 }} onClick={() => setSubmitOpen(true)}>
              Submit Your Idea
            </Button>
          </Box>
        </Box>

        {/* stats */}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(5,1fr)' }, gap: 2 }}>
          <StatCard label="Total ideas" value={stats?.total ?? '—'} />
          <StatCard label="Awaiting review" value={stats?.awaitingReview ?? '—'} color="warning" />
          <StatCard label="Changes needed" value={stats?.changesRequested ?? '—'} color="warning" />
          <StatCard label="Approved" value={stats?.approved ?? '—'} color="success" />
          <StatCard label="Implemented" value={stats?.implemented ?? '—'} color="success" />
        </Box>

        {/* quarterly winners */}
        {winners?.length > 0 && (
          <Card sx={{ p: 3, borderRadius: '20px', background: 'linear-gradient(120deg,#FFFBEB,#F5F8FF)' }}>
            <Typography variant="h6" gutterBottom>🏆 Quarterly Innovation Awards</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3}>
              {winners.map((w: any) => (
                <Stack key={w._id} alignItems="center" spacing={1} sx={{ flex: 1 }}>
                  <Typography sx={{ fontSize: 40 }}>{w.rank === 1 ? '🥇' : w.rank === 2 ? '🥈' : '🥉'}</Typography>
                  <Avatar sx={{ width: 52, height: 52, bgcolor: w.rank === 1 ? '#F5B942' : w.rank === 2 ? '#94A3B8' : '#CD7F32', color: '#0B1220', fontWeight: 800 }}>
                    {w.employeeName?.[0]}
                  </Avatar>
                  <Typography variant="body2" fontWeight={800}>{w.employeeName}</Typography>
                  <Typography variant="caption" color="text.secondary">{w.caption}</Typography>
                </Stack>
              ))}
            </Stack>
          </Card>
        )}

        {/* ideas list */}
        <Card>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: '1px solid', borderColor: 'divider', px: 2, pt: 1 }}>
            {TABS.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
          </Tabs>
          <CardContent>
            <Stack spacing={1.5}>
              {(ideas || []).map((idea: any) => (
                <Card key={idea.id} variant="outlined" sx={{ p: 2, borderRadius: '14px', cursor: 'pointer' }} onClick={() => setDetailId(idea.id)}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="caption" fontWeight={800}>{idea.ideaNumber}</Typography>
                        <Typography variant="subtitle1" fontWeight={700} noWrap>{idea.title}</Typography>
                      </Stack>
                      <Typography variant="caption" color="text.secondary" noWrap display="block">
                        {prettyStatus(idea.category)} · {idea.employeeName} · {fmtDate(idea.createdAt)}
                        {idea.rating?.overall ? ` · ⭐ ${idea.rating.overall}/5` : ''}
                      </Typography>
                    </Box>
                    <StatusChip status={idea.status} />
                  </Stack>
                </Card>
              ))}
              {(ideas || []).length === 0 && (
                <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                  No ideas yet — be the first to share yours! 💡
                </Typography>
              )}
            </Stack>
          </CardContent>
        </Card>
      </Stack>

      {/* submit dialog */}
      <Dialog open={submitOpen} onClose={() => setSubmitOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Submit your idea 💡</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Idea title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} fullWidth required />
            <TextField select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} fullWidth>
              {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{prettyStatus(c)}</MenuItem>)}
            </TextField>
            <TextField label="Problem statement — what problem does this solve?" multiline minRows={3} value={form.problemStatement} onChange={(e) => setForm({ ...form, problemStatement: e.target.value })} fullWidth required />
            <TextField label="Proposed solution — how would you solve it?" multiline minRows={3} value={form.proposedSolution} onChange={(e) => setForm({ ...form, proposedSolution: e.target.value })} fullWidth required />
            <TextField label="Expected business value" multiline minRows={2} value={form.businessValue} onChange={(e) => setForm({ ...form, businessValue: e.target.value })} fullWidth required />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Related project/product (optional)" value={form.relatedProject} onChange={(e) => setForm({ ...form, relatedProject: e.target.value })} fullWidth />
              <TextField label="Prototype URL (optional)" value={form.prototypeUrl} onChange={(e) => setForm({ ...form, prototypeUrl: e.target.value })} fullWidth />
            </Stack>
            <TextField label="Reference URLs (comma-separated, optional)" value={form.referenceUrls} onChange={(e) => setForm({ ...form, referenceUrls: e.target.value })} fullWidth />
            <Button variant="outlined" component="label" sx={{ py: 2, borderStyle: 'dashed' }} fullWidth>
              {attachments.length ? `📎 ${attachments.length} PDF${attachments.length > 1 ? 's' : ''} attached` : '📎 Attach PDF presentation (optional, max 20MB)'}
              <input type="file" hidden accept=".pdf,application/pdf" onChange={async (e) => {
                for (const f of e.target.files || []) await uploadPdf(f);
              }} />
            </Button>
            {attachments.length > 0 && (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {attachments.map((a) => (
                  <Chip key={a.storageKey} label={a.fileName} onDelete={() => setAttachments(attachments.filter((x) => x !== a))} size="small" color="primary" variant="outlined" sx={{ borderRadius: 2 }} />
                ))}
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSubmitOpen(false)}>Cancel</Button>
          <Button disabled={submit.isPending} onClick={() => submit.mutate(false)}>Save draft</Button>
          <Button variant="contained" disabled={submit.isPending || !form.title || !form.problemStatement || !form.proposedSolution || !form.businessValue} onClick={() => submit.mutate(true)}>
            Submit for review
          </Button>
        </DialogActions>
      </Dialog>

      {/* detail drawer */}
      <Dialog open={!!detailId} onClose={() => setDetailId(null)} maxWidth="md" fullWidth>
        {detail && (
          <>
            <DialogTitle>
              <Stack direction="row" spacing={1} alignItems="center">
                <Chip label={detail.ideaNumber} size="small" variant="outlined" />
                <Typography variant="h6" component="span">{detail.title}</Typography>
                <StatusChip status={detail.status} size="small" />
              </Stack>
            </DialogTitle>
            <DialogContent>
              <Stack spacing={2}>
                <Stack direction="row" spacing={1}>
                  <Chip label={prettyStatus(detail.category)} size="small" />
                  <Typography variant="caption" color="text.secondary">
                    by {detail.employeeName} · {fmtDate(detail.createdAt)}
                    {detail.rating?.overall ? ` · rated ${detail.rating.overall}/5` : ''}
                  </Typography>
                </Stack>
                {[
                  ['Problem', detail.problemStatement],
                  ['Proposed Solution', detail.proposedSolution],
                  ['Business Value', detail.businessValue],
                ].map(([l, v]: any) => (
                  <Box key={l}>
                    <Typography variant="overline" color="text.secondary">{l}</Typography>
                    <Typography variant="body2">{v}</Typography>
                  </Box>
                ))}
                {detail.prototypeUrl && (
                  <Button href={detail.prototypeUrl} target="_blank" size="small">Open prototype ↗</Button>
                )}
                {(detail.attachments || []).length > 0 && (
                  <Box>
                    <Typography variant="overline" color="text.secondary">Attached documents</Typography>
                    <Stack spacing={0.5}>
                      {detail.attachments.map((att: any, i: number) => (
                        <Button
                          key={i} size="small" variant="outlined" sx={{ justifyContent: 'flex-start', borderRadius: 2 }}
                          onClick={() => api.get(`/uploads/url/${encodeURIComponent(att.storageKey)}`).then((r) => window.open(r.data.url, '_blank')).catch(() => feedback.show('Preview unavailable', true))}
                        >
                          📄 {att.fileName}
                        </Button>
                      ))}
                    </Stack>
                  </Box>
                )}
                {detail.requestedChanges && (
                  <Card variant="outlined" sx={{ p: 2, borderRadius: '12px', border: '1px solid', borderColor: 'warning.main' }}>
                    <Typography variant="subtitle2" color="warning.main">✏️ Changes requested</Typography>
                    <Typography variant="body2">{detail.requestedChanges.comment}</Typography>
                  </Card>
                )}
                {detail.feedback?.length > 0 && (
                  <Box>
                    <Typography variant="overline" color="text.secondary">Review feedback</Typography>
                    <Stack spacing={1}>
                      {detail.feedback.map((f: any, i: number) => (
                        <Card key={i} variant="outlined" sx={{ p: 1.5, borderRadius: '10px' }}>
                          <Typography variant="body2">{f.comment}</Typography>
                          <Typography variant="caption" color="text.secondary">{fmtDate(f.at)}</Typography>
                        </Card>
                      ))}
                    </Stack>
                  </Box>
                )}
                {detail.implementationPlan?.ownerId && (
                  <Box>
                    <Typography variant="overline" color="text.secondary">Implementation</Typography>
                    <Stack spacing={0.5}>
                      <Typography variant="body2">Start: {detail.implementationPlan.startDate} → Target: {detail.implementationPlan.targetDate}</Typography>
                      <LinearProgress variant="determinate" value={detail.implementationPlan.progress || 0} sx={{ height: 7, borderRadius: 4 }} />
                    </Stack>
                  </Box>
                )}
                {detail.statusHistory?.length > 0 && (
                  <Box>
                    <Typography variant="overline" color="text.secondary">Status history</Typography>
                    <Stack spacing={0.5}>
                      {detail.statusHistory.map((h: any, i: number) => (
                        <Typography key={i} variant="caption" color="text.secondary">
                          {prettyStatus(h.status)} · {fmtDate(h.at)}{h.comment ? ` — ${h.comment}` : ''}
                        </Typography>
                      ))}
                    </Stack>
                  </Box>
                )}
              </Stack>
            </DialogContent>
            <DialogActions>
              {/* employee actions */}
              {String(detail.employeeId) === user?.employeeId && detail.status === 'CHANGES_REQUESTED' && (
                <Button variant="contained" color="success" onClick={() => { resubmit.mutate(detail.id); setDetailId(null); }}>
                  Resubmit
                </Button>
              )}
              {/* reviewer actions */}
              {isReviewer && ['SUBMITTED', 'RESUBMITTED'].includes(detail.status) && (
                <Button variant="contained" onClick={() => { act.mutate({ id: detail.id, action: 'REVIEW' }); setDetailId(null); }}>
                  Start review
                </Button>
              )}
              {isReviewer && detail.status === 'UNDER_REVIEW' && (
                <>
                  <Button variant="outlined" color="warning" onClick={() => { act.mutate({ id: detail.id, action: 'REQUEST_CHANGES', comment: 'Please refine your proposal' }); setDetailId(null); }}>
                    Request changes
                  </Button>
                  <Button variant="contained" color="error" onClick={() => { act.mutate({ id: detail.id, action: 'REJECT', comment: 'Not feasible at this time' }); setDetailId(null); }}>
                    Reject
                  </Button>
                  <Button variant="contained" color="success" onClick={() => { act.mutate({ id: detail.id, action: 'APPROVE', comment: 'Great idea — approved!' }); setDetailId(null); }}>
                    Approve
                  </Button>
                </>
              )}
              <Button onClick={() => setDetailId(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Page>
  );
}

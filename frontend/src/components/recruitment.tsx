/**
 * Shared recruitment components — the SINGLE implementation reused by
 * Talent Pool, Recruitment workspace and Interview Calendar.
 * No page may define its own copy of these.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Avatar, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem,
  Paper, Rating, Stack, TextField, Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { StatusChip, useFeedback } from './ui';

const TZ = 'Asia/Kolkata';
const pretty = (s?: string) => (s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const initials = (name?: string) => (name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const fmtDate = (d?: string | Date) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

// ================= candidate profile (reused everywhere) =================

export function CandidateProfileDrawer({ id, onClose, onAddToRole }: { id: string; onClose: () => void; onAddToRole?: (c: any) => void }) {
  const feedback = useFeedback();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState(0);
  const [resumeUrl, setResumeUrl] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const { data: c, isLoading } = useQuery({
    queryKey: ['candidate', id],
    queryFn: () => api.get(`/recruitment/candidates/${id}`).then((r) => r.data),
  });
  const loadResume = useMutation({
    mutationFn: () => api.get(`/recruitment/candidates/${id}/resume-url`).then((r) => r.data),
    onSuccess: (d) => setResumeUrl(d.url),
    onError: (e) => feedback.show(apiError(e), true),
  });
  const addNote = useMutation({
    mutationFn: () => api.post(`/recruitment/candidates/${id}/note`, { text: note }),
    onSuccess: () => { setNote(''); feedback.show('Note added'); queryClient.invalidateQueries({ queryKey: ['candidate', id] }); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const timelineIcon: Record<string, string> = { CREATED: '➕', SOURCE: '🔍', RESUME: '📄', NOTE: '📝', STAGE: '➡️', INTERVIEW: '🗓️' };

  return (
    <Dialog open onClose={onClose} fullScreen={false} maxWidth="md" fullWidth
      sx={{ '& .MuiDialog-paper': { height: '85vh', m: 2 } }}>
      <DialogTitle>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Avatar sx={{ bgcolor: 'secondary.main', width: 44, height: 44, fontWeight: 800 }}>{initials(c?.fullName)}</Avatar>
          <Box sx={{ flex: 1 }}>
            {isLoading ? 'Loading…' : (
              <>
                <Typography variant="h6" fontWeight={800}>{c.fullName}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {c.currentDesignation || '—'}{c.currentCompany ? ` @ ${c.currentCompany}` : ''} · {c.totalExperienceYears ?? '?'} yrs · {c.location || '—'}
                </Typography>
              </>
            )}
          </Box>
          {onAddToRole && c && <Button variant="contained" onClick={() => onAddToRole(c)}>Add to role</Button>}
          <Button onClick={onClose}>Close</Button>
        </Stack>
      </DialogTitle>
      <DialogContent>
        {isLoading || !c ? <Typography>Loading…</Typography> : (
          <Stack spacing={2}>
            {c.aiSummary && <Alert severity="info" sx={{ borderRadius: 2 }}>🤖 {c.aiSummary}</Alert>}
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              {(c.skills || []).map((s: string) => <Chip key={s} label={s} size="small" sx={{ height: 22, bgcolor: 'action.selected' }} />)}
              {(c.tags || []).map((t: string) => <Chip key={t} label={`#${t}`} size="small" variant="outlined" color="secondary" />)}
            </Stack>
            <Grid container spacing={1}>
              <Grid item xs={6} sm={3}><Typography variant="caption" display="block" color="text.secondary">Email</Typography><b style={{ fontSize: 13 }}>{c.email}</b></Grid>
              <Grid item xs={6} sm={3}><Typography variant="caption" display="block" color="text.secondary">Phone</Typography><b style={{ fontSize: 13 }}>{c.phone || '—'}</b></Grid>
              <Grid item xs={6} sm={3}><Typography variant="caption" display="block" color="text.secondary">Expected CTC</Typography><b style={{ fontSize: 13 }}>{c.expectedCtc ? `₹${(c.expectedCtc / 100000).toFixed(1)}L` : '—'}</b></Grid>
              <Grid item xs={6} sm={3}><Typography variant="caption" display="block" color="text.secondary">Notice</Typography><b style={{ fontSize: 13 }}>{c.noticePeriodDays != null ? `${c.noticePeriodDays}d` : '—'}</b></Grid>
            </Grid>
            <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Button size="small" variant="outlined" onClick={() => loadResume.mutate()} disabled={loadResume.isPending}>
                  {loadResume.isPending ? 'Opening…' : `📄 Resume (${c.resumeVersions?.length || 0})`}
                </Button>
                <Button size="small" onClick={() => setTab(tab === 4 ? 1 : 4)}>{tab === 4 ? 'Hide timeline' : 'Activity timeline'}</Button>
                <Button size="small" onClick={() => setTab(tab === 5 ? 1 : 5)}>{tab === 5 ? 'Hide interviews' : `Interviews (${c.interviews?.length || 0})`}</Button>
                <Box sx={{ flex: 1 }} />
                <Typography variant="caption" color="text.secondary">{c.education || ''}</Typography>
              </Stack>
              {resumeUrl && (
                <Box component="iframe" src={resumeUrl} title="resume" sx={{ mt: 1, width: '100%', height: 460, borderRadius: 2, border: '1px solid', borderColor: 'divider' }} />
              )}
              {!resumeUrl && loadResume.isSuccess && !loadResume.error && null}
            </Paper>
            {(tab === 4) && (
              <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, maxHeight: 300, overflow: 'auto' }}>
                {(c.timeline || []).map((t: any, i: number) => (
                  <Stack key={i} direction="row" spacing={1} sx={{ py: 0.25 }}>
                    <Typography sx={{ width: 22 }}>{timelineIcon[t.type] || '•'}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ width: 82 }}>{fmtDate(t.at)}</Typography>
                    <Typography variant="body2">{t.detail}</Typography>
                  </Stack>
                ))}
              </Paper>
            )}
            {(tab === 5) && (
              <Stack spacing={1}>
                {(c.interviews || []).map((i: any) => (
                  <Paper key={i.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                    <Stack direction="row" justifyContent="space-between">
                      <Typography variant="body2" fontWeight={800}>R{i.roundNumber}: {i.roundName}</Typography>
                      <StatusChip status={i.status} />
                    </Stack>
                    <Typography variant="caption" color="text.secondary">{i.jobTitle} · {fmtDate(i.scheduledAt)} · {i.interviewerName || '—'}</Typography>
                    {i.feedback?.submittedAt && <Chip size="small" sx={{ mt: 0.5 }} label={pretty(i.feedback.recommendation)} color={String(i.feedback.recommendation || '').includes('HIRE') ? 'success' : 'warning'} />}
                  </Paper>
                ))}
                {!c.interviews?.length && <Alert severity="info" sx={{ borderRadius: 2 }}>No interviews yet — shortlist this candidate against a role first.</Alert>}
              </Stack>
            )}
            <Stack direction="row" spacing={1}>
              <TextField size="small" placeholder="Add an internal note…" value={note} onChange={(e) => setNote(e.target.value)} sx={{ flex: 1 }} multiline />
              <Button variant="contained" disabled={!note.trim()} onClick={() => addNote.mutate()} sx={{ alignSelf: 'flex-start' }}>Save note</Button>
            </Stack>
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ================= interview scheduling (reused everywhere) =================

export function ScheduleInterviewDialog({
  applicationId, existing, planRound, onClose, onSaved,
}: {
  applicationId?: string; existing?: any; planRound?: any; onClose: () => void; onSaved: () => void;
}) {
  const feedback = useFeedback();
  const { data: employees } = useQuery({ queryKey: ['interviewers'], queryFn: () => api.get('/employees').then((r) => r.data) });
  const [form, setForm] = useState<any>({
    roundNumber: String(existing?.roundNumber ?? planRound?.roundNumber ?? 1),
    roundName: existing?.roundName ?? planRound?.roundName ?? 'Technical Interview',
    interviewerEmployeeId: planRound?.interviewerEmployeeId || '',
    scheduledAt: existing ? new Date(new Date(existing.scheduledAt).getTime() - new Date(existing.scheduledAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '',
    mode: existing?.mode ?? 'ONLINE',
    meetingLinkOrLocation: existing?.meetingLinkOrLocation ?? '',
    instructions: existing?.instructions ?? '',
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, roundNumber: Number(form.roundNumber), applicationId, scheduledAt: new Date(form.scheduledAt).toISOString() };
      return existing ? api.patch(`/recruitment/interviews/${existing.id}`, body) : api.post('/recruitment/interviews', body);
    },
    onSuccess: () => { feedback.show(existing ? 'Rescheduled — new invite sent 📧' : 'Scheduled — calendar invites sent 📧'); onSaved(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{existing ? `Reschedule — R${existing.roundNumber}` : `Schedule interview${planRound ? ` — plan round ${planRound.roundNumber}` : ''}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Grid container spacing={1.5}>
            <Grid item xs={4}><TextField label="Round #" type="number" value={form.roundNumber} onChange={(e) => setForm({ ...form, roundNumber: e.target.value })} fullWidth /></Grid>
            <Grid item xs={8}><TextField label="Round name" value={form.roundName} onChange={(e) => setForm({ ...form, roundName: e.target.value })} fullWidth /></Grid>
          </Grid>
          <TextField select required label="Interviewer" value={form.interviewerEmployeeId} onChange={(e) => setForm({ ...form, interviewerEmployeeId: e.target.value })}>
            {(employees || []).filter((e: any) => e.status !== 'EXITED').map((e: any) => (
              <MenuItem key={e.id} value={e.id}>{e.fullName} — {e.designation || ''}</MenuItem>
            ))}
          </TextField>
          <TextField label="Date & time (IST)" type="datetime-local" required value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} InputLabelProps={{ shrink: true }} />
          <TextField select label="Mode" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
            <MenuItem value="ONLINE">Online</MenuItem><MenuItem value="IN_PERSON">In person</MenuItem>
          </TextField>
          <TextField label={form.mode === 'ONLINE' ? 'Meeting link' : 'Location'} value={form.meetingLinkOrLocation} onChange={(e) => setForm({ ...form, meetingLinkOrLocation: e.target.value })} />
          <TextField label="Instructions (included in the invite)" multiline minRows={2} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
          <Alert severity="info" sx={{ borderRadius: 2 }}>A calendar invitation (.ics) is emailed to the interviewer and candidate automatically.</Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={save.isPending || !form.scheduledAt || !form.interviewerEmployeeId || (!existing && !applicationId)} onClick={() => save.mutate()}>
          {existing ? 'Reschedule & re-invite' : 'Schedule & invite'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ================= interview feedback (reused everywhere) =================

export function InterviewFeedbackDialog({ iv, onClose, onSaved }: { iv: any; onClose: () => void; onSaved: () => void }) {
  const feedback = useFeedback();
  const [form, setForm] = useState<any>({
    technicalSkills: 3, problemSolving: 3, communication: 3, relevantExperience: 3, roleCompetency: 3,
    strengths: '', concerns: '', recommendation: 'HOLD', comments: '',
  });
  const save = useMutation({
    mutationFn: () => api.post(`/recruitment/interviews/${iv.id}/feedback`, form),
    onSuccess: () => { feedback.show('Feedback submitted — HR and hiring manager notified'); onSaved(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const FIELDS = [['technicalSkills', 'Technical skills'], ['problemSolving', 'Problem solving'], ['communication', 'Communication'], ['relevantExperience', 'Relevant experience'], ['roleCompetency', 'Role competency']] as const;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Feedback — {iv.candidate?.fullName} · R{iv.roundNumber}: {iv.roundName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {FIELDS.map(([key, label]) => (
            <Stack key={key} direction="row" spacing={2} alignItems="center">
              <Typography variant="body2" sx={{ width: 170 }}>{label}</Typography>
              <Rating value={form[key] / 2} precision={0.5} onChange={(_, v) => setForm({ ...form, [key]: Math.round((v || 0) * 2) })} />
              <Typography variant="caption" color="text.secondary">{form[key]}/10</Typography>
            </Stack>
          ))}
          <TextField select label="Recommendation" value={form.recommendation} onChange={(e) => setForm({ ...form, recommendation: e.target.value })}>
            {['STRONG_HIRE', 'HIRE', 'HOLD', 'NO_HIRE'].map((r) => <MenuItem key={r} value={r}>{pretty(r)}</MenuItem>)}
          </TextField>
          <TextField label="Strengths" multiline minRows={2} value={form.strengths} onChange={(e) => setForm({ ...form, strengths: e.target.value })} />
          <TextField label="Concerns" multiline minRows={2} value={form.concerns} onChange={(e) => setForm({ ...form, concerns: e.target.value })} />
          <TextField label="Additional comments" multiline minRows={2} value={form.comments} onChange={(e) => setForm({ ...form, comments: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate()}>Submit feedback</Button>
      </DialogActions>
    </Dialog>
  );
}

// ================= offer (reused everywhere) =================

export function OfferDialog({ applicationId, jobTitle, onClose, onSaved }: { applicationId: string; jobTitle?: string; onClose: () => void; onSaved: () => void }) {
  const feedback = useFeedback();
  const [form, setForm] = useState<any>({ annualCtc: '', designation: jobTitle || '', joiningDate: '', workLocation: 'Bengaluru' });
  const create = useMutation({
    mutationFn: () => api.post('/offers', { applicationId, ...form, annualCtc: Number(form.annualCtc) }),
    onSuccess: () => { feedback.show('Offer created — approve & send it from the requisition'); onSaved(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Create offer</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Annual CTC (₹)" type="number" required value={form.annualCtc} onChange={(e) => setForm({ ...form, annualCtc: e.target.value })} />
          <TextField label="Designation" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} />
          <TextField label="Joining date" type="date" required value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} InputLabelProps={{ shrink: true }} />
          <TextField label="Work location" value={form.workLocation} onChange={(e) => setForm({ ...form, workLocation: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!form.annualCtc || !form.joiningDate || create.isPending} onClick={() => create.mutate()}>Create offer</Button>
      </DialogActions>
    </Dialog>
  );
}

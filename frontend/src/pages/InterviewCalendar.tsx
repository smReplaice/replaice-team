import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton,
  Menu, MenuItem, Paper, Rating, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import TodayIcon from '@mui/icons-material/Today';
import AddIcon from '@mui/icons-material/Add';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ListIcon from '@mui/icons-material/ViewList';
import MarkEmailReadIcon from '@mui/icons-material/MarkEmailRead';
import { api, apiError } from '../api/client';
import { Page, StatCard, StatusChip, useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';

const TZ = 'Asia/Kolkata';
const pretty = (s?: string) => (s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const ymd = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ });
const timeIst = (d: string | Date) =>
  new Date(d).toLocaleString('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayIst = (d: string | Date) =>
  new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });

interface Iv {
  id: string; roundNumber: number; roundName: string; scheduledAt: string; mode: string;
  meetingLinkOrLocation?: string; instructions?: string; status: string; interviewerEmployeeId?: string;
  candidate?: { id: string; fullName: string } | null;
  jobTitle?: string; requisitionId?: string;
  feedback?: any; decision?: string;
}

export default function InterviewCalendarPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const isHR = user?.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP'].includes(r));

  const [cursor, setCursor] = useState(() => new Date()); // any date within the viewed month
  const [view, setView] = useState<'calendar' | 'list'>('calendar');
  const [selectedDay, setSelectedDay] = useState<string>(ymd(new Date()));
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [editIv, setEditIv] = useState<Iv | null>(null);
  const [fbFor, setFbFor] = useState<Iv | null>(null);
  const [menuFor, setMenuFor] = useState<{ anchor: any; iv: Iv } | null>(null);

  const monthStart = useMemo(() => {
    const d = new Date(cursor);
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1, 0, 0, 0));
  }, [cursor]);
  const monthEnd = useMemo(() => {
    const d = new Date(cursor);
    return new Date(Date.UTC(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59));
  }, [cursor]);

  const { data, isLoading } = useQuery({
    queryKey: ['interviews-calendar', monthStart.toISOString().slice(0, 10)],
    queryFn: () =>
      api.get('/recruitment/interviews', {
        params: { from: monthStart.toISOString(), to: monthEnd.toISOString() },
      }).then((r) => r.data),
  });
  const interviews: Iv[] = data || [];

  const byDay = useMemo(() => {
    const map = new Map<string, Iv[]>();
    interviews.forEach((iv) => {
      const k = dayIst(iv.scheduledAt);
      map.set(k, [...(map.get(k) || []), iv]);
    });
    return map;
  }, [interviews]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['interviews-calendar'] });

  const act = useMutation({
    mutationFn: ({ url, method = 'post', body }: any) =>
      method === 'patch' ? api.patch(url, body) : api.post(url, body),
    onSuccess: (_d, v) => { feedback.show(v.okMsg || 'Done'); invalidate(); setMenuFor(null); },
    onError: (e) => feedback.show(apiError(e), true),
  });

  // ---------- month grid ----------
  const weeks = useMemo(() => {
    const first = monthStart;
    const lead = (first.getUTCDay() + 6) % 7; // Monday-first
    const daysInMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const today = ymd(new Date());
    const cells: { key: string; day: string | null; isToday: boolean }[] = [];
    for (let i = 0; i < lead; i++) cells.push({ key: 'lead' + i, day: null, isToday: false });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), d)).toISOString().slice(0, 10);
      cells.push({ key: iso, day: iso, isToday: iso === today });
    }
    const weeksArr: typeof cells[] = [];
    for (let i = 0; i < cells.length; i += 7) weeksArr.push(cells.slice(i, i + 7));
    return weeksArr;
  }, [monthStart]);

  const dayInterviews = byDay.get(selectedDay) || [];
  const upcoming = interviews.filter((iv) => new Date(iv.scheduledAt) >= new Date() && iv.status === 'SCHEDULED');

  const statusColor = (s: string) =>
    s === 'COMPLETED' ? 'success.main' : s === 'CANCELLED' || s === 'NO_SHOW' ? 'error.main' : s === 'FEEDBACK_PENDING' ? 'warning.main' : 'primary.main';

  const IvCard = ({ iv }: { iv: Iv }) => (
    <Card variant="outlined" sx={{ p: 1.75, borderRadius: 3, borderLeft: '4px solid', borderLeftColor: statusColor(iv.status) }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }}>
        <Box sx={{ minWidth: 92, textAlign: { sm: 'center' } }}>
          <Typography variant="h6" fontWeight={900}>{timeIst(iv.scheduledAt)}</Typography>
          <Typography variant="caption" color="text.secondary">IST</Typography>
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={800} noWrap>
            {iv.candidate?.fullName || '—'} · R{iv.roundNumber}: {iv.roundName}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap display="block">
            {iv.jobTitle || '—'} · {pretty(iv.mode)}{iv.meetingLinkOrLocation ? ` · ${iv.meetingLinkOrLocation}` : ''}
          </Typography>
          {iv.feedback?.recommendation && (
            <Chip size="small" variant="outlined" sx={{ mt: 0.5, height: 20, fontSize: 10 }} label={pretty(iv.feedback.recommendation)} />
          )}
        </Box>
        <Stack direction="row" spacing={0.5} alignItems="center">
          <StatusChip status={iv.status} />
          {isHR && (
            <>
              <Tooltip title="Resend calendar invite"><span>
                <IconButton size="small" disabled={iv.status === 'CANCELLED'}
                  onClick={() => act.mutate({ url: `/recruitment/interviews/${iv.id}/resend-invite`, okMsg: 'Invitation re-sent 📧' })}>
                  <MarkEmailReadIcon fontSize="small" />
                </IconButton>
              </span></Tooltip>
              <Button size="small" onClick={(e) => setMenuFor({ anchor: e.currentTarget, iv })}>Manage</Button>
            </>
          )}
          {iv.status === 'SCHEDULED' && !iv.feedback?.submittedAt && (
            <Button size="small" variant="outlined" onClick={() => setFbFor(iv)}>Feedback</Button>
          )}
        </Stack>
      </Stack>
    </Card>
  );

  return (
    <Page
      title="Interview Calendar"
      subtitle={isHR ? 'Schedule, reschedule and manage every interview — calendar invites go out automatically' : 'Your assigned interviews — submit feedback after each round'}
      actions={isHR ? (
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setScheduleOpen(true)} sx={{ borderRadius: 2 }}>
          Schedule Interview
        </Button>
      ) : undefined}
    >
      <Stack spacing={3}>
        {feedback.node}
        <Grid container spacing={1.5}>
          <Grid item xs={6} sm={4} md={2.4}><StatCard label="This month" value={interviews.length} color="primary" /></Grid>
          <Grid item xs={6} sm={4} md={2.4}><StatCard label="Upcoming" value={upcoming.length} color="success" /></Grid>
          <Grid item xs={6} sm={4} md={2.4}><StatCard label="Completed" value={interviews.filter((i) => i.status === 'COMPLETED').length} color="primary" /></Grid>
          <Grid item xs={6} sm={4} md={2.4}><StatCard label="Awaiting feedback" value={interviews.filter((i) => i.status === 'FEEDBACK_PENDING').length} color="warning" /></Grid>
          <Grid item xs={6} sm={4} md={2.4}><StatCard label="Cancelled" value={interviews.filter((i) => i.status === 'CANCELLED').length} color="error" /></Grid>
        </Grid>

        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between">
            <Stack direction="row" spacing={1} alignItems="center">
              <IconButton onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 15))}><ChevronLeftIcon /></IconButton>
              <Typography variant="h6" fontWeight={800} sx={{ minWidth: 190, textAlign: 'center' }}>
                {monthStart.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
              </Typography>
              <IconButton onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 15))}><ChevronRightIcon /></IconButton>
              <Button size="small" variant="outlined" startIcon={<TodayIcon />} onClick={() => { setCursor(new Date()); setSelectedDay(ymd(new Date())); }} sx={{ borderRadius: 2 }}>Today</Button>
            </Stack>
            <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
              <ToggleButton value="calendar"><CalendarMonthIcon /></ToggleButton>
              <ToggleButton value="list"><ListIcon /></ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        </Paper>

        {view === 'calendar' && (
          <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Grid container spacing={1}>
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                <Grid item xs={12} sm={4} md={12 / 7} key={d} sx={{ minWidth: 100 }}>
                  <Typography variant="caption" fontWeight={900} color="text.secondary">{d.toUpperCase()}</Typography>
                </Grid>
              ))}
              {weeks.flat().map((cell) => (
                <Grid item xs={12} sm={4} md={12 / 7} key={cell.key} sx={{ minWidth: 100 }}>
                  {cell.day && (
                    <Paper
                      variant="outlined"
                      onClick={() => setSelectedDay(cell.day!)}
                      sx={{
                        p: 1, borderRadius: 2, minHeight: 84, cursor: 'pointer',
                        bgcolor: cell.isToday ? 'primary.main' : selectedDay === cell.day ? 'action.selected' : undefined,
                        color: cell.isToday ? 'primary.contrastText' : undefined,
                        border: selectedDay === cell.day && !cell.isToday ? '2px solid' : undefined,
                        borderColor: selectedDay === cell.day && !cell.isToday ? 'primary.main' : undefined,
                      }}
                    >
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography variant="caption" fontWeight={900}>{Number(cell.day.slice(8, 10))}</Typography>
                        {(byDay.get(cell.day)?.length || 0) > 0 && (
                          <Chip size="small" label={`${byDay.get(cell.day)!.length} 🗓️`} sx={{ height: 18, fontSize: 10, bgcolor: cell.isToday ? 'rgba(255,255,255,.25)' : 'action.hover' }} />
                        )}
                      </Stack>
                      <Stack spacing={0.25} sx={{ mt: 0.5 }}>
                        {(byDay.get(cell.day) || []).slice(0, 2).map((iv) => (
                          <Typography key={iv.id} variant="caption" noWrap sx={{ fontSize: 10 }}>
                            {timeIst(iv.scheduledAt)} {iv.candidate?.fullName?.split(' ')[0]} · R{iv.roundNumber}
                          </Typography>
                        ))}
                        {(byDay.get(cell.day)?.length || 0) > 2 && (
                          <Typography variant="caption" sx={{ fontSize: 10 }}>+{byDay.get(cell.day)!.length - 2} more</Typography>
                        )}
                      </Stack>
                    </Paper>
                  )}
                </Grid>
              ))}
            </Grid>
          </Paper>
        )}

        {/* agenda for selected day (calendar view) or full month (list view) */}
        <Stack spacing={1.5}>
          <Typography variant="subtitle1" fontWeight={800}>
            {view === 'calendar'
              ? new Date(selectedDay + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
              : 'All interviews this month'}
          </Typography>
          {isLoading
            ? <Alert severity="info" sx={{ borderRadius: 3 }}>Loading…</Alert>
            : (view === 'calendar' ? dayInterviews : interviews).map((iv) => <IvCard key={iv.id} iv={iv} />)}
          {!isLoading && (view === 'calendar' ? dayInterviews : interviews).length === 0 && (
            <Alert severity="info" sx={{ borderRadius: 3 }}>
              {view === 'calendar' ? 'No interviews on this day.' : 'No interviews this month.'}
              {isHR && ' Use “Schedule Interview” to book one — calendar invitations are emailed automatically.'}
            </Alert>
          )}
        </Stack>
      </Stack>

      {/* manage menu */}
      <Menu open={!!menuFor} anchorEl={menuFor?.anchor} onClose={() => setMenuFor(null)}>
        <MenuItem onClick={() => { setEditIv(menuFor!.iv); setMenuFor(null); }}>Reschedule / edit</MenuItem>
        <MenuItem onClick={() => {
          const iv = menuFor!.iv;
          setMenuFor(null);
          const reason = window.prompt('Cancellation reason:') || '';
          act.mutate({ url: `/recruitment/interviews/${iv.id}/cancel`, body: { reason }, okMsg: 'Interview cancelled — cancellation emails sent' });
        }}>Cancel interview</MenuItem>
        <MenuItem onClick={() => {
          const iv = menuFor!.iv;
          setMenuFor(null);
          act.mutate({ url: `/recruitment/interviews/${iv.id}/decision`, body: { decision: 'PROCEED' }, okMsg: 'Marked proceed' });
        }}>Decision: proceed</MenuItem>
        <MenuItem onClick={() => {
          const iv = menuFor!.iv;
          setMenuFor(null);
          const reason = window.prompt('Rejection reason:') || '';
          act.mutate({ url: `/recruitment/interviews/${iv.id}/decision`, body: { decision: 'REJECT', reason }, okMsg: 'Marked reject' });
        }}>Decision: reject</MenuItem>
      </Menu>

      {scheduleOpen && <ScheduleDialog onClose={() => setScheduleOpen(false)} onSaved={() => { setScheduleOpen(false); invalidate(); }} />}
      {editIv && <ScheduleDialog existing={editIv} onClose={() => setEditIv(null)} onSaved={() => { setEditIv(null); invalidate(); }} />}
      {fbFor && <FeedbackDialog iv={fbFor} onClose={() => setFbFor(null)} onSaved={() => { setFbFor(null); invalidate(); }} />}
    </Page>
  );
}

// ================= schedule / reschedule dialog =================

function ScheduleDialog({ existing, onClose, onSaved }: { existing?: Iv; onClose: () => void; onSaved: () => void }) {
  const feedback = useFeedback();
  const { data: schedulable } = useQuery({
    queryKey: ['schedulable-apps'],
    queryFn: () => api.get('/recruitment/interviews/schedulable').then((r) => r.data),
    enabled: !existing,
  });
  const { data: employees } = useQuery({
    queryKey: ['interviewers'],
    queryFn: () => api.get('/employees').then((r) => r.data),
  });
  const [form, setForm] = useState<any>({
    applicationId: '',
    roundNumber: String(existing?.roundNumber ?? 1),
    roundName: existing?.roundName ?? 'Technical Interview',
    interviewerEmployeeId: existing ? '' : '',
    scheduledAt: existing ? new Date(new Date(existing.scheduledAt).getTime() - new Date(existing.scheduledAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '',
    mode: existing?.mode ?? 'ONLINE',
    meetingLinkOrLocation: existing?.meetingLinkOrLocation ?? '',
    instructions: existing?.instructions ?? '',
  });

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...form,
        roundNumber: Number(form.roundNumber),
        scheduledAt: new Date(form.scheduledAt).toISOString(),
      };
      return existing
        ? api.patch(`/recruitment/interviews/${existing.id}`, body)
        : api.post('/recruitment/interviews', body);
    },
    onSuccess: () => {
      feedback.show(existing ? 'Interview rescheduled — new invite sent 📧' : 'Interview scheduled — invitations sent 📧');
      onSaved();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const eligibleEmployees = (employees || []).filter((e: any) => e.status !== 'EXITED');

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{existing ? `Reschedule — R${existing.roundNumber}: ${existing.roundName}` : 'Schedule interview'}</DialogTitle>
      <DialogContent>
        {feedback.node}
        <Stack spacing={2} sx={{ mt: 1 }}>
          {!existing && (
            <TextField
              select required label="Candidate / pipeline" value={form.applicationId}
              onChange={(e) => setForm({ ...form, applicationId: e.target.value })}
              helperText="Only active pipelines are listed"
            >
              {(schedulable || []).map((a: any) => (
                <MenuItem key={a.id} value={a.id}>
                  {a.candidateName} — {a.jobTitle} ({a.requisitionNumber}, {pretty(a.currentStage)})
                </MenuItem>
              ))}
              {!(schedulable || []).length && <MenuItem disabled value="">No active pipelines — add candidates to a requisition first</MenuItem>}
            </TextField>
          )}
          <Grid container spacing={1.5}>
            <Grid item xs={4}><TextField label="Round #" type="number" value={form.roundNumber} onChange={(e) => setForm({ ...form, roundNumber: e.target.value })} fullWidth /></Grid>
            <Grid item xs={8}><TextField label="Round name" value={form.roundName} onChange={(e) => setForm({ ...form, roundName: e.target.value })} fullWidth /></Grid>
          </Grid>
          <TextField
            select required label="Interviewer" value={form.interviewerEmployeeId}
            onChange={(e) => setForm({ ...form, interviewerEmployeeId: e.target.value })}
            helperText={existing ? 'Leave unchanged to keep the current interviewer' : undefined}
          >
            {eligibleEmployees.map((e: any) => (
              <MenuItem key={e.id} value={e.id}>{e.fullName} — {e.designation || ''}</MenuItem>
            ))}
          </TextField>
          <TextField
            label="Date & time (IST)" type="datetime-local" required value={form.scheduledAt}
            onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} InputLabelProps={{ shrink: true }}
          />
          <TextField select label="Mode" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
            <MenuItem value="ONLINE">Online</MenuItem>
            <MenuItem value="IN_PERSON">In person</MenuItem>
          </TextField>
          <TextField label={form.mode === 'ONLINE' ? 'Meeting link' : 'Location'} value={form.meetingLinkOrLocation} onChange={(e) => setForm({ ...form, meetingLinkOrLocation: e.target.value })} />
          <TextField label="Instructions (included in the invite)" multiline minRows={2} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
          <Alert severity="info" sx={{ borderRadius: 2 }}>
            A calendar invitation (.ics) is emailed to the interviewer and the candidate on save.
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={save.isPending || !form.scheduledAt || (!existing && (!form.applicationId || !form.interviewerEmployeeId)) || (existing && !form.interviewerEmployeeId && !existing.interviewerEmployeeId)}
          onClick={() => {
            if (existing && !form.interviewerEmployeeId) delete form.interviewerEmployeeId;
            save.mutate();
          }}
        >
          {save.isPending ? 'Saving…' : existing ? 'Reschedule & re-invite' : 'Schedule & invite'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ================= feedback dialog =================

function FeedbackDialog({ iv, onClose, onSaved }: { iv: Iv; onClose: () => void; onSaved: () => void }) {
  const feedback = useFeedback();
  const [form, setForm] = useState<any>({
    technicalSkills: 3, problemSolving: 3, communication: 3, relevantExperience: 3, roleCompetency: 3,
    strengths: '', concerns: '', recommendation: 'HOLD', comments: '',
  });
  const save = useMutation({
    mutationFn: () => api.post(`/recruitment/interviews/${iv.id}/feedback`, form),
    onSuccess: () => { feedback.show('Feedback submitted — HR and the hiring manager have been notified'); onSaved(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const FIELDS = [
    ['technicalSkills', 'Technical skills'], ['problemSolving', 'Problem solving'], ['communication', 'Communication'],
    ['relevantExperience', 'Relevant experience'], ['roleCompetency', 'Role competency'],
  ] as const;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Feedback — {iv.candidate?.fullName} · R{iv.roundNumber}: {iv.roundName}</DialogTitle>
      <DialogContent>
        {feedback.node}
        <Stack spacing={2} sx={{ mt: 1 }}>
          {FIELDS.map(([key, label]) => (
            <Stack key={key} direction="row" spacing={2} alignItems="center">
              <Typography variant="body2" sx={{ width: 170 }}>{label}</Typography>
              <Rating
                value={form[key] / 2} precision={0.5}
                onChange={(_, v) => setForm({ ...form, [key]: Math.round((v || 0) * 2) })}
              />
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

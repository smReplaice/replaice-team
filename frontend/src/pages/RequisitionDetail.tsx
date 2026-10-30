import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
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
  TextField,
  Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { Page, StatusChip, fmtDate, useFeedback, prettyStatus, Loading } from '../components/ui';
import { useAuth } from '../store/auth';

const STAGES = [
  'SOURCED', 'APPLIED', 'SCREENING', 'SHORTLISTED', 'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER_APPROVAL', 'OFFER_SENT',
  'OFFER_ACCEPTED', 'DOCUMENT_COLLECTION', 'PRE_ONBOARDING', 'JOINED',
  'REJECTED', 'WITHDRAWN',
];

const KANBAN_STAGES = ['SOURCED', 'SCREENING', 'SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'SELECTED', 'OFFER_SENT', 'OFFER_ACCEPTED', 'PRE_ONBOARDING'];

export default function RequisitionDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [addOpen, setAddOpen] = useState(false);
  const [candForm, setCandForm] = useState({ fullName: '', email: '', phone: '', skills: '', totalExperienceYears: '', source: 'JOB_PORTAL' });
  const [ivForm, setIvForm] = useState({ roundNumber: '1', roundName: 'Technical Interview', interviewerEmployeeId: '', scheduledAt: '', mode: 'ONLINE', meetingLinkOrLocation: '' });
  const [ivFor, setIvFor] = useState<string | null>(null);
  const [fbFor, setFbFor] = useState<any | null>(null);
  const [fbForm, setFbForm] = useState({ technicalSkills: '4', problemSolving: '4', communication: '4', relevantExperience: '4', roleCompetency: '4', strengths: '', concerns: '', recommendation: 'HIRE', comments: '' });
  const [offerFor, setOfferFor] = useState<string | null>(null);
  const [offerForm, setOfferForm] = useState({ annualCtc: '', designation: '', joiningDate: '' });

  const { data: req, isLoading } = useQuery({
    queryKey: ['rec-req', id],
    queryFn: () => api.get(`/recruitment/requisitions/${id}`).then((r) => r.data),
  });
  const { data: pipeline } = useQuery({
    queryKey: ['rec-pipeline', id],
    queryFn: () => api.get(`/recruitment/requisitions/${id}/pipeline`).then((r) => r.data),
  });
  const { data: people } = useQuery({
    queryKey: ['vibes-people'],
    queryFn: () => api.get('/employees').then((r) => r.data),
  });
  const { data: locations } = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get('/locations').then((r) => r.data),
  });

  const invalidate = () => queryClient.invalidateQueries();

  const moveStage = useMutation({
    mutationFn: ({ appId, stage, note }: { appId: string; stage: string; note?: string }) =>
      api.post(`/recruitment/applications/${appId}/stage`, { stage, note }),
    onSuccess: () => { feedback.show('Stage updated'); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const addCandidate = useMutation({
    mutationFn: async () => {
      const res = await api.post('/recruitment/candidates', {
        ...candForm,
        totalExperienceYears: candForm.totalExperienceYears ? Number(candForm.totalExperienceYears) : undefined,
        skills: candForm.skills.split(',').map((s) => s.trim()).filter(Boolean),
      });
      if (res.data.duplicate) {
        feedback.show(`Duplicate detected: ${res.data.existing.fullName} — adding existing candidate`);
        return res.data.existing.id;
      }
      return res.data.candidate.id;
    },
    onSuccess: async (cid) => {
      await api.post(`/recruitment/requisitions/${id}/applications`, { candidateId: cid });
      feedback.show('Candidate added to pipeline');
      setAddOpen(false);
      setCandForm({ ...candForm, fullName: '', email: '', phone: '', skills: '' });
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const scheduleIv = useMutation({
    mutationFn: () => api.post('/recruitment/interviews', { ...ivForm, roundNumber: Number(ivForm.roundNumber), applicationId: ivFor }),
    onSuccess: () => { feedback.show('Interview scheduled'); setIvFor(null); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const submitFb = useMutation({
    mutationFn: () =>
      api.post(`/recruitment/interviews/${fbFor.id}/feedback`, {
        ...fbForm,
        technicalSkills: Number(fbForm.technicalSkills), problemSolving: Number(fbForm.problemSolving),
        communication: Number(fbForm.communication), relevantExperience: Number(fbForm.relevantExperience),
        roleCompetency: Number(fbForm.roleCompetency),
      }),
    onSuccess: () => { feedback.show('Feedback submitted'); setFbFor(null); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const decide = useMutation({
    mutationFn: ({ ivId, decision }: { ivId: string; decision: string }) =>
      api.post(`/recruitment/interviews/${ivId}/decision`, { decision }),
    onSuccess: () => { feedback.show('Decision recorded'); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const createOffer = useMutation({
    mutationFn: () => api.post('/recruitment/offers', { ...offerForm, annualCtc: Number(offerForm.annualCtc), applicationId: offerFor }),
    onSuccess: async (r) => {
      const oid = r.data.id || r.data._id;
      await api.post(`/recruitment/offers/${oid}/action`, { action: 'APPROVE', comment: 'Director approval' });
      await api.post(`/recruitment/offers/${oid}/action`, { action: 'SEND' });
      feedback.show('Offer approved & sent');
      setOfferFor(null);
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const acceptOffer = useMutation({
    mutationFn: (appId: string) =>
      api.post(`/recruitment/applications/${appId}/stage`, { stage: 'OFFER_ACCEPTED', note: 'Offer accepted' }),
    onSuccess: () => { feedback.show('Offer accepted'); invalidate(); },
    onError: (e) => feedback.show(apiError(e), true),
  });
  const convert = useMutation({
    mutationFn: (appId: string) =>
      api.post(`/recruitment/applications/${appId}/convert-to-employee`, {
        joiningDate: req.expectedJoiningDate || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
        locationId: locations?.[0]?.id,
      }),
    onSuccess: (r) => {
      feedback.show(`Converted → onboarding case ${r.data.caseNumber} — continue in Onboarding`);
      invalidate();
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  if (isLoading || !req) return <Loading label="Loading requisition…" />;

  const byStage = (stage: string) => (pipeline || []).filter((a: any) => a.currentStage === stage);

  return (
    <Page
      title={`${req.jobTitle}`}
      subtitle={`${req.requisitionNumber} · ${req.requestedByName || ''} → hiring manager ${req.hiringManagerName || ''} · ${req.positions} position(s)`}
      actions={<Button onClick={() => nav('/recruitment')}>← All requisitions</Button>}
    >
      {feedback.node}
      <Stack spacing={3}>
        <Card sx={{ p: 2.5 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
            <StatusChip status={req.status} size="medium" />
            <StatusChip status={req.priority} size="medium" />
            <Chip label={prettyStatus(req.workMode)} variant="outlined" />
            {(req.requiredSkills || []).map((s: string) => (
              <Chip key={s} label={s} size="small" variant="outlined" />
            ))}
            {req.salaryRange?.max ? <Chip label={`up to ₹${(req.salaryRange.max / 100000).toFixed(0)}L`} size="small" /> : null}
            <Box sx={{ flex: 1 }} />
            <Button variant="contained" onClick={() => setAddOpen(true)} disabled={!['APPROVED', 'OPEN'].includes(req.status)}>
              + Add candidate
            </Button>
          </Stack>
          {req.businessJustification && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              Justification: {req.businessJustification}
            </Typography>
          )}
        </Card>

        <Typography variant="subtitle1">Pipeline</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(5, 1fr)' }, gap: 2 }}>
          {KANBAN_STAGES.map((stage) => (
            <Card key={stage} sx={{ minHeight: 140, bgcolor: 'background.default' }}>
              <Stack sx={{ p: 1.5 }} spacing={1}>
                <Typography variant="caption" fontWeight={800} color="text.secondary">
                  {prettyStatus(stage)} ({byStage(stage).length})
                </Typography>
                {byStage(stage).map((a: any) => (
                  <Card key={a.id || a._id} sx={{ p: 1.25, cursor: 'pointer' }} onClick={() => nav(`/recruitment/candidates/${a.candidateId}`)}>
                    <Typography variant="body2" fontWeight={700} noWrap>
                      {a.candidate?.fullName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap display="block">
                      {a.candidate?.currentDesignation || `${a.candidate?.totalExperienceYears ?? '—'}y exp`}
                    </Typography>
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                      <Button
                        size="small"
                        sx={{ minWidth: 0, px: 1, fontSize: 10 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          const idx = KANBAN_STAGES.indexOf(stage);
                          const next = KANBAN_STAGES[Math.min(idx + 1, KANBAN_STAGES.length - 1)];
                          moveStage.mutate({ appId: a.id || a._id, stage: next });
                        }}
                      >
                        → {prettyStatus(KANBAN_STAGES[Math.min(KANBAN_STAGES.indexOf(stage) + 1, KANBAN_STAGES.length - 1)])}
                      </Button>
                      {stage === 'SHORTLISTED' && (
                        <Button size="small" sx={{ minWidth: 0, px: 1, fontSize: 10 }} onClick={(e) => { e.stopPropagation(); setIvFor(a.id || a._id); }}>
                          🗓️ Interview
                        </Button>
                      )}
                      {stage === 'INTERVIEW_COMPLETED' && (
                        <Button size="small" sx={{ minWidth: 0, px: 1, fontSize: 10 }} onClick={(e) => { e.stopPropagation(); moveStage.mutate({ appId: a.id || a._id, stage: 'SELECTED', note: 'Selected after interviews' }); }}>
                          ✓ Select
                        </Button>
                      )}
                      {stage === 'SELECTED' && (
                        <Button size="small" sx={{ minWidth: 0, px: 1, fontSize: 10 }} onClick={(e) => { e.stopPropagation(); setOfferFor(a.id || a._id); setOfferForm({ ...offerForm, designation: req.jobTitle }); }}>
                          📄 Offer
                        </Button>
                      )}
                      {stage === 'OFFER_SENT' && (
                        <Button size="small" sx={{ minWidth: 0, px: 1, fontSize: 10 }} onClick={(e) => { e.stopPropagation(); acceptOffer.mutate(a.id || a._id); }}>
                          ✅ Accepted
                        </Button>
                      )}
                      {stage === 'OFFER_ACCEPTED' && (
                        <Button size="small" sx={{ minWidth: 0, px: 1, fontSize: 10 }} onClick={(e) => { e.stopPropagation(); convert.mutate(a.id || a._id); }}>
                          🚀 Convert
                        </Button>
                      )}
                    </Stack>
                  </Card>
                ))}
              </Stack>
            </Card>
          ))}
        </Box>

        <Typography variant="subtitle1" sx={{ mt: 2 }}>My interviews for this role</Typography>
        <InterviewsForReq onFeedback={setFbFor} onDecide={(ivId, d) => decide.mutate({ ivId, decision: d })} pipeline={pipeline || []} />
      </Stack>

      {/* add candidate */}
      <Dialog open={addOpen} onClose={() => setAddOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Add candidate to {req.jobTitle}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Full name" value={candForm.fullName} onChange={(e) => setCandForm({ ...candForm, fullName: e.target.value })} fullWidth required />
              <TextField label="Email" type="email" value={candForm.email} onChange={(e) => setCandForm({ ...candForm, email: e.target.value })} fullWidth required />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Phone" value={candForm.phone} onChange={(e) => setCandForm({ ...candForm, phone: e.target.value })} fullWidth />
              <TextField label="Total experience (yrs)" type="number" value={candForm.totalExperienceYears} onChange={(e) => setCandForm({ ...candForm, totalExperienceYears: e.target.value })} fullWidth />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Skills (comma-separated)" value={candForm.skills} onChange={(e) => setCandForm({ ...candForm, skills: e.target.value })} fullWidth />
              <TextField select label="Source" value={candForm.source} onChange={(e) => setCandForm({ ...candForm, source: e.target.value })} fullWidth>
                {['JOB_PORTAL', 'REFERRAL', 'AGENCY', 'CAREER_PAGE', 'TALENT_POOL', 'OTHER'].map((s) => (
                  <MenuItem key={s} value={s}>{prettyStatus(s)}</MenuItem>
                ))}
              </TextField>
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAddOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={addCandidate.isPending || !candForm.fullName || !candForm.email} onClick={() => addCandidate.mutate()}>
            Add to pipeline
          </Button>
        </DialogActions>
      </Dialog>

      {/* schedule interview */}
      <Dialog open={!!ivFor} onClose={() => setIvFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Schedule interview</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Round #" type="number" value={ivForm.roundNumber} onChange={(e) => setIvForm({ ...ivForm, roundNumber: e.target.value })} />
              <TextField label="Round name" value={ivForm.roundName} onChange={(e) => setIvForm({ ...ivForm, roundName: e.target.value })} fullWidth />
            </Stack>
            <TextField select label="Interviewer" value={ivForm.interviewerEmployeeId} onChange={(e) => setIvForm({ ...ivForm, interviewerEmployeeId: e.target.value })} fullWidth required>
              {(people || []).map((p: any) => (
                <MenuItem key={p.id} value={p.id}>{p.fullName} — {p.designation}</MenuItem>
              ))}
            </TextField>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label="Date & time"
                type="datetime-local"
                value={ivForm.scheduledAt}
                onChange={(e) => setIvForm({ ...ivForm, scheduledAt: e.target.value })}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
              <TextField select label="Mode" value={ivForm.mode} onChange={(e) => setIvForm({ ...ivForm, mode: e.target.value })}>
                <MenuItem value="ONLINE">Online</MenuItem>
                <MenuItem value="IN_PERSON">In person</MenuItem>
              </TextField>
            </Stack>
            <TextField label="Meeting link / location" value={ivForm.meetingLinkOrLocation} onChange={(e) => setIvForm({ ...ivForm, meetingLinkOrLocation: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIvFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={scheduleIv.isPending || !ivForm.interviewerEmployeeId || !ivForm.scheduledAt} onClick={() => scheduleIv.mutate()}>
            Schedule
          </Button>
        </DialogActions>
      </Dialog>

      {/* interview feedback */}
      <Dialog open={!!fbFor} onClose={() => setFbFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Interview feedback — {fbFor?.candidate?.fullName} · {fbFor?.roundName}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              {(['technicalSkills', 'problemSolving', 'communication', 'relevantExperience', 'roleCompetency'] as const).map((k) => (
                <TextField
                  key={k}
                  select
                  label={prettyStatus(k)}
                  value={fbForm[k]}
                  onChange={(e) => setFbForm({ ...fbForm, [k]: e.target.value })}
                  size="small"
                >
                  {[1, 2, 3, 4, 5].map((n) => <MenuItem key={n} value={String(n)}>{n}</MenuItem>)}
                </TextField>
              ))}
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Strengths" value={fbForm.strengths} onChange={(e) => setFbForm({ ...fbForm, strengths: e.target.value })} fullWidth />
              <TextField label="Concerns" value={fbForm.concerns} onChange={(e) => setFbForm({ ...fbForm, concerns: e.target.value })} fullWidth />
            </Stack>
            <TextField select label="Recommendation" value={fbForm.recommendation} onChange={(e) => setFbForm({ ...fbForm, recommendation: e.target.value })} fullWidth>
              {['STRONG_HIRE', 'HIRE', 'HOLD', 'NO_HIRE'].map((r) => (
                <MenuItem key={r} value={r}>{prettyStatus(r)}</MenuItem>
              ))}
            </TextField>
            <TextField label="Detailed comments" multiline minRows={2} value={fbForm.comments} onChange={(e) => setFbForm({ ...fbForm, comments: e.target.value })} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFbFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={submitFb.isPending} onClick={() => submitFb.mutate()}>
            Submit feedback
          </Button>
        </DialogActions>
      </Dialog>

      {/* offer */}
      <Dialog open={!!offerFor} onClose={() => setOfferFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Create offer</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Annual CTC (₹)" type="number" value={offerForm.annualCtc} onChange={(e) => setOfferForm({ ...offerForm, annualCtc: e.target.value })} required />
            <TextField label="Designation" value={offerForm.designation} onChange={(e) => setOfferForm({ ...offerForm, designation: e.target.value })} fullWidth />
            <TextField label="Joining date" type="date" value={offerForm.joiningDate} onChange={(e) => setOfferForm({ ...offerForm, joiningDate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOfferFor(null)}>Cancel</Button>
          <Button variant="contained" disabled={createOffer.isPending || !offerForm.annualCtc} onClick={() => createOffer.mutate()}>
            Approve & send
          </Button>
        </DialogActions>
      </Dialog>
    </Page>
  );
}

function InterviewsForReq({ pipeline, onFeedback, onDecide }: { pipeline: any[]; onFeedback: (iv: any) => void; onDecide: (id: string, d: string) => void }) {
  const { data: interviews } = useQuery({
    queryKey: ['rec-interviews'],
    queryFn: () => api.get('/recruitment/interviews').then((r) => r.data),
  });
  const appIds = new Set(pipeline.map((a: any) => a.id || a._id));
  const mine = (interviews || []).filter((iv: any) => appIds.has(String(iv.applicationId)));
  if (!mine.length) return <Typography variant="body2" color="text.secondary">No interviews scheduled yet.</Typography>;
  return (
    <Stack spacing={1}>
      {mine.map((iv: any) => (
        <Card key={iv.id} sx={{ p: 1.5 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems="center">
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" fontWeight={700}>
                R{iv.roundNumber} {iv.roundName} — {iv.candidate?.fullName}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {new Date(iv.scheduledAt).toLocaleString('en-IN')} · <StatusChip status={iv.status} />
                {iv.feedback?.recommendation ? ` · ${prettyStatus(iv.feedback.recommendation)}` : ''}
              </Typography>
            </Box>
            {!iv.feedback && <Button size="small" onClick={() => onFeedback(iv)}>Feedback</Button>}
            {iv.feedback && !iv.decision && (
              <>
                <Button size="small" variant="contained" color="success" onClick={() => onDecide(iv.id, 'PROCEED')}>Proceed</Button>
                <Button size="small" color="error" onClick={() => onDecide(iv.id, 'REJECT')}>Reject</Button>
              </>
            )}
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

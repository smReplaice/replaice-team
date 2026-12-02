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
import { ScheduleInterviewDialog, InterviewFeedbackDialog, OfferDialog, CandidateProfileDrawer } from '../components/recruitment';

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
  const [ivFor, setIvFor] = useState<{ appId: string; app: any } | null>(null);
  const [profileFor, setProfileFor] = useState<string | null>(null);
  const [fbFor, setFbFor] = useState<any | null>(null);
  const [offerFor, setOfferFor] = useState<string | null>(null);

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
  const decide = useMutation({
    mutationFn: ({ ivId, decision }: { ivId: string; decision: string }) =>
      api.post(`/recruitment/interviews/${ivId}/decision`, { decision }),
    onSuccess: () => { feedback.show('Decision recorded'); invalidate(); },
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
  const nextPlanRoundFor = (entry: { appId: string; app: any }) => {
    const plan = (req?.interviewPlan || []).slice().sort((a: any, b: any) => (a.roundNumber || 0) - (b.roundNumber || 0));
    const done = entry.app?.interviewProgress?.completedRounds ?? 0;
    return plan[done] || plan[0] || null;
  };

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
                {byStage(stage).length === 0 && (
                  <Typography variant="caption" sx={{ fontSize: 10, color: 'text.disabled' }}>
                    {stage === 'SOURCED' && 'Add or source candidates to begin'}
                    {stage === 'SHORTLISTED' && 'Screening outcomes land here'}
                    {stage === 'INTERVIEW_SCHEDULED' && 'Book interviews from Shortlisted'}
                    {stage === 'SELECTED' && 'Mark hires after final rounds'}
                    {stage === 'OFFER_SENT' && 'Offers awaiting response'}
                    {stage === 'OFFER_ACCEPTED' && 'Ready to convert to employee'}
                    {!['SOURCED', 'SHORTLISTED', 'INTERVIEW_SCHEDULED', 'SELECTED', 'OFFER_SENT', 'OFFER_ACCEPTED'].includes(stage) && '—'}
                  </Typography>
                )}
                {byStage(stage).map((a: any) => (
                  <Card key={a.id || a._id} sx={{ p: 1.25, cursor: 'pointer' }} onClick={() => setProfileFor(String(a.candidateId))}>
                    <Typography variant="body2" fontWeight={700} noWrap>
                      {a.candidate?.fullName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap display="block">
                      {a.candidate?.currentDesignation || `${a.candidate?.totalExperienceYears ?? '—'}y exp`}
                    </Typography>
                    {(a.interviewProgress?.totalPlannedRounds || 0) > 0 && (
                      <Typography variant="caption" display="block" color="text.secondary">
                        🗓️ {a.interviewProgress.completedRounds}/{a.interviewProgress.totalPlannedRounds} rounds{a.interviewProgress.pendingFeedback ? ` · ${a.interviewProgress.pendingFeedback} feedback due` : ''}
                      </Typography>
                    )}
                    {a.owners?.recruiter && (
                      <Typography variant="caption" display="block" color="text.secondary">👤 {a.owners.recruiter}</Typography>
                    )}
                    {a.sla?.dueAt && (
                      <Chip size="small" sx={{ mt: 0.5, height: 18, fontSize: 10 }} color={a.sla.overdueHours > 0 ? 'error' : 'default'} variant={a.sla.overdueHours > 0 ? 'filled' : 'outlined'}
                        label={a.sla.overdueHours > 0 ? `⏰ ${a.sla.overdueHours}h overdue` : `due ${new Date(a.sla.dueAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`} />
                    )}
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
                        <Button size="small" sx={{ minWidth: 0, px: 1, fontSize: 10 }} onClick={(e) => { e.stopPropagation(); setIvFor({ appId: a.id || a._id, app: a }); }}>
                          🗓️ Interview
                        </Button>
                      )}
                      {stage === 'INTERVIEW_COMPLETED' && (
                        <Button size="small" sx={{ minWidth: 0, px: 1, fontSize: 10 }} onClick={(e) => { e.stopPropagation(); moveStage.mutate({ appId: a.id || a._id, stage: 'SELECTED', note: 'Selected after interviews' }); }}>
                          ✓ Select
                        </Button>
                      )}
                      {stage === 'SELECTED' && (
                        <Button size="small" sx={{ minWidth: 0, px: 1, fontSize: 10 }} onClick={(e) => { e.stopPropagation(); setOfferFor(a.id || a._id); }}>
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

      {/* shared dialogs — same components as Talent Pool & Interview Calendar */}
      {ivFor && (
        <ScheduleInterviewDialog
          applicationId={ivFor.appId}
          planRound={nextPlanRoundFor(ivFor)}
          onClose={() => setIvFor(null)}
          onSaved={() => { setIvFor(null); invalidate(); }}
        />
      )}
      {fbFor && <InterviewFeedbackDialog iv={fbFor} onClose={() => setFbFor(null)} onSaved={() => { setFbFor(null); invalidate(); }} />}
      {offerFor && <OfferDialog applicationId={offerFor} jobTitle={req?.jobTitle} onClose={() => setOfferFor(null)} onSaved={() => { setOfferFor(null); invalidate(); }} />}
      {profileFor && <CandidateProfileDrawer id={profileFor} onClose={() => setProfileFor(null)} onAddToRole={undefined} />}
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

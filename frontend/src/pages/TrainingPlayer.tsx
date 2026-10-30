import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, LinearProgress, Stack, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { api, apiError } from '../api/client';
import { useFeedback } from '../components/ui';
import { useAuth } from '../store/auth';

/** Distraction-free sequential training player. Backend is the source of truth for locks. */
export default function TrainingPlayerPage() {
  const { assignmentId } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const [slide, setSlide] = useState<any>(null);
  const [current, setCurrent] = useState<number>(1);
  const [viewTimer, setViewTimer] = useState(0);
  const [showAck, setShowAck] = useState(false);
  const [done, setDone] = useState<any>(null);
  const timerRef = useRef<any>(null);
  const startRef = useRef<number>(Date.now());

  const { data: info } = useQuery({
    queryKey: ['resume', assignmentId],
    queryFn: () => api.get(`/learning/assignments/${assignmentId}/resume`).then((r) => r.data),
  });
  const { data: training } = useQuery({
    queryKey: ['my-training-item', assignmentId],
    queryFn: () => api.get('/learning/my-trainings').then((r) => r.data.find((t: any) => t.assignmentId === assignmentId)),
  });

  // load a slide (backend enforces the lock)
  const loadSlide = useMutation({
    mutationFn: (n: number) => api.get(`/learning/assignments/${assignmentId}/slides/${n}`).then((r) => r.data),
    onSuccess: (d) => {
      setSlide(d);
      setCurrent(d.slideNumber);
      startRef.current = Date.now();
      setViewTimer(0);
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  useEffect(() => {
    if (info && !loadSlide.data) {
      loadSlide.mutate(params.get('review') ? 1 : Math.max(1, info.resumeFromSlide));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info]);

  // viewing timer — drives the client-side Next unlock display
  useEffect(() => {
    timerRef.current = setInterval(() => setViewTimer(Math.floor((Date.now() - startRef.current) / 1000)), 500);
    return () => clearInterval(timerRef.current);
  }, [slide?.slideNumber]);

  const complete = useMutation({
    mutationFn: (n: number) =>
      api.post(`/learning/assignments/${assignmentId}/slides/${n}/complete`, {
        viewSeconds: Math.floor((Date.now() - startRef.current) / 1000),
      }),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ['my-training-item'] });
      if (r.data?.status === 'PENDING_COMPLETION' && !r.data?.certificateId) {
        // check gates
        const needsAck = training?.requireAcknowledgment;
        const needsAssess = training?.assessmentEnabled;
        if (needsAck && !needsAssess) setShowAck(true);
        else if (!needsAck && !needsAssess) finish(r.data);
        else setShowAck(true); // ack first, assessment after
        return;
      }
      if (r.data?.status === 'COMPLETED') { finish(r.data); return; }
      // advance
      loadSlide.mutate(current + 1);
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const ack = useMutation({
    mutationFn: () => api.post(`/learning/assignments/${assignmentId}/acknowledge`),
    onSuccess: (r) => {
      setShowAck(false);
      if (r.data?.status === 'COMPLETED') finish(r.data);
      else if (training?.assessmentEnabled) feedback.show('Acknowledged — assessment unlocks on the last slide');
      else finish(r.data);
    },
    onError: (e) => feedback.show(apiError(e), true),
  });

  const finish = (data: any) => {
    setDone(data);
    queryClient.invalidateQueries({ queryKey: ['my-trainings'] });
    queryClient.invalidateQueries({ queryKey: ['my-training-item'] });
  };

  const isLast = slide && current >= slide.totalSlides;
  const canNext = slide && viewTimer >= (slide.minViewSeconds || 0);

  if (done) {
    return (
      <Box sx={{ minHeight: '80vh', display: 'grid', placeItems: 'center', p: 3 }}>
        <Card sx={{ p: { xs: 3, md: 5 }, textAlign: 'center', maxWidth: 480, borderRadius: '24px' }}>
          <Box sx={{ fontSize: 64 }} aria-hidden>🎉</Box>
          <Typography variant="h4" fontWeight={800} sx={{ mt: 1 }}>
            Training complete. Another skill unlocked!
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mt: 1 }}>
            {training?.title}
          </Typography>
          {done.certificateId && (
            <Chip label={`Certificate: ${done.certificateId}`} color="success" sx={{ mt: 2, borderRadius: 2 }} />
          )}
          <Button variant="contained" size="large" sx={{ mt: 3 }} onClick={() => nav('/my-learning')}>
            Back to My Learning
          </Button>
        </Card>
      </Box>
    );
  }

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
      {feedback.node}
      {/* header */}
      <Stack direction="row" alignItems="center" spacing={2} sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Button startIcon={<ArrowBackIcon />} onClick={() => nav('/my-learning')} size="small">Save & exit</Button>
        <Box sx={{ flex: 1 }}>
          <Typography variant="subtitle1" fontWeight={700}>{training?.title || 'Training'}</Typography>
          <LinearProgress
            variant="determinate"
            value={slide ? Math.round((slide.highestCompletedSlide / slide.totalSlides) * 100) : 0}
            sx={{ mt: 0.5, height: 6, borderRadius: 4 }}
          />
        </Box>
        <Typography variant="body2" color="text.secondary">
          {slide ? `${current} / ${slide.totalSlides} · ${Math.round((slide.highestCompletedSlide / slide.totalSlides) * 100)}%` : ''}
        </Typography>
      </Stack>

      {/* slide viewer */}
      <Box sx={{ flex: 1, display: 'grid', placeItems: 'center', p: { xs: 1, md: 3 } }}>
        {loadSlide.isPending && <CircularProgress />}
        {slide && (
          <Box
            component="img"
            src={slide.imageUrl}
            alt={`Slide ${current}`}
            sx={{
              maxWidth: '100%', maxHeight: 'calc(100vh - 220px)',
              borderRadius: '12px', border: '1px solid', borderColor: 'divider',
              boxShadow: 3, aspectRatio: '16/9', objectFit: 'contain', bgcolor: 'background.paper',
            }}
          />
        )}
      </Box>

      {/* footer */}
      <Stack direction="row" spacing={2} alignItems="center" sx={{ p: 2, borderTop: '1px solid', borderColor: 'divider' }}>
        <Button
          variant="outlined"
          disabled={current <= 1 || loadSlide.isPending}
          onClick={() => loadSlide.mutate(current - 1)}
        >
          ← Previous
        </Button>
        <Box sx={{ flex: 1 }}>
          {(slide?.minViewSeconds || 0) > 0 && !canNext && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center' }}>
              Viewing time: {viewTimer}s / {slide.minViewSeconds}s
            </Typography>
          )}
        </Box>
        <Button
          variant="contained"
          size="large"
          disabled={!canNext || loadSlide.isPending || complete.isPending}
          onClick={() => complete.mutate(current)}
        >
          {isLast ? 'Complete Training ✓' : 'Next →'}
        </Button>
      </Stack>

      {/* acknowledgment dialog */}
      <Dialog open={showAck} onClose={() => setShowAck(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Confirm understanding</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            "I confirm that I have reviewed and understood this training."
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowAck(false)}>Not yet</Button>
          <Button variant="contained" onClick={() => ack.mutate()} disabled={ack.isPending}>
            I confirm
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Stack,
  Typography,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import { api, apiError } from '../api/client';
import { Loading } from '../components/ui';
import { APP_NAME, COMPANY } from '../layout/AppShell';

/** Public candidate page: review + accept/decline the Letter of Intent. */
export default function OnboardingLoi() {
  const { token } = useParams();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['loi', token],
    queryFn: () => api.get(`/onboarding/candidate/${token}`).then((r) => r.data),
    retry: false,
  });

  const respond = async (accept: boolean) => {
    setBusy(true);
    setError('');
    try {
      await api.post(`/onboarding/candidate/${token}/respond`, { accept });
      setResult(accept ? 'accepted' : 'declined');
      queryClient.invalidateQueries();
    } catch (err) {
      setError(apiError(err));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <Loading label="Opening your Letter of Intent…" />;

  return (
    <Box minHeight="100vh" bgcolor="background.default" p={{ xs: 2, md: 4 }}>
      <Stack alignItems="center" spacing={3}>
        <Typography variant="h5" fontWeight={800}>
          {APP_NAME} · Letter of Intent
        </Typography>
      {error && (
        <Alert severity="error" sx={{ width: '100%', maxWidth: 720, borderRadius: 3 }}>
          {error}
        </Alert>
      )}
      {result ? (
        <Alert severity={result === 'accepted' ? 'success' : 'info'} sx={{ width: '100%', maxWidth: 720, borderRadius: 3 }}>
          {result === 'accepted'
            ? 'Thank you! Your acceptance has been recorded. Our team will reach out with joining details.'
            : 'Your decision has been recorded. We wish you the best.'}
        </Alert>
      ) : data ? (
        <Card sx={{ width: '100%', maxWidth: 720 }}>
          <CardContent sx={{ p: { xs: 3, md: 4 } }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
              <Box>
                <Typography variant="h6">{data.candidateName}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {data.designation} · Reference {data.caseNumber}
                </Typography>
              </Box>
              <Chip
                label={data.loiStatus === 'ACCEPTED' ? 'Accepted' : data.loiStatus === 'DECLINED' ? 'Declined' : 'Awaiting response'}
                color={data.loiStatus === 'ACCEPTED' ? 'success' : data.loiStatus === 'DECLINED' ? 'default' : 'warning'}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Proposed joining date: <strong>{data.joiningDate}</strong>
            </Typography>
            <Box
              sx={{
                bgcolor: 'background.default',
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: 3,
                p: 3,
                maxHeight: 420,
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
                fontSize: 14,
              }}
            >
              {data.letterPreview || 'Letter details available in the attached documents.'}
            </Box>
            {data.loiStatus === 'AWAITING_RESPONSE' && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 3 }}>
                <Button
                  variant="contained"
                  color="success"
                  size="large"
                  startIcon={<CheckCircleIcon />}
                  disabled={busy}
                  onClick={() => respond(true)}
                  fullWidth
                >
                  Accept Letter of Intent
                </Button>
                <Button
                  variant="outlined"
                  color="error"
                  size="large"
                  startIcon={<CancelIcon />}
                  disabled={busy}
                  onClick={() => respond(false)}
                  fullWidth
                >
                  Decline
                </Button>
              </Stack>
            )}
          </CardContent>
        </Card>
      ) : (
        <Alert severity="error" sx={{ width: '100%', maxWidth: 720, borderRadius: 3 }}>
          This link is invalid or has expired. Please contact HR.
        </Alert>
      )}
        <Typography variant="caption" color="text.secondary">
          © {new Date().getFullYear()} {COMPANY}
        </Typography>
      </Stack>
    </Box>
  );
}

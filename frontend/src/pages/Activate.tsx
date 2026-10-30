import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { api, apiError } from '../api/client';
import { APP_NAME, COMPANY } from '../layout/AppShell';

export default function Activate() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/activate', { token, password });
      setDone(true);
      setTimeout(() => nav('/login', { replace: true }), 1800);
    } catch (err) {
      setError(apiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack minHeight="100vh" alignItems="center" justifyContent="center" bgcolor="background.default" p={2}>
      <Card sx={{ maxWidth: 440, width: '100%' }}>
        <CardContent sx={{ p: 4 }}>
          <Typography variant="h5" gutterBottom>
            Set your password
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            Welcome to {APP_NAME}! Choose a password to activate your access — or to
            complete a password reset if you requested one.
          </Typography>
          {done ? (
            <Alert severity="success" sx={{ borderRadius: 3 }}>
              Password set. Redirecting to sign in…
            </Alert>
          ) : (
            <>
              {error && (
                <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }}>
                  {error}
                </Alert>
              )}
              <form onSubmit={submit}>
                <Stack spacing={2}>
                  <TextField
                    label="New password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    helperText="Minimum 8 characters"
                    fullWidth
                  />
                  <TextField
                    label="Confirm password"
                    type="password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    required
                    fullWidth
                  />
                  <Button type="submit" variant="contained" size="large" disabled={busy || !token} fullWidth>
                    {busy ? 'Activating…' : 'Activate account'}
                  </Button>
                </Stack>
              </form>
            </>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 3, textAlign: 'center' }}>
            Already activated? <Link to="/login">Sign in</Link>
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, textAlign: 'center' }}>
            © {new Date().getFullYear()} {COMPANY}
          </Typography>
        </CardContent>
      </Card>
    </Stack>
  );
}

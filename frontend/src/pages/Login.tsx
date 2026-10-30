import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  InputAdornment,
  Link,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import LightModeIcon from '@mui/icons-material/LightMode';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import bg from '../assets/peoplelogin.png';
import logoBlue from '../assets/replaice-logo-light.png';
import { useAuth } from '../store/auth';
import { api, apiError } from '../api/client';
import { useThemeMode } from '../theme/ThemeContext';

const NAVY = 'rgba(11, 27, 58,';

/** Typographic platform wordmark — "Replaice Team" as the product name. */
function PlatformWordmark({ onDark = false, size = 32 }: { onDark?: boolean; size?: number }) {
  return (
    <Box>
      <Typography
        component="div"
        sx={{
          fontWeight: 800,
          fontSize: size,
          letterSpacing: '-0.3px',
          lineHeight: 1.05,
          color: onDark ? '#fff' : 'text.primary',
        }}
      >
        Replaice Team
      </Typography>
      <Typography
        variant="caption"
        sx={{
          display: 'block',
          mt: 0.75,
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.22em',
          textTransform: 'uppercase',
          color: onDark ? 'rgba(255,255,255,0.78)' : 'text.secondary',
        }}
      >
        HRMS Platform
      </Typography>
    </Box>
  );
}

export default function Login() {
  const login = useAuth((s) => s.login);
  const nav = useNavigate();
  const theme = useTheme();
  const { mode, toggle } = useThemeMode();
  const isDark = theme.palette.mode === 'dark';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotDone, setForgotDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(email.trim(), password, remember);
      nav('/', { replace: true });
    } catch (err) {
      setError(apiError(err));
    } finally {
      setBusy(false);
    }
  };

  const sendReset = async () => {
    setForgotBusy(true);
    try {
      await api.post('/auth/forgot-password', { email: forgotEmail.trim() });
      setForgotDone(true);
    } catch (err) {
      setError(apiError(err));
    } finally {
      setForgotBusy(false);
    }
  };

  return (
    <Box
      sx={{
        minHeight: '100dvh',
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: { xs: 'center', md: 'flex-end' },
        p: { xs: 2, sm: 3, md: 8 },
        backgroundImage: `url(${bg})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      {/* Navy → transparent gradient overlay (WCAG AA backdrop for white text) */}
      <Box
        aria-hidden
        sx={{
          position: 'absolute',
          inset: 0,
          background: `linear-gradient(100deg,
            ${NAVY} 0.94) 0%,
            ${NAVY} 0.82) 34%,
            ${NAVY} 0.45) 64%,
            ${NAVY} 0.10) 100%)`,
        }}
      />

      {/* Light / dark mode toggle */}
      <Tooltip title={isDark ? 'Light mode' : 'Dark mode'}>
        <IconButton
          aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          onClick={toggle}
          sx={{
            position: 'absolute',
            top: { xs: 16, md: 24 },
            right: { xs: 16, md: 24 },
            zIndex: 2,
            color: '#fff',
            bgcolor: 'rgba(255,255,255,0.18)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(255,255,255,0.35)',
            transition: 'all .25s ease',
            '&:hover': { bgcolor: 'rgba(255,255,255,0.30)' },
          }}
        >
          {isDark ? <LightModeIcon /> : <DarkModeIcon />}
        </IconButton>
      </Tooltip>

      <Box
        sx={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          maxWidth: 1220,
          mx: 'auto',
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1.1fr 1fr' },
          alignItems: 'center',
          gap: { xs: 4, md: 10 },
        }}
      >
        {/* ---------- Left: branding (hidden on mobile) ---------- */}
        <Stack spacing={4} sx={{ display: { xs: 'none', md: 'flex' }, maxWidth: 560 }}>
          <PlatformWordmark onDark size={34} />
          <Typography variant="h2" component="h1" fontWeight={800} sx={{ color: '#fff', letterSpacing: '-0.5px' }}>
            A better workplace for great people
          </Typography>
        </Stack>

        {/* ---------- Right: floating login card ---------- */}
        <Stack spacing={2} alignItems="center">
          {/* compact brand on mobile */}
          <Box sx={{ display: { xs: 'block', md: 'none' }, mb: 1 }}>
            <PlatformWordmark onDark size={24} />
          </Box>

          <Card
            elevation={0}
            sx={{
              width: '100%',
              maxWidth: 432,
              borderRadius: '20px',
              p: { xs: 3, sm: 4 },
              bgcolor: isDark ? 'rgba(23, 36, 58, 0.90)' : 'rgba(255, 255, 255, 0.94)',
              backdropFilter: 'blur(16px)',
              border: '1px solid',
              borderColor: isDark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(255, 255, 255, 0.85)',
              boxShadow: '0 24px 64px rgba(11, 27, 58, 0.38)',
              transition: 'transform .25s ease, box-shadow .25s ease',
              '&:hover': { boxShadow: '0 28px 72px rgba(11, 27, 58, 0.44)' },
            }}
          >
            <Stack spacing={1} sx={{ mb: 3 }}>
              <Box sx={{ display: { xs: 'none', md: 'block' }, mb: 1 }}>
                <PlatformWordmark size={24} />
              </Box>
              <Typography variant="h5" component="h2">
                Sign in to your HR workspace
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Use your Replaice work email.
              </Typography>
            </Stack>

            {error && (
              <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }} role="alert">
                {error}
              </Alert>
            )}

            <form onSubmit={submit} noValidate>
              <Stack spacing={2}>
                <TextField
                  label="Work email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  fullWidth
                  autoFocus
                  autoComplete="email"
                  placeholder="you@replaice.co"
                  InputProps={{
                    startAdornment: (
                      <InputAdornment position="start">
                        <MailOutlineIcon fontSize="small" color="action" />
                      </InputAdornment>
                    ),
                  }}
                />
                <TextField
                  label="Password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  fullWidth
                  autoComplete="current-password"
                  InputProps={{
                    startAdornment: (
                      <InputAdornment position="start">
                        <LockOutlinedIcon fontSize="small" color="action" />
                      </InputAdornment>
                    ),
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          onClick={() => setShowPassword((v) => !v)}
                          edge="end"
                          tabIndex={0}
                        >
                          {showPassword ? <VisibilityOff /> : <Visibility />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  }}
                />

                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={remember}
                        onChange={(e) => setRemember(e.target.checked)}
                        size="small"
                        inputProps={{ 'aria-label': 'Keep me signed in' }}
                      />
                    }
                    label={<Typography variant="body2">Keep me signed in</Typography>}
                  />
                  <Link
                    component="button"
                    type="button"
                    variant="body2"
                    onClick={() => {
                      setForgotEmail(email);
                      setForgotDone(false);
                      setForgotOpen(true);
                    }}
                    sx={{ textDecoration: 'none', fontWeight: 600 }}
                  >
                    Forgot password?
                  </Link>
                </Stack>

                <Button
                  type="submit"
                  variant="contained"
                  size="large"
                  fullWidth
                  disabled={busy}
                  endIcon={busy ? <CircularProgress size={18} color="inherit" /> : <ArrowForwardIcon />}
                  sx={{
                    py: 1.4,
                    fontSize: 16,
                    transition: 'all .2s ease',
                    '&:hover': { transform: 'translateY(-1px)', boxShadow: 6 },
                    '&:active': { transform: 'translateY(0)' },
                  }}
                >
                  {busy ? 'Signing in…' : 'Sign In'}
                </Button>
              </Stack>
            </form>

            <Divider sx={{ my: 3 }}>
              <Typography variant="caption" color="text.secondary">
                Invitation-based access
              </Typography>
            </Divider>

            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center' }}>
              New joiners receive an activation link by email.
              No public signup — contact HR if you need access.
            </Typography>
          </Card>

        </Stack>
      </Box>

      {/* ---------- Corner marks ---------- */}
      <Box
        component="img"
        src={logoBlue}
        alt="Replaice Team"
        sx={{
          position: 'absolute',
          right: { xs: 16, md: 24 },
          bottom: { xs: 14, md: 20 },
          height: { xs: 20, md: 26 },
          width: 'auto',
          zIndex: 1,
        }}
      />
      <Typography
        variant="caption"
        sx={{
          position: 'absolute',
          left: { xs: 16, md: 24 },
          bottom: { xs: 16, md: 24 },
          zIndex: 1,
          color: 'rgba(255,255,255,0.88)',
          textShadow: '0 1px 8px rgba(11,27,58,.6)',
        }}
      >
        © {new Date().getFullYear()} Replaice Technology Pvt Ltd
      </Typography>

      {/* ---------- Forgot password dialog ---------- */}
      <Dialog open={forgotOpen} onClose={() => setForgotOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Reset your password</DialogTitle>
        <DialogContent>
          {forgotDone ? (
            <Alert severity="success" sx={{ mt: 1, borderRadius: 3 }}>
              If an account exists for <strong>{forgotEmail}</strong>, a reset link has been sent.
              The link expires in 1 hour.
            </Alert>
          ) : (
            <TextField
              label="Work email"
              type="email"
              value={forgotEmail}
              onChange={(e) => setForgotEmail(e.target.value)}
              fullWidth
              autoFocus
              required
              sx={{ mt: 1 }}
              helperText="We'll email you a secure link to set a new password."
            />
          )}
          {forgotDone && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
              No access to your email? Ask HR to reset your access from the admin console.
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setForgotOpen(false)}>Close</Button>
          {!forgotDone && (
            <Button
              variant="contained"
              disabled={forgotBusy || !forgotEmail.includes('@')}
              onClick={sendReset}
              endIcon={forgotBusy ? <CircularProgress size={18} color="inherit" /> : undefined}
            >
              {forgotBusy ? 'Sending…' : 'Send reset link'}
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </Box>
  );
}

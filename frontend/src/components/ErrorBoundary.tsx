import { Component, ReactNode } from 'react';
import { Alert, Button, Stack, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';

interface State {
  error: Error | null;
}

/**
 * Catches render crashes and SHOWS them instead of a blank page.
 * A blank dashboard should never be silent — display the error with a
 * recovery action so it can be reported and fixed.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: any) {
    // eslint-disable-next-line no-console
    console.error(`[${this.props.label || 'App'}] render crashed:`, error, info?.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <Stack sx={{ p: { xs: 2, md: 4 }, maxWidth: 760, mx: 'auto' }}>
          <Alert severity="error" sx={{ borderRadius: 3 }}>
            <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 0.5 }}>
              {this.props.label || 'This page'} hit an error
            </Typography>
            <Typography variant="body2" sx={{ fontFamily: 'monospace', wordBreak: 'break-word' }}>
              {this.state.error.message}
            </Typography>
          </Alert>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button
              variant="contained"
              startIcon={<RefreshIcon />}
              onClick={() => {
                this.setState({ error: null });
                window.location.reload();
              }}
            >
              Reload
            </Button>
            <Button onClick={() => this.setState({ error: null })}>Try again without reload</Button>
          </Stack>
        </Stack>
      );
    }
    return this.props.children;
  }
}

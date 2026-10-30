import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ThemeProvider, createTheme, CssBaseline } from '@mui/material';
import type { ReactNode } from 'react';

/** Design tokens — spec §3.1 (light + dark) */
const tokens = {
  light: {
    background: '#F5F8FF',
    surface: '#FFFFFF',
    primary: '#2563EB',
    secondary: '#60A5FA',
    heading: '#14213D',
    body: '#475569',
    border: '#E4EAF5',
    success: '#0D9488',
    warning: '#F59E0B',
    error: '#DC2626',
  },
  dark: {
    background: '#0B1220',
    sidebar: '#101B30',
    surface: '#17243A',
    primary: '#60A5FA',
    secondary: '#93C5FD',
    heading: '#F1F5F9',
    body: '#94A3B8',
    border: '#293B55',
    success: '#2DD4BF',
    warning: '#FBBF24',
    error: '#F87171',
  },
};

export const themePalette = tokens;

function buildTheme(mode: 'light' | 'dark') {
  const t = tokens[mode];
  return createTheme({
    palette: {
      mode,
      primary: { main: t.primary },
      secondary: { main: t.secondary },
      success: { main: t.success },
      warning: { main: t.warning },
      error: { main: t.error },
      background: mode === 'light'
        ? { default: t.background, paper: t.surface }
        : { default: t.background, paper: t.surface },
      text: { primary: t.heading, secondary: t.body },
      divider: t.border,
    },
    shape: { borderRadius: 10 },
    typography: {
      fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      h4: { fontWeight: 700 },
      h5: { fontWeight: 700 },
      h6: { fontWeight: 600 },
      subtitle2: { fontWeight: 600 },
      button: { textTransform: 'none', fontWeight: 600 },
    },
    components: {
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            ...(mode === 'dark' ? { backgroundColor: tokens.dark.surface } : {}),
          },
          rounded: { borderRadius: 16 },
        },
        defaultProps: { elevation: 0 },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            borderRadius: 16,
            border: `1px solid ${t.border}`,
            transition: 'box-shadow .25s ease, transform .25s ease',
            '&:hover': { boxShadow: '0 8px 24px rgba(20,33,61,0.08)' },
          },
        },
      },
      MuiButton: { styleOverrides: { root: { borderRadius: 10, paddingInline: 18 } } },
      MuiTextField: { defaultProps: { size: 'small' } },
      MuiTableCell: { styleOverrides: { head: { fontWeight: 700 } } },
      MuiChip: { styleOverrides: { root: { fontWeight: 600 } } },
    },
  });
}

interface ModeCtx {
  mode: 'light' | 'dark';
  toggle: () => void;
}
const Ctx = createContext<ModeCtx>({ mode: 'light', toggle: () => {} });
export const useThemeMode = () => useContext(Ctx);

export function ThemeModeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<'light' | 'dark'>(
    () => (localStorage.getItem('rt-theme') as 'light' | 'dark') || 'light',
  );
  useEffect(() => {
    localStorage.setItem('rt-theme', mode);
  }, [mode]);
  const theme = useMemo(() => buildTheme(mode), [mode]);
  const value = useMemo(
    () => ({ mode, toggle: () => setMode((m) => (m === 'light' ? 'dark' : 'light')) }),
    [mode],
  );
  return (
    <Ctx.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </Ctx.Provider>
  );
}

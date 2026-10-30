import { create } from 'zustand';
import { api, setTokens, setOnUnauthorized, hasRefreshToken } from '../api/client';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  roles: string[];
  employeeId: string | null;
  preferences: Record<string, any>;
}

interface AuthState {
  user: SessionUser | null;
  loading: boolean;
  bootstrap: () => Promise<void>;
  login: (email: string, password: string, remember?: boolean) => Promise<void>;
  logout: () => void;
}

export const useAuth = create<AuthState>((set) => {
  setOnUnauthorized(() => set({ user: null }));

  return {
    user: null,
    loading: true,
    async bootstrap() {
      try {
        if (!hasRefreshToken()) {
          set({ loading: false });
          return;
        }
        // token refresh + me
        const stored =
          localStorage.getItem('rt-refresh') ?? sessionStorage.getItem('rt-refresh');
        const r = await api.post('/auth/refresh', { refreshToken: stored });
        setTokens(r.data.accessToken, r.data.refreshToken, !sessionStorage.getItem('rt-refresh'));
        const me = await api.get('/auth/me');
        set({ user: me.data, loading: false });
      } catch {
        set({ user: null, loading: false });
      }
    },
    async login(email, password, remember = true) {
      const res = await api.post('/auth/login', { email, password });
      setTokens(res.data.accessToken, res.data.refreshToken, remember);
      set({ user: res.data.user });
    },
    logout() {
      api.post('/auth/logout').catch(() => undefined);
      setTokens(null, null);
      set({ user: null });
    },
  };
});

export const hasRole = (user: SessionUser | null, ...roles: string[]) =>
  !!user?.roles.some((r) => roles.includes(r));

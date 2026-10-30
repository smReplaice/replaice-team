import axios from 'axios';

export const api = axios.create({
  baseURL: (import.meta as any).env?.VITE_API_URL || '/api',
});

const REFRESH_KEY = 'rt-refresh';

function readRefreshToken(): string | null {
  // "Keep me signed in" → localStorage (survives browser close); otherwise sessionStorage.
  return localStorage.getItem(REFRESH_KEY) ?? sessionStorage.getItem(REFRESH_KEY);
}

let refreshToken: string | null = readRefreshToken();
let accessToken: string | null = null;
let onUnauthorized: () => void = () => {};
let refreshPromise: Promise<string | null> | null = null;

export function setTokens(access: string | null, refresh: string | null, remember = true) {
  accessToken = access;
  refreshToken = refresh;
  localStorage.removeItem(REFRESH_KEY);
  sessionStorage.removeItem(REFRESH_KEY);
  if (refresh) {
    (remember ? localStorage : sessionStorage).setItem(REFRESH_KEY, refresh);
  }
}

export function getAccessToken() {
  return accessToken;
}

export function apiBase() {
  return (import.meta as any).env?.VITE_API_URL || '/api';
}

export function setOnUnauthorized(fn: () => void) {
  onUnauthorized = fn;
}

export function hasRefreshToken() {
  return !!refreshToken;
}

async function tryRefresh(): Promise<string | null> {
  if (!refreshToken) return null;
  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${(import.meta as any).env?.VITE_API_URL || '/api'}/auth/refresh`, { refreshToken })
      .then((res) => {
        // keep the previous persistence choice on rotation
        const remember = !sessionStorage.getItem(REFRESH_KEY);
        setTokens(res.data.accessToken, res.data.refreshToken, remember);
        return res.data.accessToken as string;
      })
      .catch(() => {
        setTokens(null, null);
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && !original._retried) {
      original._retried = true;
      const token = await tryRefresh();
      if (token) {
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      }
      onUnauthorized();
    }
    return Promise.reject(error);
  },
);

export function apiError(err: any): string {
  const msg = err?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(' · ');
  return msg || err?.message || 'Something went wrong';
}

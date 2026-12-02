import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { getWebEnv } from '@/config/env';
import { useAuthStore } from '@/stores/auth.store';

export interface ApiErrorShape {
  status: number;
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

export function mapApiError(err: unknown): ApiErrorShape {
  if (axios.isAxiosError(err)) {
    const axiosErr = err as AxiosError<{
      error?: { code?: string; message?: string; details?: unknown; requestId?: string };
      message?: string;
    }>;
    const status = axiosErr.response?.status ?? 0;
    const data = axiosErr.response?.data;
    const payload = data?.error;
    if (payload?.message) {
      return {
        status,
        code: payload.code ?? 'API_ERROR',
        message: payload.message,
        details: payload.details,
        requestId: payload.requestId,
      };
    }
    if (status === 0) {
      return {
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Unable to reach the VitaLedger server. Check your internet connection.',
      };
    }
    return {
      status,
      code: `HTTP_${String(status)}`,
      message: data?.message ?? axiosErr.message,
    };
  }
  if (err instanceof Error) {
    return { status: 0, code: 'CLIENT_ERROR', message: err.message };
  }
  return { status: 0, code: 'UNKNOWN_ERROR', message: 'An unexpected error occurred' };
}

export const apiClient = axios.create({
  baseURL: getWebEnv().apiUrl,
  withCredentials: true,
  timeout: 20_000,
});

export const rootClient = axios.create({
  baseURL: getWebEnv().apiOrigin,
  withCredentials: true,
  timeout: 20_000,
});

apiClient.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Single-flight silent refresh queue
let refreshPromise: Promise<string | null> | null = null;

async function performSilentRefresh(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = axios
      .post<{ accessToken: string }>(
        `${getWebEnv().apiUrl}/auth/refresh`,
        {},
        { withCredentials: true, timeout: 10_000 },
      )
      .then((res) => {
        const nextToken = res.data.accessToken;
        useAuthStore.getState().updateAccessToken(nextToken);
        return nextToken;
      })
      .catch(() => {
        useAuthStore.getState().clearSession(true);
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

interface RetriableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

apiClient.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config as RetriableConfig | undefined;
    const status = error.response?.status;
    const url = original?.url ?? '';

    const isAuthEndpoint =
      url.includes('/auth/login') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/register') ||
      url.includes('/auth/mfa/verify');

    if (status === 401 && original && !original._retried && !isAuthEndpoint) {
      original._retried = true;
      const refreshedToken = await performSilentRefresh();
      if (refreshedToken) {
        original.headers.Authorization = `Bearer ${refreshedToken}`;
        return apiClient(original);
      }
    }

    return Promise.reject(error);
  },
);


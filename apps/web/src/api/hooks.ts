import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { getWebEnv } from '@/config/env';
import type { WalletSummary } from '@/lib/signer';
import { useAuthStore, type AuthUser } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';
import { apiClient, rootClient } from './client';

export interface ReadyResponse {
  status: string;
  database: { connected: boolean };
  chain: {
    connected: boolean;
    chainId: number;
    blockNumber: number | null;
    lowBalanceWarning: boolean;
  };
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface PublicVerifyResponse {
  verified: boolean;
  certificateType?: string;
  anchorStatus: string;
  onChainVerified: boolean | null;
  issuedAt?: string;
  anchoredAt?: string | null;
  expiresAt?: string | null;
  revoked?: boolean;
  txHash?: string | null;
  issuingFacility?: {
    name: string;
    code: string;
    state: string;
    type: string;
  } | null;
}

export interface EmergencyProfileResponse {
  emergencyProfile: {
    healthId: string;
    bloodGroup?: string | null;
    genotype?: string | null;
    emergencyContact?: { name: string; relationship: string; phone: string } | null;
    allergies?: Array<{ substance?: string; reaction?: string; severity?: string }>;
    chronicConditions?: Array<{ icd10Code?: string; display?: string }>;
  };
}

export function useReadyStatus() {
  return useQuery({
    queryKey: ['system', 'ready'],
    queryFn: async () => {
      const res = await rootClient.get<ReadyResponse>('/ready');
      return res.data;
    },
    refetchInterval: 30_000,
    retry: 1,
  });
}

export function useWallets() {
  const token = useAuthStore((s) => s.accessToken);
  return useQuery({
    queryKey: ['wallets'],
    enabled: Boolean(token),
    queryFn: async () => {
      const res = await apiClient.get<{ wallets: WalletSummary[] }>('/wallets');
      return res.data.wallets;
    },
  });
}

export function useNotifications() {
  const token = useAuthStore((s) => s.accessToken);
  return useQuery({
    queryKey: ['notifications'],
    enabled: Boolean(token),
    queryFn: async () => {
      const res = await apiClient.get<{ items: NotificationItem[] }>('/notifications');
      return res.data.items;
    },
    refetchInterval: 60_000,
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (notificationId: string) => {
      await apiClient.post(`/notifications/${notificationId}/read`);
    },
    onMutate: async (notificationId) => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const previous = qc.getQueryData<NotificationItem[]>(['notifications']);
      if (previous) {
        qc.setQueryData<NotificationItem[]>(
          ['notifications'],
          previous.map((n) =>
            n.id === notificationId ? { ...n, readAt: new Date().toISOString() } : n,
          ),
        );
      }
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous) qc.setQueryData(['notifications'], ctx.previous);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await apiClient.post('/notifications/read-all');
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useRealtimeNotifications(): void {
  const token = useAuthStore((s) => s.accessToken);
  const qc = useQueryClient();

  React.useEffect(() => {
    if (!token) return;
    let socket: Socket | null = null;
    try {
      socket = io(getWebEnv().apiOrigin, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 5,
      });

      socket.on('notification', (payload: NotificationItem) => {
        qc.setQueryData<NotificationItem[]>(['notifications'], (prev) =>
          prev ? [payload, ...prev.filter((i) => i.id !== payload.id)] : [payload],
        );
        toast({
          title: payload.title,
          description: payload.message,
          variant: payload.type.includes('TAMPER') || payload.type.includes('CRITICAL') ? 'danger' : 'info',
        });
      });
    } catch {
      // Non-fatal fallback to polling
    }

    return () => {
      socket?.disconnect();
    };
  }, [token, qc]);
}

export function useLoginMutation() {
  return useMutation({
    mutationFn: async (payload: { email: string; password: string }) => {
      const res = await apiClient.post<{
        mfaRequired?: boolean;
        mfaChallengeToken?: string;
        accessToken?: string;
        user?: AuthUser;
      }>('/auth/login', payload);
      return res.data;
    },
  });
}

export function useCompleteMfaLoginMutation() {
  return useMutation({
    mutationFn: async (payload: { mfaChallengeToken: string; code: string }) => {
      const res = await apiClient.post<{ accessToken: string; user: AuthUser }>(
        '/auth/login/mfa',
        payload,
      );
      return res.data;
    },
  });
}

export function useVerifyMfaStepUpMutation() {
  return useMutation({
    mutationFn: async (payload: { code: string }) => {
      const res = await apiClient.post<{ verified: boolean }>('/auth/mfa/verify', payload);
      return res.data;
    },
  });
}

export function useSendEmailOtpMutation() {
  return useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ sent: boolean }>('/auth/mfa/email-otp');
      return res.data;
    },
  });
}

export function useLogoutMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await apiClient.post('/auth/logout');
    },
    onSettled: () => {
      useAuthStore.getState().clearSession(false);
      qc.clear();
    },
  });
}

export function usePublicVerifyByCode(code: string | null) {
  return useQuery({
    queryKey: ['public', 'verify-code', code],
    enabled: Boolean(code && code.trim().length >= 4),
    queryFn: async () => {
      const res = await rootClient.get<PublicVerifyResponse>(
        `/public/verify/${encodeURIComponent(code?.trim() ?? '')}`,
      );
      return res.data;
    },
    retry: false,
  });
}

export function usePublicVerifyByHashMutation() {
  return useMutation({
    mutationFn: async (contentHash: string) => {
      const res = await rootClient.post<PublicVerifyResponse>('/public/verify-hash', {
        contentHash,
      });
      return res.data;
    },
  });
}

export function usePublicEmergencyProfile(token: string | undefined) {
  return useQuery({
    queryKey: ['public', 'emergency', token],
    enabled: Boolean(token),
    queryFn: async () => {
      const res = await rootClient.get<EmergencyProfileResponse>(
        `/public/emergency/${encodeURIComponent(token ?? '')}`,
      );
      return res.data.emergencyProfile;
    },
    retry: false,
  });
}

export function useExplorerTx(txHash: string | undefined) {
  const token = useAuthStore((s) => s.accessToken);
  return useQuery({
    queryKey: ['explorer', 'tx', txHash],
    enabled: Boolean(token && txHash),
    queryFn: async () => {
      const res = await apiClient.get<{
        hash: string;
        blockNumber: number | null;
        from: string;
        to: string | null;
        status: string;
        gasUsed: string | null;
        decodedEvents: Array<{ contract: string; event: string; args: Record<string, unknown> }>;
      }>(`/explorer/tx/${encodeURIComponent(txHash ?? '')}`);
      return res.data;
    },
    retry: false,
  });
}


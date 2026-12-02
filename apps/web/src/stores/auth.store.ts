import { create } from 'zustand';
import type { Role } from '@vitaledger/shared';

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  facilityId: string | null;
  departmentId?: string | null;
  mfaEnabled: boolean;
  identityId?: string | null;
  healthId?: string | null;
}

interface AuthState {
  accessToken: string | null;
  user: AuthUser | null;
  initialized: boolean;
  sessionExpired: boolean;
  activeFacilityId: string | null;
  setSession: (accessToken: string, user: AuthUser) => void;
  updateAccessToken: (accessToken: string) => void;
  setUser: (user: AuthUser) => void;
  setActiveFacilityId: (facilityId: string | null) => void;
  markInitialized: () => void;
  clearSession: (expired?: boolean) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  initialized: false,
  sessionExpired: false,
  activeFacilityId: null,
  setSession: (accessToken, user) => {
    set({
      accessToken,
      user,
      initialized: true,
      sessionExpired: false,
      activeFacilityId: user.facilityId,
    });
  },
  updateAccessToken: (accessToken) => {
    set({ accessToken, sessionExpired: false });
  },
  setUser: (user) => {
    set({ user });
  },
  setActiveFacilityId: (facilityId) => {
    set({ activeFacilityId: facilityId });
  },
  markInitialized: () => {
    set({ initialized: true });
  },
  clearSession: (expired = false) => {
    set({
      accessToken: null,
      user: null,
      initialized: true,
      sessionExpired: expired,
      activeFacilityId: null,
    });
  },
}));

// MFA Step-Up Re-Auth Modal Store (used by sensitive actions & ManagedSigner)
interface MfaModalState {
  open: boolean;
  reason: string;
  resolver: ((verified: boolean) => void) | null;
  requestReauth: (reason?: string) => Promise<boolean>;
  resolve: (verified: boolean) => void;
}

export const useMfaModalStore = create<MfaModalState>((set, get) => ({
  open: false,
  reason: 'Confirm your identity with MFA before performing this sensitive action.',
  resolver: null,
  requestReauth: (reason) => {
    return new Promise<boolean>((resolve) => {
      const existing = get().resolver;
      if (existing) existing(false);
      set({
        open: true,
        reason:
          reason ?? 'Confirm your identity with MFA before performing this sensitive action.',
        resolver: resolve,
      });
    });
  },
  resolve: (verified) => {
    const fn = get().resolver;
    set({ open: false, resolver: null });
    if (fn) fn(verified);
  },
}));


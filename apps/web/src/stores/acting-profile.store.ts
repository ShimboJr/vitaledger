import { create } from 'zustand';

export interface ActingProfile {
  patientId: string;
  healthId: string;
  label: string;
  relationship: string;
  isSelf: boolean;
}

interface ActingProfileState {
  actingFor: ActingProfile | null;
  setActingFor: (profile: ActingProfile | null) => void;
  resetToSelf: () => void;
}

export const useActingProfileStore = create<ActingProfileState>((set) => ({
  actingFor: null,
  setActingFor: (profile) => {
    set({ actingFor: profile && !profile.isSelf ? profile : null });
  },
  resetToSelf: () => {
    set({ actingFor: null });
  },
}));


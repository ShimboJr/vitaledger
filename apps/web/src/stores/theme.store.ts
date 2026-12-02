import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ThemePreference = 'light' | 'dark' | 'system';
export type UnitSystem = 'metric' | 'imperial';

interface PreferencesState {
  theme: ThemePreference;
  unitSystem: UnitSystem;
  sidebarCollapsed: boolean;
  setTheme: (theme: ThemePreference) => void;
  setUnitSystem: (unitSystem: UnitSystem) => void;
  toggleSidebarCollapsed: () => void;
}

export function applyThemeToDocument(pref: ThemePreference): 'light' | 'dark' {
  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved: 'light' | 'dark' =
    pref === 'system' ? (prefersDark ? 'dark' : 'light') : pref;

  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.documentElement.style.colorScheme = resolved;
  }
  return resolved;
}

export const usePreferencesStore = create<PreferencesState>()(
  persist(
    (set) => ({
      theme: 'system',
      unitSystem: 'metric',
      sidebarCollapsed: false,
      setTheme: (theme) => {
        applyThemeToDocument(theme);
        set({ theme });
      },
      setUnitSystem: (unitSystem) => {
        set({ unitSystem });
      },
      toggleSidebarCollapsed: () => {
        set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }));
      },
    }),
    {
      name: 'vitaledger-preferences',
      onRehydrateStorage: () => (state) => {
        if (state) {
          applyThemeToDocument(state.theme);
        }
      },
    },
  ),
);


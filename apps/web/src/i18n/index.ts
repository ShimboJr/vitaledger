import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import type { UnitSystem } from '@/stores/theme.store';
import en from './locales/en.json';
import fr from './locales/fr.json';
import yo from './locales/yo.json';
import ha from './locales/ha.json';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'fr', label: 'Français', short: 'FR' },
  { code: 'yo', label: 'Yorùbá', short: 'YO' },
  { code: 'ha', label: 'Hausa', short: 'HA' },
] as const;

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]['code'];

const STORAGE_KEY = 'vitaledger-lang';

function getInitialLanguage(): SupportedLanguage {
  if (typeof window !== 'undefined' && typeof window.localStorage.getItem === 'function') {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'fr' || stored === 'yo' || stored === 'ha') {
      return stored;
    }
  }
  return 'en';
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    fr: { translation: fr },
    yo: { translation: yo },
    ha: { translation: ha },
  },
  lng: getInitialLanguage(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export function setAppLanguage(lang: SupportedLanguage): void {
  void i18n.changeLanguage(lang);
  if (typeof window !== 'undefined') {
    if (typeof window.localStorage.setItem === 'function') {
      window.localStorage.setItem(STORAGE_KEY, lang);
    }
    document.documentElement.lang = lang;
    // Keep document direction synced for logical CSS / RTL readiness
    document.documentElement.dir = 'ltr';
  }
}

function resolveIntlLocale(lang: string): string {
  return lang === 'fr' ? 'fr-FR' : lang === 'yo' ? 'yo-NG' : lang === 'ha' ? 'ha-NG' : 'en-GB';
}

export function formatLocalDate(
  date: Date | string,
  lang: string = i18n.language,
  includeTime = false,
): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(resolveIntlLocale(lang), {
    dateStyle: 'medium',
    ...(includeTime ? { timeStyle: 'short' } : {}),
  }).format(d);
}

export function formatLocalTime(date: Date | string, lang: string = i18n.language): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(resolveIntlLocale(lang), {
    timeStyle: 'short',
  }).format(d);
}

export function formatLocalNumber(value: number, lang: string = i18n.language): string {
  const locale = lang === 'fr' ? 'fr-FR' : 'en-NG';
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
}

export function formatWeight(kg: number, unit: UnitSystem, lang: string = i18n.language): string {
  if (unit === 'imperial') {
    return `${formatLocalNumber(kg * 2.20462, lang)} lb`;
  }
  return `${formatLocalNumber(kg, lang)} kg`;
}

export function formatHeight(cm: number, unit: UnitSystem, lang: string = i18n.language): string {
  if (unit === 'imperial') {
    return `${formatLocalNumber(cm / 2.54, lang)} in`;
  }
  return `${formatLocalNumber(cm, lang)} cm`;
}

export function formatTemperature(
  celsius: number,
  unit: UnitSystem,
  lang: string = i18n.language,
): string {
  if (unit === 'imperial') {
    return `${formatLocalNumber((celsius * 9) / 5 + 32, lang)} °F`;
  }
  return `${formatLocalNumber(celsius, lang)} °C`;
}

export default i18n;

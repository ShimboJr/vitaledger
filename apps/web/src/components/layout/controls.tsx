import { Globe, Radio, Ruler, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useReadyStatus } from '@/api/hooks';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card-badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/tabs-tooltip-dropdown';
import { SUPPORTED_LANGUAGES, setAppLanguage } from '@/i18n';
import { useOnlineStatus } from '@/lib/pwa';
import { usePreferencesStore } from '@/stores/theme.store';

export function LanguageSwitcher() {
  const { i18n } = useTranslation();
  const active =
    SUPPORTED_LANGUAGES.find((l) => l.code === i18n.language) ?? SUPPORTED_LANGUAGES[0];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Change language" className="gap-1.5 px-2">
          <Globe className="h-4 w-4" aria-hidden="true" />
          <span className="text-[12px] font-medium">{active.short}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {SUPPORTED_LANGUAGES.map((lang) => (
          <DropdownMenuItem
            key={lang.code}
            onSelect={() => {
              setAppLanguage(lang.code);
            }}
          >
            <span className="font-mono text-[11px] text-muted">{lang.short}</span>
            <span>{lang.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function UnitToggle() {
  const { t } = useTranslation();
  const unitSystem = usePreferencesStore((s) => s.unitSystem);
  const setUnitSystem = usePreferencesStore((s) => s.setUnitSystem);

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        setUnitSystem(unitSystem === 'metric' ? 'imperial' : 'metric');
      }}
      aria-label="Toggle measurement units"
      title={unitSystem === 'metric' ? t('common.unitsMetric') : t('common.unitsImperial')}
      className="gap-1.5 px-2 text-[12px]"
    >
      <Ruler className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{unitSystem === 'metric' ? 'Metric' : 'Imperial'}</span>
    </Button>
  );
}

export function ChainStatusIndicator() {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useReadyStatus();

  if (isLoading) {
    return (
      <span role="status" aria-live="polite" className="inline-flex items-center">
        <Badge variant="info" className="px-2 sm:px-2.5">
          <Radio className="h-3 w-3 animate-pulse" aria-hidden="true" />
          <span className="hidden sm:inline">{t('chain.syncing')}</span>
          <span className="sr-only sm:hidden">{t('chain.syncing')}</span>
        </Badge>
      </span>
    );
  }

  if (isError || !data?.chain.connected) {
    return (
      <span role="status" aria-live="polite" className="inline-flex items-center">
        <Badge variant="warning" className="px-2 sm:px-2.5">
          <Radio className="h-3 w-3" aria-hidden="true" />
          <span className="hidden sm:inline">{t('chain.degraded')}</span>
          <span className="sr-only sm:hidden">{t('chain.degraded')}</span>
        </Badge>
      </span>
    );
  }

  return (
    <span role="status" aria-live="polite" className="inline-flex items-center">
      <Badge
        variant="success"
        className="px-2 sm:px-2.5"
        title={`Block #${String(data.chain.blockNumber ?? 0)}`}
      >
        <Radio className="h-3 w-3" aria-hidden="true" />
        <span className="hidden sm:inline">
          {t('chain.online')} #{data.chain.blockNumber ?? 0}
        </span>
        <span className="sr-only sm:hidden">
          {t('chain.online')} #{data.chain.blockNumber ?? 0}
        </span>
      </Badge>
    </span>
  );
}

export function OfflineBanner() {
  const online = useOnlineStatus();
  const { t } = useTranslation();
  if (online) return null;

  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 bg-warning px-4 py-2 text-[13px] font-medium text-white"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{t('common.offlineBanner')}</span>
    </div>
  );
}


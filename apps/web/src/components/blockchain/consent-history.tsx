import type * as React from 'react';
import { ConsentScope, hasScope } from '@vitaledger/shared';
import {
  Activity,
  AlertOctagon,
  Clock,
  FileText,
  FlaskConical,
  HeartPulse,
  Image as ImageIcon,
  Lock,
  Pill,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Syringe,
  User,
} from 'lucide-react';
import { formatLocalDate } from '@/i18n';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/card-badge';
import { Checkbox } from '@/components/ui/checkbox-switch';
import { AddressDisplay, ChainBadge, HashDisplay, TxLink, type IntegrityBadgeState } from './chain-primitives';

export interface ScopeMeta {
  bit: number;
  key: string;
  label: string;
  description: string;
  sensitive?: boolean;
  Icon: React.ComponentType<{ className?: string }>;
}

export const CONSENT_SCOPE_METADATA: ScopeMeta[] = [
  {
    bit: ConsentScope.DEMOGRAPHICS,
    key: 'DEMOGRAPHICS',
    label: 'Demographics',
    description: 'Name, date of birth, contact details & insurance',
    Icon: User,
  },
  {
    bit: ConsentScope.ALLERGIES,
    key: 'ALLERGIES',
    label: 'Allergies',
    description: 'Drug, food and environmental allergies',
    Icon: AlertOctagon,
  },
  {
    bit: ConsentScope.MEDICATIONS,
    key: 'MEDICATIONS',
    label: 'Medications',
    description: 'Active and historical prescriptions',
    Icon: Pill,
  },
  {
    bit: ConsentScope.DIAGNOSES,
    key: 'DIAGNOSES',
    label: 'Diagnoses',
    description: 'ICD-10 clinical conditions and assessments',
    Icon: Stethoscope,
  },
  {
    bit: ConsentScope.VITALS,
    key: 'VITALS',
    label: 'Vital Signs',
    description: 'Blood pressure, temperature, heart rate & BMI',
    Icon: HeartPulse,
  },
  {
    bit: ConsentScope.LAB,
    key: 'LAB',
    label: 'Lab Results',
    description: 'LOINC diagnostic laboratory reports',
    Icon: FlaskConical,
  },
  {
    bit: ConsentScope.IMAGING,
    key: 'IMAGING',
    label: 'Imaging & Files',
    description: 'X-rays, scans and encrypted clinical PDFs',
    Icon: ImageIcon,
  },
  {
    bit: ConsentScope.NOTES,
    key: 'NOTES',
    label: 'Clinical Notes',
    description: 'SOAP encounters, referrals & discharge summaries',
    Icon: FileText,
  },
  {
    bit: ConsentScope.IMMUNIZATIONS,
    key: 'IMMUNIZATIONS',
    label: 'Immunizations',
    description: 'Vaccination history and NPI schedule records',
    Icon: Syringe,
  },
  {
    bit: ConsentScope.SENSITIVE,
    key: 'SENSITIVE',
    label: 'Sensitive Records',
    description: 'HIV, STI, mental health & specially protected diagnoses',
    sensitive: true,
    Icon: Lock,
  },
];

// 1. ScopePicker (bitmask with plain-language labels, icons, SENSITIVE flagged)
export function ScopePicker({
  value,
  onChange,
  disabled = false,
  className,
}: {
  value: number;
  onChange: (mask: number) => void;
  disabled?: boolean;
  className?: string;
}) {
  const toggleBit = (bit: number) => {
    const next = hasScope(value, bit) ? value & ~bit : value | bit;
    onChange(next);
  };

  return (
    <div className={cn('grid gap-2 sm:grid-cols-2', className)} role="group" aria-label="Consent scopes">
      {CONSENT_SCOPE_METADATA.map((scope) => {
        const checked = hasScope(value, scope.bit);
        const { Icon } = scope;
        return (
          <div
            key={scope.key}
            className={cn(
              'flex items-start gap-2.5 rounded-control border p-2.5 transition-colors',
              checked
                ? scope.sensitive
                  ? 'border-warning bg-warning-soft/40'
                  : 'border-primary bg-primary-soft/40'
                : 'border-border bg-surface hover:bg-surface-subtle/50',
            )}
          >
            <Checkbox
              id={`scope-${scope.key}`}
              checked={checked}
              disabled={disabled}
              onCheckedChange={() => {
                toggleBit(scope.bit);
              }}
              aria-label={scope.label}
            />
            <label htmlFor={`scope-${scope.key}`} className="min-w-0 flex-1 cursor-pointer">
              <div className="flex flex-wrap items-center gap-1.5">
                <Icon
                  className={cn('h-3.5 w-3.5 shrink-0', scope.sensitive ? 'text-warning' : 'text-primary')}
                  aria-hidden="true"
                />
                <span className="text-[13px] font-medium text-text">{scope.label}</span>
                {scope.sensitive ? (
                  <Badge variant="warning" className="text-[10px]">
                    SENSITIVE
                  </Badge>
                ) : null}
              </div>
              <p className="mt-0.5 text-[12px] text-muted">{scope.description}</p>
            </label>
          </div>
        );
      })}
    </div>
  );
}

// 2. ConsentChip (scopes + expiry countdown)
function formatCountdown(expiresAt: string | Date): { text: string; expired: boolean } {
  const target = typeof expiresAt === 'string' ? new Date(expiresAt) : expiresAt;
  const diffMs = target.getTime() - Date.now();
  if (diffMs <= 0) return { text: 'Expired', expired: true };
  const totalMins = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return { text: `${String(days)}d ${String(hours)}h left`, expired: false };
  if (hours > 0) return { text: `${String(hours)}h ${String(mins)}m left`, expired: false };
  return { text: `${String(Math.max(1, mins))}m left`, expired: false };
}

export function ConsentChip({
  scopeMask,
  expiresAt,
  revoked = false,
  className,
}: {
  scopeMask: number;
  expiresAt: string | Date;
  revoked?: boolean;
  className?: string;
}) {
  const activeScopes = CONSENT_SCOPE_METADATA.filter((s) => hasScope(scopeMask, s.bit));
  const countdown = formatCountdown(expiresAt);

  return (
    <div
      className={cn(
        'inline-flex flex-wrap items-center gap-1.5 rounded-control border border-border bg-surface px-2.5 py-1.5 text-[12px]',
        className,
      )}
    >
      {activeScopes.slice(0, 4).map((s) => (
        <Badge key={s.key} variant={s.sensitive ? 'warning' : 'primary'}>
          {s.label}
        </Badge>
      ))}
      {activeScopes.length > 4 ? (
        <Badge variant="default">+{activeScopes.length - 4} more</Badge>
      ) : null}
      <span
        className={cn(
          'inline-flex items-center gap-1 ps-1 font-medium',
          revoked || countdown.expired ? 'text-danger' : 'text-muted',
        )}
      >
        <Clock className="h-3 w-3" aria-hidden="true" />
        <span>{revoked ? 'Revoked' : countdown.text}</span>
      </span>
    </div>
  );
}

// 3. AccessBanner (Consent granted vs Break-Glass warning)
export function AccessBanner({
  mode,
  consentId,
  expiresAt,
  justification,
  className,
}: {
  mode: 'CONSENT' | 'BREAK_GLASS';
  consentId?: string;
  expiresAt: string | Date;
  justification?: string;
  className?: string;
}) {
  const countdown = formatCountdown(expiresAt);

  if (mode === 'BREAK_GLASS') {
    return (
      <div
        role="alert"
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 rounded-card border border-danger/40 bg-danger-soft px-4 py-2.5 text-[13px] text-danger',
          className,
        )}
      >
        <div className="flex items-center gap-2 font-medium">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Emergency Break-Glass access active — patient notified & flagged for auditor review (
            {countdown.text})
          </span>
        </div>
        {justification ? <span className="text-[12px] opacity-90">{justification}</span> : null}
      </div>
    );
  }

  return (
    <div
      role="status"
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-card border border-primary/30 bg-primary-soft px-4 py-2.5 text-[13px] text-primary',
        className,
      )}
    >
      <div className="flex items-center gap-2 font-medium">
        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Access granted by consent {consentId ? `#${consentId.slice(0, 8)}` : ''} — expires in{' '}
          {countdown.text}
        </span>
      </div>
      <Activity className="h-4 w-4 opacity-70" aria-hidden="true" />
    </div>
  );
}

// 4. VersionHistory (hash-chained versions with authorIdentityId & signerAddress)
export interface RecordVersionItem {
  id: string;
  version: number;
  contentHash: string;
  prevHash: string;
  txHash?: string | null;
  anchorStatus: IntegrityBadgeState;
  amendReason?: string | null;
  authorIdentityId?: string | null;
  signerAddress?: string | null;
  createdAt: string;
}

export function VersionHistory({
  versions,
  className,
}: {
  versions: RecordVersionItem[];
  className?: string;
}) {
  return (
    <ol className={cn('space-y-3', className)}>
      {versions.map((v) => (
        <li key={v.id} className="rounded-card border border-border bg-surface p-3.5 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge variant="chain">v{v.version}</Badge>
              <ChainBadge status={v.anchorStatus} />
            </div>
            <time className="text-[12px] text-muted">
              {formatLocalDate(v.createdAt, undefined, true)}
            </time>
          </div>
          {v.amendReason ? (
            <p className="mt-2 rounded-[6px] bg-surface-subtle px-2.5 py-1.5 text-[12px] text-text">
              <strong>Amendment reason:</strong> {v.amendReason}
            </p>
          ) : null}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <HashDisplay hash={v.contentHash} label="Hash" />
            <HashDisplay hash={v.prevHash} label="Prev" />
            {v.authorIdentityId ? <HashDisplay hash={v.authorIdentityId} label="Author ID" /> : null}
            {v.signerAddress ? <AddressDisplay address={v.signerAddress} /> : null}
            <TxLink txHash={v.txHash} />
          </div>
        </li>
      ))}
    </ol>
  );
}


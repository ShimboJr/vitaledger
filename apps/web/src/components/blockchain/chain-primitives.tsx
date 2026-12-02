import * as React from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  HelpCircle,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Star,
  Wallet as WalletIcon,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toChecksumAddress } from '@/lib/eip55';
import { cn, truncateMiddle } from '@/lib/utils';
import { Badge } from '@/components/ui/card-badge';

// 1. ChainBadge (integrity states per design system)
export type IntegrityBadgeState = 'VERIFIED' | 'PENDING' | 'TAMPERED' | 'NOT_ANCHORED';

export function ChainBadge({
  status,
  className,
}: {
  status: IntegrityBadgeState;
  className?: string;
}) {
  const cfg = {
    VERIFIED: {
      label: 'Verified',
      variant: 'success' as const,
      Icon: ShieldCheck,
    },
    PENDING: {
      label: 'Pending anchor',
      variant: 'warning' as const,
      Icon: Clock,
    },
    TAMPERED: {
      label: 'Tampered',
      variant: 'danger' as const,
      Icon: ShieldAlert,
    },
    NOT_ANCHORED: {
      label: 'Not anchored',
      variant: 'default' as const,
      Icon: HelpCircle,
    },
  }[status];

  const { Icon } = cfg;
  return (
    <Badge variant={cfg.variant} className={className} data-integrity-status={status}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">Record integrity status: </span>
      <span>{cfg.label}</span>
    </Badge>
  );
}

// 2. HashDisplay (truncate + copy + JetBrains Mono)
export function HashDisplay({
  hash,
  head = 8,
  tail = 6,
  label,
  className,
}: {
  hash: string;
  head?: number;
  tail?: number;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(hash).then(() => {
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    });
  };

  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 overflow-hidden rounded-[6px] border border-border bg-surface-subtle px-2 py-0.5 font-mono text-[12px] text-text',
        className,
      )}
    >
      {label ? <span className="shrink-0 font-sans text-[11px] text-muted">{label}:</span> : null}
      <span className="min-w-0 truncate" title={hash}>
        {truncateMiddle(hash, head, tail)}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? 'Copied hash' : 'Copy hash'}
        className="shrink-0 rounded p-0.5 text-muted hover:text-text"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? 'Hash copied to clipboard' : ''}
      </span>
    </span>
  );
}

// 3. TxLink (opens in-app chain explorer)
export function TxLink({
  txHash,
  className,
}: {
  txHash: string | null | undefined;
  className?: string;
}) {
  if (!txHash) {
    return <span className="text-[12px] text-muted">Pending tx</span>;
  }
  return (
    <Link
      to={`/portal/explorer/tx/${encodeURIComponent(txHash)}`}
      title={txHash}
      aria-label={`Inspect transaction ${truncateMiddle(txHash, 8, 6)} in blockchain explorer`}
      className={cn(
        'inline-flex max-w-full items-center gap-1 font-mono text-[12px] text-chain hover:underline',
        className,
      )}
    >
      <span className="truncate">{truncateMiddle(txHash, 8, 6)}</span>
      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
    </Link>
  );
}

// 4. AddressDisplay (EIP-55 checksummed, truncated, copy, mono)
export function AddressDisplay({
  address,
  className,
}: {
  address: string;
  className?: string;
}) {
  const [copied, setCopied] = React.useState(false);

  const checksummed = React.useMemo(() => toChecksumAddress(address), [address]);

  const handleCopy = () => {
    void navigator.clipboard.writeText(checksummed).then(() => {
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    });
  };

  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 overflow-hidden rounded-[6px] border border-border bg-surface-subtle px-2 py-0.5 font-mono text-[12px] text-text',
        className,
      )}
    >
      <span className="min-w-0 truncate" title={checksummed}>
        {truncateMiddle(checksummed, 6, 4)}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? 'Copied address' : 'Copy wallet address'}
        className="shrink-0 rounded p-0.5 text-muted hover:text-text"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? 'Wallet address copied to clipboard' : ''}
      </span>
    </span>
  );
}

// 5. WalletChip (Managed teal / External indigo, Primary star, status)
export interface WalletChipProps {
  address: string;
  type: 'SYSTEM_MANAGED' | 'EXTERNAL' | 'WALLETCONNECT';
  status: 'PENDING' | 'ACTIVE' | 'REVOKED';
  isPrimary?: boolean;
  label?: string | null;
  className?: string;
}

export function WalletChip({
  address,
  type,
  status,
  isPrimary = false,
  label,
  className,
}: WalletChipProps) {
  const isManaged = type === 'SYSTEM_MANAGED';
  const statusVariant =
    status === 'ACTIVE' ? 'success' : status === 'PENDING' ? 'warning' : 'danger';
  const srSummary = `${isManaged ? 'Managed' : 'External'} ${isPrimary ? 'primary ' : ''}wallet ${truncateMiddle(toChecksumAddress(address), 6, 4)}, status ${status}`;

  return (
    <div
      role="group"
      aria-label={srSummary}
      className={cn(
        'inline-flex max-w-full flex-wrap items-center gap-2 rounded-control border border-border bg-surface px-2.5 py-1.5 text-[12px] shadow-subtle',
        className,
      )}
    >
      <Badge variant={isManaged ? 'primary' : 'chain'}>
        <WalletIcon className="h-3 w-3" aria-hidden="true" />
        <span>{isManaged ? 'Managed' : 'External'}</span>
      </Badge>
      {isPrimary ? (
        <span
          className="inline-flex items-center gap-0.5 font-medium text-warning"
          title="Primary wallet"
        >
          <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          <span className="sr-only">Primary</span>
        </span>
      ) : null}
      <AddressDisplay address={address} />
      {label ? <span className="text-muted">{label}</span> : null}
      <Badge variant={statusVariant}>{status}</Badge>
    </div>
  );
}

// 6. IntegrityStatus (detailed integrity card block)
export function IntegrityStatus({
  status,
  storedHash,
  recomputedHash,
  onChainMatch,
  txHash,
  details,
}: {
  status: IntegrityBadgeState;
  storedHash: string;
  recomputedHash?: string | null;
  onChainMatch?: boolean | null;
  txHash?: string | null;
  details?: string;
}) {
  return (
    <div className="rounded-card border border-border bg-surface p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-text">Cryptographic Integrity</span>
        <ChainBadge status={status} />
      </div>
      <div className="grid gap-2 text-[12px] sm:grid-cols-2">
        <div className="space-y-1">
          <p className="text-muted">Anchored Content Hash</p>
          <HashDisplay hash={storedHash} />
        </div>
        {recomputedHash ? (
          <div className="space-y-1">
            <p className="text-muted">Recomputed Hash</p>
            <HashDisplay hash={recomputedHash} />
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-[12px]">
        <span className="text-muted">
          On-chain match:{' '}
          <strong className="text-text">
            {onChainMatch === true ? 'Confirmed' : onChainMatch === false ? 'Mismatch' : 'Pending'}
          </strong>
        </span>
        <TxLink txHash={txHash} />
      </div>
      {details ? (
        <p className="flex items-center gap-1.5 text-[12px] text-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{details}</span>
        </p>
      ) : null}
    </div>
  );
}

// 7. TxProgress tracker (Pending -> Submitted -> Confirmed or Failed)
export type TxProgressState = 'IDLE' | 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';

export function TxProgress({
  status,
  txHash,
  error,
  label = 'Blockchain transaction',
  className,
}: {
  status: TxProgressState;
  txHash?: string | null;
  error?: string | null;
  label?: string;
  className?: string;
}) {
  const stages: Array<{ key: 'PENDING' | 'SUBMITTED' | 'FINAL'; label: string }> = [
    { key: 'PENDING', label: 'Pending' },
    { key: 'SUBMITTED', label: 'Submitted' },
    { key: 'FINAL', label: status === 'FAILED' ? 'Failed' : 'Confirmed' },
  ];

  const activeIdx =
    status === 'IDLE'
      ? -1
      : status === 'PENDING'
        ? 0
        : status === 'SUBMITTED'
          ? 1
          : 2;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('rounded-card border border-border bg-surface p-3.5 space-y-2.5', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-text">{label}</span>
        {txHash ? <TxLink txHash={txHash} /> : null}
      </div>
      <ol className="flex items-center gap-2">
        {stages.map((st, idx) => {
          const isFailedFinal = st.key === 'FINAL' && status === 'FAILED';
          const isComplete =
            status === 'CONFIRMED' || (activeIdx > idx && status !== 'IDLE');
          const isCurrent = activeIdx === idx && status !== 'CONFIRMED' && status !== 'FAILED';

          return (
            <li key={st.key} className="flex flex-1 items-center gap-2">
              <span
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                  isFailedFinal
                    ? 'bg-danger text-white'
                    : isComplete
                      ? 'bg-success text-white'
                      : isCurrent
                        ? 'bg-chain text-white'
                        : 'border border-border bg-surface-subtle text-muted',
                )}
              >
                {isFailedFinal ? (
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                ) : isComplete ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : isCurrent ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  idx + 1
                )}
              </span>
              <span
                className={cn(
                  'text-[12px] font-medium',
                  isFailedFinal
                    ? 'text-danger'
                    : isComplete || isCurrent
                      ? 'text-text'
                      : 'text-muted',
                )}
              >
                {st.label}
              </span>
              {idx < stages.length - 1 ? (
                <span className="h-px flex-1 bg-border" aria-hidden="true" />
              ) : null}
            </li>
          );
        })}
      </ol>
      {error ? (
        <p role="alert" className="text-[12px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}


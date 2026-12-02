import { ShieldOff } from 'lucide-react';
import { usePatientAccessStatus } from '@/api/clinical.hooks';
import { AccessBanner } from '@/components/blockchain';
import { Button, Skeleton } from '@/components/ui';

/**
 * Always rendered whenever clinical staff inspect a patient's data.
 * Shows live active Consent or Break-Glass banner, or an explicit No Active Consent notice.
 */
export function ClinicalAccessBanner({
  patientId,
  onRequestAccess,
  onBreakGlass,
}: {
  patientId: string | undefined;
  onRequestAccess?: () => void;
  onBreakGlass?: () => void;
}) {
  const statusQuery = usePatientAccessStatus(patientId);

  if (!patientId) return null;
  if (statusQuery.isLoading) {
    return <Skeleton className="h-10 w-full rounded-card" />;
  }

  const data = statusQuery.data;
  if (!data || data.mode === 'SELF') return null;

  if (data.mode === 'BREAK_GLASS' && data.expiresAt) {
    return (
      <AccessBanner
        mode="BREAK_GLASS"
        consentId={data.consentId ?? undefined}
        expiresAt={data.expiresAt}
        justification={data.justification ?? undefined}
      />
    );
  }

  if (data.mode === 'CONSENT' && data.expiresAt) {
    return (
      <AccessBanner
        mode="CONSENT"
        consentId={data.consentId ?? undefined}
        expiresAt={data.expiresAt}
      />
    );
  }

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-warning/40 bg-warning-soft/50 px-4 py-2.5 text-[13px] text-text"
    >
      <div className="flex items-center gap-2 font-medium">
        <ShieldOff className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <span>
          No active consent on file for this patient. Request patient consent or invoke emergency
          break-glass to view protected records.
        </span>
      </div>
      <div className="flex items-center gap-2">
        {onRequestAccess ? (
          <Button size="sm" variant="primary" onClick={onRequestAccess}>
            Request Access
          </Button>
        ) : null}
        {onBreakGlass ? (
          <Button size="sm" variant="danger" onClick={onBreakGlass}>
            Break-Glass
          </Button>
        ) : null}
      </div>
    </div>
  );
}


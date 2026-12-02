import { AlertTriangle, HeartPulse, Phone, ShieldAlert, ShieldOff } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { mapApiError } from '@/api/client';
import { usePublicEmergencyProfile } from '@/api/hooks';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ErrorState,
  Skeleton,
} from '@/components/ui';

export function PublicEmergencyCardPage() {
  const { token } = useParams();
  const { data, isLoading, isError, error, refetch } = usePublicEmergencyProfile(token);

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-10">
      <div className="flex items-center gap-2.5 rounded-card border border-danger/40 bg-danger-soft px-4 py-3 text-danger">
        <HeartPulse className="h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="text-[13px]">
          <p className="font-semibold">VitaLedger Emergency Responder Profile</p>
          <p>
            Displays ONLY the patient-selected emergency subset. This view has been logged and the
            patient has been notified.
          </p>
        </div>
      </div>

      {isLoading ? (
        <Card className="p-6 space-y-3">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-20 w-full" />
        </Card>
      ) : isError || !data ? (
        <ErrorState
          title="Emergency Profile Unavailable"
          description={isError ? mapApiError(error).message : 'Invalid or disabled QR token.'}
          onRetry={() => {
            void refetch();
          }}
        />
      ) : (
        <Card className="border-2 border-danger/30">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="font-mono text-[20px]">{data.healthId}</CardTitle>
              <div className="flex gap-2">
                {data.bloodGroup ? <Badge variant="danger">Blood: {data.bloodGroup}</Badge> : null}
                {data.genotype ? <Badge variant="chain">Genotype: {data.genotype}</Badge> : null}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5 text-[14px]">
            {data.emergencyContact ? (
              <div className="rounded-control border border-border bg-surface-subtle p-3.5">
                <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">
                  Emergency Contact
                </p>
                <p className="mt-1 font-semibold text-text">
                  {data.emergencyContact.name} ({data.emergencyContact.relationship})
                </p>
                <a
                  href={`tel:${data.emergencyContact.phone}`}
                  className="mt-1 inline-flex items-center gap-1.5 font-mono text-primary hover:underline"
                >
                  <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                  {data.emergencyContact.phone}
                </a>
              </div>
            ) : null}

            {data.allergies ? (
              <div>
                <h2 className="mb-2 text-[14px] font-semibold text-text">Declared Allergies</h2>
                {data.allergies.length === 0 ? (
                  <p className="text-[13px] text-muted">No active allergies listed.</p>
                ) : (
                  <ul className="space-y-2">
                    {data.allergies.map((a, i) => (
                      <li
                        key={`${String(a.substance)}-${String(i)}`}
                        className="flex items-center justify-between rounded-control border border-warning/30 bg-warning-soft/40 px-3 py-2 text-[13px]"
                      >
                        <span className="font-medium text-text">
                          {a.substance} — {a.reaction}
                        </span>
                        {a.severity ? <Badge variant="warning">{a.severity}</Badge> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {data.chronicConditions && data.chronicConditions.length > 0 ? (
              <div>
                <h2 className="mb-2 text-[14px] font-semibold text-text">Chronic Conditions</h2>
                <ul className="space-y-1.5 text-[13px]">
                  {data.chronicConditions.map((c, i) => (
                    <li key={`${String(c.icd10Code)}-${String(i)}`}>
                      <Badge variant="default" className="me-2 font-mono">
                        {c.icd10Code}
                      </Badge>
                      <span>{c.display}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function PrivacyPolicyPage() {
  return (
    <article className="mx-auto max-w-3xl space-y-5 px-4 py-10">
      <h1 className="text-[28px] font-bold text-text">Privacy Policy &amp; NDPR Compliance</h1>
      <p className="text-[15px] text-muted">
        VitaLedger is designed with privacy by design and data minimisation principles aligned with
        the Nigeria Data Protection Regulation (NDPR) and healthcare confidentiality standards.
      </p>
      <Card className="p-5 space-y-3 text-[14px] text-muted">
        <h2 className="text-[16px] font-semibold text-text">1. Zero PHI On-Chain</h2>
        <p>
          Personal health information is never written to the blockchain. Clinical records are
          encrypted off-chain with AES-256-GCM using per-patient Data Encryption Keys (DEKs).
        </p>
        <h2 className="text-[16px] font-semibold text-text">2. Right to Erasure &amp; Restriction</h2>
        <p>
          Patients may submit erasure (crypto-shredding) or restriction requests through their
          portal after MFA verification. Where statutory medical retention applies, records may be
          restricted instead of shredded.
        </p>
        <h2 className="text-[16px] font-semibold text-text">3. k-Anonymous Analytics</h2>
        <p>
          Operational health analytics are computed exclusively from anonymised event records with
          strict small-cell suppression (k &gt;= 5).
        </p>
      </Card>
    </article>
  );
}

export function TermsPage() {
  return (
    <article className="mx-auto max-w-3xl space-y-5 px-4 py-10">
      <h1 className="text-[28px] font-bold text-text">Terms of Use &amp; Academic Disclaimer</h1>
      <Card className="border-warning/40 bg-warning-soft/30 p-5 text-[14px] text-text">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          <p>
            <strong>Academic Prototype Disclaimer:</strong> VitaLedger is a final-year engineering
            prototype and is NOT a certified medical device. Only synthetic data must be entered;
            never upload real patient, NIN, biometric, or payment card records.
          </p>
        </div>
      </Card>
    </article>
  );
}

export function ForbiddenPage() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-16 text-center">
      <ShieldOff className="mb-3 h-10 w-10 text-danger" aria-hidden="true" />
      <h1 className="text-[24px] font-bold text-text">403 — Access Denied</h1>
      <p className="mt-2 text-[14px] text-muted">
        Your role or active patient consent does not permit access to this resource. Separation of
        duties prevents administrative roles from viewing clinical content.
      </p>
      <Button asChild className="mt-5">
        <Link to="/">Return Home</Link>
      </Button>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-16 text-center">
      <ShieldAlert className="mb-3 h-10 w-10 text-warning" aria-hidden="true" />
      <h1 className="text-[24px] font-bold text-text">404 — Page Not Found</h1>
      <p className="mt-2 text-[14px] text-muted">
        The VitaLedger route you requested does not exist or has moved.
      </p>
      <Button asChild className="mt-5">
        <Link to="/">Back to Landing</Link>
      </Button>
    </div>
  );
}


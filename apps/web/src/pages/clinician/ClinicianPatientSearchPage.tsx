import * as React from 'react';
import {
  ExternalLink,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { mapApiError } from '@/api/client';
import {
  usePatientSearch,
  useSentConsentRequests,
  type PatientSearchHit,
} from '@/api/clinical.hooks';
import {
  BreakGlassDialog,
  RequestAccessDialog,
} from '@/components/clinical/ConsentActionDialogs';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Input,
  Skeleton,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';

export function ClinicianPatientSearchPage() {
  const navigate = useNavigate();
  const [query, setQuery] = React.useState('');
  const searchQuery = usePatientSearch(query);
  const sentRequestsQuery = useSentConsentRequests();

  const [requestTarget, setRequestTarget] = React.useState<PatientSearchHit | null>(null);
  const [breakGlassTarget, setBreakGlassTarget] = React.useState<PatientSearchHit | null>(null);

  const pendingByPatient = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const r of sentRequestsQuery.data ?? []) {
      if (!map.has(r.patientId)) {
        map.set(r.patientId, r.status);
      }
    }
    return map;
  }, [sentRequestsQuery.data]);

  const results = searchQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">Patient Search</h1>
        <p className="text-[13px] text-muted">
          Consent-aware lookup by full name, Health ID (`VL-XXXXXXXX-C`), or phone number. Unconsented demographics stay hidden until approved or Break-Glass is invoked.
        </p>
      </div>

      <Card>
        <CardContent className="pt-4">
          <div className="relative">
            <Search
              className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-muted"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
              placeholder="Search by patient name, Health ID (VL-...), or phone number (min 2 chars)..."
              aria-label="Search patients"
              className="ps-9"
            />
          </div>
        </CardContent>
      </Card>

      {query.trim().length < 2 ? (
        <EmptyState
          title="Enter at least 2 characters to search"
          description="Search results display live consent access badges: Allowed, Request access, or Break-glass."
        />
      ) : searchQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : searchQuery.isError ? (
        <ErrorState
          title="Patient search failed"
          description={mapApiError(searchQuery.error).message}
          onRetry={() => {
            void searchQuery.refetch();
          }}
        />
      ) : results.length === 0 ? (
        <EmptyState
          title="No matching patients found"
          description="Verify the spelling, Health ID check digit, or phone number."
        />
      ) : (
        <div className="space-y-3">
          {results.map((hit) => {
            const reqStatus = pendingByPatient.get(hit.id);
            const displayName =
              hit.consentGranted && hit.firstName
                ? `${hit.firstName} ${hit.lastName ?? ''}`.trim()
                : 'Consent Required (Protected Demographics)';

            return (
              <Card key={hit.id}>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[15px] font-semibold text-text">{displayName}</h3>
                      <span className="font-mono text-[12px] text-primary">{hit.healthId}</span>
                      {hit.consentGranted ? (
                        <Badge variant="success">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Allowed</span>
                        </Badge>
                      ) : reqStatus === 'PENDING' ? (
                        <Badge variant="warning">
                          <ShieldQuestion className="h-3 w-3" aria-hidden="true" />
                          <span>Request Pending</span>
                        </Badge>
                      ) : (
                        <Badge variant="warning">
                          <ShieldQuestion className="h-3 w-3" aria-hidden="true" />
                          <span>Request access</span>
                        </Badge>
                      )}
                    </div>
                    {hit.consentGranted ? (
                      <p className="text-[12px] text-muted">
                        {hit.sex ?? '—'} · DOB: {hit.dob ? formatLocalDate(hit.dob) : '—'} · Blood:{' '}
                        {hit.bloodGroup ?? '—'} · Genotype: {hit.genotype ?? '—'}
                      </p>
                    ) : (
                      <p className="text-[12px] text-muted">
                        Demographics hidden until the patient grants consent or emergency Break-Glass is activated.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hit.consentGranted ? (
                      <Button asChild size="sm">
                        <Link to={`/portal/clinician/patients/${hit.id}`}>
                          <span>Open Chart</span>
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => {
                            setRequestTarget(hit);
                          }}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Request Access</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            setBreakGlassTarget(hit);
                          }}
                        >
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Break-Glass</span>
                        </Button>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Sent Consent Requests Live Tracker */}
      {(sentRequestsQuery.data ?? []).length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-[15px]">My Recent Access Requests</CardTitle>
            <CardDescription>Live approval status from patients</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border text-[13px]">
              {(sentRequestsQuery.data ?? []).slice(0, 8).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <span className="font-mono font-semibold text-text">
                      {r.patient?.healthId ?? r.patientId.slice(0, 8)}
                    </span>
                    <span className="ms-2 text-muted">{r.purpose}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        r.status === 'APPROVED'
                          ? 'success'
                          : r.status === 'PENDING'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {r.status}
                    </Badge>
                    {r.status === 'APPROVED' ? (
                      <Button asChild size="sm" variant="secondary">
                        <Link to={`/portal/clinician/patients/${r.patientId}`}>Open Chart</Link>
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <RequestAccessDialog
        open={Boolean(requestTarget)}
        onOpenChange={(open) => {
          if (!open) setRequestTarget(null);
        }}
        patientId={requestTarget?.id ?? null}
        patientLabel={requestTarget?.healthId ?? 'Patient'}
      />

      <BreakGlassDialog
        open={Boolean(breakGlassTarget)}
        onOpenChange={(open) => {
          if (!open) setBreakGlassTarget(null);
        }}
        patientId={breakGlassTarget?.id ?? null}
        patientLabel={breakGlassTarget?.healthId ?? 'Patient'}
        onSuccess={() => {
          if (breakGlassTarget) {
            navigate(`/portal/clinician/patients/${breakGlassTarget.id}`);
          }
        }}
      />
    </div>
  );
}


import * as React from 'react';
import { CheckCircle2, Search, Send, Share2 } from 'lucide-react';
import { mapApiError } from '@/api/client';
import {
  useCreateClinicalRecordMutation,
  useFacilityReferrals,
  usePatientSearch,
} from '@/api/clinical.hooks';
import { useDirectory } from '@/api/patient.hooks';
import { ChainBadge, HashDisplay, TxLink } from '@/components/blockchain';
import { ClinicalAccessBanner } from '@/components/clinical/ClinicalAccessBanner';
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
  Label,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

const ACCEPTANCE_KEY = 'vl_referral_acceptance_state';

function loadAcceptances(): Record<string, 'SENT' | 'ACCEPTED' | 'COMPLETED'> {
  try {
    const raw = window.localStorage.getItem(ACCEPTANCE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, 'SENT' | 'ACCEPTED' | 'COMPLETED'>) : {};
  } catch {
    return {};
  }
}

export function ClinicianReferralsPage() {
  const directoryQuery = useDirectory();
  const referralsQuery = useFacilityReferrals();
  const createRecord = useCreateClinicalRecordMutation();

  const [patientId, setPatientId] = React.useState('');
  const [patientQuery, setPatientQuery] = React.useState('');
  const patientSearch = usePatientSearch(patientQuery);

  const [referredToFacility, setReferredToFacility] = React.useState('');
  const [referredToSpecialty, setReferredToSpecialty] = React.useState('Cardiology');
  const [urgency, setUrgency] = React.useState<'ROUTINE' | 'URGENT' | 'EMERGENCY'>('ROUTINE');
  const [reason, setReason] = React.useState('');
  const [clinicalSummary, setClinicalSummary] = React.useState('');

  const [acceptanceMap, setAcceptanceMap] = React.useState(loadAcceptances);

  const updateAcceptance = (id: string, status: 'SENT' | 'ACCEPTED' | 'COMPLETED') => {
    const next = { ...acceptanceMap, [id]: status };
    setAcceptanceMap(next);
    try {
      window.localStorage.setItem(ACCEPTANCE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    toast({ title: `Referral marked ${status}`, variant: 'success' });
  };

  const handleSendReferral = async () => {
    if (!patientId || !referredToFacility.trim() || reason.trim().length < 5 || clinicalSummary.trim().length < 5) {
      return;
    }
    try {
      await createRecord.mutateAsync({
        patientId,
        recordType: 'Referral',
        payload: {
          resourceType: 'Referral',
          referredToFacility: referredToFacility.trim(),
          referredToSpecialty: referredToSpecialty.trim(),
          urgency,
          reason: reason.trim(),
          clinicalSummary: clinicalSummary.trim(),
        },
      });
      toast({
        title: 'Referral letter generated & anchored',
        description: `Sent to ${referredToFacility} (${referredToSpecialty}).`,
        variant: 'success',
      });
      setReason('');
      setClinicalSummary('');
    } catch (err: unknown) {
      toast({ title: 'Referral failed', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">Referral Letters</h1>
        <p className="text-[13px] text-muted">
          Generate anchored inter-facility referrals and track receiving-facility acceptance.
        </p>
      </div>

      {patientId ? <ClinicalAccessBanner patientId={patientId} /> : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[15px]">
              <Share2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Generate Referral Letter</span>
            </CardTitle>
            <CardDescription>Encrypted &amp; hash-anchored on-chain via RecordService</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {!patientId ? (
              <div className="space-y-2">
                <Label htmlFor="ref-patient">Search Patient</Label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
                    aria-hidden="true"
                  />
                  <Input
                    id="ref-patient"
                    value={patientQuery}
                    onChange={(e) => {
                      setPatientQuery(e.target.value);
                    }}
                    placeholder="Name or Health ID..."
                    className="ps-8"
                  />
                </div>
                {(patientSearch.data ?? []).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!p.consentGranted}
                    onClick={() => {
                      setPatientId(p.id);
                    }}
                    className="flex w-full items-center justify-between rounded-control border border-border px-3 py-1.5 text-[12px] hover:bg-surface-subtle disabled:opacity-50"
                  >
                    <span>
                      {p.firstName ? `${p.firstName} ${p.lastName ?? ''}` : p.healthId} ({p.healthId})
                    </span>
                    <Badge variant={p.consentGranted ? 'success' : 'warning'}>
                      {p.consentGranted ? 'Select' : 'No Consent'}
                    </Badge>
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-control bg-surface-subtle px-3 py-2 text-[12px]">
                <span>Selected Patient ID: {patientId.slice(0, 8)}...</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPatientId('');
                  }}
                >
                  Change
                </Button>
              </div>
            )}

            <div>
              <Label htmlFor="ref-fac">Destination Facility</Label>
              <select
                id="ref-fac"
                value={referredToFacility}
                onChange={(e) => {
                  setReferredToFacility(e.target.value);
                }}
                className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
              >
                <option value="">Choose target facility...</option>
                {(directoryQuery.data?.facilities ?? []).map((f) => (
                  <option key={f.id} value={f.name}>
                    {f.name} ({f.state})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="ref-spec">Specialty</Label>
                <Input
                  id="ref-spec"
                  value={referredToSpecialty}
                  onChange={(e) => {
                    setReferredToSpecialty(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="ref-urg">Urgency</Label>
                <select
                  id="ref-urg"
                  value={urgency}
                  onChange={(e) => {
                    setUrgency(e.target.value as typeof urgency);
                  }}
                  className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                >
                  <option value="ROUTINE">Routine</option>
                  <option value="URGENT">Urgent</option>
                  <option value="EMERGENCY">Emergency</option>
                </select>
              </div>
            </div>

            <div>
              <Label htmlFor="ref-reason">Reason for Referral (min 5 chars)</Label>
              <Input
                id="ref-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                }}
                placeholder="e.g., Refractory hypertension requiring cardiology consult"
              />
            </div>

            <div>
              <Label htmlFor="ref-summary">Clinical Summary (min 5 chars)</Label>
              <Textarea
                id="ref-summary"
                rows={3}
                value={clinicalSummary}
                onChange={(e) => {
                  setClinicalSummary(e.target.value);
                }}
                placeholder="Key vitals, labs, medications tried, and questions for specialist..."
              />
            </div>

            <Button
              className="w-full"
              disabled={
                !patientId ||
                !referredToFacility.trim() ||
                reason.trim().length < 5 ||
                clinicalSummary.trim().length < 5
              }
              loading={createRecord.isPending}
              onClick={() => {
                void handleSendReferral();
              }}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Generate &amp; Send Referral</span>
            </Button>
          </CardContent>
        </Card>

        {/* Sent & Tracked Referrals */}
        <Card>
          <CardHeader>
            <CardTitle className="text-[15px]">Referral Tracking</CardTitle>
            <CardDescription>Anchored referral records and acceptance workflow</CardDescription>
          </CardHeader>
          <CardContent>
            {referralsQuery.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : referralsQuery.isError ? (
              <ErrorState
                title="Unable to load referrals"
                description={mapApiError(referralsQuery.error).message}
                onRetry={() => {
                  void referralsQuery.refetch();
                }}
              />
            ) : (referralsQuery.data ?? []).length === 0 ? (
              <EmptyState
                title="No referrals sent yet"
                description="Generated referrals appear here with integrity status and acceptance tracking."
              />
            ) : (
              <div className="space-y-3">
                {(referralsQuery.data ?? []).map((r) => {
                  const status = acceptanceMap[r.id] ?? 'SENT';
                  return (
                    <div
                      key={r.id}
                      className="rounded-control border border-border bg-surface-subtle/40 p-3 space-y-2 text-[13px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-text">
                          {r.patient?.healthId ?? r.patientId.slice(0, 8)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Badge
                            variant={
                              status === 'COMPLETED'
                                ? 'success'
                                : status === 'ACCEPTED'
                                  ? 'primary'
                                  : 'warning'
                            }
                          >
                            {status}
                          </Badge>
                          <ChainBadge
                            status={r.anchorStatus === 'ANCHORED' ? 'VERIFIED' : 'PENDING'}
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
                        <span>{formatLocalDate(r.createdAt)}</span>
                        <HashDisplay hash={r.contentHash} head={6} tail={4} />
                        <TxLink txHash={r.txHash} />
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {status === 'SENT' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              updateAcceptance(r.id, 'ACCEPTED');
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Mark Accepted</span>
                          </Button>
                        ) : null}
                        {status === 'ACCEPTED' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              updateAcceptance(r.id, 'COMPLETED');
                            }}
                          >
                            Mark Completed
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}


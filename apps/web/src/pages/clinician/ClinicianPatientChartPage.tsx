import * as React from 'react';
import { useQueries } from '@tanstack/react-query';
import { ConsentScope, hasScope } from '@vitaledger/shared';
import {
  AlertOctagon,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Lock,
  Pill,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  CartesianGrid,
  Line,
  LineChart,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiClient, mapApiError } from '@/api/client';
import {
  usePatientAccessStatus,
  usePatientProfile,
} from '@/api/clinical.hooks';
import {
  useClinicalRecordHistory,
  usePatientRecords,
  type ClinicalRecordDetail,
  type ClinicalRecordListItem,
} from '@/api/patient.hooks';
import { ChainBadge, VersionHistory } from '@/components/blockchain';
import { ClinicalAccessBanner } from '@/components/clinical/ClinicalAccessBanner';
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
  ChartCard,
  EmptyState,
  ErrorState,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';

function computeAge(dob: string): number {
  const diff = Date.now() - new Date(dob).getTime();
  return Math.max(0, Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000)));
}

function mapAnchorState(status: ClinicalRecordListItem['anchorStatus']) {
  if (status === 'ANCHORED') return 'VERIFIED' as const;
  if (status === 'FAILED') return 'NOT_ANCHORED' as const;
  return 'PENDING' as const;
}

function ExpandableRecordCard({
  record,
  detail,
}: {
  record: ClinicalRecordListItem;
  detail?: ClinicalRecordDetail;
}) {
  const [showHistory, setShowHistory] = React.useState(false);
  const historyQuery = useClinicalRecordHistory(showHistory ? record.id : undefined);

  const payload = detail?.payload ?? {};

  return (
    <Card>
      <CardContent className="space-y-2.5 pt-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-semibold text-text">{record.recordType}</span>
              <Badge variant="chain">v{record.version}</Badge>
              <ChainBadge status={mapAnchorState(record.anchorStatus)} />
              {record.encounterStatus ? <Badge variant="default">{record.encounterStatus}</Badge> : null}
            </div>
            <p className="text-[12px] text-muted">{formatLocalDate(record.createdAt)}</p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setShowHistory((v) => !v);
            }}
          >
            <span>{showHistory ? 'Hide history' : 'Version history'}</span>
            {showHistory ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>

        {Object.keys(payload).length > 0 ? (
          <dl className="grid gap-2 rounded-control bg-surface-subtle/50 p-2.5 text-[12px] sm:grid-cols-2">
            {Object.entries(payload)
              .filter(([k]) => k !== 'resourceType')
              .slice(0, 8)
              .map(([k, v]) => (
                <div key={k}>
                  <dt className="font-medium text-muted">{k}</dt>
                  <dd className="break-words text-text">
                    {typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
                      ? String(v)
                      : JSON.stringify(v)}
                  </dd>
                </div>
              ))}
          </dl>
        ) : null}

        {showHistory ? (
          <div className="border-t border-border pt-3">
            {historyQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : (
              <VersionHistory
                versions={(historyQuery.data ?? []).map((h) => ({
                  id: h.id,
                  version: h.version,
                  contentHash: h.contentHash,
                  prevHash: h.prevHash,
                  txHash: h.txHash,
                  anchorStatus: mapAnchorState(h.anchorStatus),
                  amendReason: h.amendReason,
                  authorIdentityId: h.authorIdentityId,
                  signerAddress: h.signerAddress,
                  createdAt: h.createdAt,
                }))}
              />
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function LockedSection({
  sectionName,
  onRequest,
}: {
  sectionName: string;
  onRequest: () => void;
}) {
  return (
    <Card className="border-warning/40 bg-warning-soft/30">
      <CardContent className="flex flex-col items-center justify-center gap-3 py-6 text-center">
        <div className="rounded-full bg-warning-soft p-3 text-warning">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </div>
        <div>
          <p className="text-[15px] font-semibold text-text">Not covered by consent</p>
          <p className="mt-1 max-w-md text-[13px] text-muted">
            Your current consent does not include the <strong>{sectionName}</strong> scope for this
            patient.
          </p>
        </div>
        <Button size="sm" onClick={onRequest}>
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          <span>Request {sectionName} Access</span>
        </Button>
      </CardContent>
    </Card>
  );
}

export function ClinicianPatientChartPage() {
  const { patientId } = useParams<{ patientId: string }>();
  const accessQuery = usePatientAccessStatus(patientId);
  const profileQuery = usePatientProfile(patientId);
  const recordsQuery = usePatientRecords(patientId);

  const [requestScope, setRequestScope] = React.useState<number | undefined>(undefined);
  const [requestOpen, setRequestOpen] = React.useState(false);
  const [breakGlassOpen, setBreakGlassOpen] = React.useState(false);

  const records = recordsQuery.data?.items ?? [];
  const detailQueries = useQueries({
    queries: records.slice(0, 30).map((r) => ({
      queryKey: ['records', 'detail', r.id],
      queryFn: async () => {
        const res = await apiClient.get<{ record: ClinicalRecordDetail }>(`/records/${r.id}`);
        return res.data.record;
      },
      retry: false,
    })),
  });

  const detailMap = React.useMemo(() => {
    const map = new Map<string, ClinicalRecordDetail>();
    for (const q of detailQueries) {
      if (q.data) map.set(q.data.id, q.data);
    }
    return map;
  }, [detailQueries]);

  const scopeMask = accessQuery.data?.scopeMask ?? 0;
  const canRead = (bit: number) =>
    accessQuery.data?.mode === 'BREAK_GLASS' || hasScope(scopeMask, bit);

  const openScopeRequest = (bit?: number) => {
    setRequestScope(bit);
    setRequestOpen(true);
  };

  if (accessQuery.isLoading || profileQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const patient = profileQuery.data;

  // Allergy alert strip data
  const allergies = records
    .filter((r) => r.recordType === 'AllergyIntolerance')
    .map((r) => detailMap.get(r.id))
    .filter((d): d is ClinicalRecordDetail => Boolean(d));

  const vitalsData = records
    .filter((r) => r.recordType === 'VitalSigns')
    .map((r) => detailMap.get(r.id))
    .filter((d): d is ClinicalRecordDetail => Boolean(d))
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .map((v) => ({
      date: formatLocalDate(v.createdAt),
      systolic: typeof v.payload['systolicBpMmHg'] === 'number' ? v.payload['systolicBpMmHg'] : null,
      diastolic: typeof v.payload['diastolicBpMmHg'] === 'number' ? v.payload['diastolicBpMmHg'] : null,
      hr: typeof v.payload['heartRateBpm'] === 'number' ? v.payload['heartRateBpm'] : null,
      temp: typeof v.payload['temperatureC'] === 'number' ? v.payload['temperatureC'] : null,
    }));

  const filterByTypes = (types: string[]) => records.filter((r) => types.includes(r.recordType));

  const renderSectionList = (
    types: string[],
    scopeBit: number,
    sectionName: string,
    emptyLabel: string,
  ) => {
    if (!canRead(scopeBit)) {
      return (
        <LockedSection
          sectionName={sectionName}
          onRequest={() => {
            openScopeRequest(scopeBit);
          }}
        />
      );
    }
    const items = filterByTypes(types);
    if (items.length === 0) {
      return <EmptyState title={emptyLabel} description="Records anchored in this category will appear here." />;
    }
    return (
      <div className="space-y-3">
        {items.map((r) => (
          <ExpandableRecordCard key={r.id} record={r} detail={detailMap.get(r.id)} />
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* ALWAYS SHOW ACCESS BANNER */}
      <ClinicalAccessBanner
        patientId={patientId}
        onRequestAccess={() => {
          openScopeRequest();
        }}
        onBreakGlass={() => {
          setBreakGlassOpen(true);
        }}
      />

      {profileQuery.isError && !accessQuery.data?.hasAccess ? (
        <Card>
          <CardContent className="py-8 text-center space-y-3">
            <p className="text-[16px] font-semibold text-text">Patient Chart Locked</p>
            <p className="text-[13px] text-muted">
              {mapApiError(profileQuery.error).message}
            </p>
            <div className="flex justify-center gap-2">
              <Button
                onClick={() => {
                  openScopeRequest();
                }}
              >
                Request Consent
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setBreakGlassOpen(true);
                }}
              >
                Break-Glass Override
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : profileQuery.isError ? (
        <ErrorState
          title="Unable to load patient chart"
          description={mapApiError(profileQuery.error).message}
          onRetry={() => {
            void profileQuery.refetch();
            void recordsQuery.refetch();
          }}
        />
      ) : patient ? (
        <>
          {/* Sticky Patient Header */}
          <div className="sticky top-[56px] z-20 space-y-2 rounded-card border border-border bg-surface/95 p-3.5 shadow-card backdrop-blur">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-[19px] font-bold text-text">
                    {patient.pii ? `${patient.pii.firstName} ${patient.pii.lastName}` : patient.healthId}
                  </h1>
                  <Badge variant="default">
                    {computeAge(patient.dob)}y · {patient.sex}
                  </Badge>
                  <span className="font-mono text-[12px] font-semibold text-primary">
                    {patient.healthId}
                  </span>
                  <Badge variant="danger">Blood: {patient.bloodGroup ?? 'Unknown'}</Badge>
                  <Badge variant="primary">Genotype: {patient.genotype ?? 'Unknown'}</Badge>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm">
                  <Link to={`/portal/clinician/encounters?patientId=${patient.id}`}>
                    <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>New Encounter</span>
                  </Link>
                </Button>
                <Button asChild size="sm" variant="secondary">
                  <Link to={`/portal/clinician/prescriptions?patientId=${patient.id}`}>
                    <Pill className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Prescribe</span>
                  </Link>
                </Button>
                <Button asChild size="sm" variant="secondary">
                  <Link to={`/portal/clinician/orders?patientId=${patient.id}`}>
                    <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Order Lab</span>
                  </Link>
                </Button>
              </div>
            </div>

            {/* ALLERGY ALERT STRIP */}
            <div
              role="region"
              aria-label="Allergy alert strip"
              className={`flex flex-wrap items-center gap-2 rounded-control px-3 py-1.5 text-[12px] ${
                allergies.length > 0
                  ? 'border border-danger/40 bg-danger-soft text-danger font-medium'
                  : 'border border-border bg-surface-subtle text-muted'
              }`}
            >
              <AlertOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="font-semibold">ALLERGY ALERT:</span>
              {!canRead(ConsentScope.ALLERGIES) ? (
                <span>Allergies scope not covered by consent</span>
              ) : allergies.length === 0 ? (
                <span>No known allergies recorded</span>
              ) : (
                allergies.map((a) => (
                  <Badge key={a.id} variant="danger">
                    {typeof a.payload['substance'] === 'string' ? a.payload['substance'] : 'Allergen'} (
                    {typeof a.payload['severity'] === 'string' ? a.payload['severity'] : 'HIGH'})
                  </Badge>
                ))
              )}
            </div>
          </div>

          {/* 10 Clinical Tabs */}
          <Tabs defaultValue="summary">
            <TabsList className="flex w-full flex-wrap justify-start gap-1 overflow-x-auto">
              <TabsTrigger value="summary">Summary</TabsTrigger>
              <TabsTrigger value="timeline">Timeline</TabsTrigger>
              <TabsTrigger value="vitals">Vitals</TabsTrigger>
              <TabsTrigger value="problems">Problems</TabsTrigger>
              <TabsTrigger value="medications">Medications</TabsTrigger>
              <TabsTrigger value="labs">Labs</TabsTrigger>
              <TabsTrigger value="imaging">Imaging</TabsTrigger>
              <TabsTrigger value="notes">Notes</TabsTrigger>
              <TabsTrigger value="documents">Documents</TabsTrigger>
              <TabsTrigger value="immunizations">Immunizations</TabsTrigger>
            </TabsList>

            <TabsContent value="summary" className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-[15px]">Active Problems &amp; Conditions</CardTitle>
                  <CardDescription>ICD-10 coded diagnoses</CardDescription>
                </CardHeader>
                <CardContent>
                  {renderSectionList(
                    ['Condition'],
                    ConsentScope.DIAGNOSES,
                    'Diagnoses',
                    'No active problems recorded',
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle className="text-[15px]">Current Medications</CardTitle>
                  <CardDescription>Anchored MedicationRequest records</CardDescription>
                </CardHeader>
                <CardContent>
                  {renderSectionList(
                    ['MedicationRequest'],
                    ConsentScope.MEDICATIONS,
                    'Medications',
                    'No active prescriptions recorded',
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="timeline" className="space-y-3">
              {records.length === 0 ? (
                <EmptyState title="No consented records in timeline" />
              ) : (
                records.map((r) => (
                  <ExpandableRecordCard key={r.id} record={r} detail={detailMap.get(r.id)} />
                ))
              )}
            </TabsContent>

            <TabsContent value="vitals" className="space-y-4">
              {!canRead(ConsentScope.VITALS) ? (
                <LockedSection
                  sectionName="Vital Signs"
                  onRequest={() => {
                    openScopeRequest(ConsentScope.VITALS);
                  }}
                />
              ) : (
                <>
                  {vitalsData.length > 0 ? (
                    <ChartCard
                      title="Blood Pressure & Heart Rate Trend"
                      description="Longitudinal vitals captured across triage and encounters"
                      height={220}
                    >
                      <LineChart data={vitalsData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <RechartsTooltip />
                        <Line type="monotone" dataKey="systolic" name="Systolic BP" stroke="#DC2626" strokeWidth={2} />
                        <Line type="monotone" dataKey="diastolic" name="Diastolic BP" stroke="#2563EB" strokeWidth={2} />
                        <Line type="monotone" dataKey="hr" name="Heart Rate" stroke="#0E7C86" strokeWidth={2} />
                      </LineChart>
                    </ChartCard>
                  ) : null}
                  {renderSectionList(['VitalSigns'], ConsentScope.VITALS, 'Vital Signs', 'No vital signs recorded')}
                </>
              )}
            </TabsContent>

            <TabsContent value="problems">
              {renderSectionList(['Condition'], ConsentScope.DIAGNOSES, 'Diagnoses', 'No conditions recorded')}
            </TabsContent>

            <TabsContent value="medications">
              {renderSectionList(['MedicationRequest'], ConsentScope.MEDICATIONS, 'Medications', 'No medications recorded')}
            </TabsContent>

            <TabsContent value="labs">
              {renderSectionList(['DiagnosticReport', 'Observation'], ConsentScope.LAB, 'Lab Results', 'No lab results recorded')}
            </TabsContent>

            <TabsContent value="imaging">
              {renderSectionList(['ImagingReport'], ConsentScope.IMAGING, 'Imaging & Files', 'No imaging reports recorded')}
            </TabsContent>

            <TabsContent value="notes">
              {renderSectionList(
                ['Encounter', 'Referral', 'DischargeSummary', 'MedicalCertificate'],
                ConsentScope.NOTES,
                'Clinical Notes',
                'No clinical notes recorded',
              )}
            </TabsContent>

            <TabsContent value="documents">
              {renderSectionList(['ImagingReport'], ConsentScope.IMAGING, 'Documents & Imaging', 'No documents attached')}
            </TabsContent>

            <TabsContent value="immunizations">
              {renderSectionList(['Immunization'], ConsentScope.IMMUNIZATIONS, 'Immunizations', 'No immunizations recorded')}
            </TabsContent>
          </Tabs>
        </>
      ) : null}

      <RequestAccessDialog
        open={requestOpen}
        onOpenChange={setRequestOpen}
        patientId={patientId ?? null}
        patientLabel={patient?.healthId ?? 'Patient'}
        initialScopeMask={requestScope}
      />

      <BreakGlassDialog
        open={breakGlassOpen}
        onOpenChange={setBreakGlassOpen}
        patientId={patientId ?? null}
        patientLabel={patient?.healthId ?? 'Patient'}
      />
    </div>
  );
}

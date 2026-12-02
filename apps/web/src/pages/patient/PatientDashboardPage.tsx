import {
  Activity,
  AlertOctagon,
  Calendar,
  CheckCircle2,
  FlaskConical,
  HeartPulse,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Line, LineChart, CartesianGrid, Tooltip as RechartsTooltip, XAxis, YAxis } from 'recharts';
import { mapApiError } from '@/api/client';
import { useWallets } from '@/api/hooks';
import {
  useMyAccessLogs,
  useMyAppointments,
  useMyConsentRequests,
  useMyConsents,
  usePatientMe,
  usePatientRecords,
  useRespondConsentRequestMutation,
} from '@/api/patient.hooks';
import { ChainBadge, ConsentChip, HashDisplay } from '@/components/blockchain';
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
  StatTile,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useAuthStore, useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function PatientDashboardPage() {
  const user = useAuthStore((s) => s.user);
  const requestReauth = useMfaModalStore((s) => s.requestReauth);

  const meQuery = usePatientMe();
  const patient = meQuery.data;
  const recordsQuery = usePatientRecords(patient?.id);
  const consentsQuery = useMyConsents();
  const requestsQuery = useMyConsentRequests();
  const accessQuery = useMyAccessLogs();
  const apptsQuery = useMyAppointments();
  const walletsQuery = useWallets();
  const respondReq = useRespondConsentRequestMutation();

  const records = recordsQuery.data?.items ?? [];
  const activeConsents = (consentsQuery.data ?? []).filter(
    (c) => !c.revokedAt && new Date(c.expiresAt) > new Date(),
  );
  const pendingRequests = (requestsQuery.data ?? []).filter((r) => r.status === 'PENDING');
  const recentAccess = (accessQuery.data ?? []).slice(0, 5);
  const upcomingAppts = (apptsQuery.data ?? [])
    .filter((a) => a.status === 'SCHEDULED' && new Date(a.scheduledAt) > new Date())
    .slice(0, 4);
  const latestLabs = records.filter(
    (r) => r.recordType === 'DiagnosticReport' || r.recordType === 'Observation',
  ).slice(0, 4);
  const allergyRecords = records.filter((r) => r.recordType === 'AllergyIntolerance');
  const conditionRecords = records.filter((r) => r.recordType === 'Condition');
  const vitalsRecords = records.filter((r) => r.recordType === 'VitalSigns').slice(0, 7).reverse();

  const vitalsSeries = vitalsRecords.map((r, idx) => ({
    label: formatLocalDate(r.createdAt),
    entry: idx + 1,
    version: r.version,
  }));

  const mfaOn = Boolean(user?.mfaEnabled);
  const emergencyReady = Boolean(patient?.emergencyProfile?.enabled);
  const walletHealthy = (walletsQuery.data ?? []).some((w) => w.status === 'ACTIVE' && w.isPrimary);

  const handleRequestDecision = async (requestId: string, decision: 'APPROVE' | 'DENY') => {
    const ok = await requestReauth(`Verify MFA to ${decision.toLowerCase()} this consent request.`);
    if (!ok) return;
    try {
      await respondReq.mutateAsync({ requestId, decision });
      toast({
        title: decision === 'APPROVE' ? 'Consent approved' : 'Consent request denied',
        variant: decision === 'APPROVE' ? 'success' : 'info',
      });
    } catch (err: unknown) {
      toast({ title: 'Action failed', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  if (meQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (meQuery.isError || !patient) {
    return (
      <ErrorState
        title="Unable to load patient dashboard"
        description={meQuery.isError ? mapApiError(meQuery.error).message : 'Profile not found.'}
        onRetry={() => {
          void meQuery.refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Greeting + Health ID */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-bold text-text">
            Welcome, {patient.pii?.firstName ?? user?.firstName ?? 'Patient'}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <span className="font-mono font-semibold text-primary">{patient.healthId}</span>
            <HashDisplay hash={patient.identityId} label="Identity" head={6} tail={4} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm">
            <Link to="/portal/patient/consents">Grant Consent</Link>
          </Button>
          <Button asChild variant="secondary" size="sm">
            <Link to="/portal/patient/emergency">Emergency Card</Link>
          </Button>
        </div>
      </div>

      {/* KPI Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Active Consents"
          value={activeConsents.length}
          helper={`${String(pendingRequests.length)} pending requests`}
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <StatTile
          label="Clinical Records"
          value={records.length}
          helper={`${String(records.filter((r) => r.anchorStatus === 'ANCHORED').length)} anchored on-chain`}
          icon={<HeartPulse className="h-4 w-4" />}
        />
        <StatTile
          label="Upcoming Visits"
          value={upcomingAppts.length}
          helper="Scheduled appointments"
          icon={<Calendar className="h-4 w-4" />}
        />
        <StatTile
          label="Recent Access Events"
          value={(accessQuery.data ?? []).length}
          helper="Every read & export logged"
          icon={<Activity className="h-4 w-4" />}
        />
      </div>

      {/* Pending Consent Requests (Inline Approve / Deny) */}
      {pendingRequests.length > 0 ? (
        <Card className="border-warning/40 bg-warning-soft/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[16px]">
              <AlertOctagon className="h-4 w-4 text-warning" aria-hidden="true" />
              <span>Pending Consent Requests ({pendingRequests.length})</span>
            </CardTitle>
            <CardDescription>Review what is requested before granting access.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {pendingRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface p-3.5"
              >
                <div className="space-y-1.5">
                  <p className="text-[14px] font-semibold text-text">
                    {req.requester
                      ? `${req.requester.firstName} ${req.requester.lastName} (${req.requester.role})`
                      : 'Clinician'}{' '}
                    {req.facility ? `— ${req.facility.name}` : ''}
                  </p>
                  <p className="text-[13px] text-muted">Purpose: {req.purpose}</p>
                  <ConsentChip scopeMask={req.scopeMask} expiresAt={req.expiresAt} />
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    loading={respondReq.isPending}
                    onClick={() => {
                      void handleRequestDecision(req.id, 'APPROVE');
                    }}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    loading={respondReq.isPending}
                    onClick={() => {
                      void handleRequestDecision(req.id, 'DENY');
                    }}
                  >
                    Deny
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* Health Summary + Security Checklist */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Health Summary</CardTitle>
            <CardDescription>Snapshot from your encrypted VitaLedger profile</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-control border border-border bg-surface-subtle p-3">
              <p className="text-[12px] text-muted">Blood Group &amp; Genotype</p>
              <div className="mt-1.5 flex gap-2">
                <Badge variant="danger">Blood: {patient.bloodGroup ?? 'Not set'}</Badge>
                <Badge variant="chain">Genotype: {patient.genotype ?? 'Not set'}</Badge>
              </div>
            </div>
            <div className="rounded-control border border-border bg-surface-subtle p-3">
              <p className="text-[12px] text-muted">Declared Allergies &amp; Active Conditions</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <Badge variant="warning">{allergyRecords.length} Allergies</Badge>
                <Badge variant="primary">{conditionRecords.length} Conditions</Badge>
              </div>
            </div>
            <div className="sm:col-span-2 flex flex-wrap justify-between gap-2 text-[13px] text-muted">
              <span>DOB: {formatLocalDate(patient.dob)}</span>
              <span>Sex: {patient.sex}</span>
              <span>
                Insurance: {patient.insurance?.provider ? `${patient.insurance.provider} (${patient.insurance.policyNumber ?? ''})` : 'Not set'}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Security Checklist</CardTitle>
            <CardDescription>Keep your identity and records protected</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-[13px]">
            {[
              {
                label: 'Two-Factor Auth (MFA)',
                ok: mfaOn,
                to: '/mfa-setup',
                cta: mfaOn ? 'Manage' : 'Enable',
              },
              {
                label: 'Emergency QR Card',
                ok: emergencyReady,
                to: '/portal/patient/emergency',
                cta: emergencyReady ? 'Preview' : 'Configure',
              },
              {
                label: 'Primary Signing Wallet',
                ok: walletHealthy,
                to: '/portal/patient/security/wallets',
                cta: 'View',
              },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-2 rounded-control border border-border px-3 py-2"
              >
                <div className="flex items-center gap-2">
                  {item.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-4 w-4 text-warning" aria-hidden="true" />
                  )}
                  <span className="font-medium text-text">{item.label}</span>
                </div>
                <Link to={item.to} className="text-[12px] font-medium text-primary hover:underline">
                  {item.cta}
                </Link>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Vitals Mini-Trends + Latest Results + Upcoming Appointments + Recent Access */}
      <div className="grid gap-4 lg:grid-cols-2">
        {vitalsSeries.length > 0 ? (
          <ChartCard
            title="Vitals Activity Trend"
            description="Recent anchored VitalSigns entries"
            height={200}
          >
            <LineChart data={vitalsSeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="label" stroke="var(--vl-muted)" fontSize={11} />
              <YAxis stroke="var(--vl-muted)" fontSize={11} />
              <RechartsTooltip />
              <Line
                type="monotone"
                dataKey="entry"
                stroke="var(--vl-primary)"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
            </LineChart>
          </ChartCard>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Vitals Mini-Trends</CardTitle>
            </CardHeader>
            <CardContent>
              <EmptyState
                title="No vitals recorded yet"
                description="Vital sign trends will chart automatically once recorded during an encounter."
              />
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Latest Lab Results</CardTitle>
              <Link to="/portal/patient/labs" className="text-[12px] font-medium text-primary hover:underline">
                View all
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {latestLabs.length === 0 ? (
              <EmptyState
                title="No published lab results"
                description="Published lab results anchored by a verified laboratory appear here."
                icon={<FlaskConical className="h-5 w-5" />}
              />
            ) : (
              <ul className="space-y-2">
                {latestLabs.map((r) => (
                  <li key={r.id}>
                    <Link
                      to={`/portal/patient/records/${r.id}`}
                      className="flex items-center justify-between gap-2 rounded-control border border-border px-3 py-2 text-[13px] hover:bg-surface-subtle"
                    >
                      <span className="font-medium text-text">
                        {r.recordType} &middot; {formatLocalDate(r.createdAt)}
                      </span>
                      <ChainBadge
                        status={r.anchorStatus === 'ANCHORED' ? 'VERIFIED' : 'PENDING'}
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Upcoming Appointments</CardTitle>
              <Link
                to="/portal/patient/appointments"
                className="text-[12px] font-medium text-primary hover:underline"
              >
                Book / manage
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {upcomingAppts.length === 0 ? (
              <EmptyState
                title="No upcoming appointments"
                description="Book an appointment with a verified clinic or practitioner."
                icon={<Calendar className="h-5 w-5" />}
              />
            ) : (
              <ul className="space-y-2">
                {upcomingAppts.map((a) => (
                  <li
                    key={a.id}
                    className="flex items-center justify-between rounded-control border border-border px-3 py-2 text-[13px]"
                  >
                    <div>
                      <p className="font-medium text-text">
                        {formatLocalDate(a.scheduledAt, undefined, true)}
                      </p>
                      <p className="text-[12px] text-muted">{a.reason ?? 'Scheduled consultation'}</p>
                    </div>
                    <Badge variant="primary">{a.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Recent Access Events</CardTitle>
              <Link
                to="/portal/patient/access-log"
                className="text-[12px] font-medium text-primary hover:underline"
              >
                Full audit log
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {recentAccess.length === 0 ? (
              <EmptyState
                title="No access events yet"
                description="Every clinician view, share link view, and export is permanently logged."
                icon={<Wallet className="h-5 w-5" />}
              />
            ) : (
              <ul className="space-y-2">
                {recentAccess.map((log) => (
                  <li
                    key={log.seq}
                    className="flex items-center justify-between gap-2 rounded-control border border-border px-3 py-2 text-[12px]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-text">{log.action}</p>
                      <p className="text-muted">
                        {log.actor ? `${log.actor.firstName} ${log.actor.lastName}` : 'Public / System'} &middot;{' '}
                        {formatLocalDate(log.createdAt, undefined, true)}
                      </p>
                    </div>
                    <Badge
                      variant={
                        log.action.includes('BREAK_GLASS')
                          ? 'danger'
                          : log.outcome === 'ALLOWED'
                            ? 'success'
                            : 'warning'
                      }
                    >
                      {log.outcome}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}


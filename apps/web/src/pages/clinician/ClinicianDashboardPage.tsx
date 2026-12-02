import {
  AlertTriangle,
  Calendar,
  Clock,
  FlaskConical,
  Search,
  ShieldCheck,
  Stethoscope,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { mapApiError } from '@/api/client';
import {
  useFacilityLabOrders,
  useFacilityQueue,
  useSentConsentRequests,
} from '@/api/clinical.hooks';
import { useNotifications } from '@/api/hooks';
import { useMyAppointments } from '@/api/patient.hooks';
import { ConsentChip } from '@/components/blockchain';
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
  Skeleton,
  StatTile,
} from '@/components/ui';
import { formatLocalDate, formatLocalTime } from '@/i18n';
import { useAuthStore } from '@/stores/auth.store';

export function ClinicianDashboardPage() {
  const user = useAuthStore((s) => s.user);
  const apptsQuery = useMyAppointments();
  const queueQuery = useFacilityQueue();
  const labsQuery = useFacilityLabOrders();
  const requestsQuery = useSentConsentRequests();
  const notifQuery = useNotifications();

  if (apptsQuery.isLoading || queueQuery.isLoading || labsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (apptsQuery.isError && queueQuery.isError) {
    return (
      <ErrorState
        title="Unable to load clinician dashboard"
        description={mapApiError(apptsQuery.error).message}
        onRetry={() => {
          void apptsQuery.refetch();
          void queueQuery.refetch();
        }}
      />
    );
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const appointments = apptsQuery.data ?? [];
  const todayAppts = appointments.filter(
    (a) => a.status === 'SCHEDULED' && a.scheduledAt.slice(0, 10) === todayIso,
  );
  const queue = (queueQuery.data ?? []).filter(
    (q) => q.status === 'WAITING' || q.status === 'CALLED' || q.status === 'IN_CONSULTATION',
  );
  const labOrders = labsQuery.data ?? [];
  const pendingResults = labOrders.filter(
    (o) => o.status === 'COMPLETED' && (o.abnormalFlag || o.criticalFlag),
  );
  const awaitingResults = labOrders.filter((o) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED');
  const criticalAlerts = [
    ...labOrders.filter((o) => o.criticalFlag).map((o) => ({
      id: `lab-${o.id}`,
      title: `Critical Lab: ${o.testName}`,
      subtitle: `Patient ${o.patient?.healthId ?? o.patientId.slice(0, 8)} · ${formatLocalDate(o.orderedAt)}`,
      patientId: o.patientId,
    })),
    ...(notifQuery.data ?? [])
      .filter((n) => !n.readAt && (n.type.includes('CRITICAL') || n.type.includes('BREAK_GLASS')))
      .map((n) => ({
        id: `notif-${n.id}`,
        title: n.title,
        subtitle: n.message,
        patientId: null as string | null,
      })),
  ];

  const pendingConsentReqs = (requestsQuery.data ?? []).filter((r) => r.status === 'PENDING');

  // Derive unique recent patients from queue + appointments + lab orders
  const recentPatientMap = new Map<string, { patientId: string; healthId: string; context: string }>();
  for (const q of queue) {
    if (!recentPatientMap.has(q.patientId)) {
      recentPatientMap.set(q.patientId, {
        patientId: q.patientId,
        healthId: q.patient?.healthId ?? q.patientId.slice(0, 8),
        context: `Queue · ${q.priority}`,
      });
    }
  }
  for (const o of labOrders) {
    if (!recentPatientMap.has(o.patientId)) {
      recentPatientMap.set(o.patientId, {
        patientId: o.patientId,
        healthId: o.patient?.healthId ?? o.patientId.slice(0, 8),
        context: `Lab · ${o.testName}`,
      });
    }
  }
  const recentPatients = Array.from(recentPatientMap.values()).slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">
            Dr. {user?.firstName} {user?.lastName} — Clinical Dashboard
          </h1>
          <p className="text-[13px] text-muted">
            Consent-gated clinical workspace · Every chart view and signed note is anchored and audited.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm">
            <Link to="/portal/clinician/patients">
              <Search className="h-4 w-4" aria-hidden="true" />
              <span>Find Patient</span>
            </Link>
          </Button>
          <Button asChild size="sm" variant="secondary">
            <Link to="/portal/clinician/encounters">
              <Stethoscope className="h-4 w-4" aria-hidden="true" />
              <span>New Encounter</span>
            </Link>
          </Button>
        </div>
      </div>

      {/* KPI Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Active Queue / Today"
          value={queue.length + todayAppts.length}
          helper={`${String(queue.length)} in queue · ${String(todayAppts.length)} appts today`}
          icon={<Calendar className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Pending Results"
          value={pendingResults.length + awaitingResults.length}
          helper={`${String(pendingResults.length)} abnormal/critical published`}
          icon={<FlaskConical className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Critical Alerts"
          value={criticalAlerts.length}
          helper="Immediate clinical review required"
          icon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Awaiting Consent"
          value={pendingConsentReqs.length}
          helper="Pending patient approval"
          icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
        />
      </div>

      {/* Critical Alerts Strip */}
      {criticalAlerts.length > 0 ? (
        <Card className="border-danger/50 bg-danger-soft/40">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-[15px] text-danger">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <span>Critical Clinical Alerts ({criticalAlerts.length})</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {criticalAlerts.slice(0, 5).map((alert) => (
              <div
                key={alert.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-danger/30 bg-surface p-2.5 text-[13px]"
              >
                <div>
                  <p className="font-semibold text-danger">{alert.title}</p>
                  <p className="text-[12px] text-muted">{alert.subtitle}</p>
                </div>
                {alert.patientId ? (
                  <Button asChild size="sm" variant="danger">
                    <Link to={`/portal/clinician/patients/${alert.patientId}`}>Open Chart</Link>
                  </Button>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* Today's Queue + Appointments & Pending Lab Results */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-[15px]">
                  <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>Today&apos;s Queue &amp; Appointments</span>
                </CardTitle>
                <CardDescription>Prioritized by triage acuity (EMERGENCY &gt; URGENT &gt; NORMAL)</CardDescription>
              </div>
              <Button asChild size="sm" variant="ghost">
                <Link to="/portal/clinician/schedule">Full Schedule</Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {queue.length === 0 && todayAppts.length === 0 ? (
              <EmptyState
                title="No patients queued today"
                description="Checked-in patients and scheduled consultations appear here automatically."
              />
            ) : (
              <ul className="divide-y divide-border text-[13px]">
                {queue.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-text">
                          {q.patient?.healthId ?? q.patientId.slice(0, 8)}
                        </span>
                        <Badge
                          variant={
                            q.priority === 'EMERGENCY'
                              ? 'danger'
                              : q.priority === 'URGENT'
                                ? 'warning'
                                : 'default'
                          }
                        >
                          {q.priority}
                        </Badge>
                        <Badge variant="primary">{q.status}</Badge>
                      </div>
                      <p className="text-[12px] text-muted">
                        Checked in {formatLocalTime(q.checkedInAt)}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="secondary">
                      <Link to={`/portal/clinician/patients/${q.patientId}`}>Open Chart</Link>
                    </Button>
                  </li>
                ))}
                {todayAppts.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <p className="font-medium text-text">{a.reason ?? 'Scheduled Visit'}</p>
                      <p className="text-[12px] text-muted">
                        {formatLocalTime(a.scheduledAt)} ·{' '}
                        {a.durationMinutes} min
                      </p>
                    </div>
                    <Button asChild size="sm" variant="secondary">
                      <Link to={`/portal/clinician/patients/${a.patientId}`}>Open Chart</Link>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Pending Results to Review */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-[15px]">
                  <FlaskConical className="h-4 w-4 text-chain" aria-hidden="true" />
                  <span>Results Inbox &amp; Active Orders</span>
                </CardTitle>
                <CardDescription>Recent lab orders and flagged diagnostic reports</CardDescription>
              </div>
              <Button asChild size="sm" variant="ghost">
                <Link to="/portal/clinician/orders">All Orders</Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {labOrders.length === 0 ? (
              <EmptyState
                title="No lab orders in facility"
                description="Ordered diagnostic tests and published results appear here."
              />
            ) : (
              <ul className="divide-y divide-border text-[13px]">
                {labOrders.slice(0, 6).map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-text">{o.testName}</span>
                        {o.criticalFlag ? (
                          <Badge variant="danger">CRITICAL</Badge>
                        ) : o.abnormalFlag ? (
                          <Badge variant="warning">ABNORMAL</Badge>
                        ) : null}
                      </div>
                      <p className="text-[12px] text-muted">
                        {o.patient?.healthId ?? o.patientId.slice(0, 8)} · {o.status}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="secondary">
                      <Link to={`/portal/clinician/patients/${o.patientId}`}>Review</Link>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Patients Awaiting Consent + Recent Patients */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[15px]">
              <ShieldCheck className="h-4 w-4 text-warning" aria-hidden="true" />
              <span>Patients Awaiting Consent ({pendingConsentReqs.length})</span>
            </CardTitle>
            <CardDescription>Live status of your pending consent requests</CardDescription>
          </CardHeader>
          <CardContent>
            {pendingConsentReqs.length === 0 ? (
              <EmptyState
                title="No pending consent requests"
                description="Requests sent to patients during search or chart access appear here."
              />
            ) : (
              <ul className="space-y-2.5 text-[13px]">
                {pendingConsentReqs.map((r) => (
                  <li
                    key={r.id}
                    className="rounded-control border border-border bg-surface-subtle/40 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-text">
                        {r.patient?.healthId ?? r.patientId.slice(0, 8)}
                      </span>
                      <Badge variant="warning">{r.status}</Badge>
                    </div>
                    <p className="text-[12px] text-muted">{r.purpose}</p>
                    <ConsentChip scopeMask={r.scopeMask} expiresAt={r.expiresAt} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[15px]">
              <Users className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Recent Patients</span>
            </CardTitle>
            <CardDescription>Quick jump back into recently seen patient charts</CardDescription>
          </CardHeader>
          <CardContent>
            {recentPatients.length === 0 ? (
              <EmptyState
                title="No recent patients yet"
                description="Use Patient Search to find a patient by name, Health ID, or phone."
                action={
                  <Button asChild size="sm">
                    <Link to="/portal/clinician/patients">Search Patients</Link>
                  </Button>
                }
              />
            ) : (
              <ul className="divide-y divide-border text-[13px]">
                {recentPatients.map((p) => (
                  <li key={p.patientId} className="flex items-center justify-between gap-2 py-2.5">
                    <div>
                      <p className="font-mono font-semibold text-text">{p.healthId}</p>
                      <p className="text-[12px] text-muted">{p.context}</p>
                    </div>
                    <Button asChild size="sm" variant="secondary">
                      <Link to={`/portal/clinician/patients/${p.patientId}`}>Open Chart</Link>
                    </Button>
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


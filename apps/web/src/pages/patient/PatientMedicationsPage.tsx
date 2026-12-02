import * as React from 'react';
import { useQueries } from '@tanstack/react-query';
import { Bell, ExternalLink, Pill } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import {
  useDirectory,
  usePatientMe,
  usePatientRecords,
  type ClinicalRecordDetail,
} from '@/api/patient.hooks';
import { ChainBadge } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useActingProfileStore } from '@/stores/acting-profile.store';
import { toast } from '@/stores/toast.store';

const REFILL_PREFS_KEY = 'vl_med_refill_reminders';

function readRefillPrefs(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(REFILL_PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, boolean>;
  } catch {
    return {};
  }
}

function getString(obj: Record<string, unknown>, key: string, fallback = '—'): string {
  const val = obj[key];
  return typeof val === 'string' && val.trim() ? val : fallback;
}

export function PatientMedicationsPage() {
  const actingFor = useActingProfileStore((s) => s.actingFor);
  const meQuery = usePatientMe();
  const activePatientId = actingFor?.patientId ?? meQuery.data?.id;
  const recordsQuery = usePatientRecords(activePatientId);
  const directoryQuery = useDirectory();

  const [refillPrefs, setRefillPrefs] = React.useState<Record<string, boolean>>(readRefillPrefs);

  const medItems = React.useMemo(
    () => (recordsQuery.data?.items ?? []).filter((r) => r.recordType === 'MedicationRequest'),
    [recordsQuery.data],
  );

  const detailQueries = useQueries({
    queries: medItems.map((item) => ({
      queryKey: ['records', 'detail', item.id],
      queryFn: async () => {
        const res = await apiClient.get<{ record: ClinicalRecordDetail }>(`/records/${item.id}`);
        return res.data.record;
      },
    })),
  });

  const facilityMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const f of directoryQuery.data?.facilities ?? []) map.set(f.id, f.name);
    return map;
  }, [directoryQuery.data]);

  const toggleRefill = (recordId: string, enabled: boolean) => {
    const next = { ...refillPrefs, [recordId]: enabled };
    setRefillPrefs(next);
    try {
      window.localStorage.setItem(REFILL_PREFS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    toast({
      title: enabled ? 'Refill reminder enabled' : 'Refill reminder disabled',
      variant: 'info',
    });
  };

  if (meQuery.isLoading || recordsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (meQuery.isError || recordsQuery.isError) {
    return (
      <ErrorState
        title="Unable to load medications"
        description={mapApiError(meQuery.error ?? recordsQuery.error).message}
        onRetry={() => {
          void recordsQuery.refetch();
        }}
      />
    );
  }

  const details = detailQueries
    .map((q) => q.data)
    .filter((d): d is ClinicalRecordDetail => Boolean(d));
  const loadingDetails = detailQueries.some((q) => q.isLoading);

  const currentMeds = details.filter((m) => {
    const status = getString(m.payload, 'status', 'ACTIVE').toUpperCase();
    return status === 'ACTIVE' || status === 'ON_HOLD';
  });
  const pastMeds = details.filter((m) => {
    const status = getString(m.payload, 'status', 'ACTIVE').toUpperCase();
    return status !== 'ACTIVE' && status !== 'ON_HOLD';
  });

  const renderMedCard = (m: ClinicalRecordDetail, isActive: boolean) => {
    const drugName = getString(m.payload, 'medicationName', getString(m.payload, 'drugName', 'Medication'));
    const dosage = getString(m.payload, 'dosage', getString(m.payload, 'dose', 'As directed'));
    const frequency = getString(m.payload, 'frequency', 'Per prescriber');
    const route = getString(m.payload, 'route', 'Oral');
    const duration = getString(m.payload, 'duration', '—');
    const dispenseStatus = getString(
      m.payload,
      'dispenseStatus',
      getString(m.payload, 'status', isActive ? 'ACTIVE' : 'COMPLETED'),
    );
    const prescriber = getString(
      m.payload,
      'prescriberName',
      facilityMap.get(m.facilityId) ?? m.facilityId.slice(0, 8),
    );
    const reminderOn = Boolean(refillPrefs[m.id]);

    return (
      <Card key={m.id}>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <div className="rounded-control bg-primary-soft p-2 text-primary">
                <Pill className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold text-text">{drugName}</h3>
                <p className="text-[12px] text-muted">
                  {dosage} · {frequency} · {route}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={isActive ? 'primary' : 'default'}>{dispenseStatus}</Badge>
              <ChainBadge status={m.anchorStatus === 'ANCHORED' ? 'VERIFIED' : 'PENDING'} />
            </div>
          </div>

          <div className="grid gap-2 rounded-control bg-surface-subtle/50 p-2.5 text-[12px] sm:grid-cols-3">
            <div>
              <span className="text-muted">Prescriber / Facility</span>
              <p className="font-medium text-text">{prescriber}</p>
            </div>
            <div>
              <span className="text-muted">Duration</span>
              <p className="font-medium text-text">{duration}</p>
            </div>
            <div>
              <span className="text-muted">Prescribed</span>
              <p className="font-medium text-text">{formatLocalDate(m.createdAt)}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
            {isActive ? (
              <div className="flex items-center gap-2 text-[12px]">
                <Bell className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span className="text-muted">Refill reminders</span>
                <Switch
                  checked={reminderOn}
                  onCheckedChange={(v) => {
                    toggleRefill(m.id, v);
                  }}
                  aria-label={`Refill reminder for ${drugName}`}
                />
              </div>
            ) : (
              <span className="text-[12px] text-muted">Completed course</span>
            )}
            <Button asChild size="sm" variant="secondary">
              <Link to={`/portal/patient/records/${m.id}`}>
                <span>View Record</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">Medications</h1>
        <p className="text-[13px] text-muted">
          Active and past prescriptions with dosage instructions, dispensing status, and refill reminders.
        </p>
      </div>

      {loadingDetails ? (
        <Skeleton className="h-44 w-full" />
      ) : (
        <Tabs defaultValue="current">
          <TabsList>
            <TabsTrigger value="current">
              Current <Badge variant="primary" className="ms-1.5 text-[10px]">{currentMeds.length}</Badge>
            </TabsTrigger>
            <TabsTrigger value="past">
              Past <Badge variant="default" className="ms-1.5 text-[10px]">{pastMeds.length}</Badge>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="current" className="space-y-3">
            {currentMeds.length === 0 ? (
              <EmptyState
                title="No active medications"
                description="Prescriptions issued by your doctors will appear here."
              />
            ) : (
              currentMeds.map((m) => renderMedCard(m, true))
            )}
          </TabsContent>

          <TabsContent value="past" className="space-y-3">
            {pastMeds.length === 0 ? (
              <EmptyState
                title="No past medications"
                description="Completed or discontinued prescriptions will remain archived here."
              />
            ) : (
              pastMeds.map((m) => renderMedCard(m, false))
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}


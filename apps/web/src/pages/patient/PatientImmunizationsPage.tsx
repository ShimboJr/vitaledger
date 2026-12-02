import * as React from 'react';
import { useQueries } from '@tanstack/react-query';
import { CheckCircle2, Clock, Printer, ShieldAlert, Syringe } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiClient, mapApiError } from '@/api/client';
import {
  useImmunizationSchedule,
  usePatientMe,
  usePatientRecords,
  type ClinicalRecordDetail,
} from '@/api/patient.hooks';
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
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useActingProfileStore } from '@/stores/acting-profile.store';

function getStr(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  return typeof v === 'string' ? v : '';
}

export function PatientImmunizationsPage() {
  const actingFor = useActingProfileStore((s) => s.actingFor);
  const meQuery = usePatientMe();
  const activePatientId = actingFor?.patientId ?? meQuery.data?.id;
  const recordsQuery = usePatientRecords(activePatientId);
  const scheduleQuery = useImmunizationSchedule();

  const immItems = React.useMemo(
    () => (recordsQuery.data?.items ?? []).filter((r) => r.recordType === 'Immunization'),
    [recordsQuery.data],
  );

  const detailQueries = useQueries({
    queries: immItems.map((item) => ({
      queryKey: ['records', 'detail', item.id],
      queryFn: async () => {
        const res = await apiClient.get<{ record: ClinicalRecordDetail }>(`/records/${item.id}`);
        return res.data.record;
      },
    })),
  });

  const givenRecords = detailQueries
    .map((q) => q.data)
    .filter((d): d is ClinicalRecordDetail => Boolean(d));
  const loadingDetails = detailQueries.some((q) => q.isLoading);

  if (meQuery.isLoading || recordsQuery.isLoading || scheduleQuery.isLoading || loadingDetails) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (meQuery.isError || scheduleQuery.isError) {
    return (
      <ErrorState
        title="Unable to load immunization schedule"
        description={mapApiError(meQuery.error ?? scheduleQuery.error).message}
        onRetry={() => {
          void meQuery.refetch();
          void scheduleQuery.refetch();
        }}
      />
    );
  }

  const patient = meQuery.data;
  const schedule = scheduleQuery.data ?? [];
  const ageWeeks = patient?.dob
    ? Math.max(0, Math.floor((Date.now() - new Date(patient.dob).getTime()) / (7 * 24 * 60 * 60 * 1000)))
    : 0;

  const scheduleWithStatus = schedule.map((item) => {
    const match = givenRecords.find((g) => {
      const code = getStr(g.payload, 'vaccineCode').toUpperCase();
      const name = getStr(g.payload, 'vaccineName').toUpperCase();
      const dose = Number(g.payload['doseNumber'] ?? 1);
      const codeMatch =
        code === item.vaccineCode.toUpperCase() ||
        name.includes(item.vaccineCode.toUpperCase()) ||
        name.includes(item.vaccineName.toUpperCase());
      return codeMatch && dose === item.doseNumber;
    });

    let status: 'GIVEN' | 'OVERDUE' | 'DUE' | 'UPCOMING' = 'UPCOMING';
    if (match) {
      status = 'GIVEN';
    } else if (ageWeeks > item.targetAgeWeeks + 4) {
      status = 'OVERDUE';
    } else if (ageWeeks >= item.targetAgeWeeks) {
      status = 'DUE';
    }

    return { item, match, status };
  });

  const givenCount = scheduleWithStatus.filter((s) => s.status === 'GIVEN').length;
  const overdueCount = scheduleWithStatus.filter((s) => s.status === 'OVERDUE').length;
  const certUrl = `${window.location.origin}/verify?healthId=${encodeURIComponent(patient?.healthId ?? '')}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Immunizations</h1>
          <p className="text-[13px] text-muted">
            Nigerian National Programme on Immunization (NPI) schedule tracked against your verified vaccine records.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          className="print:hidden"
          onClick={() => {
            window.print();
          }}
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          <span>Print / Save Certificate</span>
        </Button>
      </div>

      {/* Printable Vaccination Certificate Card with QR */}
      <Card className="border-primary/30 bg-surface">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Syringe className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>VitaLedger Vaccination Certificate</span>
              </CardTitle>
              <CardDescription>
                {patient?.pii ? `${patient.pii.firstName} ${patient.pii.lastName}` : 'Patient'} ·
                Health ID: <span className="font-mono">{patient?.healthId ?? '—'}</span>
              </CardDescription>
            </div>
            <div className="rounded-control border border-border bg-white p-2">
              <QRCodeSVG value={certUrl} size={84} />
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-[13px]">
          <Badge variant="success">{givenCount} NPI Doses Completed</Badge>
          <Badge variant={overdueCount > 0 ? 'danger' : 'default'}>
            {overdueCount} Overdue
          </Badge>
          <Badge variant="primary">{givenRecords.length} Anchored Vaccine Records</Badge>
        </CardContent>
      </Card>

      {/* NPI Schedule Checklist */}
      {scheduleWithStatus.length === 0 ? (
        <EmptyState
          title="Immunization schedule unavailable"
          description="No NPI vaccine schedule items were returned."
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {scheduleWithStatus.map(({ item, match, status }) => (
            <Card
              key={item.id}
              className={
                status === 'OVERDUE'
                  ? 'border-danger/40'
                  : status === 'DUE'
                    ? 'border-warning/50'
                    : undefined
              }
            >
              <CardContent className="space-y-2 pt-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[14px] font-semibold text-text">
                      {item.vaccineName} (Dose {item.doseNumber})
                    </h3>
                    <p className="text-[12px] text-muted">
                      Target: {item.targetAgeLabel} · {item.route} · {item.site}
                    </p>
                  </div>
                  <Badge
                    variant={
                      status === 'GIVEN'
                        ? 'success'
                        : status === 'OVERDUE'
                          ? 'danger'
                          : status === 'DUE'
                            ? 'warning'
                            : 'default'
                    }
                  >
                    {status === 'GIVEN' ? (
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    ) : status === 'OVERDUE' ? (
                      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <Clock className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{status}</span>
                  </Badge>
                </div>
                {match ? (
                  <p className="text-[12px] text-success">
                    Administered on {formatLocalDate(match.createdAt)} · Lot:{' '}
                    {getStr(match.payload, 'lotNumber') || 'Recorded'}
                  </p>
                ) : item.notes ? (
                  <p className="text-[12px] text-muted">{item.notes}</p>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}


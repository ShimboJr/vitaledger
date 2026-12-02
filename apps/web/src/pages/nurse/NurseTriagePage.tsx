import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { computeBmi, ConsentScope, hasScope } from '@vitaledger/shared';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  HeartPulse,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import { apiClient, mapApiError } from '@/api/client';
import {
  useCreateClinicalRecordMutation,
  useFacilityQueue,
  usePatientAccessStatus,
  usePatientProfile,
  usePatientSearch,
} from '@/api/clinical.hooks';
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
  EmptyState,
  ErrorState,
  Input,
  Label,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatLocalTime } from '@/i18n';
import { toast } from '@/stores/toast.store';

const OFFLINE_VITALS_KEY = 'vl_offline_vitals_queue_v1';

interface QueuedVitalsEntry {
  localId: string;
  patientId: string;
  patientLabel: string;
  queuedAt: string;
  payload: Record<string, unknown>;
}

function loadOfflineQueue(): QueuedVitalsEntry[] {
  try {
    const raw = window.localStorage.getItem(OFFLINE_VITALS_KEY);
    return raw ? (JSON.parse(raw) as QueuedVitalsEntry[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items: QueuedVitalsEntry[]): void {
  try {
    window.localStorage.setItem(OFFLINE_VITALS_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

/** Computes a simplified NEWS2 Early-Warning Score + range alerts from entered vitals. */
function evaluateVitals(v: {
  temp?: number;
  sys?: number;
  dia?: number;
  hr?: number;
  rr?: number;
  spo2?: number;
}): { score: number; risk: 'LOW' | 'MEDIUM' | 'HIGH'; alerts: string[] } {
  let score = 0;
  const alerts: string[] = [];

  if (v.rr !== undefined) {
    if (v.rr <= 8 || v.rr >= 25) {
      score += 3;
      alerts.push(`Critical respiratory rate (${String(v.rr)} rpm)`);
    } else if (v.rr >= 21) {
      score += 2;
      alerts.push(`Elevated respiratory rate (${String(v.rr)} rpm)`);
    } else if (v.rr <= 11) {
      score += 1;
    }
  }
  if (v.spo2 !== undefined) {
    if (v.spo2 <= 91) {
      score += 3;
      alerts.push(`Severe hypoxia (SpO2 ${String(v.spo2)}%)`);
    } else if (v.spo2 <= 93) {
      score += 2;
      alerts.push(`Low SpO2 (${String(v.spo2)}%)`);
    } else if (v.spo2 <= 95) {
      score += 1;
    }
  }
  if (v.sys !== undefined) {
    if (v.sys <= 90 || v.sys >= 220) {
      score += 3;
      alerts.push(`Critical systolic BP (${String(v.sys)} mmHg)`);
    } else if (v.sys <= 100) {
      score += 2;
      alerts.push(`Hypotension warning (${String(v.sys)} mmHg)`);
    } else if (v.sys >= 160) {
      score += 1;
      alerts.push(`Hypertensive reading (${String(v.sys)} mmHg)`);
    }
  }
  if (v.hr !== undefined) {
    if (v.hr <= 40 || v.hr >= 131) {
      score += 3;
      alerts.push(`Critical heart rate (${String(v.hr)} bpm)`);
    } else if (v.hr >= 111) {
      score += 2;
      alerts.push(`Tachycardia (${String(v.hr)} bpm)`);
    } else if (v.hr <= 50 || v.hr >= 91) {
      score += 1;
    }
  }
  if (v.temp !== undefined) {
    if (v.temp <= 35.0) {
      score += 3;
      alerts.push(`Hypothermia (${String(v.temp)} °C)`);
    } else if (v.temp >= 39.1) {
      score += 2;
      alerts.push(`High fever (${String(v.temp)} °C)`);
    } else if (v.temp >= 38.1 || v.temp <= 36.0) {
      score += 1;
      alerts.push(`Abnormal temperature (${String(v.temp)} °C)`);
    }
  }

  const risk = score >= 7 ? 'HIGH' : score >= 5 ? 'MEDIUM' : 'LOW';
  return { score, risk, alerts };
}

function parseOptionalNumber(val: string): number | undefined {
  if (!val.trim()) return undefined;
  const n = Number(val);
  return Number.isNaN(n) ? undefined : n;
}

export function NurseTriagePage() {
  const qc = useQueryClient();
  const queueQuery = useFacilityQueue();
  const createRecord = useCreateClinicalRecordMutation();

  const [selectedPatientId, setSelectedPatientId] = React.useState('');
  const [selectedPatientLabel, setSelectedPatientLabel] = React.useState('');
  const [patientQuery, setPatientQuery] = React.useState('');
  const searchQuery = usePatientSearch(patientQuery);

  const accessQuery = usePatientAccessStatus(selectedPatientId || undefined);
  const profileQuery = usePatientProfile(selectedPatientId || undefined);

  // Vitals keypad-friendly fields
  const [temp, setTemp] = React.useState('');
  const [sys, setSys] = React.useState('');
  const [dia, setDia] = React.useState('');
  const [hr, setHr] = React.useState('');
  const [rr, setRr] = React.useState('');
  const [spo2, setSpo2] = React.useState('');
  const [weight, setWeight] = React.useState('');
  const [height, setHeight] = React.useState('');
  const [pain, setPain] = React.useState('0');
  const [notes, setNotes] = React.useState('');

  // Offline queue & sync
  const [offlineQueue, setOfflineQueue] = React.useState<QueuedVitalsEntry[]>(loadOfflineQueue);
  const [syncing, setSyncing] = React.useState(false);

  // Consent dialogs
  const [reqOpen, setReqOpen] = React.useState(false);
  const [bgOpen, setBgOpen] = React.useState(false);

  const updateQueueStatus = useMutation({
    mutationFn: async (vars: {
      entryId: string;
      status: 'WAITING' | 'CALLED' | 'IN_CONSULTATION' | 'COMPLETED' | 'LEFT';
    }) => {
      await apiClient.patch(`/queue/${vars.entryId}/status`, { status: vars.status });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['queue'] });
      toast({ title: 'Queue status updated', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Update failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const numWeight = parseOptionalNumber(weight);
  const numHeight = parseOptionalNumber(height);
  const bmi =
    numWeight !== undefined && numHeight !== undefined && numHeight > 0
      ? computeBmi(numWeight, numHeight)
      : null;

  const evalResult = evaluateVitals({
    temp: parseOptionalNumber(temp),
    sys: parseOptionalNumber(sys),
    dia: parseOptionalNumber(dia),
    hr: parseOptionalNumber(hr),
    rr: parseOptionalNumber(rr),
    spo2: parseOptionalNumber(spo2),
  });

  const syncOfflineVitals = React.useCallback(async () => {
    const current = loadOfflineQueue();
    if (current.length === 0) return;
    setSyncing(true);
    const remaining: QueuedVitalsEntry[] = [];
    let syncedCount = 0;

    for (const item of current) {
      try {
        await apiClient.post('/records', {
          patientId: item.patientId,
          recordType: 'VitalSigns',
          payload: item.payload,
        });
        syncedCount += 1;
      } catch {
        remaining.push(item);
      }
    }

    saveOfflineQueue(remaining);
    setOfflineQueue(remaining);
    setSyncing(false);

    if (syncedCount > 0) {
      void qc.invalidateQueries({ queryKey: ['records'] });
      toast({
        title: `Synced ${String(syncedCount)} queued vitals ${syncedCount === 1 ? 'entry' : 'entries'}`,
        variant: 'success',
      });
    }
  }, [qc]);

  React.useEffect(() => {
    const onOnline = () => {
      void syncOfflineVitals();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
    };
  }, [syncOfflineVitals]);

  const handleSaveVitals = async () => {
    if (!selectedPatientId) {
      toast({ title: 'Select a patient from the queue or search first', variant: 'warning' });
      return;
    }

    const payload: Record<string, unknown> = {
      resourceType: 'VitalSigns',
      recordedAt: new Date().toISOString(),
    };
    const tVal = parseOptionalNumber(temp);
    const sVal = parseOptionalNumber(sys);
    const dVal = parseOptionalNumber(dia);
    const hVal = parseOptionalNumber(hr);
    const rVal = parseOptionalNumber(rr);
    const oVal = parseOptionalNumber(spo2);
    const pVal = parseOptionalNumber(pain);

    if (tVal !== undefined) payload['temperatureC'] = tVal;
    if (sVal !== undefined) payload['systolicBpMmHg'] = Math.round(sVal);
    if (dVal !== undefined) payload['diastolicBpMmHg'] = Math.round(dVal);
    if (hVal !== undefined) payload['heartRateBpm'] = Math.round(hVal);
    if (rVal !== undefined) payload['respiratoryRateRpm'] = Math.round(rVal);
    if (oVal !== undefined) payload['spo2Percent'] = oVal;
    if (numWeight !== undefined) payload['weightKg'] = numWeight;
    if (numHeight !== undefined) payload['heightCm'] = numHeight;
    if (bmi !== null) payload['bmi'] = bmi;
    if (pVal !== undefined) payload['painScore'] = Math.round(pVal);
    if (notes.trim()) payload['notes'] = `${notes.trim()} [NEWS2=${String(evalResult.score)}/${evalResult.risk}]`;
    else payload['notes'] = `Triage NEWS2=${String(evalResult.score)} (${evalResult.risk})`;

    if (sVal !== undefined && dVal !== undefined && sVal <= dVal) {
      toast({ title: 'Systolic BP must be greater than diastolic BP', variant: 'danger' });
      return;
    }

    const queueLocally = () => {
      const next: QueuedVitalsEntry[] = [
        ...loadOfflineQueue(),
        {
          localId: `${String(Date.now())}-${Math.random().toString(36).slice(2, 6)}`,
          patientId: selectedPatientId,
          patientLabel: selectedPatientLabel || selectedPatientId.slice(0, 8),
          queuedAt: new Date().toISOString(),
          payload,
        },
      ];
      saveOfflineQueue(next);
      setOfflineQueue(next);
      toast({
        title: 'Saved to offline vitals queue',
        description: 'Will sync automatically when connectivity returns.',
        variant: 'warning',
      });
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueLocally();
      return;
    }

    try {
      await createRecord.mutateAsync({
        patientId: selectedPatientId,
        recordType: 'VitalSigns',
        payload,
      });
      toast({
        title: 'Vitals recorded & anchored on-chain',
        description: `NEWS2 Score: ${String(evalResult.score)} (${evalResult.risk})`,
        variant: 'success',
      });
      setTemp('');
      setSys('');
      setDia('');
      setHr('');
      setRr('');
      setSpo2('');
      setNotes('');
    } catch (err: unknown) {
      const mapped = mapApiError(err);
      if (mapped.status === 0 || mapped.code === 'NETWORK_ERROR') {
        queueLocally();
      } else {
        toast({ title: 'Failed to save vitals', description: mapped.message, variant: 'danger' });
      }
    }
  };

  const canSeeDemographics =
    accessQuery.data?.mode === 'BREAK_GLASS' ||
    hasScope(accessQuery.data?.scopeMask ?? 0, ConsentScope.DEMOGRAPHICS);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">
            Nurse Triage &amp; Vitals Station
          </h1>
          <p className="text-[13px] text-muted">
            Fast keypad vitals entry with live BMI, NEWS2 early-warning scoring, and offline queue sync.
          </p>
        </div>
        {offlineQueue.length > 0 ? (
          <Button
            size="sm"
            variant="secondary"
            loading={syncing}
            onClick={() => {
              void syncOfflineVitals();
            }}
          >
            <CloudOff className="h-4 w-4 text-warning" aria-hidden="true" />
            <span>Sync Offline Vitals ({offlineQueue.length})</span>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {selectedPatientId ? (
        <ClinicalAccessBanner
          patientId={selectedPatientId}
          onRequestAccess={() => {
            setReqOpen(true);
          }}
          onBreakGlass={() => {
            setBgOpen(true);
          }}
        />
      ) : null}

      <Tabs defaultValue="triage">
        <TabsList>
          <TabsTrigger value="triage">
            <HeartPulse className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Triage &amp; Vitals
          </TabsTrigger>
          <TabsTrigger value="queue">
            <Users className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Queue ({(queueQuery.data ?? []).length})
          </TabsTrigger>
        </TabsList>

        {/* TRIAGE & VITALS */}
        <TabsContent value="triage" className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            {/* Patient Picker */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-[15px]">Selected Patient</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {selectedPatientId ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-primary/40 bg-primary-soft/30 px-3 py-2 text-[13px]">
                    <div>
                      <span className="font-semibold text-text">
                        {canSeeDemographics && profileQuery.data?.pii
                          ? `${profileQuery.data.pii.firstName} ${profileQuery.data.pii.lastName}`
                          : selectedPatientLabel || selectedPatientId.slice(0, 8)}
                      </span>
                      {profileQuery.data ? (
                        <span className="ms-2 font-mono text-[12px] text-primary">
                          {profileQuery.data.healthId}
                        </span>
                      ) : null}
                      {profileQuery.data ? (
                        <span className="ms-2 text-[12px] text-muted">
                          Blood: {profileQuery.data.bloodGroup ?? '—'} · Genotype:{' '}
                          {profileQuery.data.genotype ?? '—'}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setSelectedPatientId('');
                        setSelectedPatientLabel('');
                      }}
                    >
                      Change
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
                        aria-hidden="true"
                      />
                      <Input
                        value={patientQuery}
                        onChange={(e) => {
                          setPatientQuery(e.target.value);
                        }}
                        placeholder="Search patient by Health ID, name, or select from Queue..."
                        className="ps-8"
                      />
                    </div>
                    {(searchQuery.data ?? []).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPatientId(p.id);
                          setSelectedPatientLabel(p.healthId);
                        }}
                        className="flex w-full items-center justify-between rounded-control border border-border px-3 py-2 text-start text-[13px] hover:bg-surface-subtle"
                      >
                        <span>
                          <strong>{p.firstName ? `${p.firstName} ${p.lastName ?? ''}` : p.healthId}</strong>{' '}
                          <span className="font-mono text-[12px] text-muted">{p.healthId}</span>
                        </span>
                        <Badge variant={p.consentGranted ? 'success' : 'warning'}>
                          {p.consentGranted ? 'Consented' : 'Needs Consent'}
                        </Badge>
                      </button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Keypad-Friendly Vitals Form */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-[15px]">
                  <Activity className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>Vital Signs Entry</span>
                </CardTitle>
                <CardDescription>Auto-calculates BMI and NEWS2 Early-Warning Score</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="v-sys">Systolic BP (mmHg)</Label>
                    <Input
                      id="v-sys"
                      inputMode="numeric"
                      value={sys}
                      onChange={(e) => {
                        setSys(e.target.value);
                      }}
                      placeholder="120"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v-dia">Diastolic BP (mmHg)</Label>
                    <Input
                      id="v-dia"
                      inputMode="numeric"
                      value={dia}
                      onChange={(e) => {
                        setDia(e.target.value);
                      }}
                      placeholder="80"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v-hr">Heart Rate (bpm)</Label>
                    <Input
                      id="v-hr"
                      inputMode="numeric"
                      value={hr}
                      onChange={(e) => {
                        setHr(e.target.value);
                      }}
                      placeholder="76"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v-temp">Temp (°C)</Label>
                    <Input
                      id="v-temp"
                      inputMode="decimal"
                      value={temp}
                      onChange={(e) => {
                        setTemp(e.target.value);
                      }}
                      placeholder="36.8"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v-rr">Resp Rate (/min)</Label>
                    <Input
                      id="v-rr"
                      inputMode="numeric"
                      value={rr}
                      onChange={(e) => {
                        setRr(e.target.value);
                      }}
                      placeholder="16"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v-spo2">SpO2 (%)</Label>
                    <Input
                      id="v-spo2"
                      inputMode="numeric"
                      value={spo2}
                      onChange={(e) => {
                        setSpo2(e.target.value);
                      }}
                      placeholder="98"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v-wt">Weight (kg)</Label>
                    <Input
                      id="v-wt"
                      inputMode="decimal"
                      value={weight}
                      onChange={(e) => {
                        setWeight(e.target.value);
                      }}
                      placeholder="70"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v-ht">Height (cm)</Label>
                    <Input
                      id="v-ht"
                      inputMode="decimal"
                      value={height}
                      onChange={(e) => {
                        setHeight(e.target.value);
                      }}
                      placeholder="170"
                    />
                  </div>
                  <div>
                    <Label htmlFor="v-pain">Pain (0-10)</Label>
                    <Input
                      id="v-pain"
                      inputMode="numeric"
                      value={pain}
                      onChange={(e) => {
                        setPain(e.target.value);
                      }}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="v-notes">Triage Notes</Label>
                  <Input
                    id="v-notes"
                    value={notes}
                    onChange={(e) => {
                      setNotes(e.target.value);
                    }}
                    placeholder="Alert, oriented, chief triage impression..."
                  />
                </div>

                <Button
                  className="w-full"
                  disabled={!selectedPatientId}
                  loading={createRecord.isPending}
                  onClick={() => {
                    void handleSaveVitals();
                  }}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Save &amp; Anchor Vital Signs</span>
                </Button>
              </CardContent>
            </Card>
          </div>

          {/* Live NEWS2 Early-Warning Score & BMI Card */}
          <div className="space-y-4">
            <Card
              className={
                evalResult.risk === 'HIGH'
                  ? 'border-danger/60 bg-danger-soft/30'
                  : evalResult.risk === 'MEDIUM'
                    ? 'border-warning/60 bg-warning-soft/30'
                    : undefined
              }
            >
              <CardHeader>
                <CardTitle className="text-[15px]">Early-Warning Score (NEWS2)</CardTitle>
                <CardDescription>Real-time clinical acuity assessment</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-[24px] font-bold text-text">{evalResult.score}</span>
                  <Badge
                    variant={
                      evalResult.risk === 'HIGH'
                        ? 'danger'
                        : evalResult.risk === 'MEDIUM'
                          ? 'warning'
                          : 'success'
                    }
                  >
                    {evalResult.risk} RISK
                  </Badge>
                </div>

                <div className="rounded-control border border-border bg-surface p-2.5 text-[13px]">
                  <span className="text-muted">Auto-Calculated BMI: </span>
                  <strong className="text-text">{bmi !== null ? `${String(bmi)} kg/m²` : 'Enter weight & height'}</strong>
                </div>

                {evalResult.alerts.length > 0 ? (
                  <div role="alert" className="space-y-1 text-[12px] text-danger">
                    <p className="flex items-center gap-1 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Range Alerts</span>
                    </p>
                    <ul className="list-disc ps-4">
                      {evalResult.alerts.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-[12px] text-success">Entered vitals within normal bounds.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* FACILITY QUEUE MANAGEMENT */}
        <TabsContent value="queue">
          {queueQuery.isLoading ? (
            <Skeleton className="h-44 w-full" />
          ) : queueQuery.isError ? (
            <ErrorState
              title="Unable to load triage queue"
              description={mapApiError(queueQuery.error).message}
              onRetry={() => {
                void queueQuery.refetch();
              }}
            />
          ) : (queueQuery.data ?? []).length === 0 ? (
            <EmptyState
              title="Triage queue is empty"
              description="Patients checked in by Front Desk appear here ordered by priority."
            />
          ) : (
            <div className="space-y-2.5">
              {(queueQuery.data ?? []).map((q) => (
                <Card key={q.id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-[13px]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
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
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        onClick={() => {
                          setSelectedPatientId(q.patientId);
                          setSelectedPatientLabel(q.patient?.healthId ?? q.patientId.slice(0, 8));
                        }}
                      >
                        Record Vitals
                      </Button>
                      {q.status === 'WAITING' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            updateQueueStatus.mutate({ entryId: q.id, status: 'CALLED' });
                          }}
                        >
                          Call
                        </Button>
                      ) : null}
                      {q.status === 'CALLED' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            updateQueueStatus.mutate({ entryId: q.id, status: 'IN_CONSULTATION' });
                          }}
                        >
                          In Consult
                        </Button>
                      ) : null}
                      {q.status !== 'COMPLETED' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            updateQueueStatus.mutate({ entryId: q.id, status: 'COMPLETED' });
                          }}
                        >
                          Complete
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <RequestAccessDialog
        open={reqOpen}
        onOpenChange={setReqOpen}
        patientId={selectedPatientId || null}
        patientLabel={selectedPatientLabel || 'Patient'}
      />
      <BreakGlassDialog
        open={bgOpen}
        onOpenChange={setBgOpen}
        patientId={selectedPatientId || null}
        patientLabel={selectedPatientLabel || 'Patient'}
      />
    </div>
  );
}


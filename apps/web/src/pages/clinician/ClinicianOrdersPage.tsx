import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Image as ImageIcon,
  Plus,
  Search,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import {
  useCreateClinicalRecordMutation,
  useFacilityLabOrders,
  useLoincSearch,
  usePatientSearch,
  type LabOrderItem,
} from '@/api/clinical.hooks';
import { ClinicalAccessBanner } from '@/components/clinical/ClinicalAccessBanner';
import {
  Badge,
  Button,
  Card,
  CardContent,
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
  Textarea,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

const ACK_KEY = 'vl_doctor_ack_results';

function readAcks(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(ACK_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function ClinicianOrdersPage() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [patientId, setPatientId] = React.useState(params.get('patientId') ?? '');
  const [patientQuery, setPatientQuery] = React.useState('');
  const patientSearch = usePatientSearch(patientQuery);

  const ordersQuery = useFacilityLabOrders();
  const [loincQuery, setLoincQuery] = React.useState('');
  const loincSearch = useLoincSearch(loincQuery);
  const [selectedTestCode, setSelectedTestCode] = React.useState('');
  const [priority, setPriority] = React.useState<'NORMAL' | 'URGENT' | 'EMERGENCY'>('NORMAL');
  const [specimenType, setSpecimenType] = React.useState('');

  // Imaging order / report
  const [modality, setModality] = React.useState<
    'XRAY' | 'CT' | 'MRI' | 'ULTRASOUND' | 'ECG' | 'ECHO' | 'MAMMOGRAPHY' | 'OTHER'
  >('XRAY');
  const [bodySite, setBodySite] = React.useState('Chest PA');
  const [clinicalNotes, setClinicalNotes] = React.useState('');

  const [acks, setAcks] = React.useState<Record<string, boolean>>(readAcks);
  const createRecord = useCreateClinicalRecordMutation();

  const createLabOrderMutation = useMutation({
    mutationFn: async () => {
      if (!patientId || !selectedTestCode) throw new Error('Select a patient and LOINC test');
      const res = await apiClient.post<{ order: LabOrderItem }>('/lab/orders', {
        patientId,
        testCode: selectedTestCode,
        priority,
        ...(specimenType.trim() ? { specimenType: specimenType.trim() } : {}),
      });
      return res.data.order;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lab', 'orders'] });
      toast({ title: 'Lab order placed', variant: 'success' });
      setSelectedTestCode('');
      setSpecimenType('');
    },
    onError: (err: unknown) => {
      toast({ title: 'Order failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const handlePlaceImagingOrder = async () => {
    if (!patientId || !bodySite.trim() || clinicalNotes.trim().length < 2) return;
    try {
      await createRecord.mutateAsync({
        patientId,
        recordType: 'ImagingReport',
        payload: {
          resourceType: 'ImagingReport',
          modality,
          bodySite: bodySite.trim(),
          findings: `Ordered (${priority}): ${clinicalNotes.trim()}`,
          impression: 'Pending radiology interpretation',
          performedAt: new Date().toISOString(),
        },
      });
      toast({ title: 'Imaging order recorded & anchored', variant: 'success' });
      setClinicalNotes('');
    } catch (err: unknown) {
      toast({ title: 'Imaging order failed', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  const acknowledgeResult = (orderId: string) => {
    const next = { ...acks, [orderId]: true };
    setAcks(next);
    try {
      window.localStorage.setItem(ACK_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    toast({ title: 'Result acknowledged', variant: 'success' });
  };

  const orders = ordersQuery.data ?? [];
  const completedResults = orders.filter((o) => o.status === 'COMPLETED');

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">
          Orders &amp; Results Inbox
        </h1>
        <p className="text-[13px] text-muted">
          Place LOINC lab orders and imaging requests, track status, and acknowledge flagged results.
        </p>
      </div>

      {patientId ? <ClinicalAccessBanner patientId={patientId} /> : null}

      <Tabs defaultValue="place">
        <TabsList>
          <TabsTrigger value="place">Place Orders</TabsTrigger>
          <TabsTrigger value="track">
            Active Tracker <Badge variant="default" className="ms-1.5 text-[10px]">{orders.length}</Badge>
          </TabsTrigger>
          <TabsTrigger value="inbox">
            Results Inbox{' '}
            <Badge variant="primary" className="ms-1.5 text-[10px]">
              {completedResults.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="place" className="space-y-4">
          {!patientId ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-[15px]">Select Patient First</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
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
                    placeholder="Search patient name or Health ID..."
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
                    className="flex w-full items-center justify-between rounded-control border border-border bg-surface px-3 py-2 text-start text-[13px] hover:bg-surface-subtle disabled:opacity-50"
                  >
                    <span>
                      <strong>{p.firstName ? `${p.firstName} ${p.lastName ?? ''}` : p.healthId}</strong>{' '}
                      <span className="font-mono text-[12px] text-muted">{p.healthId}</span>
                    </span>
                    <Badge variant={p.consentGranted ? 'success' : 'warning'}>
                      {p.consentGranted ? 'Select' : 'No Consent'}
                    </Badge>
                  </button>
                ))}
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-5 lg:grid-cols-2">
              {/* Lab Order */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-[15px]">
                    <FlaskConical className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>New Laboratory Order (LOINC)</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div>
                    <Label htmlFor="loinc-search">Search LOINC Test</Label>
                    <Input
                      id="loinc-search"
                      value={loincQuery}
                      onChange={(e) => {
                        setLoincQuery(e.target.value);
                      }}
                      placeholder="e.g., Malaria, Hemoglobin, HbA1c, Electrolytes..."
                    />
                  </div>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-control border border-border p-1.5">
                    {(loincSearch.data ?? []).slice(0, 12).map((t) => (
                      <button
                        key={t.code}
                        type="button"
                        onClick={() => {
                          setSelectedTestCode(t.code);
                          setSpecimenType(t.specimenType);
                        }}
                        className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-start text-[12px] ${
                          selectedTestCode === t.code
                            ? 'bg-primary-soft font-semibold text-primary'
                            : 'hover:bg-surface-subtle'
                        }`}
                      >
                        <span>
                          <span className="font-mono">{t.code}</span> — {t.name}
                        </span>
                        <span className="text-muted">{t.specimenType}</span>
                      </button>
                    ))}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="lab-priority">Priority</Label>
                      <select
                        id="lab-priority"
                        value={priority}
                        onChange={(e) => {
                          setPriority(e.target.value as typeof priority);
                        }}
                        className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                      >
                        <option value="NORMAL">Normal</option>
                        <option value="URGENT">Urgent</option>
                        <option value="EMERGENCY">Emergency (STAT)</option>
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="lab-spec">Specimen Type</Label>
                      <Input
                        id="lab-spec"
                        value={specimenType}
                        onChange={(e) => {
                          setSpecimenType(e.target.value);
                        }}
                        placeholder="Whole Blood / Serum / Urine"
                      />
                    </div>
                  </div>
                  <Button
                    className="w-full"
                    disabled={!selectedTestCode}
                    loading={createLabOrderMutation.isPending}
                    onClick={() => {
                      createLabOrderMutation.mutate();
                    }}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Place Lab Order</span>
                  </Button>
                </CardContent>
              </Card>

              {/* Imaging Order */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-[15px]">
                    <ImageIcon className="h-4 w-4 text-chain" aria-hidden="true" />
                    <span>New Imaging Order</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="img-mod">Modality</Label>
                      <select
                        id="img-mod"
                        value={modality}
                        onChange={(e) => {
                          setModality(e.target.value as typeof modality);
                        }}
                        className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                      >
                        {['XRAY', 'ULTRASOUND', 'CT', 'MRI', 'ECG', 'ECHO', 'MAMMOGRAPHY', 'OTHER'].map(
                          (m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ),
                        )}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="img-site">Body Site</Label>
                      <Input
                        id="img-site"
                        value={bodySite}
                        onChange={(e) => {
                          setBodySite(e.target.value);
                        }}
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="img-notes">Clinical Indication &amp; Notes</Label>
                    <Textarea
                      id="img-notes"
                      rows={4}
                      value={clinicalNotes}
                      onChange={(e) => {
                        setClinicalNotes(e.target.value);
                      }}
                      placeholder="Rule out lower lobe consolidation..."
                    />
                  </div>
                  <Button
                    className="w-full"
                    variant="secondary"
                    disabled={!bodySite.trim() || clinicalNotes.trim().length < 2}
                    loading={createRecord.isPending}
                    onClick={() => {
                      void handlePlaceImagingOrder();
                    }}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Submit Imaging Order</span>
                  </Button>
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>

        <TabsContent value="track">
          {ordersQuery.isLoading ? (
            <Skeleton className="h-44 w-full" />
          ) : ordersQuery.isError ? (
            <ErrorState
              title="Unable to load lab orders"
              description={mapApiError(ordersQuery.error).message}
              onRetry={() => {
                void ordersQuery.refetch();
              }}
            />
          ) : orders.length === 0 ? (
            <EmptyState title="No lab orders placed yet" />
          ) : (
            <div className="space-y-2.5">
              {orders.map((o) => (
                <Card key={o.id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-4 text-[13px]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-text">{o.testName}</span>
                        <span className="font-mono text-[11px] text-muted">{o.testCode}</span>
                        <Badge
                          variant={
                            o.priority === 'EMERGENCY'
                              ? 'danger'
                              : o.priority === 'URGENT'
                                ? 'warning'
                                : 'default'
                          }
                        >
                          {o.priority}
                        </Badge>
                      </div>
                      <p className="text-[12px] text-muted">
                        Patient: {o.patient?.healthId ?? o.patientId.slice(0, 8)} · Ordered{' '}
                        {formatLocalDate(o.orderedAt)}
                      </p>
                    </div>
                    <Badge variant={o.status === 'COMPLETED' ? 'success' : 'primary'}>
                      {o.status}
                    </Badge>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="inbox" className="space-y-2.5">
          {completedResults.length === 0 ? (
            <EmptyState
              title="No published results in inbox"
              description="Once lab scientists verify and publish results, they appear here for acknowledgment."
            />
          ) : (
            completedResults.map((o) => {
              const acked = Boolean(acks[o.id]);
              return (
                <Card
                  key={o.id}
                  className={
                    o.criticalFlag
                      ? 'border-danger/60 bg-danger-soft/30'
                      : o.abnormalFlag
                        ? 'border-warning/60 bg-warning-soft/20'
                        : undefined
                  }
                >
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-[13px]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-text">{o.testName}</span>
                        {o.criticalFlag ? (
                          <Badge variant="danger">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            <span>CRITICAL</span>
                          </Badge>
                        ) : o.abnormalFlag ? (
                          <Badge variant="warning">ABNORMAL</Badge>
                        ) : (
                          <Badge variant="success">NORMAL</Badge>
                        )}
                      </div>
                      <p className="text-[12px] text-muted">
                        Patient: {o.patient?.healthId ?? o.patientId.slice(0, 8)} · Published{' '}
                        {o.publishedAt ? formatLocalDate(o.publishedAt) : '—'}
                      </p>
                    </div>
                    {acked ? (
                      <Badge variant="success">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Acknowledged</span>
                      </Badge>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() => {
                          acknowledgeResult(o.id);
                        }}
                      >
                        Acknowledge Result
                      </Button>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}


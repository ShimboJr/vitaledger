import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Clock,
  Edit3,
  FlaskConical,
  Printer,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiClient, mapApiError } from '@/api/client';
import {
  useFacilityLabOrders,
  useLabTurnaround,
  useLoincSearch,
  type LabOrderItem,
} from '@/api/clinical.hooks';
import { TxProgress, type TxProgressState } from '@/components/blockchain';
import { ClinicalAccessBanner } from '@/components/clinical/ClinicalAccessBanner';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Skeleton,
  StatTile,
  Textarea,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

export function LabPortalPage() {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = React.useState('ALL');
  const ordersQuery = useFacilityLabOrders(statusFilter);
  const statsQuery = useLabTurnaround();

  const [selectedOrder, setSelectedOrder] = React.useState<LabOrderItem | null>(null);
  const [labelOrder, setLabelOrder] = React.useState<LabOrderItem | null>(null);

  // Result entry state
  const [valueQuantity, setValueQuantity] = React.useState('');
  const [valueString, setValueString] = React.useState('');
  const [conclusion, setConclusion] = React.useState('');

  // Publish TxProgress
  const [publishTxState, setPublishTxState] = React.useState<TxProgressState>('IDLE');
  const [publishTxHash, setPublishTxHash] = React.useState<string | null>(null);
  const [publishTxError, setPublishTxError] = React.useState<string | null>(null);

  // Amend published result modal
  const [amendOrder, setAmendOrder] = React.useState<LabOrderItem | null>(null);
  const [amendReason, setAmendReason] = React.useState('');
  const [amendValue, setAmendValue] = React.useState('');
  const [amendConclusion, setAmendConclusion] = React.useState('');

  const loincQuery = useLoincSearch(selectedOrder?.testCode ?? '');
  const matchedLoinc = (loincQuery.data ?? []).find((l) => l.code === selectedOrder?.testCode);

  const collectMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const res = await apiClient.post<{ order: LabOrderItem }>(`/lab/orders/${orderId}/collect`, {});
      return res.data.order;
    },
    onSuccess: (order) => {
      void qc.invalidateQueries({ queryKey: ['lab'] });
      setSelectedOrder(order);
      toast({ title: `Specimen collected (${order.specimenId ?? 'ID assigned'})`, variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Collection failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const receiveMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const res = await apiClient.post<{ order: LabOrderItem }>(`/lab/orders/${orderId}/receive`);
      return res.data.order;
    },
    onSuccess: (order) => {
      void qc.invalidateQueries({ queryKey: ['lab'] });
      setSelectedOrder(order);
      toast({ title: 'Specimen received in laboratory', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Receive failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const enterResultMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const num = valueQuantity.trim() ? Number(valueQuantity) : undefined;
      const res = await apiClient.post<{ order: LabOrderItem }>(`/lab/orders/${orderId}/result`, {
        ...(num !== undefined && !Number.isNaN(num) ? { valueQuantity: num } : {}),
        ...(valueString.trim() ? { valueString: valueString.trim() } : {}),
        ...(conclusion.trim() ? { conclusion: conclusion.trim() } : {}),
      });
      return res.data.order;
    },
    onSuccess: (order) => {
      void qc.invalidateQueries({ queryKey: ['lab'] });
      setSelectedOrder(order);
      toast({
        title: 'Preliminary result recorded',
        description: order.criticalFlag
          ? 'CRITICAL FLAG raised — requires immediate second-scientist verification!'
          : 'Awaiting second-person verification before publishing.',
        variant: order.criticalFlag ? 'warning' : 'success',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Result entry failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const verifyMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const res = await apiClient.post<{ order: LabOrderItem }>(`/lab/orders/${orderId}/verify`);
      return res.data.order;
    },
    onSuccess: (order) => {
      void qc.invalidateQueries({ queryKey: ['lab'] });
      setSelectedOrder(order);
      toast({ title: 'Second-person verification complete', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Verification blocked',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const handlePublish = async (orderId: string) => {
    setPublishTxError(null);
    setPublishTxHash(null);
    setPublishTxState('PENDING');
    try {
      setPublishTxState('SUBMITTED');
      const res = await apiClient.post<{
        order: LabOrderItem;
        publishedRecord: { txHash: string | null };
      }>(`/lab/orders/${orderId}/publish`);
      setPublishTxHash(res.data.publishedRecord.txHash);
      setPublishTxState('CONFIRMED');
      setSelectedOrder(res.data.order);
      void qc.invalidateQueries({ queryKey: ['lab'] });
      toast({
        title: 'DiagnosticReport published & anchored',
        description: 'Ordering doctor and patient have been notified.',
        variant: 'success',
      });
    } catch (err: unknown) {
      const msg = mapApiError(err).message;
      setPublishTxError(msg);
      setPublishTxState('FAILED');
      toast({ title: 'Publish failed', description: msg, variant: 'danger' });
    }
  };

  const amendMutation = useMutation({
    mutationFn: async () => {
      if (!amendOrder) return;
      const num = amendValue.trim() ? Number(amendValue) : undefined;
      await apiClient.post(`/lab/orders/${amendOrder.id}/amend`, {
        amendReason: amendReason.trim(),
        ...(num !== undefined && !Number.isNaN(num) ? { valueQuantity: num } : {}),
        ...(amendConclusion.trim() ? { conclusion: amendConclusion.trim() } : {}),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lab'] });
      setAmendOrder(null);
      setAmendReason('');
      setAmendValue('');
      setAmendConclusion('');
      toast({ title: 'Lab report amended (new hash-chained version)', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Amend failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const orders = ordersQuery.data ?? [];
  const stats = statsQuery.data;

  // Live preview flag while entering numeric value
  const enteredNum = valueQuantity.trim() ? Number(valueQuantity) : null;
  const previewCritical =
    enteredNum !== null &&
    !Number.isNaN(enteredNum) &&
    matchedLoinc &&
    ((matchedLoinc.criticalLow !== null && enteredNum <= matchedLoinc.criticalLow) ||
      (matchedLoinc.criticalHigh !== null && enteredNum >= matchedLoinc.criticalHigh));
  const previewAbnormal =
    enteredNum !== null &&
    !Number.isNaN(enteredNum) &&
    matchedLoinc &&
    ((matchedLoinc.refLow !== null && enteredNum < matchedLoinc.refLow) ||
      (matchedLoinc.refHigh !== null && enteredNum > matchedLoinc.refHigh));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">
          Laboratory Scientist Portal
        </h1>
        <p className="text-[13px] text-muted">
          Specimen workflow, barcode label printing, LOINC reference-range auto-flagging, dual scientist verification, and blockchain publishing.
        </p>
      </div>

      {/* Turnaround KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Avg Turnaround"
          value={stats ? `${String(stats.avgTurnaroundMinutes)} min` : '—'}
          helper={`${String(stats?.completedCount ?? 0)} completed reports`}
          icon={<Clock className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Active Worklist"
          value={(stats?.orderedCount ?? 0) + (stats?.inProgressCount ?? 0)}
          helper={`${String(stats?.orderedCount ?? 0)} awaiting collection`}
          icon={<FlaskConical className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Awaiting 2nd Verify"
          value={stats?.awaitingVerificationCount ?? 0}
          helper="Dual-scientist sign-off required"
          icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Critical Results"
          value={stats?.criticalCount ?? 0}
          helper={`${String(stats?.abnormalCount ?? 0)} abnormal total`}
          icon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
        />
      </div>

      {selectedOrder ? <ClinicalAccessBanner patientId={selectedOrder.patientId} /> : null}

      <div className="grid gap-5 lg:grid-cols-3">
        {/* Worklist Column */}
        <div className="space-y-3 lg:col-span-2">
          <div className="flex flex-wrap gap-1.5">
            {['ALL', 'ORDERED', 'SAMPLE_COLLECTED', 'IN_PROGRESS', 'COMPLETED'].map((st) => (
              <Button
                key={st}
                size="sm"
                variant={statusFilter === st ? 'primary' : 'secondary'}
                onClick={() => {
                  setStatusFilter(st);
                }}
              >
                {st.replace('_', ' ')}
              </Button>
            ))}
          </div>

          {ordersQuery.isLoading ? (
            <Skeleton className="h-56 w-full" />
          ) : ordersQuery.isError ? (
            <ErrorState
              title="Unable to load lab worklist"
              description={mapApiError(ordersQuery.error).message}
              onRetry={() => {
                void ordersQuery.refetch();
              }}
            />
          ) : orders.length === 0 ? (
            <EmptyState
              title="No lab orders in this queue"
              description="Orders placed by doctors appear here sorted by clinical priority."
            />
          ) : (
            <div className="space-y-2.5">
              {orders.map((o) => {
                const isSelected = selectedOrder?.id === o.id;
                return (
                  <Card
                    key={o.id}
                    className={
                      isSelected
                        ? 'border-primary ring-1 ring-primary/30'
                        : o.criticalFlag
                          ? 'border-danger/50'
                          : undefined
                    }
                  >
                    <CardContent className="space-y-2.5 pt-4 text-[13px]">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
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
                            {o.criticalFlag ? (
                              <Badge variant="danger">CRITICAL</Badge>
                            ) : o.abnormalFlag ? (
                              <Badge variant="warning">ABNORMAL</Badge>
                            ) : null}
                          </div>
                          <p className="text-[12px] text-muted">
                            Patient: <span className="font-mono">{o.patient?.healthId ?? o.patientId.slice(0, 8)}</span> ·{' '}
                            Specimen: {o.specimenType}
                            {o.specimenId ? ` (${o.specimenId})` : ''} · Ordered{' '}
                            {formatLocalDate(o.orderedAt)}
                          </p>
                        </div>
                        <Badge variant={o.status === 'COMPLETED' ? 'success' : 'primary'}>
                          {o.status}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant={isSelected ? 'primary' : 'secondary'}
                          onClick={() => {
                            setSelectedOrder(o);
                            setPublishTxState('IDLE');
                            setPublishTxHash(null);
                            setPublishTxError(null);
                          }}
                        >
                          Work Order
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setLabelOrder(o);
                          }}
                        >
                          <Barcode className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Label</span>
                        </Button>
                        {o.status === 'COMPLETED' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setAmendOrder(o);
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Amend</span>
                          </Button>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        {/* Active Order Workbench */}
        <Card className="self-start">
          <CardHeader>
            <CardTitle className="text-[15px]">Order Workbench</CardTitle>
            <CardDescription>
              {selectedOrder
                ? `${selectedOrder.testName} (${selectedOrder.testCode})`
                : 'Select an order from the worklist to process'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!selectedOrder ? (
              <p className="text-[13px] text-muted">
                Choose any lab order to collect/receive specimen, enter results, perform dual verification, or publish on-chain.
              </p>
            ) : (
              <>
                {/* Step 1: Collect / Receive */}
                <div className="flex flex-wrap gap-2">
                  {selectedOrder.status === 'ORDERED' ? (
                    <Button
                      size="sm"
                      loading={collectMutation.isPending}
                      onClick={() => {
                        collectMutation.mutate(selectedOrder.id);
                      }}
                    >
                      Mark Specimen Collected
                    </Button>
                  ) : null}
                  {selectedOrder.status === 'SAMPLE_COLLECTED' ? (
                    <Button
                      size="sm"
                      loading={receiveMutation.isPending}
                      onClick={() => {
                        receiveMutation.mutate(selectedOrder.id);
                      }}
                    >
                      Mark Specimen Received
                    </Button>
                  ) : null}
                </div>

                {/* Step 2: Enter Result */}
                {selectedOrder.status !== 'COMPLETED' ? (
                  <div className="space-y-3 border-t border-border pt-3">
                    <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">
                      Result Entry
                    </p>
                    {matchedLoinc ? (
                      <div className="rounded-control bg-surface-subtle p-2 text-[12px] text-muted">
                        Reference:{' '}
                        <strong className="text-text">
                          {matchedLoinc.refLow !== null && matchedLoinc.refHigh !== null
                            ? `${String(matchedLoinc.refLow)} – ${String(matchedLoinc.refHigh)} ${matchedLoinc.unit}`
                            : (matchedLoinc.refText ?? 'Qualitative')}
                        </strong>
                      </div>
                    ) : null}
                    <div>
                      <Label htmlFor="lab-val-num">Numeric Value</Label>
                      <Input
                        id="lab-val-num"
                        inputMode="decimal"
                        value={valueQuantity}
                        onChange={(e) => {
                          setValueQuantity(e.target.value);
                        }}
                        placeholder={matchedLoinc?.unit ? `Value (${matchedLoinc.unit})` : 'Numeric value'}
                      />
                    </div>
                    {previewCritical ? (
                      <Badge variant="danger">CRITICAL RANGE DETECTED</Badge>
                    ) : previewAbnormal ? (
                      <Badge variant="warning">OUTSIDE REFERENCE RANGE</Badge>
                    ) : null}
                    <div>
                      <Label htmlFor="lab-val-str">Qualitative / Text Result</Label>
                      <Input
                        id="lab-val-str"
                        value={valueString}
                        onChange={(e) => {
                          setValueString(e.target.value);
                        }}
                        placeholder="e.g., Positive (2+) P. falciparum / Negative"
                      />
                    </div>
                    <div>
                      <Label htmlFor="lab-conc">Scientist Conclusion</Label>
                      <Textarea
                        id="lab-conc"
                        rows={2}
                        value={conclusion}
                        onChange={(e) => {
                          setConclusion(e.target.value);
                        }}
                      />
                    </div>
                    <Button
                      className="w-full"
                      variant="secondary"
                      disabled={!valueQuantity.trim() && !valueString.trim()}
                      loading={enterResultMutation.isPending}
                      onClick={() => {
                        enterResultMutation.mutate(selectedOrder.id);
                      }}
                    >
                      Save Preliminary Result
                    </Button>
                  </div>
                ) : null}

                {/* Step 3: Second-Person Verification + Publish */}
                {selectedOrder.resultRecordId && selectedOrder.status !== 'COMPLETED' ? (
                  <div className="space-y-2.5 border-t border-border pt-3">
                    <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">
                      Dual Verification &amp; Publish
                    </p>
                    {!selectedOrder.verifiedById ? (
                      <Button
                        className="w-full"
                        variant="secondary"
                        loading={verifyMutation.isPending}
                        onClick={() => {
                          verifyMutation.mutate(selectedOrder.id);
                        }}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Verify Result (2nd Scientist)</span>
                      </Button>
                    ) : (
                      <Badge variant="success">Verified by 2nd Scientist</Badge>
                    )}

                    <Button
                      className="w-full"
                      disabled={!selectedOrder.verifiedById}
                      loading={publishTxState === 'PENDING' || publishTxState === 'SUBMITTED'}
                      onClick={() => {
                        void handlePublish(selectedOrder.id);
                      }}
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      <span>Publish &amp; Anchor on Blockchain</span>
                    </Button>
                  </div>
                ) : null}

                {publishTxState !== 'IDLE' ? (
                  <TxProgress
                    status={publishTxState}
                    txHash={publishTxHash}
                    error={publishTxError}
                    label="Lab Report Anchor Transaction"
                  />
                ) : null}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Specimen Barcode / QR Label Dialog */}
      <Dialog
        open={Boolean(labelOrder)}
        onOpenChange={(open) => {
          if (!open) setLabelOrder(null);
        }}
      >
        <DialogContent
          title="Specimen Barcode / QR Label"
          description="Attach this label to the specimen container before laboratory processing."
        >
          {labelOrder ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4 rounded-card border-2 border-dashed border-border bg-white p-4 text-slate-900">
                <div className="space-y-1 text-[12px]">
                  <p className="font-mono text-[14px] font-bold">
                    {labelOrder.specimenId ?? `SPEC-${labelOrder.id.slice(0, 8).toUpperCase()}`}
                  </p>
                  <p className="font-semibold">{labelOrder.testName}</p>
                  <p className="font-mono">LOINC: {labelOrder.testCode}</p>
                  <p className="font-mono">
                    Patient: {labelOrder.patient?.healthId ?? labelOrder.patientId.slice(0, 8)}
                  </p>
                  <p>
                    Specimen: {labelOrder.specimenType} · Priority: {labelOrder.priority}
                  </p>
                </div>
                <QRCodeSVG
                  value={JSON.stringify({
                    specimenId: labelOrder.specimenId ?? labelOrder.id,
                    testCode: labelOrder.testCode,
                    healthId: labelOrder.patient?.healthId,
                  })}
                  size={86}
                />
              </div>
              <div className="flex justify-end gap-2 print:hidden">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setLabelOrder(null);
                  }}
                >
                  Close
                </Button>
                <Button
                  onClick={() => {
                    window.print();
                  }}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>Print Label</span>
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Amend Published Result Dialog */}
      <Dialog
        open={Boolean(amendOrder)}
        onOpenChange={(open) => {
          if (!open) setAmendOrder(null);
        }}
      >
        <DialogContent
          title="Amend Published Lab Report"
          description="Published reports are immutable; amending appends v+1 linked via prevHash."
        >
          <div className="space-y-3">
            <div>
              <Label htmlFor="lab-amend-reason">Amendment Reason (min 5 chars)</Label>
              <Input
                id="lab-amend-reason"
                value={amendReason}
                onChange={(e) => {
                  setAmendReason(e.target.value);
                }}
                placeholder="e.g., Corrected dilution factor after QC re-run"
              />
            </div>
            <div>
              <Label htmlFor="lab-amend-val">Updated Numeric Value (optional)</Label>
              <Input
                id="lab-amend-val"
                inputMode="decimal"
                value={amendValue}
                onChange={(e) => {
                  setAmendValue(e.target.value);
                }}
              />
            </div>
            <div>
              <Label htmlFor="lab-amend-conc">Updated Conclusion (optional)</Label>
              <Textarea
                id="lab-amend-conc"
                rows={2}
                value={amendConclusion}
                onChange={(e) => {
                  setAmendConclusion(e.target.value);
                }}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setAmendOrder(null);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={amendReason.trim().length < 5}
                loading={amendMutation.isPending}
                onClick={() => {
                  amendMutation.mutate();
                }}
              >
                Anchor Amended Report
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}


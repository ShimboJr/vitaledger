import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Package,
  Pill,
  Plus,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { apiClient, mapApiError } from '@/api/client';
import {
  useFacilityDispenses,
  useFacilityStock,
  type DispenseQueueItem,
  type MedicationSafetyResult,
} from '@/api/clinical.hooks';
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

function isExpiringSoon(expiryIso: string): 'EXPIRED' | 'SOON' | 'OK' {
  const diff = new Date(expiryIso).getTime() - Date.now();
  if (diff <= 0) return 'EXPIRED';
  if (diff <= 30 * 24 * 60 * 60 * 1000) return 'SOON';
  return 'OK';
}

export function PharmacyPortalPage() {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = React.useState('PENDING');
  const dispensesQuery = useFacilityDispenses(statusFilter);
  const stockQuery = useFacilityStock(false);

  const [selectedDispense, setSelectedDispense] = React.useState<DispenseQueueItem | null>(null);
  const [recheckResult, setRecheckResult] = React.useState<MedicationSafetyResult | null>(null);
  const [rechecking, setRechecking] = React.useState(false);

  const [selectedStockId, setSelectedStockId] = React.useState('');
  const [partialQty, setPartialQty] = React.useState('1');
  const [dispenseNotes, setDispenseNotes] = React.useState('');

  // Receive Stock form
  const [sku, setSku] = React.useState('');
  const [drugName, setDrugName] = React.useState('');
  const [genericName, setGenericName] = React.useState('');
  const [batchNumber, setBatchNumber] = React.useState('');
  const [quantity, setQuantity] = React.useState('100');
  const [unit, setUnit] = React.useState('tablets');
  const [reorderLevel, setReorderLevel] = React.useState('20');
  const [expiryDate, setExpiryDate] = React.useState(() =>
    new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );

  const runRecheck = async (item: DispenseQueueItem) => {
    const drugCode = item.drugStock?.sku;
    if (!drugCode) return;
    setRechecking(true);
    setRecheckResult(null);
    try {
      const res = await apiClient.post<MedicationSafetyResult>('/pharmacy/safety-check', {
        patientId: item.patientId,
        drugCode,
      });
      setRecheckResult(res.data);
      toast({
        title:
          res.data.warnings.length === 0
            ? 'Safety re-check clear'
            : `${String(res.data.warnings.length)} safety warning(s) flagged`,
        variant: res.data.warnings.length === 0 ? 'success' : 'warning',
      });
    } catch (err: unknown) {
      toast({
        title: 'Safety re-check failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    } finally {
      setRechecking(false);
    }
  };

  const processMutation = useMutation({
    mutationFn: async (decision: 'DISPENSED' | 'PARTIAL' | 'REJECTED') => {
      if (!selectedDispense) throw new Error('Select a prescription first');
      const res = await apiClient.post(`/pharmacy/dispenses/${selectedDispense.id}/process`, {
        decision,
        ...(decision === 'PARTIAL' ? { dispensedQuantity: Math.max(1, Number(partialQty) || 1) } : {}),
        ...(selectedStockId ? { drugStockId: selectedStockId } : {}),
        ...(dispenseNotes.trim() ? { notes: dispenseNotes.trim() } : {}),
      });
      return res.data as unknown;
    },
    onSuccess: (_data, decision) => {
      void qc.invalidateQueries({ queryKey: ['pharmacy'] });
      setSelectedDispense(null);
      setRecheckResult(null);
      setDispenseNotes('');
      toast({
        title:
          decision === 'DISPENSED'
            ? 'Prescription dispensed & stock decremented'
            : decision === 'PARTIAL'
              ? 'Partial dispense recorded'
              : 'Prescription rejected',
        variant: decision === 'REJECTED' ? 'info' : 'success',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Dispense failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const receiveStockMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/pharmacy/stock', {
        sku: sku.trim(),
        drugName: drugName.trim(),
        genericName: genericName.trim(),
        batchNumber: batchNumber.trim(),
        quantity: Math.max(0, Number(quantity) || 0),
        unit: unit.trim() || 'units',
        reorderLevel: Math.max(0, Number(reorderLevel) || 10),
        expiryDate: new Date(`${expiryDate}T00:00:00Z`).toISOString(),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pharmacy', 'stock'] });
      setSku('');
      setDrugName('');
      setGenericName('');
      setBatchNumber('');
      toast({ title: 'Stock batch received & recorded', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Stock update failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const dispenses = dispensesQuery.data ?? [];
  const stock = stockQuery.data ?? [];
  const lowStockItems = stock.filter((s) => s.quantity <= s.reorderLevel);
  const expiringItems = stock.filter((s) => isExpiringSoon(s.expiryDate) !== 'OK');

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">Pharmacy Portal</h1>
        <p className="text-[13px] text-muted">
          Prescription verification with allergy/interaction re-checking, batch stock dispensing, and low-stock / expiry alerts.
        </p>
      </div>

      {/* Low Stock & Expiry Alert Banner */}
      {lowStockItems.length > 0 || expiringItems.length > 0 ? (
        <Card className="border-warning/50 bg-warning-soft/40">
          <CardContent className="flex flex-wrap items-center gap-4 py-3 text-[13px] text-text">
            <AlertTriangle className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
            {lowStockItems.length > 0 ? (
              <span>
                <strong>{lowStockItems.length}</strong> batch(es) at or below reorder level.
              </span>
            ) : null}
            {expiringItems.length > 0 ? (
              <span className="text-danger">
                <strong>{expiringItems.length}</strong> batch(es) expired or expiring within 30 days.
              </span>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {selectedDispense ? <ClinicalAccessBanner patientId={selectedDispense.patientId} /> : null}

      <Tabs defaultValue="queue">
        <TabsList>
          <TabsTrigger value="queue">
            <Pill className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Prescription Queue ({dispenses.length})
          </TabsTrigger>
          <TabsTrigger value="stock">
            <Package className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Stock &amp; Batches ({stock.length})
          </TabsTrigger>
          <TabsTrigger value="receive">
            <Plus className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Receive Stock
          </TabsTrigger>
        </TabsList>

        {/* PRESCRIPTION QUEUE + DISPENSE WORKBENCH */}
        <TabsContent value="queue" className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            <div className="flex flex-wrap gap-1.5">
              {['PENDING', 'DISPENSED', 'PARTIAL', 'REJECTED', 'ALL'].map((st) => (
                <Button
                  key={st}
                  size="sm"
                  variant={statusFilter === st ? 'primary' : 'secondary'}
                  onClick={() => {
                    setStatusFilter(st);
                  }}
                >
                  {st}
                </Button>
              ))}
            </div>

            {dispensesQuery.isLoading ? (
              <Skeleton className="h-52 w-full" />
            ) : dispensesQuery.isError ? (
              <ErrorState
                title="Unable to load prescription queue"
                description={mapApiError(dispensesQuery.error).message}
                onRetry={() => {
                  void dispensesQuery.refetch();
                }}
              />
            ) : dispenses.length === 0 ? (
              <EmptyState
                title="No prescriptions in this view"
                description="E-signed prescriptions from doctors appear here automatically."
              />
            ) : (
              <div className="space-y-2.5">
                {dispenses.map((d) => {
                  const isSelected = selectedDispense?.id === d.id;
                  const warnCount = Array.isArray(d.warnings) ? d.warnings.length : 0;
                  return (
                    <Card
                      key={d.id}
                      className={isSelected ? 'border-primary ring-1 ring-primary/30' : undefined}
                    >
                      <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-[13px]">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-text">
                              {d.drugStock?.drugName ?? 'Medication'} ({d.drugStock?.sku ?? 'SKU'})
                            </span>
                            <Badge variant="default">Qty {d.quantity}</Badge>
                            {warnCount > 0 ? (
                              <Badge variant="danger">{warnCount} Safety Warning(s)</Badge>
                            ) : null}
                          </div>
                          <p className="text-[12px] text-muted">
                            Patient: <span className="font-mono">{d.patient?.healthId ?? d.patientId.slice(0, 8)}</span> ·{' '}
                            {formatLocalDate(d.createdAt)}
                          </p>
                          {d.overrideReason ? (
                            <p className="mt-1 text-[11px] text-warning">
                              Doctor override: {d.overrideReason}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              d.status === 'DISPENSED'
                                ? 'success'
                                : d.status === 'REJECTED'
                                  ? 'danger'
                                  : 'warning'
                            }
                          >
                            {d.status}
                          </Badge>
                          {d.status === 'PENDING' ? (
                            <Button
                              size="sm"
                              variant={isSelected ? 'primary' : 'secondary'}
                              onClick={() => {
                                setSelectedDispense(d);
                                setSelectedStockId(d.drugStockId);
                                setPartialQty(String(Math.max(1, Math.floor(d.quantity / 2))));
                                setRecheckResult(null);
                              }}
                            >
                              Verify &amp; Dispense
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

          {/* Dispense Verification Workbench */}
          <Card className="self-start">
            <CardHeader>
              <CardTitle className="text-[15px]">Dispense Verification</CardTitle>
              <CardDescription>
                {selectedDispense
                  ? `${selectedDispense.drugStock?.drugName ?? ''} · Qty ${String(selectedDispense.quantity)}`
                  : 'Select a pending prescription'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3.5">
              {!selectedDispense ? (
                <p className="text-[13px] text-muted">
                  Choose a pending prescription to re-check allergies/interactions, pick a batch, and dispense.
                </p>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    loading={rechecking}
                    onClick={() => {
                      void runRecheck(selectedDispense);
                    }}
                  >
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Re-Check Allergies &amp; Interactions</span>
                  </Button>

                  {recheckResult ? (
                    recheckResult.warnings.length === 0 ? (
                      <div className="rounded-control border border-success/40 bg-success-soft/40 p-2.5 text-[12px] text-success">
                        Allergy &amp; interaction verification passed.
                      </div>
                    ) : (
                      <div
                        role="alert"
                        className="rounded-control border border-danger/50 bg-danger-soft/50 p-2.5 text-[12px] text-danger space-y-1"
                      >
                        <p className="font-semibold">Warnings Found ({recheckResult.warnings.length})</p>
                        {recheckResult.warnings.map((w, i) => (
                          <p key={i}>• {w.message}</p>
                        ))}
                      </div>
                    )
                  ) : null}

                  <div>
                    <Label htmlFor="pharm-batch">Dispense From Batch</Label>
                    <select
                      id="pharm-batch"
                      value={selectedStockId}
                      onChange={(e) => {
                        setSelectedStockId(e.target.value);
                      }}
                      className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[12px] text-text"
                    >
                      {stock
                        .filter((s) => s.sku === selectedDispense.drugStock?.sku)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            Batch {s.batchNumber} (Qty: {s.quantity}, Exp:{' '}
                            {formatLocalDate(s.expiryDate)})
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <Label htmlFor="pharm-partial">Partial Qty (if partial)</Label>
                    <Input
                      id="pharm-partial"
                      inputMode="numeric"
                      value={partialQty}
                      onChange={(e) => {
                        setPartialQty(e.target.value);
                      }}
                    />
                  </div>

                  <div>
                    <Label htmlFor="pharm-notes">Pharmacist Notes / Rejection Reason</Label>
                    <Input
                      id="pharm-notes"
                      value={dispenseNotes}
                      onChange={(e) => {
                        setDispenseNotes(e.target.value);
                      }}
                      placeholder="Counselling notes or rejection reason..."
                    />
                  </div>

                  <div className="space-y-2 pt-1">
                    <Button
                      className="w-full"
                      loading={processMutation.isPending}
                      onClick={() => {
                        processMutation.mutate('DISPENSED');
                      }}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Dispense Full ({selectedDispense.quantity})</span>
                    </Button>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={processMutation.isPending}
                        onClick={() => {
                          processMutation.mutate('PARTIAL');
                        }}
                      >
                        Partial Dispense
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={!dispenseNotes.trim()}
                        loading={processMutation.isPending}
                        onClick={() => {
                          processMutation.mutate('REJECTED');
                        }}
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reject</span>
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* STOCK LIST */}
        <TabsContent value="stock">
          {stockQuery.isLoading ? (
            <Skeleton className="h-52 w-full" />
          ) : stock.length === 0 ? (
            <EmptyState
              title="No drug stock batches recorded"
              description="Use Receive Stock to add non-expired pharmacy inventory batches."
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {stock.map((s) => {
                const isLow = s.quantity <= s.reorderLevel;
                const exp = isExpiringSoon(s.expiryDate);
                return (
                  <Card
                    key={s.id}
                    className={
                      exp === 'EXPIRED'
                        ? 'border-danger/60'
                        : isLow || exp === 'SOON'
                          ? 'border-warning/60'
                          : undefined
                    }
                  >
                    <CardContent className="space-y-2 pt-4 text-[13px]">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-text">
                            {s.drugName} ({s.genericName})
                          </p>
                          <p className="font-mono text-[11px] text-muted">
                            SKU: {s.sku} · Batch: {s.batchNumber}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {isLow ? <Badge variant="warning">LOW STOCK</Badge> : null}
                          {exp === 'EXPIRED' ? (
                            <Badge variant="danger">EXPIRED</Badge>
                          ) : exp === 'SOON' ? (
                            <Badge variant="warning">EXPIRING SOON</Badge>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex justify-between text-[12px] text-muted">
                        <span>
                          On hand: <strong className="text-text">{s.quantity} {s.unit}</strong> (reorder ≤{' '}
                          {s.reorderLevel})
                        </span>
                        <span>Exp: {formatLocalDate(s.expiryDate)}</span>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* RECEIVE STOCK FORM */}
        <TabsContent value="receive">
          <Card className="max-w-xl">
            <CardHeader>
              <CardTitle className="text-[15px]">Receive Pharmacy Stock Batch</CardTitle>
              <CardDescription>Add or replenish drug batches with lot number and expiry date.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="st-sku">Drug Code / SKU</Label>
                  <Input
                    id="st-sku"
                    value={sku}
                    onChange={(e) => {
                      setSku(e.target.value);
                    }}
                    placeholder="e.g., NG-ACT-01"
                  />
                </div>
                <div>
                  <Label htmlFor="st-batch">Batch Number</Label>
                  <Input
                    id="st-batch"
                    value={batchNumber}
                    onChange={(e) => {
                      setBatchNumber(e.target.value);
                    }}
                    placeholder="BATCH-2026-A"
                  />
                </div>
                <div>
                  <Label htmlFor="st-drug">Brand Name</Label>
                  <Input
                    id="st-drug"
                    value={drugName}
                    onChange={(e) => {
                      setDrugName(e.target.value);
                    }}
                    placeholder="Coartem 20/120"
                  />
                </div>
                <div>
                  <Label htmlFor="st-gen">Generic Name</Label>
                  <Input
                    id="st-gen"
                    value={genericName}
                    onChange={(e) => {
                      setGenericName(e.target.value);
                    }}
                    placeholder="Artemether-Lumefantrine"
                  />
                </div>
                <div>
                  <Label htmlFor="st-qty">Quantity Received</Label>
                  <Input
                    id="st-qty"
                    inputMode="numeric"
                    value={quantity}
                    onChange={(e) => {
                      setQuantity(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="st-unit">Unit</Label>
                  <Input
                    id="st-unit"
                    value={unit}
                    onChange={(e) => {
                      setUnit(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="st-reorder">Reorder Level</Label>
                  <Input
                    id="st-reorder"
                    inputMode="numeric"
                    value={reorderLevel}
                    onChange={(e) => {
                      setReorderLevel(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="st-exp">Expiry Date</Label>
                  <Input
                    id="st-exp"
                    type="date"
                    value={expiryDate}
                    onChange={(e) => {
                      setExpiryDate(e.target.value);
                    }}
                  />
                </div>
              </div>
              <Button
                disabled={!sku.trim() || !drugName.trim() || !genericName.trim() || !batchNumber.trim()}
                loading={receiveStockMutation.isPending}
                onClick={() => {
                  receiveStockMutation.mutate();
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Receive Stock Batch</span>
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}


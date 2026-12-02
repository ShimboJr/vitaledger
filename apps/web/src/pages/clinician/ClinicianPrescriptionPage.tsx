import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Pill, Printer, Search, ShieldCheck } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import {
  useDrugSearch,
  usePatientSearch,
  type DrugCatalogItem,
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
  Input,
  Label,
  Textarea,
} from '@/components/ui';
import { useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function ClinicianPrescriptionPage() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const requestReauth = useMfaModalStore((s) => s.requestReauth);

  const [patientId, setPatientId] = React.useState(params.get('patientId') ?? '');
  const [patientQuery, setPatientQuery] = React.useState('');
  const patientSearch = usePatientSearch(patientQuery);

  const [drugQuery, setDrugQuery] = React.useState('');
  const drugSearch = useDrugSearch(drugQuery);
  const [selectedDrug, setSelectedDrug] = React.useState<DrugCatalogItem | null>(null);
  const [safety, setSafety] = React.useState<MedicationSafetyResult | null>(null);
  const [checkingSafety, setCheckingSafety] = React.useState(false);

  const [dose, setDose] = React.useState('');
  const [route, setRoute] = React.useState<
    'ORAL' | 'IV' | 'IM' | 'SC' | 'TOPICAL' | 'INHALED' | 'SUBLINGUAL' | 'RECTAL' | 'OTHER'
  >('ORAL');
  const [frequency, setFrequency] = React.useState('Twice daily (BD)');
  const [durationDays, setDurationDays] = React.useState(7);
  const [quantity, setQuantity] = React.useState(14);
  const [instructions, setInstructions] = React.useState('Take after meals with water.');
  const [overrideReason, setOverrideReason] = React.useState('');

  const [issuedRx, setIssuedRx] = React.useState<{
    recordId: string;
    drugName: string;
    dose: string;
    frequency: string;
    durationDays: number;
    quantity: number;
    instructions: string;
  } | null>(null);

  const runSafetyCheck = async (drug: DrugCatalogItem) => {
    setSelectedDrug(drug);
    setDose(drug.strength || '1 tablet');
    setSafety(null);
    if (!patientId) return;
    setCheckingSafety(true);
    try {
      const res = await apiClient.post<MedicationSafetyResult>('/pharmacy/safety-check', {
        patientId,
        drugCode: drug.code,
      });
      setSafety(res.data);
    } catch (err: unknown) {
      toast({
        title: 'Safety check warning',
        description: mapApiError(err).message,
        variant: 'warning',
      });
    } finally {
      setCheckingSafety(false);
    }
  };

  const prescribeMutation = useMutation({
    mutationFn: async () => {
      if (!patientId || !selectedDrug) throw new Error('Select a patient and medication');
      const ok = await requestReauth('Verify MFA to e-sign and anchor this prescription.');
      if (!ok) return null;
      const res = await apiClient.post<{ record: { id: string } }>('/pharmacy/prescriptions', {
        patientId,
        prescription: {
          resourceType: 'MedicationRequest',
          drugCode: selectedDrug.code,
          drugName: `${selectedDrug.brandName} (${selectedDrug.genericName})`,
          dose: dose.trim(),
          frequency: frequency.trim(),
          route,
          durationDays,
          quantity,
          instructions: instructions.trim() || undefined,
          status: 'ACTIVE',
          ...(overrideReason.trim().length >= 5 ? { overrideReason: overrideReason.trim() } : {}),
        },
      });
      return res.data;
    },
    onSuccess: (data) => {
      if (!data || !selectedDrug) return;
      void qc.invalidateQueries({ queryKey: ['records', 'patient', patientId] });
      void qc.invalidateQueries({ queryKey: ['pharmacy', 'dispenses'] });
      setIssuedRx({
        recordId: data.record.id,
        drugName: `${selectedDrug.brandName} (${selectedDrug.genericName})`,
        dose,
        frequency,
        durationDays,
        quantity,
        instructions,
      });
      toast({
        title: 'Prescription e-signed & sent to Pharmacy',
        description: 'Anchored on-chain and queued in the facility pharmacy dispense queue.',
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Prescription failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const hasWarnings = (safety?.warnings.length ?? 0) > 0;
  const overrideNeeded = hasWarnings && overrideReason.trim().length < 5;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">Prescription Writer</h1>
        <p className="text-[13px] text-muted">
          Search the Nigerian drug catalog with real-time allergy and drug-drug interaction screening.
        </p>
      </div>

      {!patientId ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-[15px]">Select Patient</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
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
                placeholder="Search consented patient by name or Health ID..."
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
        <>
          <ClinicalAccessBanner patientId={patientId} />

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Drug Search + Safety Check */}
            <Card className="print:hidden">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-[15px]">
                  <Pill className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>1. Medication Selection &amp; Safety Check</span>
                </CardTitle>
                <CardDescription>121 Nigerian formulary medications with ATC codes</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Input
                  value={drugQuery}
                  onChange={(e) => {
                    setDrugQuery(e.target.value);
                  }}
                  placeholder="Search drug brand or generic name (e.g., Artemether, Amoxicillin, Metformin)..."
                />
                <div className="max-h-56 space-y-1.5 overflow-y-auto">
                  {(drugSearch.data ?? []).slice(0, 12).map((d) => {
                    const active = selectedDrug?.code === d.code;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          void runSafetyCheck(d);
                        }}
                        className={`flex w-full items-center justify-between rounded-control border px-3 py-2 text-start text-[13px] ${
                          active
                            ? 'border-primary bg-primary-soft/50'
                            : 'border-border bg-surface hover:bg-surface-subtle'
                        }`}
                      >
                        <div>
                          <p className="font-semibold text-text">
                            {d.brandName} ({d.genericName})
                          </p>
                          <p className="text-[11px] text-muted">
                            {d.strength} · {d.dosageForm} · {d.atcClass}
                          </p>
                        </div>
                        <Badge variant="default">{d.code}</Badge>
                      </button>
                    );
                  })}
                </div>

                {checkingSafety ? (
                  <p className="text-[12px] text-muted">Running live allergy &amp; interaction checks...</p>
                ) : safety ? (
                  safety.warnings.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-control border border-success/40 bg-success-soft/40 p-2.5 text-[12px] text-success">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>No allergy conflicts or drug-drug interactions detected.</span>
                    </div>
                  ) : (
                    <div
                      role="alert"
                      className="space-y-2 rounded-control border border-danger/50 bg-danger-soft/60 p-3 text-[12px] text-danger"
                    >
                      <p className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Clinical Safety Warnings ({safety.warnings.length})</span>
                      </p>
                      <ul className="list-disc space-y-1 ps-4">
                        {safety.warnings.map((w, idx) => (
                          <li key={idx}>
                            <strong>[{w.type} / {w.severity}]</strong> {w.message}
                          </li>
                        ))}
                      </ul>
                      <div className="pt-1">
                        <Label htmlFor="rx-override" className="text-danger">
                          Mandatory Override Reason (min 5 chars, logged to audit)
                        </Label>
                        <Input
                          id="rx-override"
                          value={overrideReason}
                          onChange={(e) => {
                            setOverrideReason(e.target.value);
                          }}
                          placeholder="Clinical justification for overriding safety warning..."
                        />
                      </div>
                    </div>
                  )
                ) : null}
              </CardContent>
            </Card>

            {/* Dosing & E-Sign */}
            <Card className="print:hidden">
              <CardHeader>
                <CardTitle className="text-[15px]">2. Dosage &amp; E-Signature</CardTitle>
                <CardDescription>
                  {selectedDrug
                    ? `${selectedDrug.brandName} (${selectedDrug.genericName})`
                    : 'Choose a drug on the left to configure dosage'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="rx-dose">Dose</Label>
                    <Input
                      id="rx-dose"
                      value={dose}
                      onChange={(e) => {
                        setDose(e.target.value);
                      }}
                      placeholder="e.g., 500mg"
                    />
                  </div>
                  <div>
                    <Label htmlFor="rx-route">Route</Label>
                    <select
                      id="rx-route"
                      value={route}
                      onChange={(e) => {
                        setRoute(e.target.value as typeof route);
                      }}
                      className="vl-touch-target h-[38px] w-full rounded-control border border-border bg-surface px-2.5 text-[14px] text-text"
                    >
                      {['ORAL', 'IV', 'IM', 'SC', 'TOPICAL', 'INHALED', 'SUBLINGUAL', 'RECTAL', 'OTHER'].map(
                        (r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ),
                      )}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="rx-freq">Frequency</Label>
                    <Input
                      id="rx-freq"
                      value={frequency}
                      onChange={(e) => {
                        setFrequency(e.target.value);
                      }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="rx-dur">Duration (days)</Label>
                    <Input
                      id="rx-dur"
                      type="number"
                      min={1}
                      max={365}
                      value={durationDays}
                      onChange={(e) => {
                        setDurationDays(Math.max(1, Number(e.target.value) || 1));
                      }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="rx-qty">Dispense Quantity</Label>
                    <Input
                      id="rx-qty"
                      type="number"
                      min={1}
                      max={1000}
                      value={quantity}
                      onChange={(e) => {
                        setQuantity(Math.max(1, Number(e.target.value) || 1));
                      }}
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="rx-inst">Patient Instructions</Label>
                  <Textarea
                    id="rx-inst"
                    rows={2}
                    value={instructions}
                    onChange={(e) => {
                      setInstructions(e.target.value);
                    }}
                  />
                </div>
                <Button
                  className="w-full"
                  disabled={!selectedDrug || !dose.trim() || overrideNeeded}
                  loading={prescribeMutation.isPending}
                  onClick={() => {
                    prescribeMutation.mutate();
                  }}
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>E-Sign &amp; Send to Pharmacy</span>
                </Button>
              </CardContent>
            </Card>
          </div>

          {/* Printable Prescription Slip */}
          {issuedRx ? (
            <Card className="print-prescription border-primary/40">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Electronic Prescription Ready</CardTitle>
                    <CardDescription className="font-mono">
                      Record ID: {issuedRx.recordId}
                    </CardDescription>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="print:hidden"
                    onClick={() => {
                      window.print();
                    }}
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>Print Prescription PDF</span>
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-1.5 text-[13px]">
                <p>
                  <strong>Medication:</strong> {issuedRx.drugName}
                </p>
                <p>
                  <strong>Sig:</strong> {issuedRx.dose} · {issuedRx.frequency} for{' '}
                  {issuedRx.durationDays} days (Qty: {issuedRx.quantity})
                </p>
                <p>
                  <strong>Instructions:</strong> {issuedRx.instructions}
                </p>
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}


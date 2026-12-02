import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  CheckCircle2,
  Edit3,
  Lock,
  Plus,
  Save,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import {
  useIcd10Search,
  usePatientSearch,
  type Icd10Item,
} from '@/api/clinical.hooks';
import { useWallets } from '@/api/hooks';
import {
  usePatientRecords,
  type ClinicalRecordDetail,
} from '@/api/patient.hooks';
import {
  TxProgress,
  WalletChip,
  type TxProgressState,
} from '@/components/blockchain';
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
  Input,
  Label,
  Textarea,
} from '@/components/ui';
import { useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function ClinicianEncounterPage() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const requestReauth = useMfaModalStore((s) => s.requestReauth);

  const [patientId, setPatientId] = React.useState(params.get('patientId') ?? '');
  const [patientQuery, setPatientQuery] = React.useState('');
  const searchQuery = usePatientSearch(patientQuery);
  const recordsQuery = usePatientRecords(patientId || undefined);
  const walletsQuery = useWallets();

  const [encounterId, setEncounterId] = React.useState<string | null>(null);
  const [encounterStatus, setEncounterStatus] = React.useState<'NEW' | 'DRAFT' | 'SIGNED'>('NEW');
  const [encounterClass, setEncounterClass] = React.useState<
    'OUTPATIENT' | 'INPATIENT' | 'EMERGENCY' | 'TELEHEALTH'
  >('OUTPATIENT');
  const [chiefComplaint, setChiefComplaint] = React.useState('');
  const [subjective, setSubjective] = React.useState('');
  const [objective, setObjective] = React.useState('');
  const [assessment, setAssessment] = React.useState('');
  const [plan, setPlan] = React.useState('');

  // ICD-10 selector
  const [icdQuery, setIcdQuery] = React.useState('');
  const icd10Query = useIcd10Search(icdQuery);
  const [selectedCodes, setSelectedCodes] = React.useState<Icd10Item[]>([]);

  // Signing wallet selection (defaults to managed primary wallet)
  const activeWallets = React.useMemo(
    () => (walletsQuery.data ?? []).filter((w) => w.status === 'ACTIVE'),
    [walletsQuery.data],
  );
  const [signerWalletId, setSignerWalletId] = React.useState('');

  React.useEffect(() => {
    if (!signerWalletId && activeWallets.length > 0) {
      const primary =
        activeWallets.find((w) => w.isPrimary && w.type === 'SYSTEM_MANAGED') ??
        activeWallets.find((w) => w.isPrimary) ??
        activeWallets[0];
      if (primary) setSignerWalletId(primary.id);
    }
  }, [activeWallets, signerWalletId]);

  const [autosaveState, setAutosaveState] = React.useState<'IDLE' | 'SAVING' | 'SAVED'>('IDLE');
  const [txState, setTxState] = React.useState<TxProgressState>('IDLE');
  const [txHash, setTxHash] = React.useState<string | null>(null);
  const [txError, setTxError] = React.useState<string | null>(null);

  // Amend modal
  const [amendOpen, setAmendOpen] = React.useState(false);
  const [amendReason, setAmendReason] = React.useState('');

  const buildPayload = React.useCallback(
    () => ({
      resourceType: 'Encounter' as const,
      encounterClass,
      chiefComplaint: chiefComplaint.trim(),
      subjective: subjective.trim(),
      ...(objective.trim() ? { objective: objective.trim() } : {}),
      ...(assessment.trim() ? { assessment: assessment.trim() } : {}),
      ...(plan.trim() ? { plan: plan.trim() } : {}),
      ...(selectedCodes.length > 0
        ? { diagnosisCodes: selectedCodes.map((c) => c.code) }
        : {}),
    }),
    [encounterClass, chiefComplaint, subjective, objective, assessment, plan, selectedCodes],
  );

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      if (!patientId) throw new Error('Select a patient first');
      const payload = buildPayload();
      if (!encounterId) {
        const res = await apiClient.post<{ encounter: ClinicalRecordDetail }>('/encounters', {
          patientId,
          payload,
        });
        return res.data.encounter;
      }
      const res = await apiClient.patch<{ encounter: ClinicalRecordDetail }>(
        `/encounters/${encounterId}`,
        { payload },
      );
      return res.data.encounter;
    },
    onSuccess: (enc) => {
      setEncounterId(enc.id);
      setEncounterStatus('DRAFT');
      setAutosaveState('SAVED');
    },
  });

  // Debounced autosave once draft has minimum required fields (chiefComplaint + subjective)
  React.useEffect(() => {
    if (
      encounterStatus === 'SIGNED' ||
      !patientId ||
      chiefComplaint.trim().length < 2 ||
      subjective.trim().length < 2
    ) {
      return;
    }
    setAutosaveState('SAVING');
    const timer = window.setTimeout(() => {
      saveDraftMutation.mutate();
    }, 1800);
    return () => {
      window.clearTimeout(timer);
    };
  }, [patientId, encounterClass, chiefComplaint, subjective, objective, assessment, plan, selectedCodes]);

  const handlePullVitals = async () => {
    const latestVital = (recordsQuery.data?.items ?? []).find((r) => r.recordType === 'VitalSigns');
    if (!latestVital) {
      toast({ title: 'No recent vitals found for this patient', variant: 'info' });
      return;
    }
    try {
      const res = await apiClient.get<{ record: ClinicalRecordDetail }>(`/records/${latestVital.id}`);
      const p = res.data.record.payload;
      const parts: string[] = [];
      if (typeof p['systolicBpMmHg'] === 'number' && typeof p['diastolicBpMmHg'] === 'number') {
        parts.push(`BP: ${String(p['systolicBpMmHg'])}/${String(p['diastolicBpMmHg'])} mmHg`);
      }
      if (typeof p['heartRateBpm'] === 'number') parts.push(`HR: ${String(p['heartRateBpm'])} bpm`);
      if (typeof p['temperatureC'] === 'number') parts.push(`Temp: ${String(p['temperatureC'])} °C`);
      if (typeof p['spo2Percent'] === 'number') parts.push(`SpO2: ${String(p['spo2Percent'])}%`);
      if (typeof p['bmi'] === 'number') parts.push(`BMI: ${String(p['bmi'])}`);
      const summary = `Pulled Vitals: ${parts.join(', ')}`;
      setObjective((prev) => (prev ? `${prev}\n${summary}` : summary));
      toast({ title: 'Latest vitals pulled into Objective', variant: 'success' });
    } catch (err: unknown) {
      toast({ title: 'Could not pull vitals', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  const handleSignAndLock = async () => {
    if (!patientId || chiefComplaint.trim().length < 2 || subjective.trim().length < 2) {
      toast({ title: 'Complete Chief Complaint and Subjective notes first', variant: 'warning' });
      return;
    }
    const ok = await requestReauth(
      'Verify MFA to sign, lock, and anchor this SOAP encounter on the blockchain.',
    );
    if (!ok) return;

    setTxError(null);
    setTxHash(null);
    setTxState('PENDING');

    try {
      let targetId = encounterId;
      if (!targetId) {
        const created = await saveDraftMutation.mutateAsync();
        targetId = created.id;
      } else {
        await saveDraftMutation.mutateAsync();
      }

      // Attach any selected ICD-10 conditions before signing
      for (const code of selectedCodes) {
        await apiClient.post(`/encounters/${targetId}/conditions`, {
          patientId,
          condition: {
            resourceType: 'Condition',
            icd10Code: code.code,
            display: code.description,
            clinicalStatus: 'ACTIVE',
            verificationStatus: 'CONFIRMED',
            isSensitive: code.isSensitive,
          },
        });
      }

      setTxState('SUBMITTED');
      const res = await apiClient.post<{ encounter: ClinicalRecordDetail }>(
        `/encounters/${targetId}/sign`,
        { ...(signerWalletId ? { signerWalletId } : {}) },
      );

      setEncounterId(res.data.encounter.id);
      setEncounterStatus('SIGNED');
      setTxHash(res.data.encounter.txHash);
      setTxState('CONFIRMED');
      void qc.invalidateQueries({ queryKey: ['records', 'patient', patientId] });
      toast({
        title: 'Encounter signed, locked, and anchored',
        description: 'Further changes require a versioned amendment with reason.',
        variant: 'success',
      });
    } catch (err: unknown) {
      const msg = mapApiError(err).message;
      setTxError(msg);
      setTxState('FAILED');
      toast({ title: 'Signing failed', description: msg, variant: 'danger' });
    }
  };

  const amendMutation = useMutation({
    mutationFn: async () => {
      if (!encounterId) throw new Error('No signed encounter to amend');
      const res = await apiClient.post<{ encounter: ClinicalRecordDetail }>(
        `/encounters/${encounterId}/amend`,
        {
          amendReason: amendReason.trim(),
          payload: buildPayload(),
          ...(signerWalletId ? { signerWalletId } : {}),
        },
      );
      return res.data.encounter;
    },
    onSuccess: (amended) => {
      setEncounterId(amended.id);
      setTxHash(amended.txHash);
      setAmendOpen(false);
      setAmendReason('');
      void qc.invalidateQueries({ queryKey: ['records', 'patient', patientId] });
      toast({
        title: `Encounter amended (v${String(amended.version)})`,
        description: 'New hash-chained version anchored on-chain.',
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Amendment failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const selectedWallet = activeWallets.find((w) => w.id === signerWalletId) ?? activeWallets[0];
  const isLocked = encounterStatus === 'SIGNED';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">
            Clinical Encounter (SOAP)
          </h1>
          <p className="text-[13px] text-muted">
            Autosaved draft encounters lock immutably upon MFA signing and anchor to RecordRegistry.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {autosaveState === 'SAVING' ? (
            <Badge variant="warning">
              <Save className="h-3 w-3" aria-hidden="true" />
              <span>Autosaving draft...</span>
            </Badge>
          ) : autosaveState === 'SAVED' && !isLocked ? (
            <Badge variant="success">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              <span>Draft saved</span>
            </Badge>
          ) : null}
          {isLocked ? (
            <Badge variant="chain">
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>SIGNED &amp; LOCKED</span>
            </Badge>
          ) : null}
        </div>
      </div>

      {/* Patient Picker */}
      {!patientId ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-[15px]">Select Patient</CardTitle>
            <CardDescription>Search consented patients by name or Health ID</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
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
            {(searchQuery.data ?? []).map((p) => (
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
                  <strong>
                    {p.firstName ? `${p.firstName} ${p.lastName ?? ''}` : p.healthId}
                  </strong>{' '}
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

          {/* SOAP Form */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>SOAP Documentation</CardTitle>
                  <CardDescription>Patient ID: {patientId.slice(0, 8)}...</CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Encounter class"
                    disabled={isLocked}
                    value={encounterClass}
                    onChange={(e) => {
                      setEncounterClass(
                        e.target.value as 'OUTPATIENT' | 'INPATIENT' | 'EMERGENCY' | 'TELEHEALTH',
                      );
                    }}
                    className="h-9 rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                  >
                    <option value="OUTPATIENT">Outpatient</option>
                    <option value="INPATIENT">Inpatient</option>
                    <option value="EMERGENCY">Emergency</option>
                    <option value="TELEHEALTH">Telehealth</option>
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={isLocked}
                    onClick={() => {
                      void handlePullVitals();
                    }}
                  >
                    <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Pull Latest Vitals</span>
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="soap-cc">Chief Complaint</Label>
                <Input
                  id="soap-cc"
                  disabled={isLocked}
                  value={chiefComplaint}
                  onChange={(e) => {
                    setChiefComplaint(e.target.value);
                  }}
                  placeholder="e.g., Persistent fever and headache for 3 days"
                />
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <Label htmlFor="soap-s">Subjective (S)</Label>
                  <Textarea
                    id="soap-s"
                    rows={4}
                    disabled={isLocked}
                    value={subjective}
                    onChange={(e) => {
                      setSubjective(e.target.value);
                    }}
                    placeholder="History of present illness, symptom timeline, patient report..."
                  />
                </div>
                <div>
                  <Label htmlFor="soap-o">Objective (O)</Label>
                  <Textarea
                    id="soap-o"
                    rows={4}
                    disabled={isLocked}
                    value={objective}
                    onChange={(e) => {
                      setObjective(e.target.value);
                    }}
                    placeholder="Physical exam findings, pulled vital signs..."
                  />
                </div>
                <div>
                  <Label htmlFor="soap-a">Assessment (A)</Label>
                  <Textarea
                    id="soap-a"
                    rows={3}
                    disabled={isLocked}
                    value={assessment}
                    onChange={(e) => {
                      setAssessment(e.target.value);
                    }}
                    placeholder="Clinical impression and differential diagnoses..."
                  />
                </div>
                <div>
                  <Label htmlFor="soap-p">Plan (P)</Label>
                  <Textarea
                    id="soap-p"
                    rows={3}
                    disabled={isLocked}
                    value={plan}
                    onChange={(e) => {
                      setPlan(e.target.value);
                    }}
                    placeholder="Investigations, medications, patient counselling, follow-up..."
                  />
                </div>
              </div>

              {/* ICD-10 Combobox */}
              <div className="space-y-2 border-t border-border pt-3">
                <Label htmlFor="icd10-search">ICD-10 Diagnoses</Label>
                <Input
                  id="icd10-search"
                  disabled={isLocked}
                  value={icdQuery}
                  onChange={(e) => {
                    setIcdQuery(e.target.value);
                  }}
                  placeholder="Search 325 Nigerian clinical ICD-10 codes (e.g., Malaria, Hypertension, Diabetes)..."
                />
                {selectedCodes.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedCodes.map((c) => (
                      <Badge key={c.code} variant={c.isSensitive ? 'warning' : 'primary'}>
                        <span>
                          {c.code} — {c.description}
                          {c.isSensitive ? ' (SENSITIVE)' : ''}
                        </span>
                        {!isLocked ? (
                          <button
                            type="button"
                            aria-label={`Remove ${c.code}`}
                            onClick={() => {
                              setSelectedCodes((prev) => prev.filter((item) => item.code !== c.code));
                            }}
                            className="ms-1"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        ) : null}
                      </Badge>
                    ))}
                  </div>
                ) : null}
                {!isLocked && icdQuery.trim().length > 0 ? (
                  <div className="max-h-36 space-y-1 overflow-y-auto rounded-control border border-border bg-surface p-1.5">
                    {(icd10Query.data ?? []).slice(0, 8).map((item) => (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => {
                          if (!selectedCodes.some((c) => c.code === item.code)) {
                            setSelectedCodes((prev) => [...prev, item]);
                          }
                          setIcdQuery('');
                        }}
                        className="flex w-full items-center justify-between rounded px-2 py-1.5 text-start text-[12px] hover:bg-surface-subtle"
                      >
                        <span>
                          <strong className="font-mono">{item.code}</strong> — {item.description}
                        </span>
                        <span className="flex items-center gap-1">
                          {item.isSensitive ? <Badge variant="warning">SENSITIVE</Badge> : null}
                          <Plus className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Signing Wallet Display + Sign & Lock / Amend */}
              <div className="vl-sticky-mobile-actions flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface-subtle/50 p-3">
                <div className="space-y-1">
                  <p className="text-[12px] font-medium text-muted">Signing Wallet</p>
                  {selectedWallet ? (
                    <WalletChip
                      address={selectedWallet.address}
                      type={selectedWallet.type}
                      status={selectedWallet.status}
                      isPrimary={selectedWallet.isPrimary}
                      label={selectedWallet.label}
                    />
                  ) : (
                    <span className="text-[12px] text-muted">Managed Wallet (default)</span>
                  )}
                </div>

                {activeWallets.length > 1 && !isLocked ? (
                  <select
                    aria-label="Choose signing wallet"
                    value={signerWalletId}
                    onChange={(e) => {
                      setSignerWalletId(e.target.value);
                    }}
                    className="h-9 rounded-control border border-border bg-surface px-2.5 text-[12px] text-text"
                  >
                    {activeWallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.label ?? w.type} ({w.address.slice(0, 8)}...)
                      </option>
                    ))}
                  </select>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  {!isLocked ? (
                    <Button
                      loading={txState === 'PENDING' || txState === 'SUBMITTED'}
                      onClick={() => {
                        void handleSignAndLock();
                      }}
                    >
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      <span>Sign &amp; Lock (MFA)</span>
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setAmendOpen(true);
                      }}
                    >
                      <Edit3 className="h-4 w-4" aria-hidden="true" />
                      <span>Amend Signed Encounter</span>
                    </Button>
                  )}
                </div>
              </div>

              {txState !== 'IDLE' ? (
                <TxProgress
                  status={txState}
                  txHash={txHash}
                  error={txError}
                  label="Encounter On-Chain Anchor"
                />
              ) : null}
            </CardContent>
          </Card>
        </>
      )}

      {/* Amend Signed Encounter Dialog */}
      <Dialog open={amendOpen} onOpenChange={setAmendOpen}>
        <DialogContent
          title="Amend Signed Encounter"
          description="Signed records are never overwritten. Provide a mandatory amendment reason to append v+1."
        >
          <div className="space-y-3">
            <div>
              <Label htmlFor="amend-reason">Amendment Reason (min 5 chars)</Label>
              <Input
                id="amend-reason"
                value={amendReason}
                onChange={(e) => {
                  setAmendReason(e.target.value);
                }}
                placeholder="e.g., Clarified malaria RDT result and follow-up interval"
              />
            </div>
            <div>
              <Label htmlFor="amend-plan">Updated Plan</Label>
              <Textarea
                id="amend-plan"
                rows={3}
                value={plan}
                onChange={(e) => {
                  setPlan(e.target.value);
                }}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setAmendOpen(false);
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
                Append Amended Version
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}


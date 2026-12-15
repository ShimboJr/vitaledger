import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  Printer,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  useAuditLogs,
  useBreakGlassQueue,
  useComplianceSummary,
  useTamperAlerts,
  useWalletAnomalies,
} from '@/api/admin.hooks';
import { apiClient, mapApiError } from '@/api/client';
import { useMerkleProofMutation } from '@/api/patient.hooks';
import { AddressDisplay, HashDisplay, TxLink } from '@/components/blockchain';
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
  StatTile,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

export function AuditorPortalPage() {
  const qc = useQueryClient();
  const summaryQuery = useComplianceSummary();
  const breakGlassQuery = useBreakGlassQueue();
  const anomaliesQuery = useWalletAnomalies();
  const tamperQuery = useTamperAlerts();

  // Active console tab (controlled so "Verify Proof" jumps straight to the Merkle Verifier)
  const [activeTab, setActiveTab] = React.useState('explorer');

  // Audit Explorer filters
  const [actionFilter, setActionFilter] = React.useState('');
  const [outcomeFilter, setOutcomeFilter] = React.useState('');
  const [searchFilter, setSearchFilter] = React.useState('');
  const [dateFrom, setDateFrom] = React.useState('');
  const logsQuery = useAuditLogs({
    action: actionFilter || undefined,
    outcome: outcomeFilter || undefined,
  });

  // Merkle Proof Verifier
  const [proofSeq, setProofSeq] = React.useState('');
  const proofMutation = useMerkleProofMutation();

  // Break-glass notes
  const [bgNotes, setBgNotes] = React.useState<Record<string, string>>({});

  // Anomaly scan results
  const [scanResult, setScanResult] = React.useState<{
    findings: Array<{ rule: string; severity: string; summary: string; actorId?: string }>;
  } | null>(null);

  const anchorBatchMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ batch: { id: string; merkleRoot: string } | null }>(
        '/audit/batches',
      );
      return res.data.batch;
    },
    onSuccess: (batch) => {
      void qc.invalidateQueries({ queryKey: ['audit'] });
      toast({
        title: batch ? 'Merkle audit batch anchored on-chain' : 'No unbatched audit logs',
        variant: batch ? 'success' : 'info',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Batch anchor failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const reviewBreakGlassMutation = useMutation({
    mutationFn: async (vars: { id: string; reviewStatus: 'APPROVED' | 'FLAGGED' }) => {
      await apiClient.post(`/break-glass/${vars.id}/review`, {
        reviewStatus: vars.reviewStatus,
        reviewNotes: bgNotes[vars.id]?.trim() || undefined,
      });
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['audit'] });
      toast({
        title:
          vars.reviewStatus === 'APPROVED'
            ? 'Break-glass approved as justified'
            : 'Break-glass flagged as misuse',
        variant: vars.reviewStatus === 'APPROVED' ? 'success' : 'warning',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Review failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const scanAnomaliesMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.get<{
        findings: Array<{ rule: string; severity: string; summary: string; actorId?: string }>;
      }>('/audit/anomalies/scan');
      return res.data;
    },
    onSuccess: (data) => {
      setScanResult(data);
      toast({
        title: `Anomaly scan complete (${String(data.findings.length)} finding(s))`,
        variant: data.findings.length > 0 ? 'warning' : 'success',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Scan failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const ackAnomalyMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiClient.post(`/audit/anomalies/${id}/acknowledge`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['audit'] });
      toast({ title: 'Anomaly acknowledged', variant: 'success' });
    },
  });

  const runIntegrityScanMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{
        scanned: number;
        verified: number;
        tampered: number;
        pending: number;
      }>('/admin/integrity-scan', undefined, { timeout: 60_000 });
      return res.data;
    },
    onSuccess: (summary) => {
      void qc.invalidateQueries({ queryKey: ['audit'] });
      toast({
        title: `Integrity scan complete: ${String(summary.verified)}/${String(summary.scanned)} verified`,
        description:
          summary.tampered > 0
            ? `${String(summary.tampered)} TAMPER ALERT(S) CREATED!`
            : 'Zero tampering detected.',
        variant: summary.tampered > 0 ? 'danger' : 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Integrity scan failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const formatActorLabel = (actor?: {
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    role?: string | null;
  } | null) => {
    if (!actor) return 'System';
    const fullName = [actor.firstName, actor.lastName].filter(Boolean).join(' ').trim();
    const display = fullName || actor.email || 'Unknown user';
    return actor.role ? `${display} (${actor.role})` : display;
  };

  const filteredLogs = React.useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return (logsQuery.data ?? []).filter((l) => {
      if (dateFrom && l.createdAt.slice(0, 10) < dateFrom) return false;
      if (!q) return true;
      const actor = formatActorLabel(l.actor).toLowerCase();
      return (
        actor.includes(q) ||
        l.action.toLowerCase().includes(q) ||
        (l.patientId ?? '').toLowerCase().includes(q) ||
        (l.signerAddress ?? '').toLowerCase().includes(q) ||
        (l.actorIdentityId ?? '').toLowerCase().includes(q)
      );
    });
  }, [logsQuery.data, searchFilter, dateFrom]);

  const handleExportLogsCsv = () => {
    const headers = ['Seq', 'Timestamp', 'Actor', 'Role', 'PatientPseudonym', 'Action', 'Outcome', 'SignerWallet', 'MerkleBatch'];
    const rows = filteredLogs.map((l) => [
      String(l.seq),
      l.createdAt,
      l.actor
        ? [l.actor.firstName, l.actor.lastName].filter(Boolean).join(' ').trim() || l.actor.email
        : 'System',
      l.actor?.role ?? 'SYSTEM',
      l.patientId ? l.patientId.slice(0, 8) : '',
      l.action,
      l.outcome,
      l.signerAddress ?? '',
      l.merkleBatchId ?? 'PENDING',
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vitaledger-audit-export-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast({ title: 'Audit logs exported as CSV', variant: 'success' });
  };

  if (summaryQuery.isLoading) {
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

  if (summaryQuery.isError) {
    return (
      <ErrorState
        title="Unable to load Compliance & Audit Console"
        description={mapApiError(summaryQuery.error).message}
        onRetry={() => {
          void summaryQuery.refetch();
        }}
      />
    );
  }

  const summary = summaryQuery.data;
  const breakGlassList = breakGlassQuery.data ?? [];
  const anomalies = anomaliesQuery.data ?? [];
  const tamperAlerts = tamperQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight text-text">
              Auditor &amp; Compliance Console
            </h1>
            <Badge variant="chain">
              <Shield className="h-3 w-3" aria-hidden="true" />
              <span>Zero Clinical Content Access</span>
            </Badge>
          </div>
          <p className="text-[13px] text-muted">
            Cryptographic audit trails, Merkle proof verification, Break-Glass governance, anomaly detection, and tamper alerts.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button
            size="sm"
            variant="secondary"
            loading={runIntegrityScanMutation.isPending}
            onClick={() => {
              runIntegrityScanMutation.mutate();
            }}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Run Integrity Scan</span>
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              window.print();
            }}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Generate Compliance Report (PDF)</span>
          </Button>
        </div>
      </div>

      {/* Compliance KPI Dashboard */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Consent Coverage"
          value={`${String(summary?.consentCoveragePct ?? 0)}%`}
          helper={`${String(summary?.consentedPatients ?? 0)} / ${String(summary?.totalPatients ?? 0)} patients`}
          icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Records Anchored"
          value={`${String(summary?.anchoredPct ?? 100)}%`}
          helper={`${String(summary?.anchoredRecords ?? 0)} / ${String(summary?.totalRecords ?? 0)} anchored`}
          icon={<Activity className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Unresolved Alerts"
          value={summary?.unresolvedAlertsTotal ?? 0}
          helper={`${String(summary?.openTamperAlerts ?? 0)} tamper · ${String(summary?.pendingBreakGlass ?? 0)} break-glass`}
          icon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Wallet Links (7d)"
          value={summary?.walletLinksThisWeek ?? 0}
          helper={`${String(summary?.auditBatchCount ?? 0)} Merkle batches anchored`}
          icon={<Wallet className="h-4 w-4" aria-hidden="true" />}
        />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="explorer">Audit Explorer</TabsTrigger>
          <TabsTrigger value="merkle">Merkle Proof Verifier</TabsTrigger>
          <TabsTrigger value="break-glass">
            Break-Glass Queue ({breakGlassList.filter((b) => b.reviewStatus === 'PENDING_REVIEW').length})
          </TabsTrigger>
          <TabsTrigger value="anomalies">
            Anomaly Alerts ({anomalies.filter((a) => !a.acknowledgedAt).length})
          </TabsTrigger>
          <TabsTrigger value="tamper">
            Integrity &amp; Tamper ({tamperAlerts.length})
          </TabsTrigger>
        </TabsList>

        {/* 1. AUDIT EXPLORER */}
        <TabsContent value="explorer" className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5 print:hidden">
            <div className="relative lg:col-span-2">
              <Search
                className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
                aria-hidden="true"
              />
              <Input
                value={searchFilter}
                onChange={(e) => {
                  setSearchFilter(e.target.value);
                }}
                placeholder="Filter by actor, patient pseudonym, signing wallet..."
                className="ps-8"
              />
            </div>
            <Input
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
              }}
              placeholder="Action (e.g. RECORD_READ)"
            />
            <select
              aria-label="Filter outcome"
              value={outcomeFilter}
              onChange={(e) => {
                setOutcomeFilter(e.target.value);
              }}
              className="h-9 rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
            >
              <option value="">All Outcomes</option>
              <option value="SUCCESS">SUCCESS</option>
              <option value="ALLOWED">ALLOWED</option>
              <option value="DENIED">DENIED</option>
            </select>
            <Input
              type="date"
              aria-label="From date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
              }}
            />
          </div>

          <div className="flex flex-wrap justify-between gap-2 print:hidden">
            <span className="text-[12px] text-muted">{filteredLogs.length} matching audit entries</span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={handleExportLogsCsv}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export CSV</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  window.print();
                }}
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export PDF</span>
              </Button>
            </div>
          </div>

          {logsQuery.isLoading ? (
            <Skeleton className="h-52 w-full" />
          ) : filteredLogs.length === 0 ? (
            <EmptyState title="No audit logs match filters" />
          ) : (
            <Card>
              <CardContent className="divide-y divide-border pt-2 text-[13px]">
                {filteredLogs.slice(0, 60).map((l) => (
                  <div key={l.seq} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] text-muted">#{l.seq}</span>
                        <span className="font-semibold text-text">{l.action}</span>
                        <Badge variant={l.outcome === 'DENIED' ? 'danger' : 'success'}>
                          {l.outcome}
                        </Badge>
                      </div>
                      <p className="text-[12px] text-muted">
                        Actor: {formatActorLabel(l.actor)}
                        {l.patientId ? ` · Patient Pseudonym: ${l.patientId.slice(0, 8)}...` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      {l.signerAddress ? <AddressDisplay address={l.signerAddress} /> : null}
                      {l.merkleBatchId ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setProofSeq(String(l.seq));
                            setActiveTab('merkle');
                            proofMutation.mutate(l.seq);
                          }}
                        >
                          Verify Proof
                        </Button>
                      ) : (
                        <Badge variant="default">Unbatched</Badge>
                      )}
                      <span className="text-muted">{formatLocalDate(l.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* 2. MERKLE PROOF VERIFIER */}
        <TabsContent value="merkle" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-[15px]">Merkle Inclusion Proof Verifier</CardTitle>
                  <CardDescription>
                    Verify any batched AccessLog sequence number cryptographically against its on-chain AccessAudit Merkle root.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={anchorBatchMutation.isPending}
                  onClick={() => {
                    anchorBatchMutation.mutate();
                  }}
                >
                  Anchor New Audit Batch
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-end gap-2 max-w-md">
                <div className="flex-1">
                  <Label htmlFor="merkle-seq">Audit Log Sequence (#seq)</Label>
                  <Input
                    id="merkle-seq"
                    inputMode="numeric"
                    value={proofSeq}
                    onChange={(e) => {
                      setProofSeq(e.target.value);
                    }}
                    placeholder="e.g., 42"
                  />
                </div>
                <Button
                  disabled={!proofSeq.trim() || Number(proofSeq) <= 0}
                  loading={proofMutation.isPending}
                  onClick={() => {
                    proofMutation.mutate(Number(proofSeq));
                  }}
                >
                  Verify Against On-Chain Root
                </Button>
              </div>

              {proofMutation.isPending ? <Skeleton className="h-28 w-full" /> : null}

              {proofMutation.isError ? (
                <p role="alert" className="text-[13px] text-danger">
                  {mapApiError(proofMutation.error).message}
                </p>
              ) : null}

              {proofMutation.data ? (
                <div className="rounded-card border border-border bg-surface-subtle/50 p-4 space-y-2.5 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-text">
                      Log Entry #{proofMutation.data.seq}
                    </span>
                    <Badge variant={proofMutation.data.verified ? 'success' : 'danger'}>
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {proofMutation.data.verified ? 'Merkle Proof Verified' : 'Proof Mismatch'}
                      </span>
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <HashDisplay hash={proofMutation.data.merkleRoot} label="Merkle Root" />
                    <TxLink txHash={proofMutation.data.txHash} />
                  </div>
                  <div>
                    <p className="text-[12px] font-medium text-muted">
                      Proof Path ({proofMutation.data.proof.length} sibling hashes):
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {proofMutation.data.proof.map((h, i) => (
                        <HashDisplay key={i} hash={h} head={6} tail={4} />
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 3. BREAK-GLASS REVIEW QUEUE */}
        <TabsContent value="break-glass" className="space-y-3">
          {breakGlassList.length === 0 ? (
            <EmptyState title="No Break-Glass events recorded" />
          ) : (
            breakGlassList.map((bg) => (
              <Card
                key={bg.id}
                className={bg.reviewStatus === 'PENDING_REVIEW' ? 'border-danger/50' : undefined}
              >
                <CardContent className="space-y-3 pt-4 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="danger">
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        <span>{bg.reasonCategory}</span>
                      </Badge>
                      <Badge
                        variant={
                          bg.reviewStatus === 'APPROVED'
                            ? 'success'
                            : bg.reviewStatus === 'FLAGGED'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {bg.reviewStatus}
                      </Badge>
                    </div>
                    <span className="text-[12px] text-muted">{formatLocalDate(bg.createdAt)}</span>
                  </div>
                  <p className="rounded-control bg-surface-subtle p-2.5 text-text">
                    <strong>Justification:</strong> {bg.justification}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <HashDisplay hash={bg.actorIdentityId} label="Actor ID" head={6} tail={4} />
                    <HashDisplay hash={bg.patientIdentityId} label="Patient ID" head={6} tail={4} />
                    {bg.signerAddress ? <AddressDisplay address={bg.signerAddress} /> : null}
                    <TxLink txHash={bg.txHash} />
                  </div>
                  {bg.reviewStatus === 'PENDING_REVIEW' ? (
                    <div className="space-y-2 border-t border-border pt-2.5">
                      <Input
                        value={bgNotes[bg.id] ?? ''}
                        onChange={(e) => {
                          setBgNotes((prev) => ({ ...prev, [bg.id]: e.target.value }));
                        }}
                        placeholder="Auditor review notes..."
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          loading={reviewBreakGlassMutation.isPending}
                          onClick={() => {
                            reviewBreakGlassMutation.mutate({ id: bg.id, reviewStatus: 'APPROVED' });
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Approve as Justified</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={reviewBreakGlassMutation.isPending}
                          onClick={() => {
                            reviewBreakGlassMutation.mutate({ id: bg.id, reviewStatus: 'FLAGGED' });
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Flag as Misuse</span>
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        {/* 4. ANOMALY ALERTS */}
        <TabsContent value="anomalies" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] text-muted">
              Detects mass access, off-hours reads, repeated denials, and suspicious wallet churn or consent-after-new-wallet activity.
            </p>
            <Button
              size="sm"
              loading={scanAnomaliesMutation.isPending}
              onClick={() => {
                scanAnomaliesMutation.mutate();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run Behavioral Anomaly Scan</span>
            </Button>
          </div>

          {scanResult && scanResult.findings.length > 0 ? (
            <Card className="border-warning/50 bg-warning-soft/30">
              <CardHeader className="pb-2">
                <CardTitle className="text-[15px]">Live Scan Findings ({scanResult.findings.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-[13px]">
                {scanResult.findings.map((f, idx) => (
                  <div key={idx} className="rounded-control border border-border bg-surface p-2.5">
                    <div className="flex items-center gap-2">
                      <Badge variant={f.severity === 'HIGH' ? 'danger' : 'warning'}>{f.rule}</Badge>
                      <span className="font-medium text-text">{f.summary}</span>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {anomalies.length === 0 ? (
            <EmptyState title="No suspicious wallet anomalies flagged" />
          ) : (
            <div className="space-y-2.5">
              {anomalies.map((a) => (
                <Card key={a.id} className={!a.acknowledgedAt ? 'border-warning/60' : undefined}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-[13px]">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={!a.acknowledgedAt ? 'danger' : 'default'}>{a.type}</Badge>
                        <HashDisplay hash={a.identityId} label="Identity" head={6} tail={4} />
                      </div>
                      <p className="text-[12px] text-muted">
                        Flagged {formatLocalDate(a.createdAt)} ·{' '}
                        {a.details ? JSON.stringify(a.details) : ''}
                      </p>
                    </div>
                    {a.acknowledgedAt ? (
                      <Badge variant="success">Acknowledged</Badge>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={ackAnomalyMutation.isPending}
                        onClick={() => {
                          ackAnomalyMutation.mutate(a.id);
                        }}
                      >
                        Acknowledge
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* 5. INTEGRITY & TAMPER ALERTS */}
        <TabsContent value="tamper" className="space-y-3">
          <div className="flex justify-end">
            <Button
              size="sm"
              loading={runIntegrityScanMutation.isPending}
              onClick={() => {
                runIntegrityScanMutation.mutate();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run Integrity Scan Now</span>
            </Button>
          </div>
          {tamperAlerts.length === 0 ? (
            <EmptyState
              title="Zero tamper alerts detected"
              description="All scanned clinical record ciphertexts match their immutable on-chain hashes."
            />
          ) : (
            tamperAlerts.map((t) => (
              <Card key={t.id} className="border-danger/60 bg-danger-soft/20">
                <CardContent className="space-y-2 pt-4 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="danger">{t.severity}</Badge>
                      <Badge variant="default">{t.status}</Badge>
                      <span className="font-mono text-[12px] text-text">
                        Record: {t.recordId ?? '—'}
                      </span>
                    </div>
                    <span className="text-[12px] text-muted">{formatLocalDate(t.createdAt)}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <HashDisplay hash={t.expectedHash} label="Expected" head={6} tail={4} />
                    <HashDisplay hash={t.actualHash} label="Actual" head={6} tail={4} />
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}


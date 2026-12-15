import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cpu,
  Flag,
  Lock,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Save,
  Shield,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Tooltip as RechartsTooltip, XAxis, YAxis } from 'recharts';
import {
  useAdminChainJobs,
  useAdminContracts,
  useAdminFacilities,
  useAdminSettings,
  useAdminStaff,
  useAnalyticsReport,
  useSystemInfo,
  type ContractStateItem,
} from '@/api/admin.hooks';
import { apiClient, mapApiError } from '@/api/client';
import { AddressDisplay, HashDisplay, TxLink } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ChartCard,
  ConfirmDialog,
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

function formatEthBalance(raw: string | null | undefined): string {
  if (!raw) return '—';
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return `${raw} ETH`;
  return `${parsed.toFixed(4)} ETH`;
}

export function SuperAdminPortalPage() {
  const qc = useQueryClient();
  const facilitiesQuery = useAdminFacilities();
  const staffQuery = useAdminStaff();
  const contractsQuery = useAdminContracts();
  const [jobFilter, setJobFilter] = React.useState('ALL');
  const jobsQuery = useAdminChainJobs(jobFilter);
  const sysInfoQuery = useSystemInfo();
  const analyticsQuery = useAnalyticsReport();
  const settingsQuery = useAdminSettings();

  // New facility onboarding form
  const [facName, setFacName] = React.useState('');
  const [facCode, setFacCode] = React.useState('');
  const [facType, setFacType] = React.useState('TERTIARY');
  const [facState, setFacState] = React.useState('Lagos');
  const [facAddress, setFacAddress] = React.useState('');
  const [facPhone, setFacPhone] = React.useState('');
  const [facEmail, setFacEmail] = React.useState('');

  // Contract pause/unpause type-to-confirm target
  const [contractAction, setContractAction] = React.useState<{
    contract: ContractStateItem;
    pause: boolean;
  } | null>(null);

  // Platform settings
  const [auditIntervalMin, setAuditIntervalMin] = React.useState('60');
  const [supportEmail, setSupportEmail] = React.useState('compliance@vitaledger.org');

  React.useEffect(() => {
    const val = settingsQuery.data?.value;
    if (!val) return;
    if (typeof val['auditBatchIntervalMinutes'] === 'number') {
      setAuditIntervalMin(String(val['auditBatchIntervalMinutes']));
    }
    if (typeof val['supportEmail'] === 'string') {
      setSupportEmail(val['supportEmail']);
    }
  }, [settingsQuery.data]);

  const createFacilityMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/admin/facilities', {
        name: facName.trim(),
        code: facCode.trim().toUpperCase(),
        type: facType,
        state: facState.trim(),
        address: facAddress.trim(),
        phone: facPhone.trim(),
        email: facEmail.trim(),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'facilities'] });
      setFacName('');
      setFacCode('');
      setFacAddress('');
      setFacPhone('');
      setFacEmail('');
      toast({ title: 'Facility created (PENDING approval)', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Create failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const approveFacilityMutation = useMutation({
    mutationFn: async (facilityId: string) => {
      await apiClient.post(`/admin/facilities/${facilityId}/approve`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'facilities'] });
      toast({ title: 'Facility approved & registered on-chain', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Approval failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const verifyPracMutation = useMutation({
    mutationFn: async (practitionerId: string) => {
      await apiClient.post(`/admin/practitioners/${practitionerId}/verify`, {});
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'staff'] });
      toast({
        title: 'Regulator check passed & practitioner verified on-chain',
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Verification failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const toggleSuspendPracMutation = useMutation({
    mutationFn: async (vars: { practitionerId: string; suspend: boolean }) => {
      await apiClient.post(
        `/admin/practitioners/${vars.practitionerId}/${vars.suspend ? 'suspend' : 'reactivate'}`,
      );
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['admin', 'staff'] });
      toast({
        title: vars.suspend
          ? 'Practitioner suspended on-chain'
          : 'Practitioner reactivated on-chain',
        variant: vars.suspend ? 'warning' : 'success',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Action failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const pauseContractMutation = useMutation({
    mutationFn: async (vars: { name: string; pause: boolean }) => {
      await apiClient.post(`/admin/contracts/${vars.name}/${vars.pause ? 'pause' : 'unpause'}`);
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['admin', 'contracts'] });
      setContractAction(null);
      toast({
        title: `${vars.name} ${vars.pause ? 'paused' : 'unpaused'} on-chain`,
        variant: vars.pause ? 'warning' : 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Contract update failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const retryJobMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await apiClient.post(`/admin/chain-jobs/${jobId}/retry`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'chain-jobs'] });
      toast({ title: 'Failed chain job queued for retry', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Retry failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const saveSettingsMutation = useMutation({
    mutationFn: async () => {
      await apiClient.put('/admin/settings', {
        value: {
          auditBatchIntervalMinutes: Math.max(5, Number(auditIntervalMin) || 60),
          supportEmail: supportEmail.trim(),
        },
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
      toast({ title: 'Platform settings saved', variant: 'success' });
    },
  });

  if (facilitiesQuery.isLoading || contractsQuery.isLoading || sysInfoQuery.isLoading) {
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

  if (facilitiesQuery.isError) {
    return (
      <ErrorState
        title="Unable to load Super Admin platform console"
        description={mapApiError(facilitiesQuery.error).message}
        onRetry={() => {
          void facilitiesQuery.refetch();
        }}
      />
    );
  }

  const facilities = facilitiesQuery.data ?? [];
  const practitioners = (staffQuery.data ?? []).filter((s) => Boolean(s.practitioner));
  const contracts = contractsQuery.data ?? [];
  const jobs = jobsQuery.data ?? [];
  const sysInfo = sysInfoQuery.data;
  const extFlag = sysInfo?.featureFlags.FEATURE_EXTERNAL_WALLETS;
  const recoveryHours = Math.round((sysInfo?.identityRegistry.recoveryDelaySeconds ?? 172800) / 3600);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight text-text">
              Super Admin — Platform Control
            </h1>
            <Badge variant="chain">
              <Shield className="h-3 w-3" aria-hidden="true" />
              <span>Zero Clinical Content Access</span>
            </Badge>
          </div>
          <p className="text-[13px] text-muted">
            Facility onboarding, practitioner regulator verification, 6-contract emergency controls, relayer health, and feature flags.
          </p>
        </div>
      </div>

      {/* Relayer Low Balance Warning */}
      {sysInfo?.chain.lowBalanceWarning ? (
        <Card className="border-danger/60 bg-danger-soft/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px] text-danger">
            <span className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Relayer wallet balance is low ({formatEthBalance(sysInfo.chain.relayerBalanceEth)}). Top up immediately to keep gasless anchoring operational!
              </span>
            </span>
            {sysInfo.relayerAddress ? <AddressDisplay address={sysInfo.relayerAddress} /> : null}
          </CardContent>
        </Card>
      ) : null}

      {/* Top KPI Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Relayer Balance"
          value={formatEthBalance(sysInfo?.chain.relayerBalanceEth)}
          helper={sysInfo?.chain.connected ? `Chain ${String(sysInfo.chain.chainId)} · #${String(sysInfo.chain.blockNumber ?? 0)}` : 'Chain offline'}
          icon={<Wallet className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Facilities"
          value={facilities.length}
          helper={`${String(facilities.filter((f) => f.status === 'PENDING').length)} awaiting approval`}
          icon={<Building2 className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Smart Contracts"
          value={`${String(contracts.filter((c) => c.paused === false).length)} / ${String(contracts.length)}`}
          helper="Active (unpaused) on-chain"
          icon={<Cpu className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Chain Jobs"
          value={jobs.length}
          helper={`${String(jobs.filter((j) => j.status === 'FAILED').length)} failed`}
          icon={<Activity className="h-4 w-4" aria-hidden="true" />}
        />
      </div>

      <Tabs defaultValue="contracts">
        <TabsList className="flex w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="contracts">Contracts &amp; IdentityRegistry</TabsTrigger>
          <TabsTrigger value="facilities">Facilities ({facilities.length})</TabsTrigger>
          <TabsTrigger value="practitioners">Practitioners ({practitioners.length})</TabsTrigger>
          <TabsTrigger value="jobs">Job Queue ({jobs.length})</TabsTrigger>
          <TabsTrigger value="analytics">Platform Analytics</TabsTrigger>
          <TabsTrigger value="flags">Feature Flags &amp; Settings</TabsTrigger>
        </TabsList>

        {/* 1. CONTRACTS & IDENTITY REGISTRY SETTINGS */}
        <TabsContent value="contracts" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">IdentityRegistry &amp; Relayer Configuration</CardTitle>
              <CardDescription>Live on-chain multi-wallet governance parameters</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3 text-[13px]">
              <div className="rounded-control border border-border bg-surface-subtle/50 p-3">
                <p className="text-[12px] text-muted">Max Wallets Per Identity</p>
                <p className="mt-1 text-[20px] font-bold text-text">
                  {sysInfo?.identityRegistry.maxWalletsPerIdentity ?? 5}
                </p>
              </div>
              <div className="rounded-control border border-border bg-surface-subtle/50 p-3">
                <p className="text-[12px] text-muted">Recovery Cooling-Off Delay</p>
                <p className="mt-1 text-[20px] font-bold text-text">{recoveryHours} hours</p>
              </div>
              <div className="rounded-control border border-border bg-surface-subtle/50 p-3">
                <p className="text-[12px] text-muted">Relayer Address</p>
                <div className="mt-1">
                  {sysInfo?.relayerAddress ? (
                    <AddressDisplay address={sysInfo.relayerAddress} />
                  ) : (
                    <span className="text-muted">Not configured</span>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {contracts.map((c) => (
              <Card key={c.name} className={c.paused ? 'border-danger/60' : undefined}>
                <CardContent className="space-y-3 pt-4 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-text">{c.name}</span>
                    <Badge variant={c.paused ? 'danger' : c.paused === false ? 'success' : 'default'}>
                      {c.paused ? 'PAUSED' : c.paused === false ? 'ACTIVE' : 'UNKNOWN'}
                    </Badge>
                  </div>
                  <div className="space-y-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted">Address</span>
                      {c.address ? <AddressDisplay address={c.address} /> : <span>—</span>}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted">Admin / Owner</span>
                      {c.owner ? <AddressDisplay address={c.owner} /> : <span>—</span>}
                    </div>
                  </div>
                  <div className="pt-1">
                    {c.paused ? (
                      <Button
                        size="sm"
                        variant="primary"
                        className="w-full"
                        onClick={() => {
                          setContractAction({ contract: c, pause: false });
                        }}
                      >
                        <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Unpause Contract</span>
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="danger"
                        className="w-full"
                        onClick={() => {
                          setContractAction({ contract: c, pause: true });
                        }}
                      >
                        <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Pause Contract</span>
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* 2. FACILITIES ONBOARDING & APPROVAL */}
        <TabsContent value="facilities" className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Onboard New Facility</CardTitle>
              <CardDescription>Creates a PENDING facility ready for on-chain identity approval</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="sa-fn">Facility Name</Label>
                  <Input
                    id="sa-fn"
                    value={facName}
                    onChange={(e) => {
                      setFacName(e.target.value);
                    }}
                    placeholder="Abuja National Hospital"
                  />
                </div>
                <div>
                  <Label htmlFor="sa-fc">Code</Label>
                  <Input
                    id="sa-fc"
                    value={facCode}
                    onChange={(e) => {
                      setFacCode(e.target.value);
                    }}
                    placeholder="NHA-ABJ"
                  />
                </div>
                <div>
                  <Label htmlFor="sa-ft">Type</Label>
                  <select
                    id="sa-ft"
                    value={facType}
                    onChange={(e) => {
                      setFacType(e.target.value);
                    }}
                    className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                  >
                    <option value="TERTIARY">Tertiary Hospital</option>
                    <option value="GENERAL">General Hospital</option>
                    <option value="CLINIC">Primary Clinic</option>
                    <option value="LAB">Diagnostic Lab</option>
                    <option value="PHARMACY">Pharmacy</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="sa-fs">State</Label>
                  <Input
                    id="sa-fs"
                    value={facState}
                    onChange={(e) => {
                      setFacState(e.target.value);
                    }}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="sa-fa">Address</Label>
                  <Input
                    id="sa-fa"
                    value={facAddress}
                    onChange={(e) => {
                      setFacAddress(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="sa-fp">Phone</Label>
                  <Input
                    id="sa-fp"
                    value={facPhone}
                    onChange={(e) => {
                      setFacPhone(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="sa-fe">Email</Label>
                  <Input
                    id="sa-fe"
                    type="email"
                    value={facEmail}
                    onChange={(e) => {
                      setFacEmail(e.target.value);
                    }}
                  />
                </div>
              </div>
              <Button
                disabled={!facName.trim() || !facCode.trim() || !facAddress.trim() || !facEmail.trim()}
                loading={createFacilityMutation.isPending}
                onClick={() => {
                  createFacilityMutation.mutate();
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create Facility</span>
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-3">
            {facilities.map((f) => (
              <Card key={f.id}>
                <CardContent className="space-y-2 pt-4 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-text">
                        {f.name} ({f.code})
                      </p>
                      <p className="text-[12px] text-muted">
                        {f.type} · {f.state} · {f.email}
                      </p>
                    </div>
                    <Badge variant={f.status === 'ACTIVE' ? 'success' : 'warning'}>
                      {f.status}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <HashDisplay hash={f.identityId} label="Identity" head={6} tail={4} />
                    {f.status === 'PENDING' ? (
                      <Button
                        size="sm"
                        loading={approveFacilityMutation.isPending}
                        onClick={() => {
                          approveFacilityMutation.mutate(f.id);
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Approve On-Chain</span>
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* 3. PRACTITIONER LICENCE VERIFICATION */}
        <TabsContent value="practitioners" className="space-y-3">
          {practitioners.length === 0 ? (
            <EmptyState title="No practitioners registered" />
          ) : (
            practitioners.map((s) => {
              const prac = s.practitioner;
              if (!prac) return null;
              return (
                <Card key={prac.id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-[13px]">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-text">
                          {s.firstName} {s.lastName}
                        </span>
                        <Badge variant="primary">{s.role}</Badge>
                        <Badge
                          variant={
                            prac.verifiedStatus === 'ACTIVE'
                              ? 'success'
                              : prac.verifiedStatus === 'SUSPENDED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {prac.verifiedStatus}
                        </Badge>
                      </div>
                      <p className="text-[12px] text-muted">
                        Regulator: <strong>{prac.regulator}</strong> · Licence:{' '}
                        <span className="font-mono">{prac.licenceNumber}</span> · {prac.specialty}
                      </p>
                      <HashDisplay hash={prac.identityId} label="Provider ID" head={6} tail={4} />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {prac.verifiedStatus === 'PENDING' ? (
                        <Button
                          size="sm"
                          loading={verifyPracMutation.isPending}
                          onClick={() => {
                            verifyPracMutation.mutate(prac.id);
                          }}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Verify Licence &amp; Register On-Chain</span>
                        </Button>
                      ) : null}
                      {prac.verifiedStatus === 'ACTIVE' ? (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={toggleSuspendPracMutation.isPending}
                          onClick={() => {
                            toggleSuspendPracMutation.mutate({
                              practitionerId: prac.id,
                              suspend: true,
                            });
                          }}
                        >
                          Suspend On-Chain
                        </Button>
                      ) : null}
                      {prac.verifiedStatus === 'SUSPENDED' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={toggleSuspendPracMutation.isPending}
                          onClick={() => {
                            toggleSuspendPracMutation.mutate({
                              practitionerId: prac.id,
                              suspend: false,
                            });
                          }}
                        >
                          Reactivate On-Chain
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>

        {/* 4. CHAIN JOB QUEUE MONITOR */}
        <TabsContent value="jobs" className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {['ALL', 'PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED'].map((st) => (
              <Button
                key={st}
                size="sm"
                variant={jobFilter === st ? 'primary' : 'secondary'}
                onClick={() => {
                  setJobFilter(st);
                }}
              >
                {st}
              </Button>
            ))}
          </div>

          {jobs.length === 0 ? (
            <EmptyState title="No chain jobs in this filter" />
          ) : (
            jobs.map((j) => (
              <Card
                key={j.id}
                className={
                  j.status === 'FAILED' ? 'overflow-hidden border-danger/50' : 'overflow-hidden'
                }
              >
                <CardContent className="flex flex-wrap items-start justify-between gap-3 pt-4 text-[13px]">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-text">{j.type}</span>
                      <Badge
                        variant={
                          j.status === 'CONFIRMED'
                            ? 'success'
                            : j.status === 'FAILED'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {j.status}
                      </Badge>
                      <span className="text-[12px] text-muted">Attempts: {j.attempts}</span>
                    </div>
                    {j.error ? (
                      <p className="break-all rounded-control bg-danger-soft/40 p-2 font-mono text-[11px] leading-relaxed text-danger">
                        {j.error}
                      </p>
                    ) : null}
                    <p className="text-[11px] text-muted">{formatLocalDate(j.createdAt)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <TxLink txHash={j.txHash} />
                    {j.status === 'FAILED' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={retryJobMutation.isPending}
                        onClick={() => {
                          retryJobMutation.mutate(j.id);
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Retry Job</span>
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        {/* 5. PLATFORM ANALYTICS (k >= 5) */}
        <TabsContent value="analytics" className="grid gap-4 lg:grid-cols-2">
          <ChartCard
            title="Platform-Wide Daily Visits (k ≥ 5)"
            description={`Suppressed buckets: ${String(analyticsQuery.data?.suppressedGroups ?? 0)}`}
            height={220}
          >
            <BarChart data={analyticsQuery.data?.visitsPerDay ?? []}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <RechartsTooltip />
              <Bar dataKey="count" fill="var(--vl-primary)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartCard>
          <ChartCard
            title="Top Platform ICD-10 Diagnoses (k ≥ 5)"
            description="Anonymised population epidemiology"
            height={220}
          >
            <BarChart data={analyticsQuery.data?.topDiagnoses ?? []}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="diagnosisCode" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <RechartsTooltip />
              <Bar dataKey="count" fill="var(--vl-chain)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartCard>
        </TabsContent>

        {/* 6. FEATURE FLAGS & SYSTEM SETTINGS */}
        <TabsContent value="flags" className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <Flag className="h-4 w-4 text-chain" aria-hidden="true" />
                <span>Platform Feature Flags</span>
              </CardTitle>
              <CardDescription>Environment-managed flags are read-only at runtime</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-[13px]">
              <div className="rounded-card border border-border bg-surface-subtle/50 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-text">FEATURE_EXTERNAL_WALLETS</span>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={extFlag?.enabled ? 'success' : 'default'}>
                      {extFlag?.enabled ? 'ENABLED (true)' : 'DISABLED (false)'}
                    </Badge>
                    <Badge variant="warning">
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      <span>Read-Only (ENV)</span>
                    </Badge>
                  </div>
                </div>
                <p className="text-[12px] text-muted">
                  {extFlag?.description ??
                    'Controls MetaMask / EIP-1193 external wallet UI visibility while keeping schema, contracts, API, and signer abstraction ready.'}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Platform System Settings</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label htmlFor="sys-batch">Audit Merkle Batch Interval (minutes)</Label>
                <Input
                  id="sys-batch"
                  inputMode="numeric"
                  value={auditIntervalMin}
                  onChange={(e) => {
                    setAuditIntervalMin(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="sys-email">Compliance Contact Email</Label>
                <Input
                  id="sys-email"
                  type="email"
                  value={supportEmail}
                  onChange={(e) => {
                    setSupportEmail(e.target.value);
                  }}
                />
              </div>
              <Button
                loading={saveSettingsMutation.isPending}
                onClick={() => {
                  saveSettingsMutation.mutate();
                }}
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Save System Settings</span>
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Type-to-Confirm Pause/Unpause Contract Dialog */}
      <ConfirmDialog
        open={Boolean(contractAction)}
        onOpenChange={(open) => {
          if (!open) setContractAction(null);
        }}
        title={
          contractAction
            ? `${contractAction.pause ? 'Pause' : 'Unpause'} ${contractAction.contract.name}?`
            : ''
        }
        description={
          contractAction
            ? contractAction.pause
              ? `Pausing ${contractAction.contract.name} immediately halts state-changing transactions on this contract until unpaused.`
              : `Unpausing ${contractAction.contract.name} resumes normal on-chain operations.`
            : ''
        }
        confirmLabel={contractAction?.pause ? 'Pause On-Chain' : 'Unpause On-Chain'}
        confirmPhrase={
          contractAction
            ? `${contractAction.pause ? 'PAUSE' : 'UNPAUSE'} ${contractAction.contract.name}`
            : undefined
        }
        destructive={Boolean(contractAction?.pause)}
        loading={pauseContractMutation.isPending}
        onConfirm={async () => {
          if (contractAction) {
            await pauseContractMutation.mutateAsync({
              name: contractAction.contract.name,
              pause: contractAction.pause,
            });
          }
        }}
      />
    </div>
  );
}


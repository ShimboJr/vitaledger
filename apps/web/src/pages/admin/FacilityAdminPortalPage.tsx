import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Mail,
  Plus,
  Printer,
  Save,
  Settings,
  Shield,
  Trash2,
  UserPlus,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Tooltip as RechartsTooltip, XAxis, YAxis } from 'recharts';
import {
  useAdminErasureRequests,
  useAdminFacilities,
  useAdminSettings,
  useAdminStaff,
  useAdminWalletRecoveries,
  useAnalyticsReport,
  useFacilityAuditLogs,
} from '@/api/admin.hooks';
import { apiClient, mapApiError } from '@/api/client';
import { useReadyStatus } from '@/api/hooks';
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
  Dialog,
  DialogContent,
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
  Textarea,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function FacilityAdminPortalPage() {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const readyQuery = useReadyStatus();
  const facilitiesQuery = useAdminFacilities();
  const staffQuery = useAdminStaff();
  const analyticsQuery = useAnalyticsReport(user?.facilityId ?? undefined);
  const auditQuery = useFacilityAuditLogs();
  const erasureQuery = useAdminErasureRequests();
  const recoveriesQuery = useAdminWalletRecoveries();
  const settingsQuery = useAdminSettings();

  const myFacility = React.useMemo(() => {
    const list = facilitiesQuery.data ?? [];
    if (user?.facilityId) {
      return list.find((f) => f.id === user.facilityId) ?? list[0] ?? null;
    }
    return list[0] ?? null;
  }, [facilitiesQuery.data, user?.facilityId]);

  // Invite Staff Dialog state
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [invEmail, setInvEmail] = React.useState('');
  const [invFirst, setInvFirst] = React.useState('');
  const [invLast, setInvLast] = React.useState('');
  const [invRole, setInvRole] = React.useState('DOCTOR');
  const [invDeptId, setInvDeptId] = React.useState('');
  const [invRegulator, setInvRegulator] = React.useState('MDCN');
  const [invLicence, setInvLicence] = React.useState('');
  const [invSpecialty, setInvSpecialty] = React.useState('General Medicine');

  // Departments & Profile state
  const [deptName, setDeptName] = React.useState('');
  const [deptCode, setDeptCode] = React.useState('');
  const [facName, setFacName] = React.useState('');
  const [facAddress, setFacAddress] = React.useState('');
  const [facPhone, setFacPhone] = React.useState('');
  const [facEmail, setFacEmail] = React.useState('');

  // Erasure review note
  const [erasureNotes, setErasureNotes] = React.useState<Record<string, string>>({});

  // Facility Settings
  const [openingHours, setOpeningHours] = React.useState('08:00 - 17:00 Mon-Fri');
  const [slotDuration, setSlotDuration] = React.useState('30');
  const [notifTemplate, setNotifTemplate] = React.useState(
    'Reminder: You have an upcoming visit at {{facilityName}}. Reply to confirm.',
  );

  React.useEffect(() => {
    if (myFacility) {
      setFacName(myFacility.name);
      setFacAddress(myFacility.address);
      setFacPhone(myFacility.phone);
      setFacEmail(myFacility.email);
    }
  }, [myFacility]);

  React.useEffect(() => {
    const val = settingsQuery.data?.value;
    if (!val) return;
    if (typeof val['openingHours'] === 'string') setOpeningHours(val['openingHours']);
    if (typeof val['slotDurationMinutes'] === 'number') {
      setSlotDuration(String(val['slotDurationMinutes']));
    }
    if (typeof val['reminderTemplate'] === 'string') setNotifTemplate(val['reminderTemplate']);
  }, [settingsQuery.data]);

  const inviteMutation = useMutation({
    mutationFn: async () => {
      if (!myFacility) throw new Error('Facility not loaded');
      await apiClient.post('/auth/staff/invite', {
        email: invEmail.trim(),
        firstName: invFirst.trim(),
        lastName: invLast.trim(),
        role: invRole,
        facilityId: myFacility.id,
        ...(invDeptId ? { departmentId: invDeptId } : {}),
        ...(invRole !== 'FRONT_DESK' && invRole !== 'FACILITY_ADMIN'
          ? {
              regulator: invRegulator,
              licenceNumber: invLicence.trim() || undefined,
              specialty: invSpecialty.trim() || undefined,
            }
          : {}),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'staff'] });
      setInviteOpen(false);
      setInvEmail('');
      setInvFirst('');
      setInvLast('');
      setInvLicence('');
      toast({ title: 'Staff invitation sent', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Invite failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const disableStaffMutation = useMutation({
    mutationFn: async (userId: string) => {
      await apiClient.post(`/admin/staff/${userId}/disable`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'staff'] });
      toast({ title: 'Staff account disabled & sessions revoked', variant: 'info' });
    },
  });

  const resendInviteMutation = useMutation({
    mutationFn: async (userId: string) => {
      await apiClient.post(`/admin/staff/${userId}/resend-invite`);
    },
    onSuccess: () => {
      toast({ title: 'Invitation link resent', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Resend failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const createDeptMutation = useMutation({
    mutationFn: async () => {
      if (!myFacility) return;
      await apiClient.post(`/admin/facilities/${myFacility.id}/departments`, {
        name: deptName.trim(),
        code: deptCode.trim().toUpperCase(),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'facilities'] });
      setDeptName('');
      setDeptCode('');
      toast({ title: 'Department added', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const updateFacilityMutation = useMutation({
    mutationFn: async () => {
      if (!myFacility) return;
      await apiClient.patch(`/admin/facilities/${myFacility.id}`, {
        name: facName.trim(),
        address: facAddress.trim(),
        phone: facPhone.trim(),
        email: facEmail.trim(),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'facilities'] });
      toast({ title: 'Facility profile updated', variant: 'success' });
    },
  });

  const reviewErasureMutation = useMutation({
    mutationFn: async (vars: { id: string; decision: 'APPROVE' | 'REJECT' }) => {
      await apiClient.post(`/erasure-requests/${vars.id}/review`, {
        decision: vars.decision,
        legalRetentionNote:
          erasureNotes[vars.id]?.trim() ||
          (vars.decision === 'APPROVE'
            ? 'Approved in accordance with NDPR policy.'
            : 'Retained under statutory medical record retention requirements.'),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'erasure-requests'] });
      toast({ title: 'Erasure request decision recorded', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Review failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const walletRecoveryDecision = useMutation({
    mutationFn: async (vars: { id: string; action: 'approve' | 'reject' }) => {
      await apiClient.post(`/admin/wallet-recoveries/${vars.id}/${vars.action}`, {});
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['admin', 'wallet-recoveries'] });
      toast({
        title:
          vars.action === 'approve'
            ? 'Recovery approved — 48-hour on-chain timelock active'
            : 'Recovery request rejected',
        variant: vars.action === 'approve' ? 'success' : 'info',
      });
    },
    onError: (err: unknown) => {
      toast({ title: 'Action failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const saveSettingsMutation = useMutation({
    mutationFn: async () => {
      await apiClient.put('/admin/settings', {
        value: {
          openingHours,
          slotDurationMinutes: Math.max(10, Number(slotDuration) || 30),
          reminderTemplate: notifTemplate,
        },
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
      toast({ title: 'Facility settings saved', variant: 'success' });
    },
  });

  const handleExportAnalyticsCsv = () => {
    const report = analyticsQuery.data;
    if (!report) return;
    const rows = [
      ['Date', 'Visits'],
      ...report.visitsPerDay.map((v) => [v.date, String(v.count)]),
      ['', ''],
      ['DiagnosisCode', 'Count'],
      ...report.topDiagnoses.map((d) => [d.diagnosisCode, String(d.count)]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vitaledger-facility-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast({ title: 'Operational analytics exported as CSV', variant: 'success' });
  };

  if (facilitiesQuery.isLoading || staffQuery.isLoading) {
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
        title="Unable to load Facility Administration"
        description={mapApiError(facilitiesQuery.error).message}
        onRetry={() => {
          void facilitiesQuery.refetch();
        }}
      />
    );
  }

  const staff = staffQuery.data ?? [];
  const analytics = analyticsQuery.data;
  const erasures = erasureQuery.data ?? [];
  const recoveries = recoveriesQuery.data ?? [];
  const pendingRecoveries = recoveries.filter((r) => r.status === 'PENDING');
  const pendingErasures = erasures.filter((e) => e.status === 'PENDING');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight text-text">
              Facility Administration
            </h1>
            <Badge variant="chain">
              <Shield className="h-3 w-3" aria-hidden="true" />
              <span>Zero Clinical Content Access</span>
            </Badge>
          </div>
          <p className="text-[13px] text-muted">
            {myFacility ? `${myFacility.name} (${myFacility.code})` : 'Facility operations'} ·
            Separation of duties enforces metadata-only &amp; k-anonymous operational views.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setInviteOpen(true);
          }}
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          <span>Invite Staff</span>
        </Button>
      </div>

      {/* KPI Dashboard */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatTile
          label="Active Staff"
          value={staff.filter((s) => s.status === 'ACTIVE').length}
          helper={`${String(staff.length)} total accounts`}
          icon={<Users className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Anonymised Events"
          value={analytics?.totalEvents ?? 0}
          helper={`k ≥ ${String(analytics?.kThreshold ?? 5)} threshold`}
          icon={<BarChart3 className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Lab Turnaround"
          value={
            analytics?.labTurnaround?.avgMinutes !== null &&
            analytics?.labTurnaround?.avgMinutes !== undefined
              ? `${String(analytics.labTurnaround.avgMinutes)} min`
              : analytics?.labTurnaround?.suppressed
                ? 'Suppressed (k<5)'
                : '—'
          }
          helper={`${String(analytics?.labTurnaround?.sampleCount ?? 0)} samples`}
          icon={<Clock className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Stock Alerts"
          value={
            (analytics?.stockSummary?.lowStockBatches ?? 0) +
            (analytics?.stockSummary?.expiringWithin30Days ?? 0)
          }
          helper={`${String(analytics?.stockSummary?.lowStockBatches ?? 0)} low · ${String(analytics?.stockSummary?.expiringWithin30Days ?? 0)} expiring`}
          icon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Chain Sync"
          value={readyQuery.data?.chain.connected ? 'Synced' : 'Degraded'}
          helper={`Block #${String(readyQuery.data?.chain.blockNumber ?? '—')}`}
          icon={<Activity className="h-4 w-4" aria-hidden="true" />}
        />
      </div>

      <Tabs defaultValue="staff">
        <TabsList className="flex w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="staff">Staff ({staff.length})</TabsTrigger>
          <TabsTrigger value="departments">Departments &amp; Profile</TabsTrigger>
          <TabsTrigger value="reports">Operational Reports</TabsTrigger>
          <TabsTrigger value="audit">Staff Audit Log</TabsTrigger>
          <TabsTrigger value="erasure">
            Erasure Queue{' '}
            <Badge variant={pendingErasures.length > 0 ? 'warning' : 'default'} className="ms-1 text-[10px]">
              {pendingErasures.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="recoveries">
            Wallet Recovery{' '}
            <Badge variant={pendingRecoveries.length > 0 ? 'warning' : 'default'} className="ms-1 text-[10px]">
              {pendingRecoveries.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>

        {/* STAFF MANAGEMENT */}
        <TabsContent value="staff" className="space-y-3">
          {staff.length === 0 ? (
            <EmptyState title="No staff invited yet" />
          ) : (
            staff.map((s) => (
              <Card key={s.id}>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-[13px]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-text">
                        {s.firstName} {s.lastName}
                      </span>
                      <Badge variant="primary">{s.role}</Badge>
                      <Badge variant={s.status === 'ACTIVE' ? 'success' : 'warning'}>
                        {s.status}
                      </Badge>
                      {s.mfaEnabled ? <Badge variant="success">MFA On</Badge> : null}
                    </div>
                    <p className="text-[12px] text-muted">
                      {s.email}
                      {s.practitioner
                        ? ` · ${s.practitioner.regulator} ${s.practitioner.licenceNumber} (${s.practitioner.verifiedStatus})`
                        : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {s.status === 'PENDING' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={resendInviteMutation.isPending}
                        onClick={() => {
                          resendInviteMutation.mutate(s.id);
                        }}
                      >
                        <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Resend Invite</span>
                      </Button>
                    ) : null}
                    {s.status !== 'DEACTIVATED' ? (
                      <Button
                        size="sm"
                        variant="danger"
                        loading={disableStaffMutation.isPending}
                        onClick={() => {
                          disableStaffMutation.mutate(s.id);
                        }}
                      >
                        Disable
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        {/* DEPARTMENTS & FACILITY PROFILE */}
        <TabsContent value="departments" className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Departments</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <Input
                  value={deptName}
                  onChange={(e) => {
                    setDeptName(e.target.value);
                  }}
                  placeholder="Department name"
                  className="sm:col-span-2"
                />
                <Input
                  value={deptCode}
                  onChange={(e) => {
                    setDeptCode(e.target.value);
                  }}
                  placeholder="Code (OPD)"
                />
              </div>
              <Button
                size="sm"
                disabled={!deptName.trim() || !deptCode.trim()}
                loading={createDeptMutation.isPending}
                onClick={() => {
                  createDeptMutation.mutate();
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Department</span>
              </Button>

              <ul className="divide-y divide-border text-[13px]">
                {(myFacility?.departments ?? []).map((d) => (
                  <li key={d.id} className="flex items-center justify-between py-2">
                    <span className="font-medium text-text">{d.name}</span>
                    <Badge variant="default">{d.code}</Badge>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Facility Profile</CardTitle>
              {myFacility ? (
                <CardDescription>
                  On-chain Identity: <HashDisplay hash={myFacility.identityId} head={6} tail={4} />
                </CardDescription>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label htmlFor="fac-name">Facility Name</Label>
                <Input
                  id="fac-name"
                  value={facName}
                  onChange={(e) => {
                    setFacName(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="fac-addr">Address</Label>
                <Input
                  id="fac-addr"
                  value={facAddress}
                  onChange={(e) => {
                    setFacAddress(e.target.value);
                  }}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="fac-phone">Phone</Label>
                  <Input
                    id="fac-phone"
                    value={facPhone}
                    onChange={(e) => {
                      setFacPhone(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="fac-email">Email</Label>
                  <Input
                    id="fac-email"
                    value={facEmail}
                    onChange={(e) => {
                      setFacEmail(e.target.value);
                    }}
                  />
                </div>
              </div>
              <Button
                loading={updateFacilityMutation.isPending}
                onClick={() => {
                  updateFacilityMutation.mutate();
                }}
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Save Profile</span>
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* OPERATIONAL REPORTS */}
        <TabsContent value="reports" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] text-muted">
              Anonymised operational analytics · Small groups suppressed (`k ≥ 5`,{' '}
              <strong>{analytics?.suppressedGroups ?? 0}</strong> buckets suppressed).
            </p>
            <div className="flex gap-2 print:hidden">
              <Button size="sm" variant="secondary" onClick={handleExportAnalyticsCsv}>
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export CSV</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  window.print();
                }}
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Print / Save PDF</span>
              </Button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard title="Daily Encounters (k ≥ 5)" description="Anonymised visit volume" height={220}>
              <BarChart data={analytics?.visitsPerDay ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <RechartsTooltip />
                <Bar dataKey="count" fill="var(--vl-primary)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartCard>

            <ChartCard title="Top ICD-10 Groups (k ≥ 5)" description="Zero patient identifiers" height={220}>
              <BarChart data={analytics?.topDiagnoses ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
                <XAxis dataKey="diagnosisCode" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <RechartsTooltip />
                <Bar dataKey="count" fill="var(--vl-chain)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartCard>
          </div>
        </TabsContent>

        {/* FACILITY STAFF AUDIT LOG */}
        <TabsContent value="audit">
          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Facility Staff Activity Audit</CardTitle>
              <CardDescription>Metadata-only staff actions — no clinical content or patient PHI.</CardDescription>
            </CardHeader>
            <CardContent>
              {auditQuery.isLoading ? (
                <Skeleton className="h-40 w-full" />
              ) : (auditQuery.data ?? []).length === 0 ? (
                <EmptyState title="No facility audit events yet" />
              ) : (
                <ul className="divide-y divide-border text-[13px]">
                  {(auditQuery.data ?? []).slice(0, 40).map((l) => (
                    <li key={l.seq} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div>
                        <span className="font-semibold text-text">
                          {l.actor ? `${l.actor.firstName} ${l.actor.lastName}` : 'System'}
                        </span>{' '}
                        <Badge variant="default" className="text-[10px]">
                          {l.actor?.role ?? 'SYSTEM'}
                        </Badge>{' '}
                        <span className="font-mono text-[12px] text-primary">{l.action}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
                        {l.signerAddress ? <AddressDisplay address={l.signerAddress} /> : null}
                        <Badge variant={l.outcome === 'SUCCESS' || l.outcome === 'ALLOWED' ? 'success' : 'danger'}>
                          {l.outcome}
                        </Badge>
                        <span>{formatLocalDate(l.createdAt)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ERASURE / RESTRICTION REVIEW QUEUE */}
        <TabsContent value="erasure" className="space-y-3">
          {erasures.length === 0 ? (
            <EmptyState
              title="No erasure or restriction requests"
              description="Patient NDPR requests appear here for metadata-only compliance review."
            />
          ) : (
            erasures.map((req) => (
              <Card key={req.id}>
                <CardContent className="space-y-3 pt-4 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={req.type === 'CRYPTO_SHRED' ? 'danger' : 'warning'}>
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>{req.type}</span>
                      </Badge>
                      <span className="font-mono font-semibold text-text">
                        {req.patient?.healthId ?? req.patientId.slice(0, 8)}
                      </span>
                      <Badge variant="default">{req.status}</Badge>
                    </div>
                    <span className="text-[12px] text-muted">{formatLocalDate(req.createdAt)}</span>
                  </div>
                  <p className="text-text">{req.reason}</p>
                  {req.status === 'PENDING' ? (
                    <div className="space-y-2 border-t border-border pt-2.5">
                      <Input
                        value={erasureNotes[req.id] ?? ''}
                        onChange={(e) => {
                          setErasureNotes((prev) => ({ ...prev, [req.id]: e.target.value }));
                        }}
                        placeholder="Legal retention note (e.g., NDPR retention compliance)..."
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          loading={reviewErasureMutation.isPending}
                          onClick={() => {
                            reviewErasureMutation.mutate({ id: req.id, decision: 'APPROVE' });
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Approve</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={reviewErasureMutation.isPending}
                          onClick={() => {
                            reviewErasureMutation.mutate({ id: req.id, decision: 'REJECT' });
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Reject</span>
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        {/* WALLET RECOVERY APPROVAL QUEUE */}
        <TabsContent value="recoveries" className="space-y-3">
          {recoveries.length === 0 ? (
            <EmptyState
              title="No wallet recovery requests"
              description="Lost-wallet recovery requests from facility staff and patients appear here with mandatory 48-hour cooling-off tracking."
            />
          ) : (
            recoveries.map((rec) => {
              const hoursLeft = Math.max(
                0,
                Math.ceil((new Date(rec.executeAfter).getTime() - Date.now()) / 3_600_000),
              );
              return (
                <Card key={rec.id}>
                  <CardContent className="space-y-2.5 pt-4 text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Wallet className="h-4 w-4 text-chain" aria-hidden="true" />
                        <HashDisplay hash={rec.identityId} label="Identity" head={6} tail={4} />
                        <Badge
                          variant={
                            rec.status === 'EXECUTED'
                              ? 'success'
                              : rec.status === 'PENDING' || rec.status === 'APPROVED'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {rec.status}
                        </Badge>
                      </div>
                      <Badge variant="default">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        <span>48h cooling-off ({hoursLeft}h remaining)</span>
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted">
                      <span>Replacement address:</span>
                      <AddressDisplay address={rec.newAddress} />
                      <span>Execute after: {formatLocalDate(rec.executeAfter, undefined, true)}</span>
                      <TxLink txHash={rec.txHash} />
                    </div>
                    {rec.status === 'PENDING' ? (
                      <div className="flex gap-2 pt-1">
                        <Button
                          size="sm"
                          loading={walletRecoveryDecision.isPending}
                          onClick={() => {
                            walletRecoveryDecision.mutate({ id: rec.id, action: 'approve' });
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Approve Recovery</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={walletRecoveryDecision.isPending}
                          onClick={() => {
                            walletRecoveryDecision.mutate({ id: rec.id, action: 'reject' });
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Reject</span>
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>

        {/* FACILITY SETTINGS */}
        <TabsContent value="settings">
          <Card className="max-w-xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <Settings className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Facility Operational Settings</span>
              </CardTitle>
              <CardDescription>Opening hours, appointment slot defaults, and reminder templates.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label htmlFor="set-hours">Opening Hours</Label>
                <Input
                  id="set-hours"
                  value={openingHours}
                  onChange={(e) => {
                    setOpeningHours(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="set-slot">Default Appointment Slot (minutes)</Label>
                <Input
                  id="set-slot"
                  inputMode="numeric"
                  value={slotDuration}
                  onChange={(e) => {
                    setSlotDuration(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="set-tpl">Appointment Notification Template</Label>
                <Textarea
                  id="set-tpl"
                  rows={3}
                  value={notifTemplate}
                  onChange={(e) => {
                    setNotifTemplate(e.target.value);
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
                <span>Save Settings</span>
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* INVITE STAFF DIALOG */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent
          className="max-h-[90vh] max-w-lg overflow-y-auto"
          title="Invite Facility Staff Member"
          description="Sends a secure activation link and captures practitioner regulator licence details."
        >
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="inv-fn">First Name</Label>
                <Input
                  id="inv-fn"
                  value={invFirst}
                  onChange={(e) => {
                    setInvFirst(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="inv-ln">Last Name</Label>
                <Input
                  id="inv-ln"
                  value={invLast}
                  onChange={(e) => {
                    setInvLast(e.target.value);
                  }}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="inv-email">Work Email</Label>
              <Input
                id="inv-email"
                type="email"
                value={invEmail}
                onChange={(e) => {
                  setInvEmail(e.target.value);
                }}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="inv-role">Role</Label>
                <select
                  id="inv-role"
                  value={invRole}
                  onChange={(e) => {
                    setInvRole(e.target.value);
                  }}
                  className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                >
                  <option value="DOCTOR">Doctor</option>
                  <option value="NURSE">Nurse</option>
                  <option value="LAB_SCIENTIST">Lab Scientist</option>
                  <option value="PHARMACIST">Pharmacist</option>
                  <option value="FRONT_DESK">Front Desk</option>
                </select>
              </div>
              <div>
                <Label htmlFor="inv-dept">Department</Label>
                <select
                  id="inv-dept"
                  value={invDeptId}
                  onChange={(e) => {
                    setInvDeptId(e.target.value);
                  }}
                  className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                >
                  <option value="">General</option>
                  {(myFacility?.departments ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {invRole !== 'FRONT_DESK' ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="inv-reg">Regulator</Label>
                  <select
                    id="inv-reg"
                    value={invRegulator}
                    onChange={(e) => {
                      setInvRegulator(e.target.value);
                    }}
                    className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                  >
                    <option value="MDCN">MDCN</option>
                    <option value="NMCN">NMCN</option>
                    <option value="PCN">PCN</option>
                    <option value="MLSCN">MLSCN</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="inv-lic">Licence Number</Label>
                  <Input
                    id="inv-lic"
                    value={invLicence}
                    onChange={(e) => {
                      setInvLicence(e.target.value);
                    }}
                    placeholder="MDCN-12345"
                  />
                </div>
                <div>
                  <Label htmlFor="inv-spec">Specialty</Label>
                  <Input
                    id="inv-spec"
                    value={invSpecialty}
                    onChange={(e) => {
                      setInvSpecialty(e.target.value);
                    }}
                  />
                </div>
              </div>
            ) : null}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setInviteOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={!invEmail.trim() || !invFirst.trim() || !invLast.trim()}
                loading={inviteMutation.isPending}
                onClick={() => {
                  inviteMutation.mutate();
                }}
              >
                Send Invitation
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}


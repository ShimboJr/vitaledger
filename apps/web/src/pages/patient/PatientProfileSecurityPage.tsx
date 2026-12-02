import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LogOut, ShieldCheck, Smartphone, User, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import { useLoginHistory, usePatientMe, useSessions } from '@/api/patient.hooks';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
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
import { useAuthStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function PatientProfileSecurityPage() {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const meQuery = usePatientMe();
  const sessionsQuery = useSessions();
  const loginHistoryQuery = useLoginHistory();

  // Demographics form state
  const [phone, setPhone] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [bloodGroup, setBloodGroup] = React.useState('');
  const [genotype, setGenotype] = React.useState('');
  const [insuranceProvider, setInsuranceProvider] = React.useState('');
  const [insurancePolicy, setInsurancePolicy] = React.useState('');
  const [nokName, setNokName] = React.useState('');
  const [nokRel, setNokRel] = React.useState('');
  const [nokPhone, setNokPhone] = React.useState('');

  // Change Password form
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [logoutAllOpen, setLogoutAllOpen] = React.useState(false);

  React.useEffect(() => {
    const p = meQuery.data;
    if (!p) return;
    setPhone(p.pii?.phone ?? '');
    setAddress(p.pii?.address ?? '');
    setBloodGroup(p.bloodGroup ?? '');
    setGenotype(p.genotype ?? '');
    setInsuranceProvider(p.insurance?.provider ?? '');
    setInsurancePolicy(p.insurance?.policyNumber ?? '');
    setNokName(p.pii?.nextOfKin?.name ?? '');
    setNokRel(p.pii?.nextOfKin?.relationship ?? '');
    setNokPhone(p.pii?.nextOfKin?.phone ?? '');
  }, [meQuery.data]);

  const updateProfileMutation = useMutation({
    mutationFn: async () => {
      if (!meQuery.data) throw new Error('Patient profile unavailable');
      await apiClient.patch(`/patients/${meQuery.data.id}/demographics`, {
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(address.trim() ? { address: address.trim() } : {}),
        ...(bloodGroup.trim() ? { bloodGroup: bloodGroup.trim() } : {}),
        ...(genotype.trim() ? { genotype: genotype.trim() } : {}),
        ...(insuranceProvider.trim()
          ? {
              insurance: {
                provider: insuranceProvider.trim(),
                policyNumber: insurancePolicy.trim() || undefined,
              },
            }
          : {}),
        ...(nokName.trim() && nokPhone.trim()
          ? {
              nextOfKin: {
                name: nokName.trim(),
                relationship: nokRel.trim() || 'Next of Kin',
                phone: nokPhone.trim(),
              },
            }
          : {}),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['patient', 'me'] });
      toast({ title: 'Profile updated (version incremented)', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Update failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const changePasswordMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/auth/change-password', { currentPassword, newPassword });
    },
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast({
        title: 'Password changed',
        description: 'All other active sessions have been signed out for security.',
        variant: 'success',
      });
      void qc.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Password change failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const revokeSessionMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      await apiClient.delete(`/auth/sessions/${sessionId}`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['auth', 'sessions'] });
      toast({ title: 'Session revoked', variant: 'info' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Revoke failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const logoutAllMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/auth/logout-all');
    },
    onSuccess: () => {
      useAuthStore.getState().clearSession(false);
      qc.clear();
    },
    onError: (err: unknown) => {
      toast({ title: 'Action failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  if (meQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (meQuery.isError || !meQuery.data) {
    return (
      <ErrorState
        title="Unable to load profile & security"
        description={meQuery.isError ? mapApiError(meQuery.error).message : 'Profile unavailable.'}
        onRetry={() => {
          void meQuery.refetch();
        }}
      />
    );
  }

  const patient = meQuery.data;
  const sessions = sessionsQuery.data ?? [];
  const loginHistory = loginHistoryQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">
            Profile &amp; Security
          </h1>
          <p className="text-[13px] text-muted">
            Manage personal demographics, MFA protection, active sessions, login history, and identity wallets.
          </p>
        </div>
        <Button asChild variant="secondary" size="sm">
          <Link to="/portal/patient/security/wallets">
            <Wallet className="h-4 w-4" aria-hidden="true" />
            <span>Manage Wallets</span>
          </Link>
        </Button>
      </div>

      <Tabs defaultValue="profile">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="profile">
            <User className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Profile
          </TabsTrigger>
          <TabsTrigger value="security">
            <KeyRound className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Password &amp; MFA
          </TabsTrigger>
          <TabsTrigger value="sessions">
            <Smartphone className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Sessions &amp; Login History
          </TabsTrigger>
        </TabsList>

        {/* PROFILE TAB */}
        <TabsContent value="profile">
          <Card>
            <CardHeader>
              <CardTitle>Demographics &amp; Contact Information</CardTitle>
              <CardDescription>
                Health ID: <span className="font-mono">{patient.healthId}</span> · Version v
                {patient.demographicsVersion}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Full Name</Label>
                  <Input
                    value={
                      patient.pii ? `${patient.pii.firstName} ${patient.pii.lastName}` : ''
                    }
                    disabled
                  />
                </div>
                <div>
                  <Label htmlFor="prof-phone">Phone Number</Label>
                  <Input
                    id="prof-phone"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                    }}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="prof-address">Residential Address</Label>
                  <Input
                    id="prof-address"
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="prof-blood">Blood Group</Label>
                  <Input
                    id="prof-blood"
                    value={bloodGroup}
                    onChange={(e) => {
                      setBloodGroup(e.target.value);
                    }}
                    placeholder="e.g., O+"
                  />
                </div>
                <div>
                  <Label htmlFor="prof-genotype">Genotype</Label>
                  <Input
                    id="prof-genotype"
                    value={genotype}
                    onChange={(e) => {
                      setGenotype(e.target.value);
                    }}
                    placeholder="e.g., AA"
                  />
                </div>
                <div>
                  <Label htmlFor="prof-ins">Insurance Provider (HMO / NHIA)</Label>
                  <Input
                    id="prof-ins"
                    value={insuranceProvider}
                    onChange={(e) => {
                      setInsuranceProvider(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="prof-policy">Policy Number</Label>
                  <Input
                    id="prof-policy"
                    value={insurancePolicy}
                    onChange={(e) => {
                      setInsurancePolicy(e.target.value);
                    }}
                  />
                </div>
              </div>

              <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="nok-name">Next of Kin Name</Label>
                  <Input
                    id="nok-name"
                    value={nokName}
                    onChange={(e) => {
                      setNokName(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="nok-rel">Relationship</Label>
                  <Input
                    id="nok-rel"
                    value={nokRel}
                    onChange={(e) => {
                      setNokRel(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="nok-phone">Next of Kin Phone</Label>
                  <Input
                    id="nok-phone"
                    value={nokPhone}
                    onChange={(e) => {
                      setNokPhone(e.target.value);
                    }}
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  loading={updateProfileMutation.isPending}
                  onClick={() => {
                    updateProfileMutation.mutate();
                  }}
                >
                  Save Profile Changes
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* PASSWORD & MFA TAB */}
        <TabsContent value="security" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Multi-Factor Authentication (MFA)</span>
              </CardTitle>
              <CardDescription>
                Required for signing consents with your managed wallet, wallet linking/unlinking, and erasure requests.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Badge variant={user?.mfaEnabled ? 'success' : 'warning'}>
                  {user?.mfaEnabled ? 'MFA Enabled (TOTP + Email OTP)' : 'MFA Not Enabled'}
                </Badge>
              </div>
              <Button asChild size="sm" variant="primary">
                <Link to="/mfa-setup">
                  {user?.mfaEnabled ? 'Manage / Reconfigure MFA' : 'Enable MFA Now'}
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Change Password</CardTitle>
              <CardDescription>
                Minimum 12 characters with upper, lower, number, and symbol.
              </CardDescription>
            </CardHeader>
            <CardContent className="max-w-md space-y-3">
              <div>
                <Label htmlFor="cur-pw">Current Password</Label>
                <Input
                  id="cur-pw"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="new-pw">New Password</Label>
                <Input
                  id="new-pw"
                  type="password"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="confirm-pw">Confirm New Password</Label>
                <Input
                  id="confirm-pw"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                  }}
                />
              </div>
              {confirmPassword && newPassword !== confirmPassword ? (
                <p role="alert" className="text-[12px] text-danger">
                  Passwords do not match.
                </p>
              ) : null}
              <Button
                disabled={
                  !currentPassword || newPassword.length < 12 || newPassword !== confirmPassword
                }
                loading={changePasswordMutation.isPending}
                onClick={() => {
                  changePasswordMutation.mutate();
                }}
              >
                Update Password
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* SESSIONS & LOGIN HISTORY TAB */}
        <TabsContent value="sessions" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Active Sessions</CardTitle>
                  <CardDescription>Devices currently holding valid refresh tokens.</CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setLogoutAllOpen(true);
                  }}
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign Out All Devices</span>
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {sessionsQuery.isLoading ? (
                <Skeleton className="h-28 w-full" />
              ) : sessions.length === 0 ? (
                <EmptyState title="No active sessions" />
              ) : (
                <ul className="divide-y divide-border text-[13px]">
                  {sessions.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div>
                        <p className="font-medium text-text">
                          {s.device ?? s.ua?.slice(0, 60) ?? 'Web Browser Session'}
                        </p>
                        <p className="text-[12px] text-muted">
                          IP: {s.ip ?? '—'} · Started {formatLocalDate(s.createdAt)} · Expires{' '}
                          {formatLocalDate(s.expiresAt)}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={revokeSessionMutation.isPending}
                        onClick={() => {
                          revokeSessionMutation.mutate(s.id);
                        }}
                      >
                        Revoke
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Login History</CardTitle>
              <CardDescription>Recent sign-in attempts on your account.</CardDescription>
            </CardHeader>
            <CardContent>
              {loginHistoryQuery.isLoading ? (
                <Skeleton className="h-28 w-full" />
              ) : loginHistory.length === 0 ? (
                <EmptyState title="No login history recorded" />
              ) : (
                <ul className="divide-y divide-border text-[13px]">
                  {loginHistory.slice(0, 15).map((h) => (
                    <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <div>
                        <p className="font-medium text-text">
                          {h.success ? 'Successful login' : `Failed attempt (${h.reason ?? 'error'})`}
                        </p>
                        <p className="text-[12px] text-muted">
                          IP: {h.ip ?? '—'} · MFA: {h.mfaMethod ?? 'None'} ·{' '}
                          {formatLocalDate(h.createdAt)}
                        </p>
                      </div>
                      <Badge variant={h.success ? 'success' : 'danger'}>
                        {h.success ? 'SUCCESS' : 'FAILED'}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={logoutAllOpen}
        onOpenChange={setLogoutAllOpen}
        title="Sign Out of All Devices?"
        description="Every browser and mobile session will be immediately revoked, including this one."
        confirmLabel="Sign Out All"
        destructive
        loading={logoutAllMutation.isPending}
        onConfirm={async () => {
          await logoutAllMutation.mutateAsync();
        }}
      />
    </div>
  );
}


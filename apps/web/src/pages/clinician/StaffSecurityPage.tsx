import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LogOut, ShieldCheck, Smartphone, User, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import { useLoginHistory, useSessions } from '@/api/patient.hooks';
import { HashDisplay } from '@/components/blockchain';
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
  Input,
  Label,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { PatientWalletsPage } from '@/pages/patient/PatientWalletsPage';
import { useAuthStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

/**
 * Shared My Security screen for all clinical staff roles (DOCTOR, NURSE, FRONT_DESK, LAB_SCIENTIST, PHARMACIST).
 * Embeds the exact same multi-wallet management component (`PatientWalletsPage`) since staff identities can also hold multiple wallets.
 */
export function StaffSecurityPage() {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const sessionsQuery = useSessions();
  const loginHistoryQuery = useLoginHistory();

  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [logoutAllOpen, setLogoutAllOpen] = React.useState(false);

  const changePasswordMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/auth/change-password', { currentPassword, newPassword });
    },
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      void qc.invalidateQueries({ queryKey: ['auth', 'sessions'] });
      toast({ title: 'Password updated', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Password change failed', description: mapApiError(err).message, variant: 'danger' });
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
  });

  const logoutAllMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/auth/logout-all');
    },
    onSuccess: () => {
      useAuthStore.getState().clearSession(false);
      qc.clear();
    },
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">My Security &amp; Wallets</h1>
        <p className="text-[13px] text-muted">
          Staff profile, mandatory MFA protection, active sessions, and identity-linked signing wallets.
        </p>
      </div>

      <Tabs defaultValue="profile">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="profile">
            <User className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Profile &amp; MFA
          </TabsTrigger>
          <TabsTrigger value="sessions">
            <Smartphone className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Sessions &amp; History
          </TabsTrigger>
          <TabsTrigger value="wallets">
            <Wallet className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Wallets
          </TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Staff Identity Profile</CardTitle>
              <CardDescription>Verified clinical account details</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5 text-[13px]">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="text-muted">Name</span>
                <span className="font-semibold text-text">
                  {user?.firstName} {user?.lastName}
                </span>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <span className="text-muted">Email</span>
                <span className="text-text">{user?.email}</span>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <span className="text-muted">Role</span>
                <Badge variant="primary">{user?.role}</Badge>
              </div>
              {user?.identityId ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted">On-Chain Identity ID</span>
                  <HashDisplay hash={user.identityId} />
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                  <Badge variant={user?.mfaEnabled ? 'success' : 'warning'}>
                    {user?.mfaEnabled ? 'MFA Active (Mandatory for Staff)' : 'MFA Setup Required'}
                  </Badge>
                </div>
                <Button asChild size="sm" variant="secondary">
                  <Link to="/mfa-setup">Configure MFA</Link>
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Change Password</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="max-w-md space-y-3">
              <div>
                <Label htmlFor="staff-cur-pw">Current Password</Label>
                <Input
                  id="staff-cur-pw"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="staff-new-pw">New Password</Label>
                <Input
                  id="staff-new-pw"
                  type="password"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="staff-conf-pw">Confirm New Password</Label>
                <Input
                  id="staff-conf-pw"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                  }}
                />
              </div>
              <Button
                disabled={!currentPassword || newPassword.length < 12 || newPassword !== confirmPassword}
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

        <TabsContent value="sessions" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Active Sessions</CardTitle>
                  <CardDescription>Revoke stolen or idle sessions immediately</CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setLogoutAllOpen(true);
                  }}
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign Out All</span>
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {sessionsQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : (sessionsQuery.data ?? []).length === 0 ? (
                <EmptyState title="No active sessions" />
              ) : (
                <ul className="divide-y divide-border text-[13px]">
                  {(sessionsQuery.data ?? []).map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <div>
                        <p className="font-medium text-text">{s.device ?? 'Browser Session'}</p>
                        <p className="text-[12px] text-muted">
                          IP: {s.ip ?? '—'} · {formatLocalDate(s.createdAt)}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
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
              <CardTitle>Recent Login History</CardTitle>
            </CardHeader>
            <CardContent>
              {loginHistoryQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : (loginHistoryQuery.data ?? []).length === 0 ? (
                <EmptyState title="No login history" />
              ) : (
                <ul className="divide-y divide-border text-[13px]">
                  {(loginHistoryQuery.data ?? []).slice(0, 12).map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-2 py-2">
                      <span>
                        {h.ip ?? '—'} · {formatLocalDate(h.createdAt)}
                      </span>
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

        <TabsContent value="wallets">
          <PatientWalletsPage />
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={logoutAllOpen}
        onOpenChange={setLogoutAllOpen}
        title="Sign Out of All Devices?"
        description="This immediately revokes all active clinical sessions."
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


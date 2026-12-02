import * as React from 'react';
import { CheckCircle2, Copy, KeyRound, Printer, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import { AddressDisplay, HashDisplay } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FieldError,
  Input,
  Label,
} from '@/components/ui';
import { useAuthStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function MfaSetupPage() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);

  const [setupData, setSetupData] = React.useState<{
    secret: string;
    qrDataUrl: string;
    otpauthUrl: string;
  } | null>(null);
  const [code, setCode] = React.useState('');
  const [backupCodes, setBackupCodes] = React.useState<string[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const startSetup = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.post<{ secret: string; qrDataUrl: string; otpauthUrl: string }>(
        '/auth/mfa/setup',
      );
      setSetupData(res.data);
    } catch (err: unknown) {
      setError(mapApiError(err).message);
    } finally {
      setLoading(false);
    }
  };

  const confirmEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.post<{ mfaEnabled: boolean; backupCodes: string[] }>(
        '/auth/mfa/enable',
        { code: code.trim() },
      );
      setBackupCodes(res.data.backupCodes);
      if (user) setUser({ ...user, mfaEnabled: true });
      toast({ title: 'MFA enabled', description: 'Store your recovery codes safely.', variant: 'success' });
    } catch (err: unknown) {
      setError(mapApiError(err).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>{t('auth.mfaSetupTitle')}</span>
          </CardTitle>
          <CardDescription>
            Protect consent grants, break-glass actions, and wallet changes with TOTP two-factor
            authentication.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error ? (
            <div role="alert" className="rounded-control bg-danger-soft p-3 text-[13px] text-danger">
              {error}
            </div>
          ) : null}

          {backupCodes ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-success">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                <span className="font-semibold">Two-Factor Authentication is now active</span>
              </div>
              <p className="text-[13px] text-muted">
                Save these single-use recovery codes in a secure place. Each code can only be used
                once and will not be shown again.
              </p>
              <div className="grid grid-cols-2 gap-2 rounded-card border border-border bg-surface-subtle p-4 font-mono text-[13px]">
                {backupCodes.map((c) => (
                  <div key={c} className="rounded bg-surface px-2.5 py-1.5 text-center text-text">
                    {c}
                  </div>
                ))}
              </div>
              <div className="no-print flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    void navigator.clipboard.writeText(backupCodes.join('\n')).then(() => {
                      toast({ title: 'Recovery codes copied', variant: 'info' });
                    });
                  }}
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy Codes
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    window.print();
                  }}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  Print Codes
                </Button>
              </div>
            </div>
          ) : !setupData ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-[13px] text-muted">Current status:</span>
                <Badge variant={user?.mfaEnabled ? 'success' : 'warning'}>
                  {user?.mfaEnabled ? 'Enabled' : 'Not configured'}
                </Badge>
              </div>
              <Button
                onClick={() => {
                  void startSetup();
                }}
                loading={loading}
              >
                {user?.mfaEnabled ? 'Rotate TOTP Secret' : 'Generate Authenticator QR'}
              </Button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                void confirmEnable(e);
              }}
              className="space-y-4"
            >
              <div className="flex flex-col items-center gap-3 rounded-card border border-border bg-surface-subtle p-4">
                <img
                  src={setupData.qrDataUrl}
                  alt="TOTP authenticator QR code"
                  className="h-44 w-44 rounded-control border border-border bg-white p-2"
                />
                <div className="text-center text-[12px] text-muted">
                  <p>Manual secret key:</p>
                  <p className="mt-0.5 font-mono text-[13px] font-semibold text-text">
                    {setupData.secret}
                  </p>
                </div>
              </div>

              <div>
                <Label htmlFor="mfa-enable-code" required>
                  Enter 6-digit code from your authenticator app
                </Label>
                <Input
                  id="mfa-enable-code"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                  }}
                  placeholder="123456"
                  autoComplete="one-time-code"
                />
              </div>
              <Button type="submit" loading={loading} disabled={code.trim().length < 6}>
                Verify & Enable MFA
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function AcceptInvitePage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [token, setToken] = React.useState(params.get('token') ?? '');
  const [password, setPassword] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [accepted, setAccepted] = React.useState<{
    role: string;
    identityId: string | null;
    walletAddress?: string | null;
  } | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.post<{
        role: string;
        identityId: string | null;
        walletAddress?: string | null;
      }>('/auth/staff/accept-invite', {
        token: token.trim(),
        password,
      });
      setAccepted(res.data);
      toast({ title: 'Staff account activated', variant: 'success' });
    } catch (err: unknown) {
      setError(mapApiError(err).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>{t('auth.acceptInviteTitle')}</span>
          </CardTitle>
          <CardDescription>
            Activate your invited clinical or administrative staff account and provision your
            managed signing identity.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {accepted ? (
            <div className="space-y-4">
              <div className="rounded-control bg-success-soft p-3 text-[13px] text-success">
                Account activated for role <strong>{accepted.role}</strong>. Please sign in and
                complete mandatory staff MFA setup.
              </div>
              <div className="flex flex-wrap gap-2">
                {accepted.identityId ? <HashDisplay hash={accepted.identityId} label="Identity" /> : null}
                {accepted.walletAddress ? <AddressDisplay address={accepted.walletAddress} /> : null}
              </div>
              <Button asChild className="w-full">
                <Link to="/login">{t('common.signIn')}</Link>
              </Button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                void onSubmit(e);
              }}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="inv-token" required>
                  Invitation token
                </Label>
                <Input
                  id="inv-token"
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="inv-pass" required>
                  Choose password (min 10 chars)
                </Label>
                <Input
                  id="inv-pass"
                  type="password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                  }}
                  error={error ?? undefined}
                />
                <FieldError message={error ?? undefined} />
              </div>
              <Button
                type="submit"
                className="w-full"
                loading={loading}
                disabled={!token.trim() || password.length < 10}
              >
                Activate Staff Account
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}


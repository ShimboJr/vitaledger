import * as React from 'react';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import {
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

export function VerifyEmailPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [token, setToken] = React.useState(params.get('token') ?? '');
  const [loading, setLoading] = React.useState(false);
  const [verified, setVerified] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleVerify = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!token.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await apiClient.post('/auth/verify-email', { token: token.trim() });
      setVerified(true);
    } catch (err: unknown) {
      setError(mapApiError(err).message);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    const initial = params.get('token');
    if (initial) {
      void handleVerify();
    }
  }, []);

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MailCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>{t('auth.verifyEmailTitle')}</span>
          </CardTitle>
          <CardDescription>
            Paste the verification token from your registration email to activate your account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {verified ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-control border border-success/30 bg-success-soft p-3 text-[13px] text-success">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Email verified successfully. You may now sign in.</span>
              </div>
              <Button asChild className="w-full">
                <Link to="/login">{t('common.signIn')}</Link>
              </Button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                void handleVerify(e);
              }}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="verify-token" required>
                  Verification token
                </Label>
                <Input
                  id="verify-token"
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value);
                  }}
                  placeholder="Paste verification token"
                  error={error ?? undefined}
                />
                <FieldError message={error ?? undefined} />
              </div>
              <Button type="submit" className="w-full" loading={loading} disabled={!token.trim()}>
                Verify Email
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await apiClient.post('/auth/forgot-password', { email: email.trim() });
      setSent(true);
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
          <CardTitle>Forgot Password</CardTitle>
          <CardDescription>
            Enter your email address to receive a single-use password reset token.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sent ? (
            <div className="space-y-4">
              <p className="rounded-control bg-info-soft p-3 text-[13px] text-info">
                If an account exists for <strong>{email}</strong>, password reset instructions have
                been dispatched.
              </p>
              <Button asChild className="w-full">
                <Link to="/reset-password">Continue to Reset Password</Link>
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
                <Label htmlFor="fp-email" required>
                  Email address
                </Label>
                <Input
                  id="fp-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                  }}
                  error={error ?? undefined}
                />
                <FieldError message={error ?? undefined} />
              </div>
              <Button type="submit" className="w-full" loading={loading} disabled={!email.trim()}>
                Send Reset Instructions
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const [token, setToken] = React.useState(params.get('token') ?? '');
  const [newPassword, setNewPassword] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await apiClient.post('/auth/reset-password', { token: token.trim(), newPassword });
      setDone(true);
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
          <CardTitle>Reset Password</CardTitle>
          <CardDescription>
            Choose a strong new password (minimum 10 characters). All active sessions will be
            revoked.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="space-y-4">
              <p className="rounded-control bg-success-soft p-3 text-[13px] text-success">
                Your password has been reset successfully.
              </p>
              <Button asChild className="w-full">
                <Link to="/login">Sign in</Link>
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
                <Label htmlFor="rp-token" required>
                  Reset token
                </Label>
                <Input
                  id="rp-token"
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="rp-pass" required>
                  New password
                </Label>
                <Input
                  id="rp-pass"
                  type="password"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                  }}
                  error={error ?? undefined}
                />
                <FieldError message={error ?? undefined} />
              </div>
              <Button
                type="submit"
                className="w-full"
                loading={loading}
                disabled={!token.trim() || newPassword.length < 10}
              >
                Update Password
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}


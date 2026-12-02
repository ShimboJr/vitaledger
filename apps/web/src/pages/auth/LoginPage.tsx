import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Shield } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { mapApiError } from '@/api/client';
import { useCompleteMfaLoginMutation, useLoginMutation } from '@/api/hooks';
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
import { canRoleAccessPath, getDefaultPortalForRole } from '@/config/navigation';
import { useAuthStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const setSession = useAuthStore((s) => s.setSession);
  const sessionExpired = useAuthStore((s) => s.sessionExpired);

  const [mfaTicket, setMfaTicket] = React.useState<string | null>(null);
  const [mfaCode, setMfaCode] = React.useState('');
  const [serverError, setServerError] = React.useState<string | null>(null);

  const loginMutation = useLoginMutation();
  const mfaMutation = useCompleteMfaLoginMutation();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const redirectTo = (location.state as { from?: string } | null)?.from;

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    try {
      const res = await loginMutation.mutateAsync(values);
      if (res.mfaRequired && res.mfaChallengeToken) {
        setMfaTicket(res.mfaChallengeToken);
        return;
      }
      if (res.accessToken && res.user) {
        setSession(res.accessToken, res.user);
        toast({ title: 'Welcome back', description: `Signed in as ${res.user.email}`, variant: 'success' });
        const target =
          redirectTo && canRoleAccessPath(res.user.role, redirectTo)
            ? redirectTo
            : getDefaultPortalForRole(res.user.role);
        navigate(target, { replace: true });
      }
    } catch (err: unknown) {
      setServerError(mapApiError(err).message);
    }
  };

  const onMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaTicket) return;
    setServerError(null);
    try {
      const res = await mfaMutation.mutateAsync({ mfaChallengeToken: mfaTicket, code: mfaCode.trim() });
      setSession(res.accessToken, res.user);
      toast({ title: 'MFA verified', variant: 'success' });
      const target =
        redirectTo && canRoleAccessPath(res.user.role, redirectTo)
          ? redirectTo
          : getDefaultPortalForRole(res.user.role);
      navigate(target, { replace: true });
    } catch (err: unknown) {
      setServerError(mapApiError(err).message);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col justify-center px-4 py-10 sm:py-14">
      <div className="mb-6 flex items-center justify-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-control bg-primary text-white">
          <Shield className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="text-[20px] font-semibold text-text">VitaLedger</span>
      </div>

      {sessionExpired ? (
        <div
          role="alert"
          className="mb-4 rounded-control border border-warning/40 bg-warning-soft px-3.5 py-2.5 text-[13px] text-warning"
        >
          {t('auth.sessionExpired')}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{mfaTicket ? t('auth.mfaTitle') : t('auth.loginTitle')}</CardTitle>
          <CardDescription>
            {mfaTicket ? t('auth.mfaSubtitle') : t('auth.loginSubtitle')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {serverError ? (
            <div
              role="alert"
              className="mb-4 rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger"
            >
              {serverError}
            </div>
          ) : null}

          {!mfaTicket ? (
            <form
              onSubmit={(e) => {
                void handleSubmit(onSubmit)(e);
              }}
              className="space-y-4"
              noValidate
            >
              <div>
                <Label htmlFor="login-email" required>
                  {t('auth.email')}
                </Label>
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.test"
                  error={errors.email?.message}
                  {...register('email')}
                />
                <FieldError message={errors.email?.message} />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <Label htmlFor="login-password" required className="mb-0">
                    {t('auth.password')}
                  </Label>
                  <Link to="/forgot-password" className="text-[12px] font-medium text-primary hover:underline">
                    {t('auth.forgotPassword')}
                  </Link>
                </div>
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  error={errors.password?.message}
                  {...register('password')}
                />
                <FieldError message={errors.password?.message} />
              </div>

              <Button type="submit" className="w-full" loading={loginMutation.isPending}>
                {t('common.signIn')}
              </Button>

              <div className="space-y-1.5 text-center text-[13px] text-muted">
                <p>
                  New patient?{' '}
                  <Link to="/register" className="font-medium text-primary hover:underline">
                    {t('common.register')}
                  </Link>
                </p>
                <p>
                  Invited as clinical or admin staff?{' '}
                  <Link to="/accept-invite" className="font-medium text-primary hover:underline">
                    Accept invitation
                  </Link>
                </p>
              </div>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                void onMfaSubmit(e);
              }}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="login-mfa-code" required>
                  {t('auth.mfaCode')}
                </Label>
                <Input
                  id="login-mfa-code"
                  value={mfaCode}
                  onChange={(e) => {
                    setMfaCode(e.target.value);
                  }}
                  placeholder="123456"
                  autoComplete="one-time-code"
                  autoFocus
                />
              </div>

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setMfaTicket(null);
                    setMfaCode('');
                  }}
                >
                  {t('common.back')}
                </Button>
                <Button
                  type="submit"
                  className="flex-1"
                  loading={mfaMutation.isPending}
                  disabled={mfaCode.trim().length < 6}
                >
                  Verify & Sign In
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}


import * as React from 'react';
import type { Role } from '@vitaledger/shared';
import { ShieldAlert } from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import { mapApiError } from '@/api/client';
import { useSendEmailOtpMutation, useVerifyMfaStepUpMutation } from '@/api/hooks';
import { Button, Dialog, DialogContent, FieldError, Input, Label, Skeleton } from '@/components/ui';
import { useAuthStore, useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const token = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const initialized = useAuthStore((s) => s.initialized);
  const location = useLocation();

  if (!initialized && (!token || !user)) {
    return (
      <div
        className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center gap-4 p-6"
        role="status"
        aria-label="Restoring session"
      >
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!token || !user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  return <>{children}</>;
}

export function RequireRole({
  roles,
  children,
}: {
  roles: Role[];
  children: React.ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) {
    return <Navigate to="/403" replace />;
  }
  return <>{children}</>;
}

export function MfaReauthModal() {
  const open = useMfaModalStore((s) => s.open);
  const reason = useMfaModalStore((s) => s.reason);
  const resolve = useMfaModalStore((s) => s.resolve);

  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const verifyMfa = useVerifyMfaStepUpMutation();
  const sendOtp = useSendEmailOtpMutation();

  React.useEffect(() => {
    if (!open) {
      setCode('');
      setError(null);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await verifyMfa.mutateAsync({ code: code.trim() });
      toast({ title: 'MFA verified', description: 'Step-up verification succeeded.', variant: 'success' });
      resolve(true);
    } catch (err: unknown) {
      setError(mapApiError(err).message);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resolve(false);
      }}
    >
      <DialogContent title="Re-authenticate with MFA" description={reason}>
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-4"
        >
          <div className="flex items-start gap-2 rounded-control border border-warning/30 bg-warning-soft/50 p-3 text-[12px] text-text">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span>Sensitive actions require a fresh MFA confirmation within the last 5 minutes.</span>
          </div>

          <div>
            <Label htmlFor="mfa-stepup-code" required>
              Authenticator code, backup code, or email OTP
            </Label>
            <Input
              id="mfa-stepup-code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
              }}
              placeholder="123456"
              autoComplete="one-time-code"
              error={error ?? undefined}
            />
            <FieldError message={error ?? undefined} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={sendOtp.isPending}
              onClick={() => {
                void sendOtp
                  .mutateAsync()
                  .then(() => {
                    toast({ title: 'Email OTP sent', variant: 'info' });
                  })
                  .catch((err: unknown) => {
                    setError(mapApiError(err).message);
                  });
              }}
            >
              Send email OTP instead
            </Button>

            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  resolve(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" loading={verifyMfa.isPending} disabled={code.trim().length < 6}>
                Verify & Continue
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}


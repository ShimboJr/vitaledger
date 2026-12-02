import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useToastStore } from '@/stores/toast.store';
import { Button } from './button';
import { Input, Label } from './input';

// Dialog
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  title,
  description,
  children,
}: {
  className?: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px]" />
      <DialogPrimitive.Content
        className={cn(
          'fixed inset-x-0 bottom-0 top-auto z-50 max-h-[90dvh] w-full overflow-y-auto rounded-t-[16px] rounded-b-none border border-border bg-surface p-4 text-text shadow-popover focus:outline-none sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-h-[85dvh] sm:w-[calc(100%-24px)] sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:p-5',
          className,
        )}
      >
        {/* Subtle bottom-sheet grabber visible only on mobile (<640px) */}
        <div
          aria-hidden="true"
          className="mx-auto mb-3 h-1 w-10 rounded-full bg-border sm:hidden"
        />
        <div className="flex items-start justify-between gap-3">
          <div>
            <DialogPrimitive.Title className="text-[18px] font-semibold text-text">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-1 text-[13px] text-muted">
                {description}
              </DialogPrimitive.Description>
            ) : null}
          </div>
          <DialogPrimitive.Close
            aria-label="Close dialog"
            className="vl-touch-target inline-flex h-8 w-8 items-center justify-center rounded-control text-muted hover:bg-surface-subtle hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        </div>
        <div className="mt-4">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

// Drawer (slide-over from inline-start or inline-end)
export function Drawer({
  open,
  onOpenChange,
  side = 'start',
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side?: 'start' | 'end';
  title: string;
  children: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px]" />
        <DialogPrimitive.Content
          className={cn(
            'fixed inset-y-0 z-50 flex w-[280px] max-w-[85vw] flex-col border-border bg-surface shadow-popover focus:outline-none',
            side === 'start' ? 'start-0 border-e' : 'end-0 border-s',
          )}
        >
          <div className="flex h-topbar items-center justify-between border-b border-border px-4">
            <DialogPrimitive.Title className="text-[15px] font-semibold text-text">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Close drawer"
              className="vl-touch-target inline-flex h-8 w-8 items-center justify-center rounded-control text-muted hover:bg-surface-subtle hover:text-text"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
          <div className="flex-1 overflow-y-auto p-3">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ConfirmDialog (supports type-to-confirm for dangerous actions)
export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  confirmPhrase?: string;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  confirmPhrase,
  loading = false,
  onConfirm,
}: ConfirmDialogProps) {
  const [typed, setTyped] = React.useState('');

  React.useEffect(() => {
    if (!open) setTyped('');
  }, [open]);

  const canConfirm = !confirmPhrase || typed.trim() === confirmPhrase;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description}>
        {confirmPhrase ? (
          <div className="mb-4">
            <Label htmlFor="confirm-phrase-input">
              Type <span className="font-mono font-semibold text-danger">{confirmPhrase}</span> to
              confirm
            </Label>
            <Input
              id="confirm-phrase-input"
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
              }}
              placeholder={confirmPhrase}
              autoComplete="off"
            />
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
            disabled={loading}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            disabled={!canConfirm}
            loading={loading}
            onClick={() => {
              void onConfirm();
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Toaster
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="no-print pointer-events-none fixed bottom-4 end-4 z-[60] flex w-[calc(100%-32px)] max-w-sm flex-col gap-2"
    >
      {toasts.map((t) => {
        const Icon =
          t.variant === 'success'
            ? CheckCircle2
            : t.variant === 'danger'
              ? XCircle
              : t.variant === 'warning'
                ? AlertTriangle
                : Info;
        const accent =
          t.variant === 'success'
            ? 'text-success'
            : t.variant === 'danger'
              ? 'text-danger'
              : t.variant === 'warning'
                ? 'text-warning'
                : 'text-info';

        return (
          <div
            key={t.id}
            role={t.variant === 'danger' ? 'alert' : 'status'}
            className="pointer-events-auto flex items-start gap-2.5 rounded-card border border-border bg-surface p-3.5 shadow-popover"
          >
            <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', accent)} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-text">{t.title}</p>
              {t.description ? (
                <p className="mt-0.5 text-[12px] text-muted">{t.description}</p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => {
                dismiss(t.id);
              }}
              className="rounded p-1 text-muted hover:bg-surface-subtle hover:text-text"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}


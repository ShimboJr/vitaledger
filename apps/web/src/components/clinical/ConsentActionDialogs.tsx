import * as React from 'react';
import { ConsentScope } from '@vitaledger/shared';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { mapApiError } from '@/api/client';
import {
  useInvokeBreakGlassMutation,
  useRequestConsentMutation,
} from '@/api/clinical.hooks';
import { ScopePicker } from '@/components/blockchain';
import {
  Button,
  Dialog,
  DialogContent,
  Input,
  Label,
  Textarea,
} from '@/components/ui';
import { useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

const DEFAULT_CLINICAL_SCOPES =
  ConsentScope.DEMOGRAPHICS |
  ConsentScope.ALLERGIES |
  ConsentScope.MEDICATIONS |
  ConsentScope.DIAGNOSES |
  ConsentScope.VITALS |
  ConsentScope.LAB |
  ConsentScope.NOTES;

export function RequestAccessDialog({
  open,
  onOpenChange,
  patientId,
  patientLabel,
  initialScopeMask,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string | null;
  patientLabel: string;
  initialScopeMask?: number;
}) {
  const mutation = useRequestConsentMutation();
  const [scopeMask, setScopeMask] = React.useState<number>(
    initialScopeMask ?? DEFAULT_CLINICAL_SCOPES,
  );
  const [purpose, setPurpose] = React.useState('Clinical consultation and care continuity');
  const [message, setMessage] = React.useState('');
  const [daysValid, setDaysValid] = React.useState(30);

  React.useEffect(() => {
    if (open) {
      setScopeMask(initialScopeMask ?? DEFAULT_CLINICAL_SCOPES);
      setPurpose('Clinical consultation and care continuity');
      setMessage('');
      setDaysValid(30);
    }
  }, [open, initialScopeMask]);

  const handleSubmit = async () => {
    if (!patientId || scopeMask <= 0) return;
    const fullPurpose = message.trim() ? `${purpose.trim()} — ${message.trim()}` : purpose.trim();
    const expiresAt = new Date(Date.now() + daysValid * 24 * 60 * 60 * 1000).toISOString();
    try {
      await mutation.mutateAsync({
        patientId,
        scopeMask,
        purpose: fullPurpose,
        expiresAt,
      });
      toast({
        title: 'Consent request sent to patient',
        description: 'The patient has been notified and can approve or deny from their Consent Center.',
        variant: 'success',
      });
      onOpenChange(false);
    } catch (err: unknown) {
      toast({
        title: 'Failed to send request',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90vh] max-w-2xl overflow-y-auto"
        title="Request Patient Consent"
        description={`Request scoped clinical access for ${patientLabel}. The patient reviews exact scopes and purpose before approving.`}
      >
        <div className="space-y-4">
          <ScopePicker value={scopeMask} onChange={setScopeMask} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="req-purpose">Clinical Purpose</Label>
              <Input
                id="req-purpose"
                value={purpose}
                onChange={(e) => {
                  setPurpose(e.target.value);
                }}
              />
            </div>
            <div>
              <Label htmlFor="req-days">Duration (days)</Label>
              <Input
                id="req-days"
                type="number"
                min={1}
                max={365}
                value={daysValid}
                onChange={(e) => {
                  setDaysValid(Math.max(1, Number(e.target.value) || 7));
                }}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="req-message">Message to Patient (optional)</Label>
            <Textarea
              id="req-message"
              rows={2}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
              }}
              placeholder="Explain why these specific records are needed for today's visit..."
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={scopeMask <= 0 || purpose.trim().length < 3}
              loading={mutation.isPending}
              onClick={() => {
                void handleSubmit();
              }}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Send Request</span>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function BreakGlassDialog({
  open,
  onOpenChange,
  patientId,
  patientLabel,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string | null;
  patientLabel: string;
  onSuccess?: () => void;
}) {
  const requestReauth = useMfaModalStore((s) => s.requestReauth);
  const mutation = useInvokeBreakGlassMutation();

  const [reasonCategory, setReasonCategory] = React.useState<
    | 'UNCONSCIOUS_PATIENT'
    | 'LIFE_THREATENING_EMERGENCY'
    | 'CRITICAL_ALLERGY_CHECK'
    | 'MASS_CASUALTY'
  >('LIFE_THREATENING_EMERGENCY');
  const [justification, setJustification] = React.useState('');

  React.useEffect(() => {
    if (open) {
      setReasonCategory('LIFE_THREATENING_EMERGENCY');
      setJustification('');
    }
  }, [open]);

  const handleInvoke = async () => {
    if (!patientId || justification.trim().length < 15) return;
    const ok = await requestReauth(
      'Verify MFA to invoke emergency Break-Glass access. This event is permanently logged on-chain and audited.',
    );
    if (!ok) return;
    try {
      await mutation.mutateAsync({
        patientId,
        reasonCategory,
        justification: justification.trim(),
      });
      toast({
        title: 'Emergency Break-Glass activated (24h)',
        description: 'The patient has been notified and this override has been queued for auditor review.',
        variant: 'warning',
      });
      onOpenChange(false);
      onSuccess?.();
    } catch (err: unknown) {
      toast({
        title: 'Break-Glass failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Invoke Emergency Break-Glass Override"
        description={`Temporary 24-hour emergency access for ${patientLabel}.`}
      >
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-control border border-danger/50 bg-danger-soft p-3 text-[12px] text-danger"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">Mandatory Audit &amp; Patient Alert Warning</p>
              <p>
                Invoking Break-Glass is permanently logged on the blockchain, immediately notifies
                the patient via email and in-app alert, and is automatically flagged for compliance
                auditor review. Misuse may result in licence suspension.
              </p>
            </div>
          </div>

          <div>
            <Label htmlFor="bg-category">Emergency Reason Category</Label>
            <select
              id="bg-category"
              value={reasonCategory}
              onChange={(e) => {
                setReasonCategory(
                  e.target.value as
                    | 'UNCONSCIOUS_PATIENT'
                    | 'LIFE_THREATENING_EMERGENCY'
                    | 'CRITICAL_ALLERGY_CHECK'
                    | 'MASS_CASUALTY',
                );
              }}
              className="h-9 w-full rounded-control border border-border bg-surface px-3 text-[13px] text-text"
            >
              <option value="LIFE_THREATENING_EMERGENCY">Life-Threatening Emergency</option>
              <option value="UNCONSCIOUS_PATIENT">Unconscious / Unresponsive Patient</option>
              <option value="CRITICAL_ALLERGY_CHECK">Critical Allergy / Drug Safety Check</option>
              <option value="MASS_CASUALTY">Mass Casualty / Trauma Triage</option>
            </select>
          </div>

          <div>
            <Label htmlFor="bg-justification">Clinical Justification (min 15 characters)</Label>
            <Textarea
              id="bg-justification"
              rows={3}
              value={justification}
              onChange={(e) => {
                setJustification(e.target.value);
              }}
              placeholder="Document the exact emergency clinical rationale..."
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={justification.trim().length < 15}
              loading={mutation.isPending}
              onClick={() => {
                void handleInvoke();
              }}
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <span>Verify MFA &amp; Activate Break-Glass</span>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}


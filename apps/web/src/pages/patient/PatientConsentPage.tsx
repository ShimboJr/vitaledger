import * as React from 'react';
import { ConsentScope, hasScope } from '@vitaledger/shared';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Edit3,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react';
import { mapApiError } from '@/api/client';
import { useWallets } from '@/api/hooks';
import {
  useDirectory,
  useGrantConsentMutation,
  useMyConsentRequests,
  useMyConsents,
  usePrepareConsentEip712Mutation,
  useRespondConsentRequestMutation,
  useRevokeConsentMutation,
  type ConsentItem,
} from '@/api/patient.hooks';
import {
  AddressDisplay,
  ConsentChip,
  ScopePicker,
  TxLink,
  TxProgress,
  WalletChip,
  type TxProgressState,
} from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Skeleton,
  Stepper,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { SignerError, useSigner } from '@/lib/signer';
import { useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

type ExpiryPreset = '24h' | '7d' | '30d' | '90d' | 'custom';

interface ConsentTemplate {
  id: string;
  label: string;
  description: string;
  scopeMask: number;
  expiryPreset: ExpiryPreset;
  purpose: string;
}

const FULL_TREATMENT_MASK =
  ConsentScope.DEMOGRAPHICS |
  ConsentScope.ALLERGIES |
  ConsentScope.MEDICATIONS |
  ConsentScope.DIAGNOSES |
  ConsentScope.VITALS |
  ConsentScope.LAB |
  ConsentScope.IMAGING |
  ConsentScope.NOTES |
  ConsentScope.IMMUNIZATIONS;

const CONSENT_TEMPLATES: ConsentTemplate[] = [
  {
    id: 'full-treatment-30d',
    label: 'Full treatment access (30 days)',
    description: 'All clinical scopes except sensitive records for 30 days',
    scopeMask: FULL_TREATMENT_MASK,
    expiryPreset: '30d',
    purpose: 'Ongoing clinical consultation and treatment',
  },
  {
    id: 'labs-only-7d',
    label: 'Lab results only (7 days)',
    description: 'Demographics and diagnostic lab results for 7 days',
    scopeMask: ConsentScope.DEMOGRAPHICS | ConsentScope.LAB,
    expiryPreset: '7d',
    purpose: 'Laboratory results review and follow-up',
  },
];

interface GranteeSelection {
  identityId: string;
  label: string;
  subtitle: string;
  kind: 'PRACTITIONER' | 'FACILITY';
}

function getGranteeDisplay(consent: ConsentItem): { title: string; subtitle: string } {
  if (consent.practitioner?.user) {
    return {
      title: `${consent.practitioner.user.firstName} ${consent.practitioner.user.lastName}`,
      subtitle: `${consent.practitioner.specialty} · ${consent.facility?.name ?? 'Verified Practitioner'}`,
    };
  }
  if (consent.facility) {
    return {
      title: consent.facility.name,
      subtitle: `Facility (${consent.facility.code})`,
    };
  }
  return {
    title: `${consent.granteeIdentityId.slice(0, 12)}...`,
    subtitle: consent.granteeType,
  };
}

function isExpiringSoon(expiresAt: string): boolean {
  const diff = new Date(expiresAt).getTime() - Date.now();
  return diff > 0 && diff <= 48 * 60 * 60 * 1000;
}

export function PatientConsentPage() {
  const requestReauth = useMfaModalStore((s) => s.requestReauth);
  const consentsQuery = useMyConsents();
  const requestsQuery = useMyConsentRequests();
  const walletsQuery = useWallets();
  const [directorySearch, setDirectorySearch] = React.useState('');
  const directoryQuery = useDirectory(directorySearch);

  const prepareEip712 = usePrepareConsentEip712Mutation();
  const grantMutation = useGrantConsentMutation();
  const revokeMutation = useRevokeConsentMutation();
  const respondReqMutation = useRespondConsentRequestMutation();

  const ensureRecentMfa = React.useCallback(
    () => requestReauth('Verify MFA to sign this consent transaction with your managed wallet.'),
    [requestReauth],
  );

  const wallets = walletsQuery.data ?? [];
  const activeWallets = React.useMemo(
    () => wallets.filter((w) => w.status === 'ACTIVE'),
    [wallets],
  );

  const signerState = useSigner({
    wallets,
    ensureRecentMfa,
  });

  const showSigningWalletStep = activeWallets.length > 1 || signerState.externalWalletsEnabled;

  // Tabs & Wizard State
  const [activeTab, setActiveTab] = React.useState('active');
  const [wizardOpen, setWizardOpen] = React.useState(false);
  const [wizardStep, setWizardStep] = React.useState(0);
  const [selectedGrantee, setSelectedGrantee] = React.useState<GranteeSelection | null>(null);
  const [scopeMask, setScopeMask] = React.useState<number>(FULL_TREATMENT_MASK);
  const [expiryPreset, setExpiryPreset] = React.useState<ExpiryPreset>('30d');
  const [customExpiryDate, setCustomExpiryDate] = React.useState('');
  const [purpose, setPurpose] = React.useState('Clinical consultation and care coordination');
  const [txStatus, setTxStatus] = React.useState<TxProgressState>('IDLE');
  const [txHash, setTxHash] = React.useState<string | null>(null);
  const [txError, setTxError] = React.useState<string | null>(null);

  // Revoke & Edit dialogs
  const [revokeTarget, setRevokeTarget] = React.useState<ConsentItem | null>(null);
  const [editTarget, setEditTarget] = React.useState<ConsentItem | null>(null);
  const [editScopes, setEditScopes] = React.useState<number>(0);
  const [editPreset, setEditPreset] = React.useState<ExpiryPreset>('30d');
  const [editPurpose, setEditPurpose] = React.useState('Updated clinical access scopes');

  const wizardSteps = React.useMemo(() => {
    const base = [
      { id: 'grantee', label: 'Provider / Facility' },
      { id: 'scopes', label: 'Scopes' },
      { id: 'duration', label: 'Duration & Purpose' },
    ];
    if (showSigningWalletStep) {
      base.push({ id: 'wallet', label: 'Signing Wallet' });
    }
    base.push({ id: 'review', label: 'Review & Sign' });
    return base;
  }, [showSigningWalletStep]);

  const currentStepId = wizardSteps[wizardStep]?.id ?? 'grantee';

  const openWizard = (template?: ConsentTemplate) => {
    setSelectedGrantee(null);
    setScopeMask(template ? template.scopeMask : FULL_TREATMENT_MASK);
    setExpiryPreset(template ? template.expiryPreset : '30d');
    setCustomExpiryDate('');
    setPurpose(template ? template.purpose : 'Clinical consultation and care coordination');
    setWizardStep(0);
    setTxStatus('IDLE');
    setTxHash(null);
    setTxError(null);
    signerState.clearError();
    setWizardOpen(true);
  };

  const computeCustomExpiryUnix = (): number | undefined => {
    if (expiryPreset !== 'custom' || !customExpiryDate) return undefined;
    const ms = new Date(`${customExpiryDate}T23:59:59Z`).getTime();
    return Number.isNaN(ms) ? undefined : Math.floor(ms / 1000);
  };

  const handleConfirmGrant = async () => {
    if (!selectedGrantee) return;
    setTxError(null);
    setTxHash(null);

    const activeSigner = signerState.activeSigner;
    const signingMode = activeSigner?.type === 'EXTERNAL' ? 'EXTERNAL' : 'MANAGED';
    const customUnix = computeCustomExpiryUnix();

    if (expiryPreset === 'custom' && (!customUnix || customUnix <= Math.floor(Date.now() / 1000))) {
      setTxError('Please choose a future custom expiration date.');
      return;
    }

    try {
      setTxStatus('PENDING');

      if (signingMode === 'EXTERNAL' && activeSigner) {
        const prepared = await prepareEip712.mutateAsync({
          granteeIdentityId: selectedGrantee.identityId,
          scopeMask,
          expiryPreset,
          ...(customUnix ? { expiresAt: customUnix } : {}),
          purpose,
        });

        setTxStatus('SUBMITTED');
        const signature = await activeSigner.signTypedData(
          prepared.domain,
          prepared.types,
          prepared.message,
        );

        const consent = await grantMutation.mutateAsync({
          granteeIdentityId: selectedGrantee.identityId,
          scopeMask,
          expiryPreset,
          ...(customUnix ? { expiresAt: customUnix } : {}),
          purpose,
          signingMode: 'EXTERNAL',
          signature,
          signerAddress: activeSigner.address,
          deadline: prepared.deadline,
        });

        setTxHash(consent.txHash);
        setTxStatus('CONFIRMED');
        toast({
          title: 'Consent granted via external wallet',
          description: 'Signed with your external wallet and anchored on-chain.',
          variant: 'success',
        });
      } else {
        const verified = await ensureRecentMfa();
        if (!verified) {
          setTxStatus('IDLE');
          return;
        }
        setTxStatus('SUBMITTED');
        const consent = await grantMutation.mutateAsync({
          granteeIdentityId: selectedGrantee.identityId,
          scopeMask,
          expiryPreset,
          ...(customUnix ? { expiresAt: customUnix } : {}),
          purpose,
          signingMode: 'MANAGED',
        });
        setTxHash(consent.txHash);
        setTxStatus('CONFIRMED');
        toast({
          title: 'Consent granted on-chain',
          description: `Access granted to ${selectedGrantee.label}.`,
          variant: 'success',
        });
      }
    } catch (err: unknown) {
      const msg =
        err instanceof SignerError ? err.message : mapApiError(err).message;
      setTxError(msg);
      setTxStatus('FAILED');
      toast({ title: 'Consent grant failed', description: msg, variant: 'danger' });
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    const ok = await requestReauth('Verify MFA to revoke this consent on-chain.');
    if (!ok) return;
    try {
      await revokeMutation.mutateAsync(revokeTarget.id);
      toast({ title: 'Consent revoked', variant: 'success' });
      setRevokeTarget(null);
    } catch (err: unknown) {
      toast({ title: 'Revoke failed', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  const handleSaveEdit = async () => {
    if (!editTarget || editScopes <= 0) return;
    const ok = await requestReauth('Verify MFA to update consent scopes & expiry on-chain.');
    if (!ok) return;
    try {
      await grantMutation.mutateAsync({
        granteeIdentityId: editTarget.granteeIdentityId,
        scopeMask: editScopes,
        expiryPreset: editPreset,
        purpose: editPurpose.trim() || 'Updated clinical access',
        signingMode: 'MANAGED',
      });
      toast({
        title: 'Consent updated',
        description: 'New scopes and expiry have been anchored on-chain.',
        variant: 'success',
      });
      setEditTarget(null);
    } catch (err: unknown) {
      toast({ title: 'Update failed', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  const handleRequestDecision = async (requestId: string, decision: 'APPROVE' | 'DENY') => {
    const ok = await requestReauth(
      `Verify MFA to ${decision === 'APPROVE' ? 'approve' : 'deny'} this consent request.`,
    );
    if (!ok) return;
    try {
      await respondReqMutation.mutateAsync({ requestId, decision });
      toast({
        title: decision === 'APPROVE' ? 'Consent request approved' : 'Consent request denied',
        variant: decision === 'APPROVE' ? 'success' : 'info',
      });
    } catch (err: unknown) {
      toast({ title: 'Action failed', description: mapApiError(err).message, variant: 'danger' });
    }
  };

  if (consentsQuery.isLoading || requestsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (consentsQuery.isError || requestsQuery.isError) {
    const err = consentsQuery.error ?? requestsQuery.error;
    return (
      <ErrorState
        title="Unable to load Consent Center"
        description={mapApiError(err).message}
        onRetry={() => {
          void consentsQuery.refetch();
          void requestsQuery.refetch();
        }}
      />
    );
  }

  const allConsents = consentsQuery.data ?? [];
  const activeConsents = allConsents.filter(
    (c) => !c.revokedAt && new Date(c.expiresAt) > new Date(),
  );
  const historyConsents = allConsents.filter(
    (c) => Boolean(c.revokedAt) || new Date(c.expiresAt) <= new Date(),
  );
  const expiringSoonCount = activeConsents.filter((c) => isExpiringSoon(c.expiresAt)).length;
  const requests = requestsQuery.data ?? [];
  const pendingRequests = requests.filter((r) => r.status === 'PENDING');

  const canAdvanceStep = (): boolean => {
    if (currentStepId === 'grantee') return Boolean(selectedGrantee);
    if (currentStepId === 'scopes') return scopeMask > 0;
    if (currentStepId === 'duration') {
      if (purpose.trim().length < 3) return false;
      if (expiryPreset === 'custom') return Boolean(customExpiryDate);
      return true;
    }
    return true;
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Consent Center</h1>
          <p className="text-[13px] text-muted">
            Control which clinicians and facilities can decrypt your records — every grant and revocation is signed on-chain.
          </p>
        </div>
        <Button
          onClick={() => {
            openWizard();
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Grant New Consent</span>
        </Button>
      </div>

      {/* Expiring soon warning */}
      {expiringSoonCount > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-warning/40 bg-warning-soft/50 px-4 py-2.5 text-[13px] text-text"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" />
            <span>
              <strong>{expiringSoonCount}</strong> active{' '}
              {expiringSoonCount === 1 ? 'consent expires' : 'consents expire'} within 48 hours.
            </span>
          </div>
          <span className="text-[12px] text-muted">
            Use Edit on any active consent to renew access.
          </span>
        </div>
      ) : null}

      {/* Quick Templates */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[15px]">
            <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Quick Consent Templates</span>
          </CardTitle>
          <CardDescription>Pre-fill scopes and expiry for common clinical visits.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {CONSENT_TEMPLATES.map((tpl) => (
            <div
              key={tpl.id}
              className="flex flex-col justify-between gap-2 rounded-control border border-border bg-surface-subtle/40 p-3 sm:flex-row sm:items-center"
            >
              <div>
                <p className="text-[13px] font-semibold text-text">{tpl.label}</p>
                <p className="text-[12px] text-muted">{tpl.description}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  openWizard(tpl);
                }}
              >
                Use template
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Main Tabs: Active / Requests / History */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="active">
            Active <Badge variant="primary" className="ms-1.5 text-[10px]">{activeConsents.length}</Badge>
          </TabsTrigger>
          <TabsTrigger value="requests">
            Requests{' '}
            <Badge
              variant={pendingRequests.length > 0 ? 'warning' : 'default'}
              className="ms-1.5 text-[10px]"
            >
              {pendingRequests.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="history">
            History <Badge variant="default" className="ms-1.5 text-[10px]">{historyConsents.length}</Badge>
          </TabsTrigger>
        </TabsList>

        {/* ACTIVE */}
        <TabsContent value="active" className="space-y-3">
          {activeConsents.length === 0 ? (
            <EmptyState
              title="No active consents"
              description="No providers or facilities currently hold consent to access your clinical records."
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    openWizard();
                  }}
                >
                  Grant Consent
                </Button>
              }
            />
          ) : (
            activeConsents.map((c) => {
              const info = getGranteeDisplay(c);
              const expiring = isExpiringSoon(c.expiresAt);
              return (
                <Card key={c.id} className={expiring ? 'border-warning/50' : undefined}>
                  <CardContent className="space-y-3 pt-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[15px] font-semibold text-text">{info.title}</h3>
                          {expiring ? (
                            <Badge variant="warning">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              <span>Expiring soon</span>
                            </Badge>
                          ) : null}
                          {hasScope(c.scopeMask, ConsentScope.SENSITIVE) ? (
                            <Badge variant="warning">Includes SENSITIVE</Badge>
                          ) : null}
                        </div>
                        <p className="text-[12px] text-muted">{info.subtitle}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setEditTarget(c);
                            setEditScopes(c.scopeMask);
                            setEditPreset('30d');
                            setEditPurpose('Updated clinical access scopes');
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            setRevokeTarget(c);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Revoke</span>
                        </Button>
                      </div>
                    </div>

                    <ConsentChip scopeMask={c.scopeMask} expiresAt={c.expiresAt} />

                    <div className="flex flex-wrap items-center gap-3 border-t border-border pt-2.5 text-[12px] text-muted">
                      <span>Granted {formatLocalDate(c.createdAt)}</span>
                      {c.grantedBySigner ? (
                        <span className="inline-flex items-center gap-1">
                          <span>Signed by:</span>
                          <AddressDisplay address={c.grantedBySigner} />
                        </span>
                      ) : null}
                      <TxLink txHash={c.txHash} />
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>

        {/* REQUESTS */}
        <TabsContent value="requests" className="space-y-3">
          {requests.length === 0 ? (
            <EmptyState
              title="No consent requests"
              description="When a clinician or facility requests access to your records, you can review the exact scopes and purpose here."
            />
          ) : (
            requests.map((req) => (
              <Card key={req.id}>
                <CardContent className="space-y-3 pt-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-text">
                          {req.requester
                            ? `${req.requester.firstName} ${req.requester.lastName}`
                            : req.requesterIdentityId.slice(0, 12)}
                        </h3>
                        <Badge
                          variant={
                            req.status === 'PENDING'
                              ? 'warning'
                              : req.status === 'APPROVED'
                                ? 'success'
                                : 'danger'
                          }
                        >
                          {req.status}
                        </Badge>
                      </div>
                      <p className="text-[12px] text-muted">
                        {req.requester?.role ?? 'CLINICIAN'}
                        {req.facility ? ` · ${req.facility.name}` : ''} · Requested{' '}
                        {formatLocalDate(req.createdAt)}
                      </p>
                    </div>

                    {req.status === 'PENDING' ? (
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          loading={respondReqMutation.isPending}
                          onClick={() => {
                            void handleRequestDecision(req.id, 'APPROVE');
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Approve</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={respondReqMutation.isPending}
                          onClick={() => {
                            void handleRequestDecision(req.id, 'DENY');
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Deny</span>
                        </Button>
                      </div>
                    ) : null}
                  </div>

                  <div className="rounded-control border border-border bg-surface-subtle/50 p-3 text-[13px]">
                    <p className="font-medium text-text">Why access is being requested</p>
                    <p className="mt-0.5 text-muted">{req.purpose}</p>
                  </div>

                  <div>
                    <p className="mb-1.5 text-[12px] font-medium text-muted">
                      Exact scopes requested (valid until {formatLocalDate(req.expiresAt)}):
                    </p>
                    <ConsentChip scopeMask={req.scopeMask} expiresAt={req.expiresAt} />
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        {/* HISTORY */}
        <TabsContent value="history" className="space-y-3">
          {historyConsents.length === 0 ? (
            <EmptyState
              title="No historical consents"
              description="Revoked and expired consents remain permanently auditable here."
            />
          ) : (
            historyConsents.map((c) => {
              const info = getGranteeDisplay(c);
              return (
                <Card key={c.id} className="opacity-90">
                  <CardContent className="space-y-2.5 pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[14px] font-semibold text-text">{info.title}</h3>
                        <p className="text-[12px] text-muted">{info.subtitle}</p>
                      </div>
                      <Badge variant={c.revokedAt ? 'danger' : 'default'}>
                        {c.revokedAt
                          ? `Revoked ${formatLocalDate(c.revokedAt)}`
                          : `Expired ${formatLocalDate(c.expiresAt)}`}
                      </Badge>
                    </div>
                    <ConsentChip
                      scopeMask={c.scopeMask}
                      expiresAt={c.expiresAt}
                      revoked={Boolean(c.revokedAt)}
                    />
                    <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted">
                      <span>Granted {formatLocalDate(c.createdAt)}</span>
                      {c.grantedBySigner ? <AddressDisplay address={c.grantedBySigner} /> : null}
                      <TxLink txHash={c.txHash} />
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>
      </Tabs>

      {/* GRANT CONSENT WIZARD DIALOG */}
      <Dialog open={wizardOpen} onOpenChange={setWizardOpen}>
        <DialogContent
          className="max-h-[90vh] max-w-2xl overflow-y-auto"
          title="Grant Clinical Access Consent"
          description="Choose who can access your records, what scopes they can view, and for how long."
        >
          <div className="space-y-5">
            <Stepper steps={wizardSteps} currentIndex={wizardStep} />

            {/* Step 1: Provider or Facility */}
            {currentStepId === 'grantee' ? (
              <div className="space-y-3">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
                    aria-hidden="true"
                  />
                  <Input
                    value={directorySearch}
                    onChange={(e) => {
                      setDirectorySearch(e.target.value);
                    }}
                    placeholder="Search verified practitioners or facilities..."
                    aria-label="Search providers or facilities"
                    className="ps-8"
                  />
                </div>

                {directoryQuery.isLoading ? (
                  <Skeleton className="h-32 w-full" />
                ) : (
                  <div className="max-h-64 space-y-3 overflow-y-auto pe-1">
                    <div>
                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                        Verified Practitioners
                      </p>
                      <div className="space-y-1.5">
                        {(directoryQuery.data?.practitioners ?? []).map((p) => {
                          const active = selectedGrantee?.identityId === p.identityId;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                setSelectedGrantee({
                                  identityId: p.identityId,
                                  label: p.name,
                                  subtitle: `${p.specialty} · ${p.facilityName}`,
                                  kind: 'PRACTITIONER',
                                });
                              }}
                              className={`flex w-full items-center justify-between rounded-control border px-3 py-2 text-start text-[13px] transition-colors ${
                                active
                                  ? 'border-primary bg-primary-soft/50'
                                  : 'border-border bg-surface hover:bg-surface-subtle'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <Stethoscope className="h-4 w-4 text-primary" aria-hidden="true" />
                                <span>
                                  <strong className="block text-text">{p.name}</strong>
                                  <span className="text-[12px] text-muted">
                                    {p.specialty} · {p.facilityName}
                                  </span>
                                </span>
                              </span>
                              <Badge variant="default">{p.regulator}</Badge>
                            </button>
                          );
                        })}
                        {(directoryQuery.data?.practitioners ?? []).length === 0 ? (
                          <p className="text-[12px] text-muted">No matching practitioners found.</p>
                        ) : null}
                      </div>
                    </div>

                    <div>
                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                        Verified Facilities
                      </p>
                      <div className="space-y-1.5">
                        {(directoryQuery.data?.facilities ?? []).map((f) => {
                          const active = selectedGrantee?.identityId === f.identityId;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => {
                                setSelectedGrantee({
                                  identityId: f.identityId,
                                  label: f.name,
                                  subtitle: `${f.type} · ${f.state}`,
                                  kind: 'FACILITY',
                                });
                              }}
                              className={`flex w-full items-center justify-between rounded-control border px-3 py-2 text-start text-[13px] transition-colors ${
                                active
                                  ? 'border-primary bg-primary-soft/50'
                                  : 'border-border bg-surface hover:bg-surface-subtle'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <Building2 className="h-4 w-4 text-chain" aria-hidden="true" />
                                <span>
                                  <strong className="block text-text">{f.name}</strong>
                                  <span className="text-[12px] text-muted">
                                    {f.code} · {f.state}
                                  </span>
                                </span>
                              </span>
                              <Badge variant="default">{f.type}</Badge>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {/* Step 2: Scopes */}
            {currentStepId === 'scopes' ? (
              <div className="space-y-3">
                <ScopePicker value={scopeMask} onChange={setScopeMask} />
                {hasScope(scopeMask, ConsentScope.SENSITIVE) ? (
                  <p className="rounded-control border border-warning/40 bg-warning-soft/50 p-2.5 text-[12px] text-text">
                    <strong>Sensitive scope selected:</strong> HIV, STI, and mental health diagnoses will be visible to {selectedGrantee?.label}.
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Step 3: Duration & Purpose */}
            {currentStepId === 'duration' ? (
              <div className="space-y-4">
                <div>
                  <Label>Access Duration</Label>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {(['24h', '7d', '30d', '90d', 'custom'] as const).map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        size="sm"
                        variant={expiryPreset === preset ? 'primary' : 'secondary'}
                        onClick={() => {
                          setExpiryPreset(preset);
                        }}
                      >
                        {preset === 'custom' ? 'Custom date' : preset}
                      </Button>
                    ))}
                  </div>
                </div>

                {expiryPreset === 'custom' ? (
                  <div>
                    <Label htmlFor="consent-custom-expiry">Expires on</Label>
                    <Input
                      id="consent-custom-expiry"
                      type="date"
                      value={customExpiryDate}
                      onChange={(e) => {
                        setCustomExpiryDate(e.target.value);
                      }}
                    />
                  </div>
                ) : null}

                <div>
                  <Label htmlFor="consent-purpose">Purpose of Access</Label>
                  <Textarea
                    id="consent-purpose"
                    rows={3}
                    value={purpose}
                    onChange={(e) => {
                      setPurpose(e.target.value);
                    }}
                    placeholder="e.g., Outpatient consultation at Lagos Teaching Hospital"
                  />
                </div>
              </div>
            ) : null}

            {/* Step 4 (Conditional): Signing Wallet */}
            {currentStepId === 'wallet' ? (
              <div className="space-y-3">
                <p className="text-[13px] text-muted">
                  Choose which linked wallet signs this consent authorization. Gas is always sponsored by VitaLedger.
                </p>

                <div className="space-y-2">
                  {signerState.signers.map((s) => {
                    const selected = signerState.selectedSignerId === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          signerState.selectSigner(s.id);
                        }}
                        className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-control border p-3 text-start transition-colors ${
                          selected
                            ? 'border-primary bg-primary-soft/40'
                            : 'border-border bg-surface hover:bg-surface-subtle'
                        }`}
                      >
                        <WalletChip
                          address={s.address}
                          type={s.type}
                          status="ACTIVE"
                          isPrimary={s.isPrimary}
                          label={s.label}
                        />
                        <Badge variant={selected ? 'primary' : 'default'}>
                          {selected ? 'Selected' : 'Select'}
                        </Badge>
                      </button>
                    );
                  })}
                </div>

                {signerState.externalWalletsEnabled ? (
                  <div className="rounded-control border border-border bg-surface-subtle/50 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[13px] font-medium text-text">
                        <Wallet className="h-4 w-4 text-chain" aria-hidden="true" />
                        <span>Sign with External Wallet (MetaMask / EIP-1193)</span>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={signerState.connecting}
                        onClick={() => {
                          void signerState.connectExternalWallet(false);
                        }}
                      >
                        Connect External Wallet
                      </Button>
                    </div>
                    {signerState.error ? (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-danger"
                      >
                        <span>{signerState.error.message}</span>
                        {signerState.error.code === 'WRONG_NETWORK' ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              void signerState.switchToExpectedNetwork();
                            }}
                          >
                            Switch Network
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Final Step: Review & Confirm */}
            {currentStepId === 'review' ? (
              <div className="space-y-4">
                <div className="rounded-card border border-border bg-surface-subtle/40 p-3.5 space-y-2 text-[13px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Grantee</span>
                    <span className="font-semibold text-text">{selectedGrantee?.label}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Duration</span>
                    <span className="font-medium text-text">
                      {expiryPreset === 'custom' ? customExpiryDate : expiryPreset}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Purpose</span>
                    <span className="text-end text-text">{purpose}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Signing Method</span>
                    <Badge variant={signerState.activeSigner?.type === 'EXTERNAL' ? 'chain' : 'primary'}>
                      {signerState.activeSigner?.type === 'EXTERNAL'
                        ? 'External Wallet (EIP-712)'
                        : 'Managed Wallet (MFA)'}
                    </Badge>
                  </div>
                </div>

                <ConsentChip
                  scopeMask={scopeMask}
                  expiresAt={new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}
                />

                {txStatus !== 'IDLE' ? (
                  <TxProgress
                    status={txStatus}
                    txHash={txHash}
                    error={txError}
                    label="Consent Authorization Transaction"
                  />
                ) : null}
              </div>
            ) : null}

            {/* Wizard Footer Buttons */}
            <div className="flex items-center justify-between border-t border-border pt-3">
              <Button
                type="button"
                variant="secondary"
                disabled={wizardStep === 0 || txStatus === 'PENDING' || txStatus === 'SUBMITTED'}
                onClick={() => {
                  setWizardStep((s) => Math.max(0, s - 1));
                }}
              >
                Back
              </Button>

              {txStatus === 'CONFIRMED' ? (
                <Button
                  type="button"
                  onClick={() => {
                    setWizardOpen(false);
                  }}
                >
                  Done
                </Button>
              ) : currentStepId === 'review' ? (
                <Button
                  type="button"
                  loading={txStatus === 'PENDING' || txStatus === 'SUBMITTED'}
                  onClick={() => {
                    void handleConfirmGrant();
                  }}
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Confirm &amp; Sign Consent</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={!canAdvanceStep()}
                  onClick={() => {
                    setWizardStep((s) => Math.min(wizardSteps.length - 1, s + 1));
                  }}
                >
                  Continue
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* EDIT CONSENT DIALOG */}
      <Dialog
        open={Boolean(editTarget)}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
      >
        <DialogContent
          className="max-h-[90vh] max-w-xl overflow-y-auto"
          title="Edit Consent Scopes & Expiry"
          description={
            editTarget
              ? `Update scopes and expiration for ${getGranteeDisplay(editTarget).title}.`
              : undefined
          }
        >
          <div className="space-y-4">
            <ScopePicker value={editScopes} onChange={setEditScopes} />
            <div>
              <Label>New Duration</Label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {(['24h', '7d', '30d', '90d'] as const).map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    size="sm"
                    variant={editPreset === preset ? 'primary' : 'secondary'}
                    onClick={() => {
                      setEditPreset(preset);
                    }}
                  >
                    {preset}
                  </Button>
                ))}
              </div>
            </div>
            <div>
              <Label htmlFor="edit-consent-purpose">Reason / Purpose</Label>
              <Input
                id="edit-consent-purpose"
                value={editPurpose}
                onChange={(e) => {
                  setEditPurpose(e.target.value);
                }}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setEditTarget(null);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={editScopes <= 0}
                loading={grantMutation.isPending}
                onClick={() => {
                  void handleSaveEdit();
                }}
              >
                Save &amp; Anchor
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* REVOKE CONFIRM DIALOG */}
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
        title="Revoke Clinical Access Consent?"
        description={
          revokeTarget
            ? `Revoking consent for ${getGranteeDisplay(revokeTarget).title} immediately blocks further decryption of your records and is recorded on-chain.`
            : ''
        }
        confirmLabel="Revoke Consent"
        destructive
        loading={revokeMutation.isPending}
        onConfirm={handleRevoke}
      />
    </div>
  );
}


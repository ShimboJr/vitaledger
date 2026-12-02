import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TypedDataDomain, TypedDataField } from 'ethers';
import {
  AlertTriangle,
  Clock,
  Edit3,
  Info,
  Link2,
  ShieldAlert,
  Star,
  Trash2,
  Wallet as WalletIcon,
  XCircle,
} from 'lucide-react';
import { apiClient, mapApiError } from '@/api/client';
import { useWallets } from '@/api/hooks';
import { useMyWalletRecoveries, useWalletActivity } from '@/api/patient.hooks';
import {
  AddressDisplay,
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
  Dialog,
  DialogContent,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Skeleton,
  Timeline,
} from '@/components/ui';
import { getWebEnv } from '@/config/env';
import { formatLocalDate } from '@/i18n';
import { loadInjectedSigner, SignerError, type WalletSummary } from '@/lib/signer';
import { useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

interface DetailedWallet extends WalletSummary {
  linkTxHash?: string | null;
  linkedAt?: string | null;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  createdAt?: string;
}

interface LinkChallengeResponse {
  challengeId: string;
  nonce: string;
  message: string;
  expiresAt: string;
  eip712: {
    domain: TypedDataDomain;
    types: Record<string, TypedDataField[]>;
    value: {
      identityId: string;
      wallet: string;
      nonce: string;
      deadline: number;
    };
  } | null;
}

export function PatientWalletsPage() {
  const qc = useQueryClient();
  const requestReauth = useMfaModalStore((s) => s.requestReauth);
  const { featureExternalWallets, chainId } = getWebEnv();

  const walletsQuery = useWallets();
  const activityQuery = useWalletActivity();
  const recoveriesQuery = useMyWalletRecoveries();

  // Rename state
  const [renameTarget, setRenameTarget] = React.useState<DetailedWallet | null>(null);
  const [newLabel, setNewLabel] = React.useState('');

  // Unlink state
  const [unlinkTarget, setUnlinkTarget] = React.useState<DetailedWallet | null>(null);
  const [replacementId, setReplacementId] = React.useState('');
  const [unlinkReason, setUnlinkReason] = React.useState('');

  // External Wallet Link modal state (rendered ONLY when featureExternalWallets === true)
  const [linkModalOpen, setLinkModalOpen] = React.useState(false);
  const [linkLabel, setLinkLabel] = React.useState('My External Wallet');
  const [linkTxState, setLinkTxState] = React.useState<TxProgressState>('IDLE');
  const [linkTxHash, setLinkTxHash] = React.useState<string | null>(null);
  const [linkError, setLinkError] = React.useState<string | null>(null);
  const [wrongNetwork, setWrongNetwork] = React.useState(false);

  // Recovery form
  const [recoveryAddress, setRecoveryAddress] = React.useState('');
  const [recoveryReason, setRecoveryReason] = React.useState('');

  const wallets = (walletsQuery.data ?? []) as DetailedWallet[];
  const activeWallets = wallets.filter((w) => w.status === 'ACTIVE');

  const renameMutation = useMutation({
    mutationFn: async () => {
      if (!renameTarget) return;
      await apiClient.patch(`/wallets/${renameTarget.id}`, { label: newLabel.trim() });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['wallets'] });
      toast({ title: 'Wallet label updated', variant: 'success' });
      setRenameTarget(null);
    },
    onError: (err: unknown) => {
      toast({ title: 'Rename failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const setPrimaryMutation = useMutation({
    mutationFn: async (walletId: string) => {
      const ok = await requestReauth('Verify MFA to change your primary signing wallet.');
      if (!ok) return false;
      await apiClient.post(`/wallets/${walletId}/primary`);
      return true;
    },
    onSuccess: (done) => {
      if (done) {
        void qc.invalidateQueries({ queryKey: ['wallets'] });
        toast({ title: 'Primary wallet updated on-chain', variant: 'success' });
      }
    },
    onError: (err: unknown) => {
      toast({
        title: 'Unable to set primary wallet',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const unlinkMutation = useMutation({
    mutationFn: async () => {
      if (!unlinkTarget) return false;
      const ok = await requestReauth('Verify MFA to unlink this wallet from your identity.');
      if (!ok) return false;
      await apiClient.delete(`/wallets/${unlinkTarget.id}`, {
        data: {
          ...(unlinkTarget.isPrimary && replacementId
            ? { replacementPrimaryWalletId: replacementId }
            : {}),
          ...(unlinkReason.trim().length >= 3 ? { reason: unlinkReason.trim() } : {}),
        },
      });
      return true;
    },
    onSuccess: (done) => {
      if (done) {
        void qc.invalidateQueries({ queryKey: ['wallets'] });
        toast({ title: 'Wallet unlinked on-chain', variant: 'info' });
        setUnlinkTarget(null);
        setReplacementId('');
        setUnlinkReason('');
      }
    },
    onError: (err: unknown) => {
      toast({
        title: 'Unable to unlink wallet',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const requestRecoveryMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/wallets/recovery/request', {
        newAddress: recoveryAddress.trim(),
        ...(recoveryReason.trim().length >= 5 ? { reason: recoveryReason.trim() } : {}),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['wallets', 'recoveries'] });
      setRecoveryAddress('');
      setRecoveryReason('');
      toast({
        title: 'Wallet recovery initiated',
        description: 'A mandatory 48-hour cooling-off period has started. You can cancel anytime.',
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Recovery request failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const cancelRecoveryMutation = useMutation({
    mutationFn: async (recoveryId: string) => {
      await apiClient.post(`/wallets/recovery/${recoveryId}/cancel`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['wallets', 'recoveries'] });
      toast({ title: 'Wallet recovery cancelled', variant: 'info' });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Cancel failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const handleLinkExternalWallet = async () => {
    setLinkError(null);
    setWrongNetwork(false);
    setLinkTxHash(null);

    try {
      const mfaOk = await requestReauth('Verify MFA to link an external wallet to your identity.');
      if (!mfaOk) return;

      setLinkTxState('PENDING');
      const InjectedSigner = await loadInjectedSigner();
      const signer = await InjectedSigner.connect({
        expectedChainId: chainId,
        autoSwitchChain: false,
      });

      const challengeRes = await apiClient.post<LinkChallengeResponse>('/wallets/link/challenge', {
        address: signer.address,
        chainId,
      });
      const challenge = challengeRes.data;
      if (!challenge.eip712) {
        throw new Error('Chain contracts are not configured for external wallet linking.');
      }

      const siweSignature = await signer.signMessage(challenge.message);
      const eip712Signature = await signer.signTypedData(
        challenge.eip712.domain,
        challenge.eip712.types,
        challenge.eip712.value,
      );

      setLinkTxState('SUBMITTED');
      const verifyRes = await apiClient.post<{ wallet: DetailedWallet }>('/wallets/link/verify', {
        challengeId: challenge.challengeId,
        address: signer.address,
        siweSignature,
        eip712Signature,
        deadline: challenge.eip712.value.deadline,
        label: linkLabel.trim() || 'External Wallet',
      });

      setLinkTxHash(verifyRes.data.wallet.linkTxHash ?? null);
      setLinkTxState('CONFIRMED');
      void qc.invalidateQueries({ queryKey: ['wallets'] });
      toast({ title: 'External wallet linked on-chain', variant: 'success' });
    } catch (err: unknown) {
      if (err instanceof SignerError && err.code === 'WRONG_NETWORK') {
        setWrongNetwork(true);
      }
      const msg = err instanceof SignerError ? err.message : mapApiError(err).message;
      setLinkError(msg);
      setLinkTxState('FAILED');
    }
  };

  if (walletsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (walletsQuery.isError) {
    return (
      <ErrorState
        title="Unable to load wallets"
        description={mapApiError(walletsQuery.error).message}
        onRetry={() => {
          void walletsQuery.refetch();
        }}
      />
    );
  }

  const activity = activityQuery.data ?? [];
  const recoveries = recoveriesQuery.data ?? [];
  const isLastActiveWallet = activeWallets.length <= 1;
  const replacementCandidates = activeWallets.filter((w) => w.id !== unlinkTarget?.id);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Wallets</h1>
          <p className="text-[13px] text-muted">
            Your cryptographic identity holds one or more signing wallets linked on-chain.
          </p>
        </div>
        {featureExternalWallets ? (
          <Button
            onClick={() => {
              setLinkTxState('IDLE');
              setLinkTxHash(null);
              setLinkError(null);
              setWrongNetwork(false);
              setLinkModalOpen(true);
            }}
          >
            <Link2 className="h-4 w-4" aria-hidden="true" />
            <span>Link External Wallet</span>
          </Button>
        ) : null}
      </div>

      {/* Plain-language explainer */}
      <Card className="border-primary/30 bg-primary-soft/30">
        <CardContent className="flex items-start gap-3 py-3.5 text-[13px] text-text">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">
              Your VitaLedger wallet is created for you and used to sign consents. You never pay gas.
            </p>
            {!featureExternalWallets ? (
              <p className="text-[12px] text-muted">
                Your account uses a VitaLedger managed wallet protected by envelope encryption and MFA. External wallet linking is currently turned off in this environment.
              </p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Wallet List */}
      {wallets.length === 0 ? (
        <EmptyState
          title="No wallets linked yet"
          description="A system-managed wallet is automatically created when your identity is registered."
        />
      ) : (
        <div className="space-y-3">
          {wallets.map((w) => {
            const isActive = w.status === 'ACTIVE';
            const unlinkDisabled = !isActive || isLastActiveWallet;
            return (
              <Card key={w.id}>
                <CardContent className="space-y-3 pt-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <WalletChip
                      address={w.address}
                      type={w.type}
                      status={w.status}
                      isPrimary={w.isPrimary}
                      label={w.label}
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setRenameTarget(w);
                          setNewLabel(w.label ?? '');
                        }}
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Rename</span>
                      </Button>
                      {isActive && !w.isPrimary ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={setPrimaryMutation.isPending}
                          onClick={() => {
                            setPrimaryMutation.mutate(w.id);
                          }}
                        >
                          <Star className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Set Primary</span>
                        </Button>
                      ) : null}
                      {isActive ? (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={unlinkDisabled}
                          title={
                            isLastActiveWallet
                              ? 'Cannot unlink your last active wallet'
                              : 'Unlink this wallet'
                          }
                          onClick={() => {
                            setUnlinkTarget(w);
                            setReplacementId('');
                            setUnlinkReason('');
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Unlink</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {isActive && isLastActiveWallet ? (
                    <p className="text-[12px] text-muted">
                      Your last active wallet cannot be unlinked so you always retain signing access to your health identity.
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-4 border-t border-border pt-2.5 text-[12px] text-muted">
                    <span>
                      Linked: {w.linkedAt ? formatLocalDate(w.linkedAt) : w.createdAt ? formatLocalDate(w.createdAt) : '—'}
                    </span>
                    <span>
                      Last used: {w.lastUsedAt ? formatLocalDate(w.lastUsedAt) : 'Never'}
                    </span>
                    <TxLink txHash={w.linkTxHash} />
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Lost-Wallet Recovery & Pending Recoveries */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[15px]">
              <ShieldAlert className="h-4 w-4 text-warning" aria-hidden="true" />
              <span>Lost-Wallet Recovery</span>
            </CardTitle>
            <CardDescription>
              If you lose access to a wallet, request recovery to a new EVM address. A mandatory{' '}
              <strong>48-hour cooling-off period</strong> applies before execution so you can cancel any unauthorized attempt.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label htmlFor="rec-addr">Replacement Wallet Address (0x...)</Label>
              <Input
                id="rec-addr"
                value={recoveryAddress}
                onChange={(e) => {
                  setRecoveryAddress(e.target.value);
                }}
                placeholder="0x..."
                className="font-mono text-[12px]"
              />
            </div>
            <div>
              <Label htmlFor="rec-reason">Reason</Label>
              <Input
                id="rec-reason"
                value={recoveryReason}
                onChange={(e) => {
                  setRecoveryReason(e.target.value);
                }}
                placeholder="e.g., Lost hardware device"
              />
            </div>
            <Button
              variant="secondary"
              disabled={!/^0x[a-fA-F0-9]{40}$/.test(recoveryAddress.trim())}
              loading={requestRecoveryMutation.isPending}
              onClick={() => {
                requestRecoveryMutation.mutate();
              }}
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              <span>Start 48-Hour Recovery</span>
            </Button>

            {recoveries.length > 0 ? (
              <div className="space-y-2 border-t border-border pt-3">
                <p className="text-[12px] font-semibold text-text">Recovery Requests</p>
                {recoveries.map((rec) => {
                  const cancellable = rec.status === 'PENDING' || rec.status === 'APPROVED';
                  return (
                    <div
                      key={rec.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border bg-surface-subtle/50 p-2.5 text-[12px]"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              rec.status === 'CANCELLED'
                                ? 'default'
                                : rec.status === 'EXECUTED'
                                  ? 'success'
                                  : 'warning'
                            }
                          >
                            {rec.status}
                          </Badge>
                          <AddressDisplay address={rec.newAddress} />
                        </div>
                        <p className="text-muted">
                          Cooling-off ends: {formatLocalDate(rec.executeAfter, undefined, true)}
                        </p>
                      </div>
                      {cancellable ? (
                        <Button
                          size="sm"
                          variant="danger"
                          loading={cancelRecoveryMutation.isPending}
                          onClick={() => {
                            cancelRecoveryMutation.mutate(rec.id);
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Cancel Recovery</span>
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* Wallet Activity Timeline */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[15px]">
              <WalletIcon className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Wallet Activity Timeline</span>
            </CardTitle>
            <CardDescription>Audited signing, linking, primary switches, and recovery events.</CardDescription>
          </CardHeader>
          <CardContent>
            {activityQuery.isLoading ? (
              <Skeleton className="h-36 w-full" />
            ) : activity.length === 0 ? (
              <EmptyState
                title="No wallet activity yet"
                description="Every signature, link, and recovery event appears here."
              />
            ) : (
              <Timeline
                items={activity.slice(0, 12).map((a) => ({
                  id: String(a.seq),
                  title: a.action,
                  timestamp: formatLocalDate(a.createdAt),
                  badge: (
                    <Badge variant={a.outcome === 'SUCCESS' || a.outcome === 'ALLOWED' ? 'success' : 'danger'}>
                      {a.outcome}
                    </Badge>
                  ),
                  description: a.signerAddress ? <AddressDisplay address={a.signerAddress} /> : undefined,
                }))}
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Rename Label Dialog */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent title="Rename Wallet" description="Choose a friendly label for this wallet.">
          <div className="space-y-3">
            <div>
              <Label htmlFor="wallet-label-input">Wallet Label</Label>
              <Input
                id="wallet-label-input"
                value={newLabel}
                onChange={(e) => {
                  setNewLabel(e.target.value);
                }}
                placeholder="e.g., Personal Managed Wallet"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setRenameTarget(null);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={!newLabel.trim()}
                loading={renameMutation.isPending}
                onClick={() => {
                  renameMutation.mutate();
                }}
              >
                Save Label
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Unlink Wallet Dialog */}
      <Dialog
        open={Boolean(unlinkTarget)}
        onOpenChange={(open) => {
          if (!open) setUnlinkTarget(null);
        }}
      >
        <DialogContent
          title="Unlink Wallet from Identity"
          description="Unlinking revokes this wallet on-chain so it can no longer sign consents for your identity."
        >
          {unlinkTarget ? (
            <div className="space-y-3.5">
              <WalletChip
                address={unlinkTarget.address}
                type={unlinkTarget.type}
                status={unlinkTarget.status}
                isPrimary={unlinkTarget.isPrimary}
                label={unlinkTarget.label}
              />

              {unlinkTarget.isPrimary ? (
                <div className="space-y-2 rounded-control border border-warning/40 bg-warning-soft/40 p-3 text-[12px]">
                  <p className="flex items-center gap-1.5 font-semibold text-text">
                    <AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" />
                    <span>Primary wallet requires a replacement</span>
                  </p>
                  <p className="text-muted">
                    Select another active wallet to become your new primary wallet before unlinking this one.
                  </p>
                  <select
                    aria-label="Replacement primary wallet"
                    value={replacementId}
                    onChange={(e) => {
                      setReplacementId(e.target.value);
                    }}
                    className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
                  >
                    <option value="">Choose replacement primary wallet...</option>
                    {replacementCandidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label ?? c.type} ({c.address.slice(0, 10)}...)
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div>
                <Label htmlFor="unlink-reason">Reason (optional)</Label>
                <Input
                  id="unlink-reason"
                  value={unlinkReason}
                  onChange={(e) => {
                    setUnlinkReason(e.target.value);
                  }}
                  placeholder="e.g., Rotating device"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setUnlinkTarget(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  disabled={unlinkTarget.isPrimary && !replacementId}
                  loading={unlinkMutation.isPending}
                  onClick={() => {
                    unlinkMutation.mutate();
                  }}
                >
                  Confirm Unlink
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Link External Wallet Modal (ONLY when VITE_FEATURE_EXTERNAL_WALLETS=true) */}
      {featureExternalWallets ? (
        <Dialog open={linkModalOpen} onOpenChange={setLinkModalOpen}>
          <DialogContent
            title="Link External Wallet"
            description="Prove ownership with SIWE + EIP-712 LinkWallet signature. Gas is paid by VitaLedger."
          >
            <div className="space-y-4">
              <div>
                <Label htmlFor="ext-wallet-label">Wallet Label</Label>
                <Input
                  id="ext-wallet-label"
                  value={linkLabel}
                  onChange={(e) => {
                    setLinkLabel(e.target.value);
                  }}
                  placeholder="e.g., MetaMask Hardware"
                />
              </div>

              {linkTxState !== 'IDLE' ? (
                <TxProgress
                  status={linkTxState}
                  txHash={linkTxHash}
                  error={linkError}
                  label="Link External Wallet Transaction"
                />
              ) : null}

              {wrongNetwork ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void loadInjectedSigner().then(async (InjectedSigner) => {
                      const provider = InjectedSigner.getWindowProvider();
                      if (provider) {
                        await InjectedSigner.switchChain(provider, chainId);
                        setWrongNetwork(false);
                        setLinkError(null);
                      }
                    });
                  }}
                >
                  Switch Browser Wallet to Chain {chainId}
                </Button>
              ) : null}

              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setLinkModalOpen(false);
                  }}
                >
                  {linkTxState === 'CONFIRMED' ? 'Close' : 'Cancel'}
                </Button>
                {linkTxState !== 'CONFIRMED' ? (
                  <Button
                    loading={linkTxState === 'PENDING' || linkTxState === 'SUBMITTED'}
                    onClick={() => {
                      void handleLinkExternalWallet();
                    }}
                  >
                    <Link2 className="h-4 w-4" aria-hidden="true" />
                    <span>Connect &amp; Sign</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}


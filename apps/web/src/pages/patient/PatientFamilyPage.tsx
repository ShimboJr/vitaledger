import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConsentScope } from '@vitaledger/shared';
import { Plus, Trash2, UserCheck, Users } from 'lucide-react';
import { apiClient, mapApiError } from '@/api/client';
import { useDelegatedToMe, usePatientMe } from '@/api/patient.hooks';
import { ConsentChip, HashDisplay, ScopePicker, TxLink } from '@/components/blockchain';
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
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useActingProfileStore } from '@/stores/acting-profile.store';
import { useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function PatientFamilyPage() {
  const qc = useQueryClient();
  const requestReauth = useMfaModalStore((s) => s.requestReauth);
  const { actingFor, setActingFor } = useActingProfileStore();

  const meQuery = usePatientMe();
  const delegatedToMeQuery = useDelegatedToMe();

  const [addOpen, setAddOpen] = React.useState(false);
  const [delegateIdentityId, setDelegateIdentityId] = React.useState('');
  const [delegateName, setDelegateName] = React.useState('');
  const [relationship, setRelationship] = React.useState('Guardian');
  const [scopeMask, setScopeMask] = React.useState<number>(
    ConsentScope.DEMOGRAPHICS |
      ConsentScope.ALLERGIES |
      ConsentScope.MEDICATIONS |
      ConsentScope.IMMUNIZATIONS,
  );
  const [expiresAt, setExpiresAt] = React.useState(() => {
    const nextYear = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    return nextYear.toISOString().slice(0, 10);
  });
  const [revokeId, setRevokeId] = React.useState<string | null>(null);

  const addMutation = useMutation({
    mutationFn: async () => {
      if (!meQuery.data) throw new Error('Patient profile unavailable');
      const ok = await requestReauth('Verify MFA to authorize this family proxy or guardian.');
      if (!ok) return false;
      await apiClient.post(`/patients/${meQuery.data.id}/delegates`, {
        delegateIdentityId: delegateIdentityId.trim(),
        delegateName: delegateName.trim(),
        relationship: relationship.trim(),
        scopeMask,
        expiresAt: new Date(`${expiresAt}T23:59:59Z`).toISOString(),
      });
      return true;
    },
    onSuccess: (created) => {
      if (created) {
        void qc.invalidateQueries({ queryKey: ['patient', 'me'] });
        toast({ title: 'Family delegate added & anchored', variant: 'success' });
        setAddOpen(false);
        setDelegateIdentityId('');
        setDelegateName('');
      }
    },
    onError: (err: unknown) => {
      toast({
        title: 'Unable to add delegate',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (delegateId: string) => {
      if (!meQuery.data) throw new Error('Patient profile unavailable');
      const ok = await requestReauth('Verify MFA to revoke this delegate authorization.');
      if (!ok) return false;
      await apiClient.delete(`/patients/${meQuery.data.id}/delegates/${delegateId}`);
      return true;
    },
    onSuccess: (done) => {
      if (done) {
        void qc.invalidateQueries({ queryKey: ['patient', 'me'] });
        toast({ title: 'Delegate revoked', variant: 'info' });
      }
      setRevokeId(null);
    },
    onError: (err: unknown) => {
      toast({ title: 'Revoke failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  if (meQuery.isLoading || delegatedToMeQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (meQuery.isError || !meQuery.data) {
    return (
      <ErrorState
        title="Unable to load family & dependents"
        description={meQuery.isError ? mapApiError(meQuery.error).message : 'Profile unavailable.'}
        onRetry={() => {
          void meQuery.refetch();
        }}
      />
    );
  }

  const myDelegates = meQuery.data.delegates;
  const delegatedProfiles = delegatedToMeQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">
            Family &amp; Dependents
          </h1>
          <p className="text-[13px] text-muted">
            Manage guardian consents for minors and authorized family proxies with clear expiration controls.
          </p>
        </div>
        <Button
          onClick={() => {
            setAddOpen(true);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Proxy / Guardian</span>
        </Button>
      </div>

      {/* Profiles I Can Act For */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[15px]">
            <UserCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Dependents &amp; Profiles Delegated to Me</span>
          </CardTitle>
          <CardDescription>
            Switch into a dependent profile to inspect their records. An amber banner remains visible in the topbar while acting for them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {delegatedProfiles.length === 0 ? (
            <EmptyState
              title="No profiles delegated to you"
              description="When you are appointed as a guardian or proxy for a minor or family member, you can switch into their profile here or from the topbar."
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {delegatedProfiles.map((d) => {
                const isCurrent = actingFor?.patientId === d.patientId;
                return (
                  <div
                    key={d.delegateId}
                    className="flex flex-col justify-between gap-3 rounded-card border border-border bg-surface-subtle/40 p-3.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[14px] font-semibold text-text">{d.label}</p>
                        <Badge variant={isCurrent ? 'warning' : 'primary'}>{d.relationship}</Badge>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted">{d.healthId}</p>
                      <div className="mt-2">
                        <ConsentChip scopeMask={d.scopeMask} expiresAt={d.expiresAt} />
                      </div>
                    </div>
                    <div className="flex justify-end">
                      {isCurrent ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setActingFor(null);
                          }}
                        >
                          Return to my profile
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          onClick={() => {
                            setActingFor({
                              patientId: d.patientId,
                              healthId: d.healthId,
                              label: d.label,
                              relationship: d.relationship,
                              isSelf: false,
                            });
                            toast({
                              title: `Now acting for ${d.label}`,
                              description: 'Use the topbar banner anytime to return to your own profile.',
                              variant: 'info',
                            });
                          }}
                        >
                          Act for {d.label}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Delegates Appointed on My Profile */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-[15px]">
            <Users className="h-4 w-4 text-chain" aria-hidden="true" />
            <span>Authorized Proxies on My Account</span>
          </CardTitle>
          <CardDescription>
            People permitted to help manage your health profile until the specified expiry date.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {myDelegates.length === 0 ? (
            <EmptyState
              title="No authorized proxies"
              description="Add a trusted family member or guardian with scoped, time-bound access."
            />
          ) : (
            <div className="space-y-3">
              {myDelegates.map((del) => (
                <div
                  key={del.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-card border border-border bg-surface p-3.5"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-semibold text-text">
                        {del.delegateName ?? 'Authorized Delegate'}
                      </span>
                      <Badge variant="default">{del.relationship}</Badge>
                      {del.revokedAt ? (
                        <Badge variant="danger">Revoked {formatLocalDate(del.revokedAt)}</Badge>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <HashDisplay hash={del.delegateIdentityId} label="Identity" />
                      <TxLink txHash={del.txHash} />
                    </div>
                    <ConsentChip
                      scopeMask={del.scopeMask}
                      expiresAt={del.expiresAt}
                      revoked={Boolean(del.revokedAt)}
                    />
                  </div>
                  {!del.revokedAt ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setRevokeId(del.id);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Revoke</span>
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Delegate Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent
          className="max-h-[90vh] max-w-xl overflow-y-auto"
          title="Add Family Proxy or Guardian"
          description="Grant time-bound, scoped proxy access tied to their VitaLedger identity."
        >
          <div className="space-y-3.5">
            <div>
              <Label htmlFor="delegate-name">Full Name</Label>
              <Input
                id="delegate-name"
                value={delegateName}
                onChange={(e) => {
                  setDelegateName(e.target.value);
                }}
                placeholder="e.g., Amina Okafor"
              />
            </div>
            <div>
              <Label htmlFor="delegate-identity">Delegate Identity ID (bytes32)</Label>
              <Input
                id="delegate-identity"
                value={delegateIdentityId}
                onChange={(e) => {
                  setDelegateIdentityId(e.target.value);
                }}
                placeholder="0x..."
                className="font-mono text-[12px]"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="delegate-rel">Relationship</Label>
                <Input
                  id="delegate-rel"
                  value={relationship}
                  onChange={(e) => {
                    setRelationship(e.target.value);
                  }}
                  placeholder="Parent, Spouse, Guardian"
                />
              </div>
              <div>
                <Label htmlFor="delegate-expiry">Access Expires On</Label>
                <Input
                  id="delegate-expiry"
                  type="date"
                  value={expiresAt}
                  onChange={(e) => {
                    setExpiresAt(e.target.value);
                  }}
                />
              </div>
            </div>
            <div>
              <Label>Allowed Scopes</Label>
              <div className="mt-1.5">
                <ScopePicker value={scopeMask} onChange={setScopeMask} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setAddOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={!delegateIdentityId.trim() || !delegateName.trim() || scopeMask <= 0}
                loading={addMutation.isPending}
                onClick={() => {
                  addMutation.mutate();
                }}
              >
                Authorize Proxy
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(revokeId)}
        onOpenChange={(open) => {
          if (!open) setRevokeId(null);
        }}
        title="Revoke Family Delegate?"
        description="This person will immediately lose delegated access to your records."
        confirmLabel="Revoke Delegate"
        destructive
        loading={revokeMutation.isPending}
        onConfirm={async () => {
          if (revokeId) {
            await revokeMutation.mutateAsync(revokeId);
          }
        }}
      />
    </div>
  );
}

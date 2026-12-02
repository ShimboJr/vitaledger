import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConsentScope } from '@vitaledger/shared';
import { Copy, Plus, Share2, Trash2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiClient, mapApiError } from '@/api/client';
import { useMyShareLinks, type ShareLinkItem } from '@/api/patient.hooks';
import { ConsentChip, ScopePicker } from '@/components/blockchain';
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
import { toast } from '@/stores/toast.store';

export function PatientSharePage() {
  const qc = useQueryClient();
  const linksQuery = useMyShareLinks();

  const [createOpen, setCreateOpen] = React.useState(false);
  const [scopeMask, setScopeMask] = React.useState<number>(
    ConsentScope.DEMOGRAPHICS | ConsentScope.LAB | ConsentScope.IMMUNIZATIONS,
  );
  const [expiresHours, setExpiresHours] = React.useState(72);
  const [maxViews, setMaxViews] = React.useState(5);
  const [createdUrl, setCreatedUrl] = React.useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = React.useState<ShareLinkItem | null>(null);

  const createMutation = useMutation({
    mutationFn: async () => {
      const expiresAt = new Date(Date.now() + expiresHours * 60 * 60 * 1000).toISOString();
      const res = await apiClient.post<{
        shareLink: ShareLinkItem;
        token: string;
        shareUrl: string;
      }>('/share-links', {
        scopes: scopeMask,
        expiresAt,
        maxViews,
      });
      return res.data;
    },
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ['share-links'] });
      const fullUrl = `${window.location.origin}/verify?share=${encodeURIComponent(data.token)}`;
      setCreatedUrl(fullUrl);
      toast({ title: 'Share link created', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Failed to create share link',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/share-links/${id}`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['share-links'] });
      toast({ title: 'Share link revoked', variant: 'info' });
      setRevokeTarget(null);
    },
    onError: (err: unknown) => {
      toast({ title: 'Revoke failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  if (linksQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (linksQuery.isError) {
    return (
      <ErrorState
        title="Unable to load share links"
        description={mapApiError(linksQuery.error).message}
        onRetry={() => {
          void linksQuery.refetch();
        }}
      />
    );
  }

  const links = linksQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Share Links</h1>
          <p className="text-[13px] text-muted">
            Create time-limited, view-capped links to share specific clinical scopes with external doctors or insurers.
          </p>
        </div>
        <Button
          onClick={() => {
            setCreatedUrl(null);
            setCreateOpen(true);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Create Share Link</span>
        </Button>
      </div>

      {createdUrl ? (
        <Card className="border-primary/40 bg-primary-soft/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[15px]">
              <Share2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>New Share Link Ready (Shown Once)</span>
            </CardTitle>
            <CardDescription>
              Copy this link or let the recipient scan the QR code now — the secret token is stored hashed.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-2 rounded-control border border-border bg-surface px-3 py-2 font-mono text-[12px]">
                <span className="truncate">{createdUrl}</span>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(createdUrl).then(() => {
                    toast({ title: 'Share link copied', variant: 'success' });
                  });
                }}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy Link</span>
              </Button>
            </div>
            <div className="rounded-control border border-border bg-white p-2 self-start">
              <QRCodeSVG value={createdUrl} size={96} />
            </div>
          </CardContent>
        </Card>
      ) : null}

      {links.length === 0 ? (
        <EmptyState
          title="No share links created"
          description="Generate a scoped, expiring link whenever you need to share records outside VitaLedger."
          action={
            <Button
              size="sm"
              onClick={() => {
                setCreateOpen(true);
              }}
            >
              Create Share Link
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {links.map((item) => {
            const isExpired = new Date(item.expiresAt) <= new Date();
            const isExhausted = item.views >= item.maxViews;
            const active = !item.revokedAt && !isExpired && !isExhausted;
            return (
              <Card key={item.id}>
                <CardContent className="space-y-3 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[13px] font-semibold text-text">
                        Link #{item.id.slice(0, 8)}
                      </span>
                      <Badge variant={active ? 'success' : 'danger'}>
                        {item.revokedAt
                          ? 'Revoked'
                          : isExpired
                            ? 'Expired'
                            : isExhausted
                              ? 'Max views reached'
                              : 'Active'}
                      </Badge>
                      <Badge variant="default">
                        {item.views} / {item.maxViews} views
                      </Badge>
                    </div>
                    {active ? (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          setRevokeTarget(item);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Revoke</span>
                      </Button>
                    ) : null}
                  </div>

                  <ConsentChip
                    scopeMask={item.scopes}
                    expiresAt={item.expiresAt}
                    revoked={Boolean(item.revokedAt)}
                  />
                  <p className="text-[12px] text-muted">Created {formatLocalDate(item.createdAt)}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create Share Link Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          className="max-h-[90vh] max-w-xl overflow-y-auto"
          title="Create Scoped Share Link"
          description="Recipients can only read the chosen scopes until the link expires or reaches max views."
        >
          <div className="space-y-4">
            <ScopePicker value={scopeMask} onChange={setScopeMask} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="share-expiry">Expires In (hours)</Label>
                <Input
                  id="share-expiry"
                  type="number"
                  min={1}
                  max={720}
                  value={expiresHours}
                  onChange={(e) => {
                    setExpiresHours(Math.max(1, Number(e.target.value) || 24));
                  }}
                />
              </div>
              <div>
                <Label htmlFor="share-max-views">Maximum Views</Label>
                <Input
                  id="share-max-views"
                  type="number"
                  min={1}
                  max={50}
                  value={maxViews}
                  onChange={(e) => {
                    setMaxViews(Math.max(1, Number(e.target.value) || 1));
                  }}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setCreateOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={scopeMask <= 0}
                loading={createMutation.isPending}
                onClick={() => {
                  createMutation.mutate(undefined, {
                    onSuccess: () => {
                      setCreateOpen(false);
                    },
                  });
                }}
              >
                Generate Link
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
        title="Revoke Share Link?"
        description="Anyone opening this URL afterward will receive an access-denied response."
        confirmLabel="Revoke Link"
        destructive
        loading={revokeMutation.isPending}
        onConfirm={async () => {
          if (revokeTarget) {
            await revokeMutation.mutateAsync(revokeTarget.id);
          }
        }}
      />
    </div>
  );
}


import { Blocks, ExternalLink, ShieldCheck, Wallet } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { mapApiError } from '@/api/client';
import { useExplorerTx, useNotifications, useReadyStatus, useWallets } from '@/api/hooks';
import { AddressDisplay, HashDisplay, WalletChip } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Skeleton,
  StatTile,
} from '@/components/ui';
import { getWebEnv } from '@/config/env';
import { useSigner } from '@/lib/signer';
import { useAuthStore, useMfaModalStore } from '@/stores/auth.store';

export function PortalOverviewPage({ title }: { title: string }) {
  const user = useAuthStore((s) => s.user);
  const requestReauth = useMfaModalStore((s) => s.requestReauth);
  const { data: wallets = [], isLoading: walletsLoading } = useWallets();
  const { data: notifications = [] } = useNotifications();
  const { data: ready } = useReadyStatus();

  const { activeSigner, externalWalletsEnabled } = useSigner({
    wallets,
    ensureRecentMfa: () => requestReauth('Verify your identity with MFA to authorize signing.'),
  });

  const unread = notifications.filter((n) => !n.readAt).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-bold text-text">{title}</h1>
          <p className="text-[13px] text-muted">
            Signed in as {user?.firstName} {user?.lastName} ({user?.role})
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to="/mfa-setup">MFA &amp; Security</Link>
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile
          label="Active Wallets"
          value={wallets.filter((w) => w.status === 'ACTIVE').length}
          helper={externalWalletsEnabled ? 'Managed + External enabled' : 'System-Managed signing'}
          icon={<Wallet className="h-4 w-4" />}
        />
        <StatTile
          label="Unread Alerts"
          value={unread}
          helper={`${String(notifications.length)} total notifications`}
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <StatTile
          label="Chain Block"
          value={ready?.chain.connected ? `#${String(ready.chain.blockNumber ?? 0)}` : 'Degraded'}
          helper={`Chain ID ${String(ready?.chain.chainId ?? 31337)}`}
          icon={<Blocks className="h-4 w-4" />}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Identity &amp; Linked Wallets</CardTitle>
          <CardDescription>
            Records and consents belong to your pseudonymous identityId; active signer:{' '}
            {activeSigner ? activeSigner.label : 'None'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {user?.identityId ? (
            <HashDisplay hash={user.identityId} label="Identity ID" />
          ) : null}
          {walletsLoading ? (
            <Skeleton className="h-10 w-full" />
          ) : wallets.length === 0 ? (
            <EmptyState
              title="No wallets linked to this role"
              description="Administrative roles do not require on-chain clinical signing wallets."
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              {wallets.map((w) => (
                <WalletChip
                  key={w.id}
                  address={w.address}
                  type={w.type}
                  status={w.status}
                  isPrimary={w.isPrimary}
                  label={w.label}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function ExplorerTxPage() {
  const { txHash } = useParams();
  const { data, isLoading, isError, error, refetch } = useExplorerTx(txHash);
  const { data: ready } = useReadyStatus();
  const chainId = ready?.chain.chainId ?? getWebEnv().chainId;
  const etherscanTxUrl =
    chainId === 11155111 && data?.hash ? `https://sepolia.etherscan.io/tx/${data.hash}` : null;

  if (isLoading) {
    return (
      <Card className="p-6 space-y-3">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }

  if (isError || !data) {
    return (
      <ErrorState
        title="Transaction Lookup Failed"
        description={isError ? mapApiError(error).message : 'Transaction not found.'}
        onRetry={() => {
          void refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[22px] font-bold text-text">On-Chain Transaction Details</h1>
        {etherscanTxUrl ? (
          <a
            href={etherscanTxUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-1.5 text-[13px] font-medium text-chain hover:bg-surface-subtle"
          >
            <span>View on Sepolia Etherscan</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <HashDisplay hash={data.hash} label="Tx Hash" head={10} tail={8} />
            <Badge variant={data.status === 'CONFIRMED' ? 'success' : 'warning'}>{data.status}</Badge>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 text-[13px] sm:grid-cols-2">
          <div>
            <p className="text-muted">Block Number</p>
            <p className="font-mono font-medium text-text">{data.blockNumber ?? 'Pending'}</p>
          </div>
          <div>
            <p className="text-muted">Gas Used</p>
            <p className="font-mono font-medium text-text">{data.gasUsed ?? '—'}</p>
          </div>
          <div>
            <p className="text-muted">From</p>
            <AddressDisplay address={data.from} />
          </div>
          {data.to ? (
            <div>
              <p className="text-muted">To Contract</p>
              <AddressDisplay address={data.to} />
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Decoded VitaLedger Events ({data.decodedEvents.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {data.decodedEvents.length === 0 ? (
            <p className="text-[13px] text-muted">No decoded VitaLedger events in this transaction.</p>
          ) : (
            data.decodedEvents.map((ev, i) => (
              <div
                key={`${ev.contract}-${ev.event}-${String(i)}`}
                className="rounded-control border border-border bg-surface-subtle p-3 text-[12px]"
              >
                <div className="mb-1 flex items-center gap-2">
                  <Badge variant="chain">{ev.contract}</Badge>
                  <span className="font-mono font-semibold text-text">{ev.event}</span>
                </div>
                <pre className="overflow-x-auto font-mono text-[11px] text-muted">
                  {JSON.stringify(ev.args, null, 2)}
                </pre>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}


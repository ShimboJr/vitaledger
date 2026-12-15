import * as React from 'react';
import { useMutation } from '@tanstack/react-query';
import { Role } from '@vitaledger/shared';
import {
  Activity,
  Blocks,
  Cpu,
  ExternalLink,
  FileSearch,
  Radio,
  Search,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  useExplorerAuditBatches,
  useExplorerBlocks,
  useExplorerCharts,
  useExplorerEvents,
  useExplorerOverview,
  useExplorerRecordSearch,
  useLiveChainFeed,
  type ExplorerIdentityLookup,
} from '@/api/admin.hooks';
import { apiClient, mapApiError } from '@/api/client';
import { useExplorerTx } from '@/api/hooks';
import {
  AddressDisplay,
  ChainBadge,
  HashDisplay,
  TxLink,
  WalletChip,
} from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ChartCard,
  EmptyState,
  ErrorState,
  Input,
  Skeleton,
  StatTile,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Timeline,
} from '@/components/ui';
import { formatLocalDate, formatLocalTime } from '@/i18n';
import { useAuthStore } from '@/stores/auth.store';

const FULL_EXPLORER_ROLES: ReadonlySet<Role> = new Set([
  Role.AUDITOR,
  Role.SUPER_ADMIN,
  Role.FACILITY_ADMIN,
]);

export function BlockchainExplorerPage() {
  const role = useAuthStore((s) => s.user?.role);
  const fullAccess = role ? FULL_EXPLORER_ROLES.has(role) : false;

  const overviewQuery = useExplorerOverview();
  const blocksQuery = useExplorerBlocks();
  const eventsQuery = useExplorerEvents(fullAccess);
  const batchesQuery = useExplorerAuditBatches(fullAccess);
  const chartsQuery = useExplorerCharts();
  const liveFeed = useLiveChainFeed();

  // Transaction inspector
  const [txInput, setTxInput] = React.useState('');
  const [activeTxHash, setActiveTxHash] = React.useState('');
  const txQuery = useExplorerTx(activeTxHash || undefined);

  // Anchored record search (hash / recordId / txHash — never patient identity)
  const [recordQuery, setRecordQuery] = React.useState('');
  const recordsSearchQuery = useExplorerRecordSearch(recordQuery);

  // Identity page lookup (by identityId OR 0x wallet address)
  const [identityInput, setIdentityInput] = React.useState('');
  const identityMutation = useMutation({
    mutationFn: async (q: string) => {
      const res = await apiClient.get<ExplorerIdentityLookup>('/explorer/identities/lookup', {
        params: { q: q.trim() },
      });
      return res.data;
    },
  });

  if (overviewQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (overviewQuery.isError) {
    return (
      <ErrorState
        title="Unable to load Blockchain Explorer"
        description={mapApiError(overviewQuery.error).message}
        onRetry={() => {
          void overviewQuery.refetch();
        }}
      />
    );
  }

  const net = overviewQuery.data?.network;
  const contracts = overviewQuery.data?.contracts ?? [];
  const chartSeries = chartsQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight text-text">
              VitaLedger Blockchain Explorer
            </h1>
            <Badge variant={net?.connected ? 'success' : 'warning'}>
              <Radio className="h-3 w-3" aria-hidden="true" />
              <span>{net?.connected ? 'Live Chain Connected' : 'Node Offline'}</span>
            </Badge>
            {!fullAccess ? <Badge variant="default">Limited Staff View</Badge> : null}
          </div>
          <p className="text-[13px] text-muted">
            Zero PHI on-chain — inspect hashes, pseudonymous identities, multi-wallet events, contracts, and Merkle audit batches.
          </p>
        </div>
      </div>

      {/* Network Status Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Chain ID"
          value={net?.chainId ?? 31337}
          helper="EVM Network"
          icon={<Blocks className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Block Height"
          value={net?.blockNumber ?? '—'}
          helper="Latest confirmed block"
          icon={<Activity className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Gas Price"
          value={net?.gasPriceGwei ? `${net.gasPriceGwei} Gwei` : '0.00 Gwei'}
          helper="Gas sponsored by relayer"
          icon={<Cpu className="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label="Live Feed Events"
          value={liveFeed.length}
          helper="Socket.IO real-time stream"
          icon={<Radio className="h-4 w-4" aria-hidden="true" />}
        />
      </div>

      {/* Socket.IO Real-Time Chain Feed */}
      {liveFeed.length > 0 ? (
        <Card className="border-chain/40 bg-chain-soft/20">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-[14px] text-chain">
              <Radio className="h-4 w-4" aria-hidden="true" />
              <span>Live Blockchain Activity Feed (Socket.IO)</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-[12px]">
            {liveFeed.slice(0, 5).map((ev, i) => (
              <div
                key={`${ev.txHash}-${String(i)}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-surface px-3 py-1.5"
              >
                <div className="flex items-center gap-2">
                  <Badge variant="chain">{ev.type}</Badge>
                  <span>Block #{ev.blockNumber}</span>
                </div>
                <div className="flex items-center gap-2">
                  <TxLink txHash={ev.txHash} />
                  <span className="text-muted">
                    {formatLocalTime(ev.timestamp)}
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Tabs defaultValue="blocks">
        <TabsList className="flex w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="blocks">Blocks &amp; Tx</TabsTrigger>
          <TabsTrigger value="records">Anchored Records</TabsTrigger>
          {fullAccess ? <TabsTrigger value="identity">Identity &amp; Wallets</TabsTrigger> : null}
          <TabsTrigger value="contracts">Contracts ({contracts.length})</TabsTrigger>
          {fullAccess ? <TabsTrigger value="batches">Audit Batches</TabsTrigger> : null}
          <TabsTrigger value="charts">Charts</TabsTrigger>
        </TabsList>

        {/* 1. LATEST BLOCKS, DECODED EVENTS & TX DETAIL */}
        <TabsContent value="blocks" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Transaction Inspector</CardTitle>
              <CardDescription>Decode contract events for any transaction hash</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = txInput.trim();
                  if (!trimmed.startsWith('0x')) return;
                  if (trimmed === activeTxHash) {
                    void txQuery.refetch();
                  } else {
                    setActiveTxHash(trimmed);
                  }
                }}
              >
                <Input
                  value={txInput}
                  onChange={(e) => {
                    setTxInput(e.target.value);
                  }}
                  placeholder="Enter 0x transaction hash (from Anchored Records or Audit Batches)..."
                  className="flex-1 font-mono text-[12px]"
                />
                <Button
                  type="submit"
                  disabled={!txInput.trim().startsWith('0x')}
                  loading={txQuery.isFetching}
                >
                  Inspect Tx
                </Button>
              </form>
              {txQuery.isFetching ? <Skeleton className="h-24 w-full" /> : null}
              {txQuery.isError ? (
                <div
                  role="alert"
                  className="rounded-control border border-danger/30 bg-danger-soft/50 p-3 text-[12px] text-danger"
                >
                  <p className="font-semibold">{mapApiError(txQuery.error).message}</p>
                  <p className="mt-1 text-muted">
                    Make sure you pasted a transaction hash (not a block hash from Latest Blocks).
                    You can copy real transaction hashes from the Anchored Records or Audit Batches
                    tabs.
                  </p>
                </div>
              ) : null}
              {txQuery.data ? (
                <div className="rounded-card border border-border bg-surface-subtle/50 p-3.5 space-y-2 text-[12px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <HashDisplay hash={txQuery.data.hash} label="Tx" />
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={txQuery.data.status === 'CONFIRMED' ? 'success' : 'danger'}>
                        {txQuery.data.status} · Block #{txQuery.data.blockNumber ?? '—'}
                      </Badge>
                      {net?.chainId === 11155111 ? (
                        <a
                          href={`https://sepolia.etherscan.io/tx/${txQuery.data.hash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-chain hover:underline"
                        >
                          <span>Sepolia Etherscan</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3 text-muted">
                    <span>From: <AddressDisplay address={txQuery.data.from} /></span>
                    <span>Gas Used: {txQuery.data.gasUsed ?? '—'}</span>
                  </div>
                  {txQuery.data.decodedEvents.length > 0 ? (
                    <div className="space-y-1.5 border-t border-border pt-2">
                      <p className="font-semibold text-text">Decoded Contract Events</p>
                      {txQuery.data.decodedEvents.map((ev, idx) => (
                        <div key={idx} className="rounded bg-surface p-2 font-mono text-[11px]">
                          <Badge variant="chain">{ev.contract}.{ev.event}</Badge>
                          <pre className="mt-1 overflow-x-auto text-muted">
                            {JSON.stringify(ev.args, null, 2)}
                          </pre>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-[15px]">Latest Blocks</CardTitle>
              </CardHeader>
              <CardContent>
                {blocksQuery.isLoading ? (
                  <Skeleton className="h-44 w-full" />
                ) : (blocksQuery.data?.blocks ?? []).length === 0 ? (
                  <EmptyState title="No blocks returned (node offline)" />
                ) : (
                  <ul className="divide-y divide-border text-[13px]">
                    {(blocksQuery.data?.blocks ?? []).map((b) => (
                      <li key={b.number} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div>
                          <span className="font-mono font-semibold text-chain">#{b.number}</span>
                          <span className="ms-2 text-[12px] text-muted">{b.txCount} tx(s)</span>
                        </div>
                        <div className="flex items-center gap-2 text-[12px]">
                          <HashDisplay hash={b.hash} head={6} tail={4} />
                          <span className="text-muted">Gas: {b.gasUsed}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {fullAccess ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-[15px]">Recent Decoded Events</CardTitle>
                </CardHeader>
                <CardContent>
                  {eventsQuery.isLoading ? (
                    <Skeleton className="h-44 w-full" />
                  ) : (eventsQuery.data?.events ?? []).length === 0 ? (
                    <EmptyState title="No decoded contract events yet" />
                  ) : (
                    <ul className="divide-y divide-border text-[12px]">
                      {(eventsQuery.data?.events ?? []).slice(0, 15).map((ev, i) => (
                        <li key={`${ev.transactionHash}-${String(i)}`} className="space-y-1 py-2">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <Badge variant="chain">
                              {ev.contract}.{ev.event}
                            </Badge>
                            <button
                              type="button"
                              onClick={() => {
                                setTxInput(ev.transactionHash);
                                setActiveTxHash(ev.transactionHash);
                              }}
                              className="font-mono text-chain hover:underline"
                            >
                              Block #{ev.blockNumber}
                            </button>
                          </div>
                          <TxLink txHash={ev.transactionHash} />
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            ) : null}
          </div>
        </TabsContent>

        {/* 2. ANCHORED RECORD SEARCH (ZERO PATIENT IDENTITY) */}
        <TabsContent value="records" className="space-y-3">
          <div className="relative max-w-xl">
            <Search
              className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
              aria-hidden="true"
            />
            <Input
              value={recordQuery}
              onChange={(e) => {
                setRecordQuery(e.target.value);
              }}
              placeholder="Search anchored records by content hash, chainRecordId, or tx hash..."
              aria-label="Search anchored records"
              className="ps-8"
            />
          </div>

          {recordsSearchQuery.isLoading ? (
            <Skeleton className="h-44 w-full" />
          ) : (recordsSearchQuery.data ?? []).length === 0 ? (
            <EmptyState
              title="No matching anchored records"
              description="Only pseudonymous record hashes, version chains, and provider IDs are exposed — never patient identity."
            />
          ) : (
            <div className="space-y-2.5">
              {(recordsSearchQuery.data ?? []).map((r) => (
                <Card key={r.id}>
                  <CardContent className="space-y-2 pt-4 text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <FileSearch className="h-4 w-4 text-chain" aria-hidden="true" />
                        <span className="font-semibold text-text">{r.recordType}</span>
                        <Badge variant="chain">v{r.version}</Badge>
                        <ChainBadge
                          status={r.anchorStatus === 'ANCHORED' ? 'VERIFIED' : 'PENDING'}
                        />
                      </div>
                      <span className="text-[12px] text-muted">{formatLocalDate(r.createdAt)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <HashDisplay hash={r.contentHash} label="Hash" head={6} tail={4} />
                      <HashDisplay hash={r.prevHash} label="Prev" head={6} tail={4} />
                      {r.anchoredByIdentityId ? (
                        <HashDisplay
                          hash={r.anchoredByIdentityId}
                          label="Provider ID"
                          head={6}
                          tail={4}
                        />
                      ) : null}
                      {r.signerAddress ? <AddressDisplay address={r.signerAddress} /> : null}
                      <TxLink txHash={r.txHash} />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* 3. IDENTITY PAGE (SEARCH BY identityId OR 0x ADDRESS — ZERO PERSONAL DATA) */}
        {fullAccess ? (
          <TabsContent value="identity" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-[15px]">
                  <Wallet className="h-4 w-4 text-chain" aria-hidden="true" />
                  <span>Identity &amp; Multi-Wallet Lookup</span>
                </CardTitle>
                <CardDescription>
                  Search any `bytes32` identityId or `0x` wallet address to inspect its kind, linked wallets, and wallet lifecycle events. Zero personal data is displayed.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Input
                    value={identityInput}
                    onChange={(e) => {
                      setIdentityInput(e.target.value);
                    }}
                    placeholder="0x... (bytes32 identityId or 42-char EVM wallet address)"
                    aria-label="Search identity or wallet address"
                    className="flex-1 font-mono text-[12px]"
                  />
                  <Button
                    disabled={!identityInput.trim().startsWith('0x')}
                    loading={identityMutation.isPending}
                    onClick={() => {
                      identityMutation.mutate(identityInput);
                    }}
                  >
                    Lookup Identity
                  </Button>
                </div>

                {identityMutation.isError ? (
                  <p role="alert" className="text-[13px] text-danger">
                    {mapApiError(identityMutation.error).message}
                  </p>
                ) : null}

                {identityMutation.data ? (
                  <div className="space-y-4 border-t border-border pt-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="chain">Kind: {identityMutation.data.kind}</Badge>
                      <HashDisplay hash={identityMutation.data.identityId} label="Identity ID" />
                      <Badge variant={identityMutation.data.onChain.exists ? 'success' : 'warning'}>
                        {identityMutation.data.onChain.exists ? 'Registered On-Chain' : 'DB Only / Pending'}
                      </Badge>
                    </div>

                    <div className="space-y-2">
                      <p className="text-[13px] font-semibold text-text">
                        Linked Wallets ({identityMutation.data.dbWallets.length})
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {identityMutation.data.dbWallets.map((w) => (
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
                    </div>

                    <div className="space-y-2">
                      <p className="text-[13px] font-semibold text-text">
                        Wallet &amp; Recovery Event Timeline
                      </p>
                      {identityMutation.data.onChain.events.length === 0 &&
                      identityMutation.data.auditWalletEvents.length === 0 ? (
                        <EmptyState title="No wallet lifecycle events recorded yet" />
                      ) : (
                        <Timeline
                          items={[
                            ...identityMutation.data.onChain.events.map((ev, idx) => ({
                              id: `chain-${String(idx)}`,
                              title: `On-Chain: ${ev.event}`,
                              timestamp: `Block #${String(ev.blockNumber)}`,
                              badge: <TxLink txHash={ev.txHash} />,
                              description: (
                                <span className="font-mono text-[11px]">
                                  {JSON.stringify(ev.args)}
                                </span>
                              ),
                            })),
                            ...identityMutation.data.auditWalletEvents.map((a) => ({
                              id: `audit-${String(a.seq)}`,
                              title: a.action,
                              timestamp: formatLocalDate(a.createdAt),
                              badge: <Badge variant="default">{a.outcome}</Badge>,
                              description: a.signerAddress ? (
                                <AddressDisplay address={a.signerAddress} />
                              ) : undefined,
                            })),
                          ]}
                        />
                      )}
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </TabsContent>
        ) : null}

        {/* 4. CONTRACT PAGES (ADDRESSES, FUNCTIONS, EVENTS) */}
        <TabsContent value="contracts" className="grid gap-4 lg:grid-cols-2">
          {contracts.map((c) => (
            <Card key={c.name}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-[15px]">{c.name}</CardTitle>
                  {c.address ? <AddressDisplay address={c.address} /> : <Badge variant="default">Not deployed</Badge>}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-[12px]">
                <div>
                  <p className="font-semibold text-muted">
                    Events ({c.events.length})
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {c.events.map((ev) => (
                      <Badge key={ev} variant="chain" className="font-mono text-[10px]">
                        {ev.split('(')[0]?.replace(/^event\s+/, '')}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="font-semibold text-muted">
                    Functions ({c.functions.length})
                  </p>
                  <div className="mt-1 max-h-28 overflow-y-auto rounded bg-surface-subtle p-2 font-mono text-[11px] text-muted">
                    {c.functions.map((fn) => (
                      <div key={fn}>{fn}</div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        {/* 5. AUDIT BATCHES WITH MERKLE ROOTS */}
        {fullAccess ? (
          <TabsContent value="batches" className="space-y-3">
            {batchesQuery.isLoading ? (
              <Skeleton className="h-44 w-full" />
            ) : (batchesQuery.data ?? []).length === 0 ? (
              <EmptyState title="No Merkle audit batches anchored yet" />
            ) : (
              (batchesQuery.data ?? []).map((b) => (
                <Card key={b.id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-[13px]">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
                        <span className="font-semibold text-text">
                          Logs #{b.fromSeq} → #{b.toSeq} ({b.eventCount} events)
                        </span>
                        <Badge variant={b.status === 'ANCHORED' ? 'success' : 'warning'}>
                          {b.status}
                        </Badge>
                      </div>
                      <HashDisplay hash={b.merkleRoot} label="Merkle Root" />
                    </div>
                    <div className="flex items-center gap-3 text-[12px]">
                      <TxLink txHash={b.txHash} />
                      <span className="text-muted">{formatLocalDate(b.createdAt)}</span>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </TabsContent>
        ) : null}

        {/* 6. EXPLORER CHARTS */}
        <TabsContent value="charts" className="grid gap-4 lg:grid-cols-2">
          <ChartCard title="Transactions / Day" description="Relayed chain jobs (14 days)" height={210}>
            <LineChart data={chartSeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <RechartsTooltip />
              <Line type="monotone" dataKey="transactions" stroke="var(--vl-chain)" strokeWidth={2} />
            </LineChart>
          </ChartCard>

          <ChartCard title="Record Anchors / Day" description="Anchored clinical hashes (14 days)" height={210}>
            <BarChart data={chartSeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <RechartsTooltip />
              <Bar dataKey="anchors" fill="var(--vl-primary)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartCard>

          <ChartCard
            title="Consents Granted vs Revoked"
            description="On-chain consent lifecycle (14 days)"
            height={210}
          >
            <BarChart data={chartSeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <RechartsTooltip />
              <Legend />
              <Bar dataKey="consentsGranted" name="Granted" fill="#16A34A" radius={[4, 4, 0, 0]} />
              <Bar dataKey="consentsRevoked" name="Revoked" fill="#DC2626" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartCard>

          <ChartCard title="Wallets Linked / Day" description="Managed & external wallets provisioned" height={210}>
            <LineChart data={chartSeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--vl-border)" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <RechartsTooltip />
              <Line type="monotone" dataKey="walletsLinked" stroke="#0E7C86" strokeWidth={2} />
            </LineChart>
          </ChartCard>
        </TabsContent>
      </Tabs>
    </div>
  );
}


import * as React from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { mapApiError } from '@/api/client';
import {
  useMerkleProofMutation,
  useMyAccessLogs,
  type AccessLogItem,
} from '@/api/patient.hooks';
import { AddressDisplay, HashDisplay, TxLink } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DataTable,
  ErrorState,
  Input,
  Skeleton,
  type DataTableColumn,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

function isEmergencyEntry(log: AccessLogItem): boolean {
  const action = log.action.toUpperCase();
  const mode = typeof log.details?.['accessMode'] === 'string' ? log.details['accessMode'] : '';
  return (
    action.includes('BREAK_GLASS') ||
    action.includes('EMERGENCY') ||
    mode.toUpperCase() === 'BREAK_GLASS'
  );
}

function escapeCsv(val: string): string {
  if (val.includes(',') || val.includes('"') || val.includes('\n')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function PatientAccessLogPage() {
  const logsQuery = useMyAccessLogs();
  const proofMutation = useMerkleProofMutation();

  const [search, setSearch] = React.useState('');
  const [outcomeFilter, setOutcomeFilter] = React.useState<'ALL' | 'SUCCESS' | 'DENIED' | 'EMERGENCY'>('ALL');
  const [verifiedProofs, setVerifiedProofs] = React.useState<
    Record<number, { verified: boolean; merkleRoot: string; txHash: string | null }>
  >({});

  const logs = logsQuery.data ?? [];

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      if (outcomeFilter === 'EMERGENCY' && !isEmergencyEntry(log)) return false;
      if (outcomeFilter === 'SUCCESS' && log.outcome !== 'SUCCESS') return false;
      if (outcomeFilter === 'DENIED' && log.outcome === 'SUCCESS') return false;
      if (!q) return true;
      const actorName = log.actor
        ? `${log.actor.firstName} ${log.actor.lastName} ${log.actor.role}`.toLowerCase()
        : '';
      return (
        log.action.toLowerCase().includes(q) ||
        actorName.includes(q) ||
        (log.signerAddress ?? '').toLowerCase().includes(q) ||
        JSON.stringify(log.details ?? {})
          .toLowerCase()
          .includes(q)
      );
    });
  }, [logs, search, outcomeFilter]);

  const handleVerifyProof = async (seq: number) => {
    try {
      const res = await proofMutation.mutateAsync(seq);
      setVerifiedProofs((prev) => ({
        ...prev,
        [seq]: { verified: res.verified, merkleRoot: res.merkleRoot, txHash: res.txHash },
      }));
      toast({
        title: res.verified ? 'Merkle proof verified' : 'Merkle proof mismatch',
        description: res.verified
          ? `Log #${String(seq)} is cryptographically included in anchored audit root.`
          : 'Proof could not be verified.',
        variant: res.verified ? 'success' : 'danger',
      });
    } catch (err: unknown) {
      toast({
        title: 'Proof unavailable',
        description: mapApiError(err).message,
        variant: 'info',
      });
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Seq',
      'Timestamp',
      'Actor',
      'Role',
      'Action',
      'Emergency',
      'Outcome',
      'ScopeMask',
      'SigningWallet',
      'MerkleBatchId',
    ];
    const rows = filtered.map((l) => [
      String(l.seq),
      l.createdAt,
      l.actor ? `${l.actor.firstName} ${l.actor.lastName}` : (l.actorIdentityId ?? 'System'),
      l.actor?.role ?? 'SYSTEM',
      l.action,
      isEmergencyEntry(l) ? 'YES' : 'NO',
      l.outcome,
      l.scope !== null ? String(l.scope) : '',
      l.signerAddress ?? '',
      l.merkleBatchId ?? 'PENDING',
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.map(escapeCsv).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vitaledger-access-log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast({ title: 'Access log exported as CSV', variant: 'success' });
  };

  const columns: Array<DataTableColumn<AccessLogItem>> = [
    {
      key: 'time',
      header: 'Time',
      sortable: true,
      sortValue: (l) => new Date(l.createdAt).getTime(),
      render: (l) => (
        <div className="space-y-0.5">
          <span className="font-medium text-text">{formatLocalDate(l.createdAt)}</span>
          <p className="font-mono text-[11px] text-muted">#{l.seq}</p>
        </div>
      ),
    },
    {
      key: 'actor',
      header: 'Actor & Role',
      render: (l) => (
        <div className="space-y-0.5">
          <p className="font-medium text-text">
            {l.actor ? `${l.actor.firstName} ${l.actor.lastName}` : 'System / Relayer'}
          </p>
          <Badge variant="default" className="text-[10px]">
            {l.actor?.role ?? 'SYSTEM'}
          </Badge>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action & Consent',
      render: (l) => {
        const emergency = isEmergencyEntry(l);
        const consentId =
          typeof l.details?.['consentId'] === 'string' ? l.details['consentId'] : null;
        return (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {emergency ? (
                <Badge variant="danger">
                  <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                  <span>EMERGENCY</span>
                </Badge>
              ) : null}
              <span className={emergency ? 'font-semibold text-danger' : 'font-medium text-text'}>
                {l.action}
              </span>
            </div>
            {consentId ? (
              <p className="font-mono text-[11px] text-muted">Consent #{consentId.slice(0, 8)}</p>
            ) : null}
            {l.signerAddress ? <AddressDisplay address={l.signerAddress} /> : null}
          </div>
        );
      },
    },
    {
      key: 'outcome',
      header: 'Outcome',
      sortable: true,
      sortValue: (l) => l.outcome,
      render: (l) => (
        <Badge variant={l.outcome === 'SUCCESS' ? 'success' : 'danger'}>{l.outcome}</Badge>
      ),
    },
    {
      key: 'proof',
      header: 'Audit Merkle Proof',
      render: (l) => {
        const proof = verifiedProofs[l.seq];
        if (proof?.verified) {
          return (
            <div className="space-y-1">
              <Badge variant="success">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                <span>Merkle proof verified</span>
              </Badge>
              <div className="flex flex-wrap items-center gap-1">
                <HashDisplay hash={proof.merkleRoot} head={6} tail={4} />
                <TxLink txHash={proof.txHash} />
              </div>
            </div>
          );
        }
        if (!l.merkleBatchId) {
          return (
            <Badge variant="warning">
              <Clock className="h-3 w-3" aria-hidden="true" />
              <span>Pending batch</span>
            </Badge>
          );
        }
        return (
          <Button
            size="sm"
            variant="secondary"
            loading={proofMutation.isPending}
            onClick={() => {
              void handleVerifyProof(l.seq);
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Verify proof</span>
          </Button>
        );
      },
    },
  ];

  if (logsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (logsQuery.isError) {
    return (
      <ErrorState
        title="Unable to load access log"
        description={mapApiError(logsQuery.error).message}
        onRetry={() => {
          void logsQuery.refetch();
        }}
      />
    );
  }

  const emergencyCount = logs.filter(isEmergencyEntry).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Access Log</h1>
          <p className="text-[13px] text-muted">
            Tamper-evident hash-chained audit trail of every access to your health data.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={handleExportCsv} disabled={filtered.length === 0}>
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>Export CSV</span>
        </Button>
      </div>

      {emergencyCount > 0 ? (
        <Card className="border-danger/40 bg-danger-soft/50">
          <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px] text-danger">
            <span className="flex items-center gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {emergencyCount} Emergency (Break-Glass) access{' '}
                {emergencyCount === 1 ? 'event' : 'events'} recorded and flagged for auditor review.
              </span>
            </span>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                setOutcomeFilter(outcomeFilter === 'EMERGENCY' ? 'ALL' : 'EMERGENCY');
              }}
            >
              {outcomeFilter === 'EMERGENCY' ? 'Show all' : 'Filter emergency only'}
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
            placeholder="Filter by actor, action, wallet..."
            aria-label="Filter access log"
            className="ps-8"
          />
        </div>
        {(['ALL', 'SUCCESS', 'DENIED', 'EMERGENCY'] as const).map((f) => (
          <Button
            key={f}
            size="sm"
            variant={outcomeFilter === f ? 'primary' : 'secondary'}
            onClick={() => {
              setOutcomeFilter(f);
            }}
          >
            {f === 'ALL'
              ? 'All'
              : f === 'EMERGENCY'
                ? 'Emergency'
                : f === 'SUCCESS'
                  ? 'Allowed'
                  : 'Denied'}
          </Button>
        ))}
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(l) => String(l.seq)}
        emptyTitle="No access events found"
        emptyDescription="Every view, export, consent signature, and break-glass access will appear here."
      />
    </div>
  );
}


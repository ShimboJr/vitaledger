import * as React from 'react';
import {
  ArrowLeft,
  Building2,
  Download,
  FileDiff,
  Printer,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import {
  useClinicalRecord,
  useClinicalRecordHistory,
  useDirectory,
  useVerifyRecordMutation,
  type ClinicalRecordDetail,
} from '@/api/patient.hooks';
import {
  AddressDisplay,
  ChainBadge,
  HashDisplay,
  IntegrityStatus,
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
  EmptyState,
  ErrorState,
  Skeleton,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

function formatFieldLabel(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase())
    .trim();
}

function formatFieldValue(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    return val.map((item) => formatFieldValue(item)).join(', ');
  }
  return JSON.stringify(val);
}

interface FieldDiff {
  field: string;
  kind: 'ADDED' | 'CHANGED' | 'REMOVED';
  before: string;
  after: string;
}

function computePayloadDiff(
  prevPayload: Record<string, unknown> | undefined,
  currPayload: Record<string, unknown>,
): FieldDiff[] {
  if (!prevPayload) return [];
  const keys = Array.from(new Set([...Object.keys(prevPayload), ...Object.keys(currPayload)]));
  const diffs: FieldDiff[] = [];

  for (const key of keys) {
    const hasPrev = key in prevPayload;
    const hasCurr = key in currPayload;
    const prevStr = hasPrev ? formatFieldValue(prevPayload[key]) : '';
    const currStr = hasCurr ? formatFieldValue(currPayload[key]) : '';

    if (!hasPrev && hasCurr) {
      diffs.push({ field: key, kind: 'ADDED', before: '—', after: currStr });
    } else if (hasPrev && !hasCurr) {
      diffs.push({ field: key, kind: 'REMOVED', before: prevStr, after: '—' });
    } else if (prevStr !== currStr) {
      diffs.push({ field: key, kind: 'CHANGED', before: prevStr, after: currStr });
    }
  }
  return diffs;
}

function mapAnchorStatus(status: ClinicalRecordDetail['anchorStatus']) {
  if (status === 'ANCHORED') return 'VERIFIED' as const;
  if (status === 'FAILED') return 'NOT_ANCHORED' as const;
  return 'PENDING' as const;
}

export function PatientRecordDetailPage() {
  const { recordId } = useParams<{ recordId: string }>();
  const recordQuery = useClinicalRecord(recordId);
  const historyQuery = useClinicalRecordHistory(recordId);
  const directoryQuery = useDirectory();
  const verifyMutation = useVerifyRecordMutation();

  const [downloadingPdf, setDownloadingPdf] = React.useState(false);

  const record = recordQuery.data;
  const history = historyQuery.data ?? [];

  const facilityName = React.useMemo(() => {
    if (!record) return '';
    return (
      directoryQuery.data?.facilities.find((f) => f.id === record.facilityId)?.name ??
      record.facilityId
    );
  }, [directoryQuery.data, record]);

  const handleVerify = async () => {
    if (!record) return;
    try {
      const res = await verifyMutation.mutateAsync(record.id);
      toast({
        title:
          res.status === 'VERIFIED'
            ? 'Blockchain verification succeeded'
            : `Verification status: ${res.status}`,
        description:
          res.status === 'VERIFIED'
            ? 'Recomputed content hash matches the immutable on-chain anchor.'
            : (res.details ?? 'See integrity details below.'),
        variant: res.status === 'VERIFIED' ? 'success' : 'warning',
      });
    } catch (err: unknown) {
      toast({
        title: 'Verification failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    }
  };

  const handleDownloadPdf = async () => {
    if (!record) return;
    setDownloadingPdf(true);
    try {
      const res = await apiClient.get<Blob>(`/interop/export/pdf/${record.patientId}`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vitaledger-record-${record.id.slice(0, 8)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: 'PDF exported', variant: 'success' });
    } catch (err: unknown) {
      toast({
        title: 'PDF export failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (recordQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (recordQuery.isError) {
    return (
      <ErrorState
        title="Unable to load clinical record"
        description={mapApiError(recordQuery.error).message}
        onRetry={() => {
          void recordQuery.refetch();
        }}
      />
    );
  }

  if (!record) {
    return (
      <EmptyState
        title="Record not found"
        description="This clinical record could not be located or you no longer have access."
        action={
          <Button asChild variant="secondary">
            <Link to="/portal/patient/records">Back to My Records</Link>
          </Button>
        }
      />
    );
  }

  const orderedVersions = [...history].sort((a, b) => a.version - b.version);

  return (
    <div className="print-patient-summary space-y-5">
      {/* Header & actions */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link
            to="/portal/patient/records"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-muted hover:text-text"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to My Records</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-tight text-text">
              {record.recordType}
            </h1>
            <Badge variant="chain">v{record.version}</Badge>
            <ChainBadge status={mapAnchorStatus(record.anchorStatus)} />
          </div>
          <p className="text-[13px] text-muted">
            Recorded on {formatLocalDate(record.createdAt)} · Status: {record.status}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button
            variant="primary"
            size="sm"
            loading={verifyMutation.isPending}
            onClick={() => {
              void handleVerify();
            }}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>Verify on blockchain</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={downloadingPdf}
            onClick={() => {
              void handleDownloadPdf();
            }}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Download PDF</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              window.print();
            }}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print</span>
          </Button>
        </div>
      </div>

      {/* On-demand Blockchain Verification Result Panel */}
      {verifyMutation.data ? (
        <IntegrityStatus
          status={verifyMutation.data.status}
          storedHash={verifyMutation.data.storedHash}
          recomputedHash={verifyMutation.data.recomputedHash}
          onChainMatch={verifyMutation.data.onChainMatch}
          txHash={verifyMutation.data.txHash}
          details={verifyMutation.data.details}
        />
      ) : null}

      {/* Clinical Metadata + Provenance */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Provider &amp; Facility</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-[13px]">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-muted">Facility</span>
              <span className="font-medium text-text">{facilityName}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted">Author Identity</span>
              {record.authorIdentityId ? (
                <HashDisplay hash={record.authorIdentityId} />
              ) : (
                <span className="font-mono text-[12px] text-text">{record.authorId}</span>
              )}
            </div>
            {record.signerAddress ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted">Signing Wallet</span>
                <WalletChip
                  address={record.signerAddress}
                  type="SYSTEM_MANAGED"
                  status="ACTIVE"
                  label="Clinician Anchor"
                />
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-chain" aria-hidden="true" />
              <span>Cryptographic Anchor</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted">Content Hash</span>
              <HashDisplay hash={record.contentHash} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted">Previous Version Hash</span>
              <HashDisplay hash={record.prevHash} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted">Anchor Transaction</span>
              <TxLink txHash={record.txHash} />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Formatted Clinical Payload */}
      <Card>
        <CardHeader>
          <CardTitle>Clinical Content</CardTitle>
          <CardDescription>
            Decrypted securely in your session using per-patient envelope encryption.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {Object.keys(record.payload).length === 0 ? (
            <p className="text-[13px] text-muted">No structured clinical fields recorded.</p>
          ) : (
            <dl className="grid gap-3 sm:grid-cols-2">
              {Object.entries(record.payload).map(([key, val]) => (
                <div
                  key={key}
                  className="rounded-control border border-border bg-surface-subtle/40 p-3"
                >
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {formatFieldLabel(key)}
                  </dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-[13px] text-text">
                    {formatFieldValue(val)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </CardContent>
      </Card>

      {/* Version History with Field-by-Field Diffs */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileDiff className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Version History &amp; Amendments</span>
          </CardTitle>
          <CardDescription>
            Records are append-only; every amendment links cryptographically to the previous version.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {historyQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : historyQuery.isError ? (
            <ErrorState
              title="Unable to load version history"
              description={mapApiError(historyQuery.error).message}
              onRetry={() => {
                void historyQuery.refetch();
              }}
            />
          ) : orderedVersions.length === 0 ? (
            <EmptyState
              title="Single version recorded"
              description="No amendments have been appended to this record."
            />
          ) : (
            <ol className="space-y-3">
              {[...orderedVersions].reverse().map((v) => {
                const prev = orderedVersions.find((item) => item.version === v.version - 1);
                const diffs = computePayloadDiff(prev?.payload, v.payload);
                return (
                  <li
                    key={v.id}
                    className="rounded-card border border-border bg-surface p-3.5 text-[13px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="chain">v{v.version}</Badge>
                        <ChainBadge status={mapAnchorStatus(v.anchorStatus)} />
                        {v.id === record.id ? <Badge variant="primary">Viewing</Badge> : null}
                      </div>
                      <time className="text-[12px] text-muted">
                        {formatLocalDate(v.createdAt, undefined, true)}
                      </time>
                    </div>

                    {v.amendReason ? (
                      <p className="mt-2 rounded-[6px] bg-warning-soft/40 px-2.5 py-1.5 text-[12px] text-text">
                        <strong>Amendment reason:</strong> {v.amendReason}
                      </p>
                    ) : null}

                    {/* Field-by-field diff against previous version */}
                    {prev ? (
                      <div className="mt-2.5 rounded-control border border-border bg-surface-subtle/50 p-2.5">
                        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                          Changes from v{prev.version} to v{v.version}
                        </p>
                        {diffs.length === 0 ? (
                          <p className="text-[12px] text-muted">No payload field changes.</p>
                        ) : (
                          <ul className="space-y-1 text-[12px]">
                            {diffs.map((d) => (
                              <li key={d.field} className="flex flex-wrap items-baseline gap-1.5">
                                <Badge
                                  variant={
                                    d.kind === 'ADDED'
                                      ? 'success'
                                      : d.kind === 'REMOVED'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                  className="text-[10px]"
                                >
                                  {d.kind}
                                </Badge>
                                <span className="font-medium text-text">
                                  {formatFieldLabel(d.field)}:
                                </span>
                                {d.kind !== 'ADDED' ? (
                                  <span className="text-danger line-through">{d.before}</span>
                                ) : null}
                                {d.kind === 'CHANGED' ? (
                                  <span className="text-muted">→</span>
                                ) : null}
                                {d.kind !== 'REMOVED' ? (
                                  <span className="font-medium text-success">{d.after}</span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : null}

                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <HashDisplay hash={v.contentHash} label="Hash" />
                      {v.authorIdentityId ? (
                        <HashDisplay hash={v.authorIdentityId} label="Author" />
                      ) : null}
                      {v.signerAddress ? <AddressDisplay address={v.signerAddress} /> : null}
                      <TxLink txHash={v.txHash} />
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}


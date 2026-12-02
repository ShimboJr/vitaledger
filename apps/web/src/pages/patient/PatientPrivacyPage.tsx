import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, FileJson, FileText, Lock, Scale, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import {
  useMyConsents,
  useMyErasureRequests,
  usePatientMe,
} from '@/api/patient.hooks';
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
  Label,
  Skeleton,
  Textarea,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { useMfaModalStore } from '@/stores/auth.store';
import { toast } from '@/stores/toast.store';

export function PatientPrivacyPage() {
  const qc = useQueryClient();
  const requestReauth = useMfaModalStore((s) => s.requestReauth);
  const meQuery = usePatientMe();
  const consentsQuery = useMyConsents();
  const erasureQuery = useMyErasureRequests();

  const [exporting, setExporting] = React.useState<'fhir' | 'pdf' | null>(null);
  const [requestType, setRequestType] = React.useState<'RESTRICT' | 'CRYPTO_SHRED'>('RESTRICT');
  const [reason, setReason] = React.useState('');

  const submitErasureMutation = useMutation({
    mutationFn: async () => {
      if (!meQuery.data) throw new Error('Patient profile unavailable');
      const ok = await requestReauth(
        'Verify MFA to submit your NDPR restriction or crypto-shredding erasure request.',
      );
      if (!ok) return false;
      await apiClient.post('/erasure-requests', {
        patientId: meQuery.data.id,
        requestType,
        reason: reason.trim(),
      });
      return true;
    },
    onSuccess: (submitted) => {
      if (submitted) {
        void qc.invalidateQueries({ queryKey: ['erasure-requests'] });
        setReason('');
        toast({
          title: 'Privacy request submitted',
          description: 'A compliance administrator will review and process your request.',
          variant: 'success',
        });
      }
    },
    onError: (err: unknown) => {
      toast({
        title: 'Submission failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const handleExport = async (kind: 'fhir' | 'pdf') => {
    if (!meQuery.data) return;
    setExporting(kind);
    try {
      const endpoint =
        kind === 'fhir'
          ? `/interop/export/fhir/${meQuery.data.id}`
          : `/interop/export/pdf/${meQuery.data.id}`;
      const res = await apiClient.get<Blob>(endpoint, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        kind === 'fhir'
          ? `vitaledger-fhir-bundle-${meQuery.data.healthId}.json`
          : `vitaledger-health-summary-${meQuery.data.healthId}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({
        title: kind === 'fhir' ? 'FHIR R4 JSON exported' : 'Health summary PDF exported',
        variant: 'success',
      });
    } catch (err: unknown) {
      toast({ title: 'Export failed', description: mapApiError(err).message, variant: 'danger' });
    } finally {
      setExporting(null);
    }
  };

  if (meQuery.isLoading || consentsQuery.isLoading || erasureQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (meQuery.isError || !meQuery.data) {
    return (
      <ErrorState
        title="Unable to load privacy & data controls"
        description={meQuery.isError ? mapApiError(meQuery.error).message : 'Profile unavailable.'}
        onRetry={() => {
          void meQuery.refetch();
        }}
      />
    );
  }

  const consents = consentsQuery.data ?? [];
  const activeCount = consents.filter(
    (c) => !c.revokedAt && new Date(c.expiresAt) > new Date(),
  ).length;
  const revokedCount = consents.filter((c) => Boolean(c.revokedAt)).length;
  const expiredCount = consents.length - activeCount - revokedCount;
  const requests = erasureQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">Privacy &amp; Data</h1>
        <p className="text-[13px] text-muted">
          Exercise your NDPR &amp; GDPR data portability, restriction, and crypto-shredding rights.
        </p>
      </div>

      {/* Data Portability Exports */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Download className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Export My Health Data</span>
          </CardTitle>
          <CardDescription>
            Download a portable FHIR R4 Bundle (JSON) or human-readable clinical summary (PDF).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button
            variant="primary"
            loading={exporting === 'fhir'}
            onClick={() => {
              void handleExport('fhir');
            }}
          >
            <FileJson className="h-4 w-4" aria-hidden="true" />
            <span>Download FHIR R4 JSON</span>
          </Button>
          <Button
            variant="secondary"
            loading={exporting === 'pdf'}
            onClick={() => {
              void handleExport('pdf');
            }}
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>Download Clinical PDF</span>
          </Button>
        </CardContent>
      </Card>

      {/* Consent History Summary */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Consent History Summary</span>
              </CardTitle>
              <CardDescription>Overview of all on-chain consent grants on your identity.</CardDescription>
            </div>
            <Button asChild size="sm" variant="secondary">
              <Link to="/portal/patient/consents">Open Consent Center</Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-control border border-border bg-surface-subtle/40 p-3">
            <p className="text-[12px] text-muted">Active Consents</p>
            <p className="mt-1 text-[20px] font-bold text-success">{activeCount}</p>
          </div>
          <div className="rounded-control border border-border bg-surface-subtle/40 p-3">
            <p className="text-[12px] text-muted">Revoked Consents</p>
            <p className="mt-1 text-[20px] font-bold text-danger">{revokedCount}</p>
          </div>
          <div className="rounded-control border border-border bg-surface-subtle/40 p-3">
            <p className="text-[12px] text-muted">Expired Consents</p>
            <p className="mt-1 text-[20px] font-bold text-text">{expiredCount}</p>
          </div>
        </CardContent>
      </Card>

      {/* Restriction / Crypto-Shredding Request with NDPR Retention Explanation */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-danger" aria-hidden="true" />
            <span>Restriction &amp; Erasure Requests (NDPR / GDPR)</span>
          </CardTitle>
          <CardDescription>
            Submit a formal restriction or cryptographic key-destruction (crypto-shredding) request.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-control border border-border bg-surface-subtle/60 p-3.5 text-[12px] text-text space-y-1.5">
            <p className="flex items-center gap-1.5 font-semibold">
              <Scale className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>How NDPR &amp; Statutory Medical Retention Laws Apply</span>
            </p>
            <p className="text-muted">
              Under the Nigeria Data Protection Act (NDPA/NDPR) and healthcare statutory retention obligations, clinical records may be required to remain auditable for minimum medico-legal periods (typically 7 years for adults or until age 21 for minors). Because VitaLedger never stores personal data on the blockchain—only opaque hashes—<strong>crypto-shredding</strong> permanently destroys your per-patient Data Encryption Key (DEK) so off-chain ciphertext becomes cryptographically unreadable while preserving hash-chain audit integrity.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={requestType === 'RESTRICT' ? 'primary' : 'secondary'}
              onClick={() => {
                setRequestType('RESTRICT');
              }}
            >
              Restrict Processing
            </Button>
            <Button
              type="button"
              size="sm"
              variant={requestType === 'CRYPTO_SHRED' ? 'danger' : 'secondary'}
              onClick={() => {
                setRequestType('CRYPTO_SHRED');
              }}
            >
              Crypto-Shred Erasure (Irreversible)
            </Button>
          </div>

          <div>
            <Label htmlFor="erasure-reason">Reason for Request</Label>
            <Textarea
              id="erasure-reason"
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
              }}
              placeholder="Explain why you are requesting restriction or cryptographic erasure..."
            />
          </div>

          <Button
            variant={requestType === 'CRYPTO_SHRED' ? 'danger' : 'primary'}
            disabled={reason.trim().length < 5}
            loading={submitErasureMutation.isPending}
            onClick={() => {
              submitErasureMutation.mutate();
            }}
          >
            Submit {requestType === 'CRYPTO_SHRED' ? 'Crypto-Shred' : 'Restriction'} Request
          </Button>

          {/* Past Requests */}
          <div className="border-t border-border pt-4">
            <h3 className="mb-2 text-[14px] font-semibold text-text">Your Submitted Requests</h3>
            {requests.length === 0 ? (
              <EmptyState
                title="No privacy requests submitted"
                description="Submitted restriction or erasure requests and their compliance status appear here."
              />
            ) : (
              <div className="space-y-2">
                {requests.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-control border border-border bg-surface p-3 text-[13px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={r.requestType === 'CRYPTO_SHRED' ? 'danger' : 'warning'}>
                          {r.requestType}
                        </Badge>
                        <Badge variant="default">{r.status}</Badge>
                      </div>
                      <span className="text-[12px] text-muted">{formatLocalDate(r.createdAt)}</span>
                    </div>
                    <p className="mt-1.5 text-text">{r.reason}</p>
                    {r.legalRetentionNote ? (
                      <p className="mt-1 text-[12px] text-muted">
                        <strong>Compliance note:</strong> {r.legalRetentionNote}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}


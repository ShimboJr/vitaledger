import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileText, Printer, Search, ShieldCheck } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiClient, mapApiError } from '@/api/client';
import {
  useIssuedCertificates,
  usePatientSearch,
  type IssuedCertificateItem,
} from '@/api/clinical.hooks';
import { HashDisplay, TxLink } from '@/components/blockchain';
import { ClinicalAccessBanner } from '@/components/clinical/ClinicalAccessBanner';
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
  Input,
  Label,
  Skeleton,
  Switch,
  Textarea,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

export function ClinicianCertificatesPage() {
  const qc = useQueryClient();
  const certsQuery = useIssuedCertificates();

  const [patientId, setPatientId] = React.useState('');
  const [patientQuery, setPatientQuery] = React.useState('');
  const patientSearch = usePatientSearch(patientQuery);

  const [certificateType, setCertificateType] = React.useState<
    'SICK_LEAVE' | 'FITNESS' | 'MEDICAL_EXCUSE' | 'IMMUNIZATION_PROOF'
  >('SICK_LEAVE');
  const [validFrom, setValidFrom] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [validUntil, setValidUntil] = React.useState(() =>
    new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );
  const [daysOff, setDaysOff] = React.useState(3);
  const [fitForDuty, setFitForDuty] = React.useState(false);
  const [recommendation, setRecommendation] = React.useState('');
  const [previewCert, setPreviewCert] = React.useState<{
    verificationCode: string;
    certificateType: string;
    validFrom: string;
    validUntil: string;
    recommendation: string;
    recordHash: string;
    txHash: string | null;
  } | null>(null);

  const issueMutation = useMutation({
    mutationFn: async () => {
      if (!patientId || recommendation.trim().length < 5) {
        throw new Error('Select a patient and enter clinical recommendation');
      }
      const res = await apiClient.post<{
        certificate: IssuedCertificateItem;
        verificationCode: string;
      }>('/certificates', {
        patientId,
        certificate: {
          resourceType: 'MedicalCertificate',
          certificateType,
          validFrom: new Date(`${validFrom}T00:00:00Z`).toISOString(),
          validUntil: new Date(`${validUntil}T23:59:59Z`).toISOString(),
          daysOff,
          fitForDuty,
          recommendation: recommendation.trim(),
        },
      });
      return res.data;
    },
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ['certificates'] });
      setPreviewCert({
        verificationCode: data.verificationCode || data.certificate.verificationCode,
        certificateType,
        validFrom,
        validUntil,
        recommendation: recommendation.trim(),
        recordHash: data.certificate.recordHash,
        txHash: data.certificate.txHash,
      });
      setRecommendation('');
      toast({
        title: 'Medical certificate issued & anchored',
        description: `Verification code: ${data.verificationCode || data.certificate.verificationCode}`,
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Certificate issuance failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-text">Medical Certificates</h1>
        <p className="text-[13px] text-muted">
          Issue cryptographically verifiable medical certificates with anonymous public QR verification codes.
        </p>
      </div>

      {patientId ? <ClinicalAccessBanner patientId={patientId} /> : null}

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Issue Form */}
        <Card className="print:hidden">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-[15px]">
              <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Issue New Certificate</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!patientId ? (
              <div className="space-y-2">
                <Label htmlFor="cert-patient">Search Patient</Label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
                    aria-hidden="true"
                  />
                  <Input
                    id="cert-patient"
                    value={patientQuery}
                    onChange={(e) => {
                      setPatientQuery(e.target.value);
                    }}
                    placeholder="Name or Health ID..."
                    className="ps-8"
                  />
                </div>
                {(patientSearch.data ?? []).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!p.consentGranted}
                    onClick={() => {
                      setPatientId(p.id);
                    }}
                    className="flex w-full items-center justify-between rounded-control border border-border px-3 py-1.5 text-[12px] hover:bg-surface-subtle disabled:opacity-50"
                  >
                    <span>
                      {p.firstName ? `${p.firstName} ${p.lastName ?? ''}` : p.healthId} ({p.healthId})
                    </span>
                    <Badge variant={p.consentGranted ? 'success' : 'warning'}>
                      {p.consentGranted ? 'Select' : 'No Consent'}
                    </Badge>
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-control bg-surface-subtle px-3 py-2 text-[12px]">
                <span>Selected Patient ID: {patientId.slice(0, 8)}...</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPatientId('');
                  }}
                >
                  Change
                </Button>
              </div>
            )}

            <div>
              <Label htmlFor="cert-type">Certificate Type</Label>
              <select
                id="cert-type"
                value={certificateType}
                onChange={(e) => {
                  setCertificateType(e.target.value as typeof certificateType);
                }}
                className="h-9 w-full rounded-control border border-border bg-surface px-2.5 text-[13px] text-text"
              >
                <option value="SICK_LEAVE">Sick Leave</option>
                <option value="FITNESS">Fitness for Duty / School</option>
                <option value="MEDICAL_EXCUSE">Medical Excuse</option>
                <option value="IMMUNIZATION_PROOF">Immunization Proof</option>
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="cert-from">Valid From</Label>
                <Input
                  id="cert-from"
                  type="date"
                  value={validFrom}
                  onChange={(e) => {
                    setValidFrom(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="cert-until">Valid Until</Label>
                <Input
                  id="cert-until"
                  type="date"
                  value={validUntil}
                  onChange={(e) => {
                    setValidUntil(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="cert-days">Days Off</Label>
                <Input
                  id="cert-days"
                  type="number"
                  min={0}
                  max={365}
                  value={daysOff}
                  onChange={(e) => {
                    setDaysOff(Math.max(0, Number(e.target.value) || 0));
                  }}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-control border border-border px-3 py-2 text-[13px]">
              <span>Cleared / Fit for Duty</span>
              <Switch checked={fitForDuty} onCheckedChange={setFitForDuty} aria-label="Fit for duty" />
            </div>

            <div>
              <Label htmlFor="cert-rec">Clinical Recommendation (min 5 chars)</Label>
              <Textarea
                id="cert-rec"
                rows={3}
                value={recommendation}
                onChange={(e) => {
                  setRecommendation(e.target.value);
                }}
                placeholder="Patient requires 3 days bed rest and hydration following acute febrile illness..."
              />
            </div>

            <Button
              className="w-full"
              disabled={!patientId || recommendation.trim().length < 5}
              loading={issueMutation.isPending}
              onClick={() => {
                issueMutation.mutate();
              }}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Issue &amp; Anchor Certificate</span>
            </Button>
          </CardContent>
        </Card>

        {/* Live Certificate Preview & Print */}
        <Card className="print-certificate border-primary/40">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle>Certificate Preview</CardTitle>
                <CardDescription>Employers &amp; schools can scan the QR to verify authenticity without seeing PHI</CardDescription>
              </div>
              {previewCert ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="print:hidden"
                  onClick={() => {
                    window.print();
                  }}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>Print</span>
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent>
            {previewCert ? (
              <div className="space-y-4 rounded-card border border-border bg-surface-subtle/30 p-4 text-[13px]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <Badge variant="chain">{previewCert.certificateType}</Badge>
                    <p className="mt-2 font-mono text-[14px] font-bold text-primary">
                      Code: {previewCert.verificationCode}
                    </p>
                    <p className="text-[12px] text-muted">
                      Valid {previewCert.validFrom} to {previewCert.validUntil}
                    </p>
                  </div>
                  <div className="rounded-control border border-border bg-white p-2">
                    <QRCodeSVG
                      value={`${window.location.origin}/verify/${encodeURIComponent(previewCert.verificationCode)}`}
                      size={92}
                    />
                  </div>
                </div>
                <p className="rounded-control bg-surface p-3 text-text">{previewCert.recommendation}</p>
                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                  <HashDisplay hash={previewCert.recordHash} label="Hash" />
                  <TxLink txHash={previewCert.txHash} />
                </div>
              </div>
            ) : (
              <EmptyState
                title="No certificate selected for preview"
                description="Issue a certificate or select one from your issued list below to preview and print."
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Issued Certificates List */}
      <Card className="print:hidden">
        <CardHeader>
          <CardTitle className="text-[15px]">Recently Issued Certificates</CardTitle>
        </CardHeader>
        <CardContent>
          {certsQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : certsQuery.isError ? (
            <ErrorState
              title="Unable to load certificates"
              description={mapApiError(certsQuery.error).message}
              onRetry={() => {
                void certsQuery.refetch();
              }}
            />
          ) : (certsQuery.data ?? []).length === 0 ? (
            <EmptyState title="No certificates issued yet" />
          ) : (
            <ul className="divide-y divide-border text-[13px]">
              {(certsQuery.data ?? []).map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="primary">{c.type}</Badge>
                      <span className="font-mono font-semibold text-text">{c.verificationCode}</span>
                      <span className="text-muted">
                        Patient: {c.patient?.healthId ?? c.patientId.slice(0, 8)}
                      </span>
                    </div>
                    <p className="text-[12px] text-muted">Issued {formatLocalDate(c.issuedAt)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <TxLink txHash={c.txHash} />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setPreviewCert({
                          verificationCode: c.verificationCode,
                          certificateType: c.type,
                          validFrom: formatLocalDate(c.issuedAt),
                          validUntil: c.expiresAt ? formatLocalDate(c.expiresAt) : '—',
                          recommendation: `Verified ${c.type} certificate issued by ${c.facility?.name ?? 'VitaLedger Facility'}.`,
                          recordHash: c.recordHash,
                          txHash: c.txHash,
                        });
                      }}
                    >
                      Preview
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}


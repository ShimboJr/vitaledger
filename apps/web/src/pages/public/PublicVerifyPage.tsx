import * as React from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CameraOff, FileDigit, Hash, QrCode, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { mapApiError } from '@/api/client';
import {
  usePublicVerifyByCode,
  usePublicVerifyByHashMutation,
  type PublicVerifyResponse,
} from '@/api/hooks';
import { ChainBadge, HashDisplay, TxLink } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FileUpload,
  Input,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';

/** Computes SHA-256 hex (0x-prefixed) completely in-browser via Web Crypto API. */
export async function computeFileSha256InBrowser(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `0x${hex}`;
}

function VerifyResultPanel({
  result,
  error,
}: {
  result: PublicVerifyResponse | null;
  error: string | null;
}) {
  if (error) {
    return (
      <div
        role="alert"
        className="mt-4 rounded-card border border-danger/30 bg-danger-soft p-4 text-[13px] text-danger"
      >
        {error}
      </div>
    );
  }
  if (!result) return null;

  const badgeState = result.verified
    ? 'VERIFIED'
    : result.anchorStatus === 'PENDING'
      ? 'PENDING'
      : 'NOT_ANCHORED';

  return (
    <Card className="mt-5 border-primary/30">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>Verification Result</span>
          </CardTitle>
          <ChainBadge status={badgeState} />
        </div>
        <CardDescription>
          Anonymous verification — zero patient identity or medical content is exposed.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-[13px] sm:grid-cols-2">
        <div>
          <p className="text-muted">Anchor Status</p>
          <p className="font-medium text-text">{result.anchorStatus}</p>
        </div>
        <div>
          <p className="text-muted">Timestamp</p>
          <p className="font-medium text-text">
            {result.issuedAt
              ? formatLocalDate(result.issuedAt, undefined, true)
              : result.anchoredAt
                ? formatLocalDate(result.anchoredAt, undefined, true)
                : '—'}
          </p>
        </div>
        {result.issuingFacility ? (
          <div>
            <p className="text-muted">Issuing Facility</p>
            <p className="font-medium text-text">
              {result.issuingFacility.name} ({result.issuingFacility.code},{' '}
              {result.issuingFacility.state})
            </p>
          </div>
        ) : null}
        {result.certificateType ? (
          <div>
            <p className="text-muted">Certificate Type</p>
            <Badge variant="primary">{result.certificateType}</Badge>
          </div>
        ) : null}
        {result.txHash ? (
          <div className="sm:col-span-2">
            <p className="text-muted">Blockchain Transaction</p>
            <TxLink txHash={result.txHash} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function PublicVerifyPage() {
  const { t } = useTranslation();
  const { code: routeCode } = useParams();

  const [codeInput, setCodeInput] = React.useState(routeCode ?? '');
  const [submittedCode, setSubmittedCode] = React.useState<string | null>(routeCode ?? null);

  const [hashInput, setHashInput] = React.useState('');
  const [hashResult, setHashResult] = React.useState<PublicVerifyResponse | null>(null);
  const [hashError, setHashError] = React.useState<string | null>(null);

  const [localFile, setLocalFile] = React.useState<File | null>(null);
  const [computedFileHash, setComputedFileHash] = React.useState<string | null>(null);
  const [hashingFile, setHashingFile] = React.useState(false);

  const [scanning, setScanning] = React.useState(false);
  const [scanError, setScanError] = React.useState<string | null>(null);
  const scannerRef = React.useRef<Html5Qrcode | null>(null);

  const codeQuery = usePublicVerifyByCode(submittedCode);
  const hashMutation = usePublicVerifyByHashMutation();

  React.useEffect(() => {
    return () => {
      if (scannerRef.current?.isScanning) {
        void scannerRef.current.stop().catch(() => undefined);
      }
    };
  }, []);

  const verifyHash = async (hash: string) => {
    setHashError(null);
    setHashResult(null);
    try {
      const res = await hashMutation.mutateAsync(hash.trim());
      setHashResult(res);
    } catch (err: unknown) {
      setHashError(mapApiError(err).message);
    }
  };

  const handleFileChange = async (file: File | null) => {
    setLocalFile(file);
    setComputedFileHash(null);
    setHashResult(null);
    setHashError(null);
    if (!file) return;
    setHashingFile(true);
    try {
      const hex = await computeFileSha256InBrowser(file);
      setComputedFileHash(hex);
    } catch {
      setHashError('Unable to compute SHA-256 hash in this browser.');
    } finally {
      setHashingFile(false);
    }
  };

  const toggleScanner = async () => {
    setScanError(null);
    if (scanning) {
      if (scannerRef.current?.isScanning) {
        await scannerRef.current.stop().catch(() => undefined);
      }
      setScanning(false);
      return;
    }
    try {
      const scanner = new Html5Qrcode('vl-qr-reader');
      scannerRef.current = scanner;
      setScanning(true);
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          void scanner.stop().catch(() => undefined);
          setScanning(false);
          const trimmed = decodedText.trim();
          const certMatch = /VL-CERT-[A-Z0-9-]+/i.exec(trimmed);
          if (certMatch) {
            setCodeInput(certMatch[0]);
            setSubmittedCode(certMatch[0]);
          } else if (/^0x[0-9a-fA-F]{64}$/.test(trimmed)) {
            setHashInput(trimmed);
            void verifyHash(trimmed);
          } else {
            setCodeInput(trimmed);
            setSubmittedCode(trimmed);
          }
        },
        () => {
          // ignore per-frame scan miss
        },
      );
    } catch {
      setScanning(false);
      setScanError('Camera access unavailable or denied. Enter the certificate code or hash manually.');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div className="space-y-1.5">
        <h1 className="text-[28px] font-bold text-text">{t('verify.title')}</h1>
        <p className="text-[15px] text-muted">{t('verify.subtitle')}</p>
      </div>

      <Card>
        <CardContent className="pt-5">
          <Tabs defaultValue="code">
            <TabsList className="w-full justify-start">
              <TabsTrigger value="code">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {t('verify.tabCode')}
              </TabsTrigger>
              <TabsTrigger value="hash">
                <Hash className="h-3.5 w-3.5" aria-hidden="true" />
                {t('verify.tabHash')}
              </TabsTrigger>
              <TabsTrigger value="qr">
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                {t('verify.tabQr')}
              </TabsTrigger>
              <TabsTrigger value="file">
                <FileDigit className="h-3.5 w-3.5" aria-hidden="true" />
                {t('verify.tabFile')}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="code">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setSubmittedCode(codeInput.trim());
                }}
                className="space-y-3"
              >
                <div>
                  <Label htmlFor="verify-cert-code" required>
                    Certificate Verification Code
                  </Label>
                  <Input
                    id="verify-cert-code"
                    value={codeInput}
                    onChange={(e) => {
                      setCodeInput(e.target.value);
                    }}
                    placeholder="VL-CERT-XXXX-XXXX-XXXX"
                    className="font-mono"
                  />
                </div>
                <Button type="submit" loading={codeQuery.isFetching} disabled={codeInput.trim().length < 4}>
                  Verify Certificate
                </Button>
              </form>
              <VerifyResultPanel
                result={codeQuery.data ?? null}
                error={codeQuery.isError ? mapApiError(codeQuery.error).message : null}
              />
            </TabsContent>

            <TabsContent value="hash">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void verifyHash(hashInput);
                }}
                className="space-y-3"
              >
                <div>
                  <Label htmlFor="verify-content-hash" required>
                    Record or File Content Hash (bytes32)
                  </Label>
                  <Input
                    id="verify-content-hash"
                    value={hashInput}
                    onChange={(e) => {
                      setHashInput(e.target.value);
                    }}
                    placeholder="0x..."
                    className="font-mono"
                  />
                </div>
                <Button
                  type="submit"
                  loading={hashMutation.isPending}
                  disabled={!/^0x[0-9a-fA-F]{64}$/.test(hashInput.trim())}
                >
                  Verify Content Hash
                </Button>
              </form>
              <VerifyResultPanel result={hashResult} error={hashError} />
            </TabsContent>

            <TabsContent value="qr">
              <div className="space-y-3">
                <p className="text-[13px] text-muted">
                  Scan a VitaLedger medical certificate QR code with your device camera.
                </p>
                <Button
                  type="button"
                  variant={scanning ? 'danger' : 'primary'}
                  onClick={() => {
                    void toggleScanner();
                  }}
                >
                  {scanning ? (
                    <>
                      <CameraOff className="h-4 w-4" aria-hidden="true" />
                      Stop Camera
                    </>
                  ) : (
                    <>
                      <Camera className="h-4 w-4" aria-hidden="true" />
                      Start QR Camera Scanner
                    </>
                  )}
                </Button>
                <div
                  id="vl-qr-reader"
                  className="mx-auto max-w-sm overflow-hidden rounded-card border border-border bg-surface-subtle"
                />
                {scanError ? (
                  <p role="alert" className="text-[13px] text-danger">
                    {scanError}
                  </p>
                ) : null}
              </div>
              <VerifyResultPanel
                result={codeQuery.data ?? hashResult}
                error={codeQuery.isError ? mapApiError(codeQuery.error).message : hashError}
              />
            </TabsContent>

            <TabsContent value="file">
              <div className="space-y-4">
                <p className="rounded-control bg-primary-soft/60 p-3 text-[13px] text-primary">
                  {t('verify.filePrivacyNote')}
                </p>
                <FileUpload
                  file={localFile}
                  onFileSelected={(f) => {
                    void handleFileChange(f);
                  }}
                  label="Select a PDF, image, or clinical export to hash locally"
                  helper="SHA-256 computed client-side via Web Crypto API — zero bytes uploaded"
                />
                {hashingFile ? <p className="text-[13px] text-muted">Computing local SHA-256...</p> : null}
                {computedFileHash ? (
                  <div className="space-y-3 rounded-control border border-border bg-surface-subtle p-3">
                    <div>
                      <p className="mb-1 text-[12px] text-muted">Computed Local SHA-256 Hash</p>
                      <HashDisplay hash={computedFileHash} head={12} tail={10} />
                    </div>
                    <Button
                      size="sm"
                      loading={hashMutation.isPending}
                      onClick={() => {
                        void verifyHash(computedFileHash);
                      }}
                    >
                      Check Hash Against VitaLedger Registry
                    </Button>
                  </div>
                ) : null}
              </div>
              <VerifyResultPanel result={hashResult} error={hashError} />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}


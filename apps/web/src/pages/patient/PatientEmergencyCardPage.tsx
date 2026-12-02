import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, HeartPulse, Printer, RefreshCw, ShieldAlert, ShieldOff } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiClient, mapApiError } from '@/api/client';
import { useMyAccessLogs, usePatientMe } from '@/api/patient.hooks';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Skeleton,
  Switch,
} from '@/components/ui';
import { formatLocalDate } from '@/i18n';
import { toast } from '@/stores/toast.store';

const EMERGENCY_TOKEN_STORAGE_PREFIX = 'vl:emergency-token:';

function readStoredEmergencyToken(patientId: string): string | null {
  try {
    return window.localStorage.getItem(`${EMERGENCY_TOKEN_STORAGE_PREFIX}${patientId}`);
  } catch {
    return null;
  }
}

function writeStoredEmergencyToken(patientId: string, token: string | null): void {
  try {
    const key = `${EMERGENCY_TOKEN_STORAGE_PREFIX}${patientId}`;
    if (token) {
      window.localStorage.setItem(key, token);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

export function PatientEmergencyCardPage() {
  const qc = useQueryClient();
  const meQuery = usePatientMe();
  const accessQuery = useMyAccessLogs();

  const [enabled, setEnabled] = React.useState(true);
  const [includeBloodGroup, setIncludeBloodGroup] = React.useState(true);
  const [includeGenotype, setIncludeGenotype] = React.useState(true);
  const [includeAllergies, setIncludeAllergies] = React.useState(true);
  const [includeChronicConditions, setIncludeChronicConditions] = React.useState(true);
  const [contactName, setContactName] = React.useState('');
  const [contactRel, setContactRel] = React.useState('');
  const [contactPhone, setContactPhone] = React.useState('');
  const [activeToken, setActiveToken] = React.useState<string | null>(null);
  const [revokeConfirmOpen, setRevokeConfirmOpen] = React.useState(false);

  React.useEffect(() => {
    const patient = meQuery.data;
    if (!patient) return;
    const ep = patient.emergencyProfile;
    if (ep) {
      setEnabled(ep.enabled);
      setIncludeBloodGroup(ep.includeBloodGroup);
      setIncludeGenotype(ep.includeGenotype);
      setIncludeAllergies(ep.includeAllergies);
      setIncludeChronicConditions(ep.includeChronicConditions);
      setContactName(ep.emergencyContact?.name ?? '');
      setContactRel(ep.emergencyContact?.relationship ?? '');
      setContactPhone(ep.emergencyContact?.phone ?? '');
      if (!ep.enabled) {
        setActiveToken(null);
        writeStoredEmergencyToken(patient.id, null);
        return;
      }
    }
    const stored = readStoredEmergencyToken(patient.id);
    if (stored) {
      setActiveToken((prev) => prev ?? stored);
    }
  }, [meQuery.data]);

  const saveMutation = useMutation({
    mutationFn: async (opts: { rotateToken: boolean; forceDisable?: boolean }) => {
      if (!meQuery.data) throw new Error('Patient profile unavailable');
      const nextEnabled = opts.forceDisable ? false : opts.rotateToken ? true : enabled;
      const res = await apiClient.put<{
        emergencyProfile: unknown;
        tokenIssued?: boolean;
        qrToken?: string | null;
        qrUrlPath?: string | null;
        emergencyToken?: string | null;
      }>(`/patients/${meQuery.data.id}/emergency-profile`, {
        enabled: nextEnabled,
        includeBloodGroup,
        includeGenotype,
        includeAllergies,
        includeChronicConditions,
        emergencyContact:
          contactName.trim() && contactPhone.trim()
            ? {
                name: contactName.trim(),
                relationship: contactRel.trim() || 'Emergency Contact',
                phone: contactPhone.trim(),
              }
            : null,
        rotateToken: opts.rotateToken,
      });
      return res.data;
    },
    onSuccess: (data, vars) => {
      const patientId = meQuery.data?.id;
      void qc.invalidateQueries({ queryKey: ['patient', 'me'] });
      void qc.invalidateQueries({ queryKey: ['patient', 'access-logs'] });
      const issuedToken = data.qrToken ?? data.emergencyToken ?? null;
      if (issuedToken) {
        setActiveToken(issuedToken);
        setEnabled(true);
        if (patientId) writeStoredEmergencyToken(patientId, issuedToken);
      } else if (vars.forceDisable || !enabled) {
        setActiveToken(null);
        setEnabled(false);
        if (patientId) writeStoredEmergencyToken(patientId, null);
      }
      toast({
        title: vars.forceDisable
          ? 'Emergency card disabled & token revoked'
          : vars.rotateToken
            ? 'Emergency QR token generated'
            : 'Emergency card settings saved',
        variant: vars.forceDisable ? 'info' : 'success',
      });
      setRevokeConfirmOpen(false);
    },
    onError: (err: unknown) => {
      toast({ title: 'Save failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  if (meQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (meQuery.isError || !meQuery.data) {
    return (
      <ErrorState
        title="Unable to load emergency card"
        description={meQuery.isError ? mapApiError(meQuery.error).message : 'Profile unavailable.'}
        onRetry={() => {
          void meQuery.refetch();
        }}
      />
    );
  }

  const patient = meQuery.data;
  const emergencyUrl = activeToken
    ? `${window.location.origin}/emergency/${encodeURIComponent(activeToken)}`
    : null;
  const viewLogs = (accessQuery.data ?? []).filter((l) =>
    l.action.toUpperCase().includes('EMERGENCY'),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Emergency Card</h1>
          <p className="text-[13px] text-muted">
            Configure the critical safety details responders see when scanning your wallet-size QR card.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              saveMutation.mutate({ rotateToken: true });
            }}
            loading={saveMutation.isPending}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>{activeToken ? 'Regenerate QR Token' : 'Generate QR Token'}</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!enabled}
            onClick={() => {
              window.print();
            }}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print Wallet Card</span>
          </Button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Controls */}
        <Card className="print:hidden">
          <CardHeader>
            <CardTitle>Visible Emergency Fields</CardTitle>
            <CardDescription>
              Only the fields toggled on below are returned by your public emergency QR link.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-control border border-border bg-surface-subtle/40 p-3">
              <div>
                <p className="text-[13px] font-semibold text-text">Emergency Card Active</p>
                <p className="text-[12px] text-muted">Allow first responders to scan your QR code</p>
              </div>
              <Switch
                checked={enabled}
                onCheckedChange={setEnabled}
                aria-label="Enable emergency card"
              />
            </div>

            <div className="space-y-2.5 text-[13px]">
              {[
                {
                  label: 'Blood Group',
                  value: patient.bloodGroup ?? 'Not set',
                  checked: includeBloodGroup,
                  onChange: setIncludeBloodGroup,
                },
                {
                  label: 'Genotype',
                  value: patient.genotype ?? 'Not set',
                  checked: includeGenotype,
                  onChange: setIncludeGenotype,
                },
                {
                  label: 'Allergies',
                  value: 'Active recorded allergies',
                  checked: includeAllergies,
                  onChange: setIncludeAllergies,
                },
                {
                  label: 'Chronic Conditions',
                  value: 'Non-sensitive active conditions',
                  checked: includeChronicConditions,
                  onChange: setIncludeChronicConditions,
                },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-text">{row.label}</p>
                    <p className="text-[12px] text-muted">{row.value}</p>
                  </div>
                  <Switch
                    checked={row.checked}
                    onCheckedChange={row.onChange}
                    aria-label={`Show ${row.label} on emergency card`}
                  />
                </div>
              ))}
            </div>

            <div className="space-y-2.5 border-t border-border pt-3">
              <p className="text-[13px] font-semibold text-text">Emergency Contact</p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <Label htmlFor="ec-name">Name</Label>
                  <Input
                    id="ec-name"
                    value={contactName}
                    onChange={(e) => {
                      setContactName(e.target.value);
                    }}
                    placeholder="Contact name"
                  />
                </div>
                <div>
                  <Label htmlFor="ec-rel">Relationship</Label>
                  <Input
                    id="ec-rel"
                    value={contactRel}
                    onChange={(e) => {
                      setContactRel(e.target.value);
                    }}
                    placeholder="Spouse / Sibling"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="ec-phone">Phone Number</Label>
                <Input
                  id="ec-phone"
                  value={contactPhone}
                  onChange={(e) => {
                    setContactPhone(e.target.value);
                  }}
                  placeholder="+234 800 000 0000"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  setRevokeConfirmOpen(true);
                }}
              >
                <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Revoke &amp; Disable</span>
              </Button>
              <Button
                loading={saveMutation.isPending}
                onClick={() => {
                  saveMutation.mutate({ rotateToken: false });
                }}
              >
                Save Settings
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Live Wallet-Size Printable Card Preview */}
        <div className="space-y-4">
          <Card className="print-health-card border-2 border-danger/50 bg-surface">
            <CardHeader className="bg-danger-soft/50 pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-danger">
                  <HeartPulse className="h-5 w-5" aria-hidden="true" />
                  <CardTitle className="text-danger">VITALEDGER EMERGENCY CARD</CardTitle>
                </div>
                <Badge variant={enabled ? 'danger' : 'default'}>
                  {enabled ? 'ACTIVE' : 'DISABLED'}
                </Badge>
              </div>
              <CardDescription className="font-mono text-[12px]">
                Health ID: {patient.healthId}
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-2 text-[13px]">
                  <p className="text-[15px] font-bold text-text">
                    {patient.pii ? `${patient.pii.firstName} ${patient.pii.lastName}` : 'Patient'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {includeBloodGroup ? (
                      <Badge variant="danger">Blood: {patient.bloodGroup ?? 'Unset'}</Badge>
                    ) : null}
                    {includeGenotype ? (
                      <Badge variant="primary">Genotype: {patient.genotype ?? 'Unset'}</Badge>
                    ) : null}
                  </div>
                  <p className="text-[12px] text-muted">
                    {includeAllergies ? 'Allergies visible · ' : ''}
                    {includeChronicConditions ? 'Chronic conditions visible' : ''}
                  </p>
                  {contactName || contactPhone ? (
                    <div className="rounded-control bg-surface-subtle p-2 text-[12px]">
                      <span className="font-semibold text-text">ICE Contact: </span>
                      <span>
                        {contactName} ({contactRel || 'Emergency'}) · {contactPhone}
                      </span>
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-col items-center gap-1.5 rounded-control border border-border bg-white p-2.5 text-center">
                  {emergencyUrl ? (
                    <>
                      <QRCodeSVG value={emergencyUrl} size={108} />
                      <span className="text-[10px] font-medium text-slate-700">
                        Scan for Emergency Info
                      </span>
                    </>
                  ) : (
                    <div className="flex h-[108px] w-[108px] flex-col items-center justify-center p-2 text-[11px] text-slate-600">
                      <span>Click &ldquo;Generate QR Token&rdquo; to mint a scannable link.</span>
                    </div>
                  )}
                </div>
              </div>

              {emergencyUrl ? (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-control border border-border bg-surface-subtle px-3 py-1.5 text-[12px] print:hidden">
                  <span className="truncate font-mono text-text">{emergencyUrl}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      void navigator.clipboard.writeText(emergencyUrl).then(() => {
                        toast({ title: 'Emergency link copied', variant: 'success' });
                      });
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy</span>
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Emergency View Log */}
          <Card className="print:hidden">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <ShieldAlert className="h-4 w-4 text-danger" aria-hidden="true" />
                <span>Emergency Card View Log</span>
              </CardTitle>
              <CardDescription>Every scan or emergency access is audited here.</CardDescription>
            </CardHeader>
            <CardContent>
              {viewLogs.length === 0 ? (
                <EmptyState
                  title="No emergency scans recorded"
                  description="If a responder scans your card, the timestamp and event will appear here immediately."
                />
              ) : (
                <ul className="divide-y divide-border text-[13px]">
                  {viewLogs.map((l) => (
                    <li key={l.seq} className="flex items-center justify-between py-2">
                      <span className="font-medium text-text">{l.action}</span>
                      <span className="text-[12px] text-muted">{formatLocalDate(l.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={revokeConfirmOpen}
        onOpenChange={setRevokeConfirmOpen}
        title="Revoke & Disable Emergency Card?"
        description="Any printed QR cards will immediately stop working until you re-enable and generate a new token."
        confirmLabel="Revoke Token"
        destructive
        loading={saveMutation.isPending}
        onConfirm={() => {
          saveMutation.mutate({ rotateToken: false, forceDisable: true });
        }}
      />
    </div>
  );
}


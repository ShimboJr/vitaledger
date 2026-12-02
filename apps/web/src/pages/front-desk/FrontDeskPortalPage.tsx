import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConsentScope } from '@vitaledger/shared';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Printer,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiClient, mapApiError } from '@/api/client';
import {
  useFacilityQueue,
  usePatientSearch,
  type PatientSearchHit,
} from '@/api/clinical.hooks';
import {
  useDirectory,
  useMyAppointments,
  usePractitionerSlots,
} from '@/api/patient.hooks';
import { ScopePicker } from '@/components/blockchain';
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { formatLocalDate, formatLocalTime } from '@/i18n';
import { toast } from '@/stores/toast.store';

const FACILITY_TREATMENT_MASK =
  ConsentScope.DEMOGRAPHICS |
  ConsentScope.ALLERGIES |
  ConsentScope.MEDICATIONS |
  ConsentScope.DIAGNOSES |
  ConsentScope.VITALS |
  ConsentScope.LAB |
  ConsentScope.IMAGING |
  ConsentScope.NOTES |
  ConsentScope.IMMUNIZATIONS;

export function FrontDeskPortalPage() {
  const qc = useQueryClient();
  const queueQuery = useFacilityQueue();
  const apptsQuery = useMyAppointments();
  const directoryQuery = useDirectory();

  // 1. Register Patient + Duplicate Warning + Insurance + Health ID Card
  const [firstName, setFirstName] = React.useState('');
  const [lastName, setLastName] = React.useState('');
  const [dob, setDob] = React.useState('');
  const [sex, setSex] = React.useState<'FEMALE' | 'MALE' | 'INTERSEX' | 'UNKNOWN'>('FEMALE');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [bloodGroup, setBloodGroup] = React.useState('');
  const [genotype, setGenotype] = React.useState('');
  const [insuranceProvider, setInsuranceProvider] = React.useState('');
  const [insurancePolicy, setInsurancePolicy] = React.useState('');
  const [insurancePlan, setInsurancePlan] = React.useState('');
  const [duplicates, setDuplicates] = React.useState<
    Array<{ patientId: string; healthId: string; similarityScore: number }>
  >([]);
  const [createdCard, setCreatedCard] = React.useState<{
    patientId: string;
    healthId: string;
    identityId: string;
    fullName: string;
  } | null>(null);

  // 2. Check-in / Walk-in Queue
  const [checkinSearch, setCheckinSearch] = React.useState('');
  const checkinSearchQuery = usePatientSearch(checkinSearch);
  const [checkinPriority, setCheckinPriority] = React.useState<'NORMAL' | 'URGENT' | 'EMERGENCY'>(
    'NORMAL',
  );

  // 3. Assisted Consent OTP Flow
  const [consentSearch, setConsentSearch] = React.useState('');
  const consentSearchQuery = usePatientSearch(consentSearch);
  const [consentPatient, setConsentPatient] = React.useState<PatientSearchHit | null>(null);
  const [consentScopes, setConsentScopes] = React.useState<number>(FACILITY_TREATMENT_MASK);
  const [consentExpiry, setConsentExpiry] = React.useState<'24h' | '7d' | '30d' | '90d'>('30d');
  const [challengeId, setChallengeId] = React.useState<string | null>(null);
  const [devOtpHint, setDevOtpHint] = React.useState<string | null>(null);
  const [otpInput, setOtpInput] = React.useState('');

  // 4. Appointment Desk
  const [apptPatientId, setApptPatientId] = React.useState('');
  const [apptPractitionerId, setApptPractitionerId] = React.useState('');
  const [apptDate, setApptDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [apptSlot, setApptSlot] = React.useState('');
  const [apptReason, setApptReason] = React.useState('Outpatient consultation');
  const slotsQuery = usePractitionerSlots(apptPractitionerId, apptDate);

  const checkDuplicatesMutation = useMutation({
    mutationFn: async () => {
      if (!firstName.trim() || !lastName.trim() || !dob) return [];
      const res = await apiClient.post<{
        matches: Array<{ patientId: string; healthId: string; similarityScore: number }>;
      }>('/patients/duplicates/check', {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        dob: new Date(`${dob}T00:00:00Z`).toISOString(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      });
      return res.data.matches;
    },
    onSuccess: (matches) => {
      setDuplicates(matches);
      if (matches.length === 0) {
        toast({ title: 'No duplicate patients found', variant: 'success' });
      } else {
        toast({
          title: `${String(matches.length)} potential duplicate(s) detected`,
          variant: 'warning',
        });
      }
    },
  });

  const registerMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{
        patientId: string;
        healthId: string;
        identityId: string;
      }>('/patients', {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        dob: new Date(`${dob}T00:00:00Z`).toISOString(),
        sex,
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(bloodGroup.trim() ? { bloodGroup: bloodGroup.trim() } : {}),
        ...(genotype.trim() ? { genotype: genotype.trim() } : {}),
        ...(insuranceProvider.trim() && insurancePolicy.trim()
          ? {
              insurance: {
                provider: insuranceProvider.trim(),
                policyNumber: insurancePolicy.trim(),
                ...(insurancePlan.trim() ? { plan: insurancePlan.trim() } : {}),
              },
            }
          : {}),
      });
      return res.data;
    },
    onSuccess: (data) => {
      setCreatedCard({
        ...data,
        fullName: `${firstName.trim()} ${lastName.trim()}`,
      });
      setFirstName('');
      setLastName('');
      setDob('');
      setPhone('');
      setEmail('');
      setDuplicates([]);
      toast({
        title: 'Patient registered & identity anchored',
        description: `Health ID: ${data.healthId}`,
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Registration failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const checkInMutation = useMutation({
    mutationFn: async (patientId: string) => {
      await apiClient.post('/queue/check-in', {
        patientId,
        priority: checkinPriority,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['queue'] });
      toast({ title: 'Patient checked into triage queue', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Check-in failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const initiateAssistedConsent = useMutation({
    mutationFn: async () => {
      if (!consentPatient) throw new Error('Select a patient first');
      const res = await apiClient.post<{ challengeId: string; otp?: string; expiresAt: string }>(
        '/consents/assisted/initiate',
        {
          patientId: consentPatient.id,
          scopeMask: consentScopes,
          expiryPreset: consentExpiry,
        },
      );
      return res.data;
    },
    onSuccess: (data) => {
      setChallengeId(data.challengeId);
      setDevOtpHint(data.otp ?? null);
      toast({
        title: 'OTP sent to patient',
        description: 'Ask the patient to read the 6-digit verification code to confirm facility consent.',
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'Could not send OTP',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const confirmAssistedConsent = useMutation({
    mutationFn: async () => {
      if (!challengeId) throw new Error('Initiate OTP first');
      const res = await apiClient.post('/consents/assisted/confirm', {
        challengeId,
        otp: otpInput.trim(),
      });
      return res.data as unknown;
    },
    onSuccess: () => {
      setChallengeId(null);
      setDevOtpHint(null);
      setOtpInput('');
      toast({
        title: 'Facility consent granted on-chain!',
        description: 'Clinicians at this facility can now access consented patient records.',
        variant: 'success',
      });
    },
    onError: (err: unknown) => {
      toast({
        title: 'OTP verification failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const bookApptMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post('/appointments', {
        patientId: apptPatientId,
        practitionerId: apptPractitionerId,
        scheduledAt: apptSlot,
        durationMinutes: 30,
        reason: apptReason.trim() || 'Outpatient visit',
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      setApptSlot('');
      toast({ title: 'Appointment booked', variant: 'success' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Booking failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">
            Front Desk &amp; Registration
          </h1>
          <p className="text-[13px] text-muted">
            Demographics onboarding, walk-in queue check-in, appointment desk, and OTP assisted consent. Zero clinical content is accessible from this role.
          </p>
        </div>
        <Badge variant="default">Demographics &amp; Reception Only</Badge>
      </div>

      <Tabs defaultValue="register">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="register">
            <UserPlus className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Register Patient
          </TabsTrigger>
          <TabsTrigger value="assisted-consent">
            <ShieldCheck className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Assisted Consent (OTP)
          </TabsTrigger>
          <TabsTrigger value="queue">
            <Users className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Check-In &amp; Queue ({(queueQuery.data ?? []).length})
          </TabsTrigger>
          <TabsTrigger value="appointments">
            <Calendar className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Appointment Desk
          </TabsTrigger>
        </TabsList>

        {/* 1. REGISTER PATIENT + DUPLICATE CHECK + INSURANCE + HEALTH ID CARD */}
        <TabsContent value="register" className="grid gap-5 lg:grid-cols-2">
          <Card className="print:hidden">
            <CardHeader>
              <CardTitle className="text-[15px]">New Patient Onboarding</CardTitle>
              <CardDescription>
                Generates Luhn-validated Health ID, derives on-chain identityId, and wraps per-patient DEK.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="fd-fn">First Name</Label>
                  <Input
                    id="fd-fn"
                    value={firstName}
                    onChange={(e) => {
                      setFirstName(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="fd-ln">Last Name</Label>
                  <Input
                    id="fd-ln"
                    value={lastName}
                    onChange={(e) => {
                      setLastName(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="fd-dob">Date of Birth</Label>
                  <Input
                    id="fd-dob"
                    type="date"
                    value={dob}
                    onChange={(e) => {
                      setDob(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="fd-sex">Sex</Label>
                  <select
                    id="fd-sex"
                    value={sex}
                    onChange={(e) => {
                      setSex(e.target.value as typeof sex);
                    }}
                    className="vl-touch-target h-[38px] w-full rounded-control border border-border bg-surface px-2.5 text-[14px] text-text"
                  >
                    <option value="FEMALE">Female</option>
                    <option value="MALE">Male</option>
                    <option value="INTERSEX">Intersex</option>
                    <option value="UNKNOWN">Unknown</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="fd-phone">Phone</Label>
                  <Input
                    id="fd-phone"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                    }}
                    placeholder="+2348000000000"
                  />
                </div>
                <div>
                  <Label htmlFor="fd-email">Email</Label>
                  <Input
                    id="fd-email"
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="fd-blood">Blood Group</Label>
                  <Input
                    id="fd-blood"
                    value={bloodGroup}
                    onChange={(e) => {
                      setBloodGroup(e.target.value);
                    }}
                    placeholder="O+"
                  />
                </div>
                <div>
                  <Label htmlFor="fd-geno">Genotype</Label>
                  <Input
                    id="fd-geno"
                    value={genotype}
                    onChange={(e) => {
                      setGenotype(e.target.value);
                    }}
                    placeholder="AA"
                  />
                </div>
              </div>

              <div className="space-y-2 border-t border-border pt-3">
                <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">
                  Insurance Capture (NHIA / HMO)
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="fd-ins-prov">Provider</Label>
                    <Input
                      id="fd-ins-prov"
                      value={insuranceProvider}
                      onChange={(e) => {
                        setInsuranceProvider(e.target.value);
                      }}
                      placeholder="NHIA / Hygeia"
                    />
                  </div>
                  <div>
                    <Label htmlFor="fd-ins-pol">Policy Number</Label>
                    <Input
                      id="fd-ins-pol"
                      value={insurancePolicy}
                      onChange={(e) => {
                        setInsurancePolicy(e.target.value);
                      }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="fd-ins-plan">Plan</Label>
                    <Input
                      id="fd-ins-plan"
                      value={insurancePlan}
                      onChange={(e) => {
                        setInsurancePlan(e.target.value);
                      }}
                      placeholder="Gold / Standard"
                    />
                  </div>
                </div>
              </div>

              {duplicates.length > 0 ? (
                <div
                  role="alert"
                  className="rounded-control border border-warning/60 bg-warning-soft/50 p-3 text-[12px]"
                >
                  <p className="flex items-center gap-1.5 font-semibold text-warning">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <span>Potential Duplicate Patients Detected</span>
                  </p>
                  <ul className="mt-1 space-y-1">
                    {duplicates.map((d) => (
                      <li key={d.patientId}>
                        <span className="font-mono font-semibold">{d.healthId}</span> (similarity{' '}
                        {Math.round(d.similarityScore * 100)}%)
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!firstName.trim() || !lastName.trim() || !dob}
                  loading={checkDuplicatesMutation.isPending}
                  onClick={() => {
                    checkDuplicatesMutation.mutate();
                  }}
                >
                  Check Duplicates
                </Button>
                <Button
                  type="button"
                  disabled={!firstName.trim() || !lastName.trim() || !dob}
                  loading={registerMutation.isPending}
                  onClick={() => {
                    registerMutation.mutate();
                  }}
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  <span>Register Patient</span>
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Printable Health ID Card with QR */}
          <Card className="border-primary/40">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-[15px]">Patient Health ID Card</CardTitle>
                  <CardDescription>Print or hand over immediately after registration</CardDescription>
                </div>
                {createdCard ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="print:hidden"
                    onClick={() => {
                      window.print();
                    }}
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>Print Card</span>
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent>
              {createdCard ? (
                <div className="rounded-card border-2 border-primary/50 bg-surface-subtle/40 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <Badge variant="primary">VITALEDGER HEALTH ID</Badge>
                      <p className="mt-2 text-[17px] font-bold text-text">{createdCard.fullName}</p>
                      <p className="font-mono text-[15px] font-bold text-primary">
                        {createdCard.healthId}
                      </p>
                      <p className="mt-1 font-mono text-[10px] text-muted">
                        ID: {createdCard.identityId.slice(0, 18)}...
                      </p>
                    </div>
                    <div className="rounded-control border border-border bg-white p-2">
                      <QRCodeSVG value={createdCard.healthId} size={90} />
                    </div>
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="No Health ID card generated yet"
                  description="Register a patient on the left to mint their Health ID card and QR code."
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 2. ASSISTED CONSENT OTP FLOW */}
        <TabsContent value="assisted-consent" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Assisted Facility Consent (Patient OTP)</span>
              </CardTitle>
              <CardDescription>
                Send a 6-digit OTP to the patient to authorize on-chain consent for this facility&apos;s identity.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!consentPatient ? (
                <div className="space-y-2">
                  <Label htmlFor="ac-search">Find Patient</Label>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted"
                      aria-hidden="true"
                    />
                    <Input
                      id="ac-search"
                      value={consentSearch}
                      onChange={(e) => {
                        setConsentSearch(e.target.value);
                      }}
                      placeholder="Search by name, Health ID, or phone..."
                      className="ps-8"
                    />
                  </div>
                  {(consentSearchQuery.data ?? []).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setConsentPatient(p);
                      }}
                      className="flex w-full items-center justify-between rounded-control border border-border px-3 py-2 text-start text-[13px] hover:bg-surface-subtle"
                    >
                      <span>
                        <strong>{p.firstName ? `${p.firstName} ${p.lastName ?? ''}` : p.healthId}</strong>{' '}
                        <span className="font-mono text-[12px] text-primary">{p.healthId}</span>
                      </span>
                      <Badge variant="primary">Select</Badge>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between rounded-control border border-primary/40 bg-primary-soft/30 px-3 py-2 text-[13px]">
                    <span>
                      Patient:{' '}
                      <strong>
                        {consentPatient.firstName
                          ? `${consentPatient.firstName} ${consentPatient.lastName ?? ''}`
                          : consentPatient.healthId}
                      </strong>{' '}
                      ({consentPatient.healthId})
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setConsentPatient(null);
                        setChallengeId(null);
                      }}
                    >
                      Change
                    </Button>
                  </div>

                  {!challengeId ? (
                    <>
                      <ScopePicker value={consentScopes} onChange={setConsentScopes} />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12px] font-medium text-muted">Duration:</span>
                        {(['24h', '7d', '30d', '90d'] as const).map((p) => (
                          <Button
                            key={p}
                            size="sm"
                            variant={consentExpiry === p ? 'primary' : 'secondary'}
                            onClick={() => {
                              setConsentExpiry(p);
                            }}
                          >
                            {p}
                          </Button>
                        ))}
                      </div>
                      <Button
                        disabled={consentScopes <= 0}
                        loading={initiateAssistedConsent.isPending}
                        onClick={() => {
                          initiateAssistedConsent.mutate();
                        }}
                      >
                        Send OTP to Patient
                      </Button>
                    </>
                  ) : (
                    <div className="max-w-md space-y-3 rounded-card border border-border bg-surface-subtle/50 p-4">
                      <p className="text-[13px] font-semibold text-text">
                        Enter 6-Digit OTP Provided by Patient
                      </p>
                      {devOtpHint ? (
                        <p className="text-[12px] text-muted">
                          Demo OTP code: <strong className="font-mono text-primary">{devOtpHint}</strong>
                        </p>
                      ) : null}
                      <Input
                        value={otpInput}
                        maxLength={6}
                        inputMode="numeric"
                        placeholder="000000"
                        onChange={(e) => {
                          setOtpInput(e.target.value);
                        }}
                        className="font-mono text-[16px] tracking-widest"
                      />
                      <div className="flex gap-2">
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setChallengeId(null);
                          }}
                        >
                          Restart
                        </Button>
                        <Button
                          disabled={otpInput.trim().length !== 6}
                          loading={confirmAssistedConsent.isPending}
                          onClick={() => {
                            confirmAssistedConsent.mutate();
                          }}
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          <span>Confirm OTP &amp; Grant Consent</span>
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 3. CHECK-IN & WALK-IN QUEUE */}
        <TabsContent value="queue" className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <ClipboardCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Walk-In &amp; Scheduled Check-In</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label htmlFor="ci-priority">Triage Priority</Label>
                <select
                  id="ci-priority"
                  value={checkinPriority}
                  onChange={(e) => {
                    setCheckinPriority(e.target.value as typeof checkinPriority);
                  }}
                  className="vl-touch-target h-[38px] w-full rounded-control border border-border bg-surface px-2.5 text-[14px] text-text"
                >
                  <option value="NORMAL">Normal</option>
                  <option value="URGENT">Urgent</option>
                  <option value="EMERGENCY">Emergency</option>
                </select>
              </div>
              <Input
                value={checkinSearch}
                onChange={(e) => {
                  setCheckinSearch(e.target.value);
                }}
                placeholder="Search patient by name, Health ID, or phone..."
              />
              <div className="space-y-1.5">
                {(checkinSearchQuery.data ?? []).map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-control border border-border px-3 py-2 text-[13px]"
                  >
                    <div>
                      <p className="font-semibold text-text">
                        {p.firstName ? `${p.firstName} ${p.lastName ?? ''}` : p.healthId}
                      </p>
                      <p className="font-mono text-[11px] text-muted">{p.healthId}</p>
                    </div>
                    <Button
                      size="sm"
                      loading={checkInMutation.isPending}
                      onClick={() => {
                        checkInMutation.mutate(p.id);
                      }}
                    >
                      Check In
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Live Walk-In Queue</CardTitle>
            </CardHeader>
            <CardContent>
              {queueQuery.isLoading ? (
                <Skeleton className="h-40 w-full" />
              ) : queueQuery.isError ? (
                <ErrorState
                  title="Unable to load queue"
                  description={mapApiError(queueQuery.error).message}
                  onRetry={() => {
                    void queueQuery.refetch();
                  }}
                />
              ) : (queueQuery.data ?? []).length === 0 ? (
                <EmptyState title="No patients waiting" />
              ) : (
                <ul className="divide-y divide-border text-[13px]">
                  {(queueQuery.data ?? []).map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div>
                        <span className="font-mono font-semibold text-text">
                          {q.patient?.healthId ?? q.patientId.slice(0, 8)}
                        </span>
                        <span className="ms-2 text-[12px] text-muted">
                          {formatLocalTime(q.checkedInAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={
                            q.priority === 'EMERGENCY'
                              ? 'danger'
                              : q.priority === 'URGENT'
                                ? 'warning'
                                : 'default'
                          }
                        >
                          {q.priority}
                        </Badge>
                        <Badge variant="primary">{q.status}</Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 4. APPOINTMENT DESK */}
        <TabsContent value="appointments" className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Book Patient Appointment</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label htmlFor="fd-appt-pat">Patient UUID (or paste from Registration)</Label>
                <Input
                  id="fd-appt-pat"
                  value={apptPatientId}
                  onChange={(e) => {
                    setApptPatientId(e.target.value);
                  }}
                  placeholder={createdCard?.patientId ?? 'Patient ID...'}
                />
              </div>
              <div>
                <Label htmlFor="fd-appt-prac">Practitioner</Label>
                <select
                  id="fd-appt-prac"
                  value={apptPractitionerId}
                  onChange={(e) => {
                    setApptPractitionerId(e.target.value);
                    setApptSlot('');
                  }}
                  className="vl-touch-target h-[38px] w-full rounded-control border border-border bg-surface px-2.5 text-[14px] text-text"
                >
                  <option value="">Select practitioner...</option>
                  {(directoryQuery.data?.practitioners ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.specialty})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="fd-appt-date">Date</Label>
                <Input
                  id="fd-appt-date"
                  type="date"
                  value={apptDate}
                  onChange={(e) => {
                    setApptDate(e.target.value);
                    setApptSlot('');
                  }}
                />
              </div>
              {apptPractitionerId ? (
                <div className="grid grid-cols-3 gap-1.5">
                  {(slotsQuery.data ?? []).map((s) => (
                    <Button
                      key={s.start}
                      size="sm"
                      disabled={!s.available}
                      variant={apptSlot === s.start ? 'primary' : 'secondary'}
                      onClick={() => {
                        setApptSlot(s.start);
                      }}
                    >
                      {formatLocalTime(s.start)}
                    </Button>
                  ))}
                </div>
              ) : null}
              <div>
                <Label htmlFor="fd-appt-reason">Reason</Label>
                <Input
                  id="fd-appt-reason"
                  value={apptReason}
                  onChange={(e) => {
                    setApptReason(e.target.value);
                  }}
                />
              </div>
              <Button
                disabled={!apptPatientId || !apptPractitionerId || !apptSlot}
                loading={bookApptMutation.isPending}
                onClick={() => {
                  bookApptMutation.mutate();
                }}
              >
                Book Appointment
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Facility Appointments</CardTitle>
            </CardHeader>
            <CardContent>
              {apptsQuery.isLoading ? (
                <Skeleton className="h-40 w-full" />
              ) : (apptsQuery.data ?? []).length === 0 ? (
                <EmptyState title="No facility appointments scheduled" />
              ) : (
                <ul className="divide-y divide-border text-[13px]">
                  {(apptsQuery.data ?? []).slice(0, 12).map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div>
                        <p className="font-medium text-text">{a.reason ?? 'Consultation'}</p>
                        <p className="text-[12px] text-muted">
                          {formatLocalDate(a.scheduledAt, undefined, true)}
                        </p>
                      </div>
                      <Badge variant={a.status === 'SCHEDULED' ? 'primary' : 'default'}>
                        {a.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}


import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, Printer, Shield } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { apiClient, mapApiError } from '@/api/client';
import { AddressDisplay, HashDisplay } from '@/components/blockchain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DatePicker,
  FieldError,
  Input,
  Label,
  Select,
  Stepper,
} from '@/components/ui';
import { toast } from '@/stores/toast.store';

const registerSchema = z.object({
  email: z.string().email('Valid email required'),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .regex(/[A-Z]/, 'Include at least one uppercase letter')
    .regex(/[0-9]/, 'Include at least one number'),
  firstName: z.string().min(2, 'First name is required'),
  lastName: z.string().min(2, 'Last name is required'),
  dob: z.string().min(8, 'Date of birth is required'),
  sex: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']),
  phone: z.string().min(6, 'Phone number is required'),
  bloodGroup: z.string().optional(),
  genotype: z.string().optional(),
});

type RegisterValues = z.infer<typeof registerSchema>;

interface RegisterResult {
  userId: string;
  patientId: string;
  healthId: string;
  identityId: string;
  walletAddress: string | null;
}

const STEPS = [
  { id: 'account', label: 'Account' },
  { id: 'profile', label: 'Demographics' },
  { id: 'card', label: 'Health ID Card' },
];

export function RegisterPage() {
  const { t } = useTranslation();
  const [step, setStep] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<RegisterResult | null>(null);

  const {
    register,
    control,
    handleSubmit,
    trigger,
    getValues,
    formState: { errors },
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      sex: 'FEMALE',
      bloodGroup: 'O+',
      genotype: 'AA',
    },
  });

  const handleNextStep = async () => {
    const valid = await trigger(['email', 'password', 'firstName', 'lastName']);
    if (valid) setStep(1);
  };

  const onSubmit = async (values: RegisterValues) => {
    setServerError(null);
    setSubmitting(true);
    try {
      const res = await apiClient.post<RegisterResult>('/auth/register', {
        email: values.email,
        password: values.password,
        firstName: values.firstName,
        lastName: values.lastName,
        dob: new Date(`${values.dob}T00:00:00.000Z`).toISOString(),
        sex: values.sex,
        phone: values.phone,
        bloodGroup: values.bloodGroup || undefined,
        genotype: values.genotype || undefined,
      });
      setResult(res.data);
      setStep(2);
      toast({
        title: 'Registration complete',
        description: 'Check your email to verify your account before signing in.',
        variant: 'success',
      });
    } catch (err: unknown) {
      setServerError(mapApiError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl px-4 py-8 sm:py-12">
      <div className="no-print mb-6">
        <Stepper steps={STEPS} currentIndex={step} />
      </div>

      <Card>
        <CardHeader className="no-print">
          <CardTitle>{t('auth.registerTitle')}</CardTitle>
          <CardDescription>{t('auth.registerSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          {serverError ? (
            <div
              role="alert"
              className="mb-4 rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger"
            >
              {serverError}
            </div>
          ) : null}

          {step < 2 ? (
            <form
              onSubmit={(e) => {
                void handleSubmit(onSubmit)(e);
              }}
              className="space-y-4"
              noValidate
            >
              {step === 0 ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="reg-first" required>
                        First name
                      </Label>
                      <Input id="reg-first" error={errors.firstName?.message} {...register('firstName')} />
                      <FieldError message={errors.firstName?.message} />
                    </div>
                    <div>
                      <Label htmlFor="reg-last" required>
                        Last name
                      </Label>
                      <Input id="reg-last" error={errors.lastName?.message} {...register('lastName')} />
                      <FieldError message={errors.lastName?.message} />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="reg-email" required>
                      {t('auth.email')}
                    </Label>
                    <Input id="reg-email" type="email" error={errors.email?.message} {...register('email')} />
                    <FieldError message={errors.email?.message} />
                  </div>
                  <div>
                    <Label htmlFor="reg-password" required>
                      {t('auth.password')}
                    </Label>
                    <Input
                      id="reg-password"
                      type="password"
                      placeholder="Min 10 chars, 1 uppercase, 1 number"
                      error={errors.password?.message}
                      {...register('password')}
                    />
                    <FieldError message={errors.password?.message} />
                  </div>
                  <div className="flex items-center justify-between pt-2">
                    <Link to="/login" className="text-[13px] text-primary hover:underline">
                      Already registered? Sign in
                    </Link>
                    <Button
                      type="button"
                      onClick={() => {
                        void handleNextStep();
                      }}
                    >
                      {t('common.continue')}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="reg-dob" required>
                        Date of birth
                      </Label>
                      <DatePicker id="reg-dob" error={errors.dob?.message} {...register('dob')} />
                      <FieldError message={errors.dob?.message} />
                    </div>
                    <div>
                      <Label htmlFor="reg-sex" required>
                        Sex
                      </Label>
                      <Controller
                        control={control}
                        name="sex"
                        render={({ field }) => (
                          <Select
                            id="reg-sex"
                            value={field.value}
                            onValueChange={field.onChange}
                            options={[
                              { value: 'FEMALE', label: 'Female' },
                              { value: 'MALE', label: 'Male' },
                              { value: 'OTHER', label: 'Other' },
                              { value: 'UNKNOWN', label: 'Prefer not to say' },
                            ]}
                          />
                        )}
                      />
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="reg-phone" required>
                      Phone number
                    </Label>
                    <Input
                      id="reg-phone"
                      placeholder="+2348000000000"
                      error={errors.phone?.message}
                      {...register('phone')}
                    />
                    <FieldError message={errors.phone?.message} />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="reg-blood">Blood group</Label>
                      <Controller
                        control={control}
                        name="bloodGroup"
                        render={({ field }) => (
                          <Select
                            id="reg-blood"
                            value={field.value}
                            onValueChange={field.onChange}
                            options={['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((b) => ({
                              value: b,
                              label: b,
                            }))}
                          />
                        )}
                      />
                    </div>
                    <div>
                      <Label htmlFor="reg-geno">Genotype</Label>
                      <Controller
                        control={control}
                        name="genotype"
                        render={({ field }) => (
                          <Select
                            id="reg-geno"
                            value={field.value}
                            onValueChange={field.onChange}
                            options={['AA', 'AS', 'SS', 'AC', 'SC'].map((g) => ({
                              value: g,
                              label: g,
                            }))}
                          />
                        )}
                      />
                    </div>
                  </div>

                  <p className="rounded-control bg-surface-subtle p-2.5 text-[12px] text-muted">
                    {t('disclaimer')}
                  </p>

                  <div className="flex items-center justify-between pt-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setStep(0);
                      }}
                    >
                      {t('common.back')}
                    </Button>
                    <Button type="submit" loading={submitting}>
                      Create Patient Identity
                    </Button>
                  </div>
                </>
              )}
            </form>
          ) : result ? (
            <div className="space-y-5">
              <div className="no-print flex items-center gap-2 text-success">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                <p className="text-[14px] font-semibold">
                  Your VitaLedger Health ID & Managed Identity are ready!
                </p>
              </div>

              {/* Printable Health ID Card */}
              <div className="rounded-card border-2 border-primary bg-gradient-to-br from-primary/10 via-surface to-chain/10 p-5 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <Shield className="h-5 w-5 text-primary" aria-hidden="true" />
                      <span className="text-[14px] font-semibold text-primary">
                        VitaLedger Portable Health ID
                      </span>
                    </div>
                    <p className="font-mono text-[22px] font-bold tracking-wider text-text">
                      {result.healthId}
                    </p>
                    <p className="text-[14px] font-medium text-text">
                      {getValues('firstName')} {getValues('lastName')}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Badge variant="primary">Blood: {getValues('bloodGroup') || 'N/A'}</Badge>
                      <Badge variant="chain">Genotype: {getValues('genotype') || 'N/A'}</Badge>
                    </div>
                  </div>
                  <div className="rounded-control border border-border bg-white p-2">
                    <QRCodeSVG value={`vitaledger:health-id:${result.healthId}`} size={92} />
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-[12px]">
                  <HashDisplay hash={result.identityId} label="Identity ID" />
                  {result.walletAddress ? <AddressDisplay address={result.walletAddress} /> : null}
                </div>
              </div>

              <div className="no-print flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    window.print();
                  }}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  {t('common.print')} Health ID Card
                </Button>
                <div className="flex gap-2">
                  <Button asChild variant="outline">
                    <Link to="/verify-email">Verify Email</Link>
                  </Button>
                  <Button asChild>
                    <Link to="/login">{t('common.signIn')}</Link>
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}


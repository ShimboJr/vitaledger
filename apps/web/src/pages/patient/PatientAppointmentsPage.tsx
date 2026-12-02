import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell, Calendar, Clock, Plus, RefreshCw, XCircle } from 'lucide-react';
import { apiClient, mapApiError } from '@/api/client';
import {
  useDirectory,
  useMyAppointments,
  usePatientMe,
  usePractitionerSlots,
  type AppointmentItem,
} from '@/api/patient.hooks';
import {
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Skeleton,
  Switch,
  Textarea,
} from '@/components/ui';
import { formatLocalDate, formatLocalTime } from '@/i18n';
import { toast } from '@/stores/toast.store';

const REMINDER_PREF_KEY = 'vl_appt_reminders_opt_in';

export function PatientAppointmentsPage() {
  const qc = useQueryClient();
  const meQuery = usePatientMe();
  const apptsQuery = useMyAppointments();
  const directoryQuery = useDirectory();

  const [remindersOptIn, setRemindersOptIn] = React.useState<boolean>(() => {
    try {
      return window.localStorage.getItem(REMINDER_PREF_KEY) !== 'false';
    } catch {
      return true;
    }
  });

  // Book Dialog
  const [bookOpen, setBookOpen] = React.useState(false);
  const [facilityId, setFacilityId] = React.useState('');
  const [departmentId, setDepartmentId] = React.useState('');
  const [practitionerId, setPractitionerId] = React.useState('');
  const [date, setDate] = React.useState(() => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return tomorrow.toISOString().slice(0, 10);
  });
  const [selectedSlot, setSelectedSlot] = React.useState('');
  const [reason, setReason] = React.useState('');

  // Reschedule & Cancel
  const [rescheduleTarget, setRescheduleTarget] = React.useState<AppointmentItem | null>(null);
  const [rescheduleDate, setRescheduleDate] = React.useState('');
  const [rescheduleSlot, setRescheduleSlot] = React.useState('');
  const [cancelTarget, setCancelTarget] = React.useState<AppointmentItem | null>(null);

  const slotsQuery = usePractitionerSlots(practitionerId, date);
  const rescheduleSlotsQuery = usePractitionerSlots(
    rescheduleTarget?.practitionerId ?? '',
    rescheduleDate,
  );

  const bookMutation = useMutation({
    mutationFn: async () => {
      if (!meQuery.data) throw new Error('Patient profile unavailable');
      const res = await apiClient.post('/appointments', {
        patientId: meQuery.data.id,
        facilityId,
        ...(departmentId ? { departmentId } : {}),
        practitionerId,
        scheduledAt: selectedSlot,
        durationMinutes: 30,
        reason: reason.trim() || 'Outpatient consultation',
      });
      return res.data as unknown;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      toast({ title: 'Appointment booked', variant: 'success' });
      setBookOpen(false);
      setSelectedSlot('');
      setReason('');
    },
    onError: (err: unknown) => {
      toast({ title: 'Booking failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const rescheduleMutation = useMutation({
    mutationFn: async () => {
      if (!rescheduleTarget) throw new Error('No appointment selected');
      await apiClient.patch(`/appointments/${rescheduleTarget.id}`, {
        scheduledAt: rescheduleSlot,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      toast({ title: 'Appointment rescheduled', variant: 'success' });
      setRescheduleTarget(null);
      setRescheduleSlot('');
    },
    onError: (err: unknown) => {
      toast({
        title: 'Reschedule failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (appointmentId: string) => {
      await apiClient.patch(`/appointments/${appointmentId}`, { status: 'CANCELLED' });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      toast({ title: 'Appointment cancelled', variant: 'info' });
      setCancelTarget(null);
    },
    onError: (err: unknown) => {
      toast({
        title: 'Cancellation failed',
        description: mapApiError(err).message,
        variant: 'danger',
      });
    },
  });

  const facilities = directoryQuery.data?.facilities ?? [];
  const selectedFacility = facilities.find((f) => f.id === facilityId);
  const departments = selectedFacility?.departments ?? [];
  const practitioners = (directoryQuery.data?.practitioners ?? []).filter((p) => {
    if (facilityId && p.facilityId !== facilityId) return false;
    if (departmentId && p.departmentId && p.departmentId !== departmentId) return false;
    return true;
  });

  const facilityNameMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const f of facilities) map.set(f.id, f.name);
    return map;
  }, [facilities]);

  const practitionerNameMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of directoryQuery.data?.practitioners ?? []) {
      map.set(p.id, `${p.name} (${p.specialty})`);
    }
    return map;
  }, [directoryQuery.data]);

  const toggleReminders = (checked: boolean) => {
    setRemindersOptIn(checked);
    try {
      window.localStorage.setItem(REMINDER_PREF_KEY, String(checked));
    } catch {
      // ignore storage errors
    }
    toast({
      title: checked ? 'Appointment reminders enabled' : 'Appointment reminders paused',
      variant: 'info',
    });
  };

  if (apptsQuery.isLoading || meQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (apptsQuery.isError) {
    return (
      <ErrorState
        title="Unable to load appointments"
        description={mapApiError(apptsQuery.error).message}
        onRetry={() => {
          void apptsQuery.refetch();
        }}
      />
    );
  }

  const appts = apptsQuery.data ?? [];
  const upcoming = appts.filter(
    (a) => a.status === 'SCHEDULED' && new Date(a.scheduledAt) >= new Date(),
  );
  const past = appts.filter(
    (a) => a.status !== 'SCHEDULED' || new Date(a.scheduledAt) < new Date(),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Appointments</h1>
          <p className="text-[13px] text-muted">
            Book, reschedule, or cancel consultations across verified facilities.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-control border border-border bg-surface px-3 py-1.5">
            <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
            <span className="text-[12px] font-medium text-text">Reminders</span>
            <Switch
              checked={remindersOptIn}
              onCheckedChange={toggleReminders}
              aria-label="Appointment reminders opt-in"
            />
          </div>
          <Button
            onClick={() => {
              setBookOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Book Appointment</span>
          </Button>
        </div>
      </div>

      {/* Upcoming */}
      <section className="space-y-3">
        <h2 className="text-[16px] font-semibold text-text">Upcoming ({upcoming.length})</h2>
        {upcoming.length === 0 ? (
          <EmptyState
            title="No upcoming appointments"
            description="Schedule a visit with any verified facility and clinician."
            action={
              <Button
                size="sm"
                onClick={() => {
                  setBookOpen(true);
                }}
              >
                Book Appointment
              </Button>
            }
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {upcoming.map((a) => (
              <Card key={a.id}>
                <CardContent className="space-y-3 pt-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[14px] font-semibold text-text">
                        {practitionerNameMap.get(a.practitionerId) ?? 'Clinician Consultation'}
                      </p>
                      <p className="text-[12px] text-muted">
                        {facilityNameMap.get(a.facilityId) ?? a.facilityId}
                      </p>
                    </div>
                    <Badge variant="primary">{a.status}</Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted">
                    <span className="inline-flex items-center gap-1 text-text font-medium">
                      <Calendar className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      {formatLocalDate(a.scheduledAt, undefined, true)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {a.durationMinutes} min
                    </span>
                  </div>
                  {a.reason ? <p className="text-[12px] text-muted">{a.reason}</p> : null}
                  <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setRescheduleTarget(a);
                        setRescheduleDate(new Date(a.scheduledAt).toISOString().slice(0, 10));
                        setRescheduleSlot('');
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Reschedule</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setCancelTarget(a);
                      }}
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Cancel</span>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Past */}
      {past.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-[16px] font-semibold text-text">Past &amp; Cancelled ({past.length})</h2>
          <div className="space-y-2">
            {past.map((a) => (
              <Card key={a.id} className="opacity-85">
                <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px]">
                  <div>
                    <p className="font-medium text-text">
                      {practitionerNameMap.get(a.practitionerId) ?? 'Consultation'} ·{' '}
                      {facilityNameMap.get(a.facilityId) ?? ''}
                    </p>
                    <p className="text-[12px] text-muted">
                      {formatLocalDate(a.scheduledAt)} · {a.reason ?? 'Clinic visit'}
                    </p>
                  </div>
                  <Badge variant={a.status === 'COMPLETED' ? 'success' : 'default'}>
                    {a.status}
                  </Badge>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ) : null}

      {/* BOOK APPOINTMENT DIALOG */}
      <Dialog open={bookOpen} onOpenChange={setBookOpen}>
        <DialogContent
          className="max-h-[90vh] max-w-lg overflow-y-auto"
          title="Book Appointment"
          description="Select facility, department, practitioner, and an available time slot."
        >
          <div className="space-y-3.5">
            <div>
              <Label htmlFor="appt-facility">Facility</Label>
              <select
                id="appt-facility"
                value={facilityId}
                onChange={(e) => {
                  setFacilityId(e.target.value);
                  setDepartmentId('');
                  setPractitionerId('');
                  setSelectedSlot('');
                }}
                className="h-9 w-full rounded-control border border-border bg-surface px-3 text-[13px] text-text"
              >
                <option value="">Choose a facility...</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.state})
                  </option>
                ))}
              </select>
            </div>

            {departments.length > 0 ? (
              <div>
                <Label htmlFor="appt-dept">Department</Label>
                <select
                  id="appt-dept"
                  value={departmentId}
                  onChange={(e) => {
                    setDepartmentId(e.target.value);
                    setPractitionerId('');
                    setSelectedSlot('');
                  }}
                  className="h-9 w-full rounded-control border border-border bg-surface px-3 text-[13px] text-text"
                >
                  <option value="">All departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div>
              <Label htmlFor="appt-practitioner">Practitioner</Label>
              <select
                id="appt-practitioner"
                value={practitionerId}
                disabled={!facilityId}
                onChange={(e) => {
                  setPractitionerId(e.target.value);
                  setSelectedSlot('');
                }}
                className="h-9 w-full rounded-control border border-border bg-surface px-3 text-[13px] text-text disabled:opacity-50"
              >
                <option value="">Choose a practitioner...</option>
                {practitioners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.specialty}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="appt-date">Date</Label>
              <Input
                id="appt-date"
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setSelectedSlot('');
                }}
              />
            </div>

            {practitionerId ? (
              <div>
                <Label>Available Time Slots</Label>
                {slotsQuery.isLoading ? (
                  <Skeleton className="mt-1.5 h-16 w-full" />
                ) : (slotsQuery.data ?? []).length === 0 ? (
                  <p className="mt-1 text-[12px] text-muted">No slots returned for this date.</p>
                ) : (
                  <div className="mt-1.5 grid grid-cols-3 gap-2">
                    {(slotsQuery.data ?? []).map((slot) => (
                      <Button
                        key={slot.start}
                        type="button"
                        size="sm"
                        disabled={!slot.available}
                        variant={selectedSlot === slot.start ? 'primary' : 'secondary'}
                        onClick={() => {
                          setSelectedSlot(slot.start);
                        }}
                      >
                        {formatLocalTime(slot.start)}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            <div>
              <Label htmlFor="appt-reason">Reason for visit</Label>
              <Textarea
                id="appt-reason"
                rows={2}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                }}
                placeholder="e.g., Blood pressure review and lab follow-up"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setBookOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={!facilityId || !practitionerId || !selectedSlot}
                loading={bookMutation.isPending}
                onClick={() => {
                  bookMutation.mutate();
                }}
              >
                Confirm Booking
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* RESCHEDULE DIALOG */}
      <Dialog
        open={Boolean(rescheduleTarget)}
        onOpenChange={(open) => {
          if (!open) setRescheduleTarget(null);
        }}
      >
        <DialogContent
          title="Reschedule Appointment"
          description="Pick a new date and open slot."
        >
          <div className="space-y-3.5">
            <div>
              <Label htmlFor="reschedule-date">New Date</Label>
              <Input
                id="reschedule-date"
                type="date"
                value={rescheduleDate}
                onChange={(e) => {
                  setRescheduleDate(e.target.value);
                  setRescheduleSlot('');
                }}
              />
            </div>
            <div>
              <Label>Available Slots</Label>
              {rescheduleSlotsQuery.isLoading ? (
                <Skeleton className="mt-1.5 h-16 w-full" />
              ) : (
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {(rescheduleSlotsQuery.data ?? []).map((slot) => (
                    <Button
                      key={slot.start}
                      type="button"
                      size="sm"
                      disabled={!slot.available}
                      variant={rescheduleSlot === slot.start ? 'primary' : 'secondary'}
                      onClick={() => {
                        setRescheduleSlot(slot.start);
                      }}
                    >
                      {formatLocalTime(slot.start)}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setRescheduleTarget(null);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={!rescheduleSlot}
                loading={rescheduleMutation.isPending}
                onClick={() => {
                  rescheduleMutation.mutate();
                }}
              >
                Save New Time
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* CANCEL CONFIRM */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
        title="Cancel Appointment?"
        description="This releases your time slot at the clinic. You can rebook anytime."
        confirmLabel="Cancel Appointment"
        destructive
        loading={cancelMutation.isPending}
        onConfirm={async () => {
          if (cancelTarget) {
            await cancelMutation.mutateAsync(cancelTarget.id);
          }
        }}
      />
    </div>
  );
}


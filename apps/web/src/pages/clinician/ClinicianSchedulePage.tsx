import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Calendar, Clock, Save, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient, mapApiError } from '@/api/client';
import { useMyAppointments } from '@/api/patient.hooks';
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
} from '@/components/ui';
import { formatLocalDate, formatLocalTime } from '@/i18n';
import { toast } from '@/stores/toast.store';

const AVAIL_KEY = 'vl_doctor_availability_v1';

interface AvailabilityConfig {
  days: Record<string, boolean>;
  startTime: string;
  endTime: string;
  slotMinutes: number;
}

const DEFAULT_AVAIL: AvailabilityConfig = {
  days: { Mon: true, Tue: true, Wed: true, Thu: true, Fri: true, Sat: false, Sun: false },
  startTime: '08:00',
  endTime: '17:00',
  slotMinutes: 30,
};

function loadAvailability(): AvailabilityConfig {
  try {
    const raw = window.localStorage.getItem(AVAIL_KEY);
    return raw ? (JSON.parse(raw) as AvailabilityConfig) : DEFAULT_AVAIL;
  } catch {
    return DEFAULT_AVAIL;
  }
}

export function ClinicianSchedulePage() {
  const qc = useQueryClient();
  const apptsQuery = useMyAppointments();

  const [viewMode, setViewMode] = React.useState<'DAY' | 'WEEK'>('WEEK');
  const [focusDate, setFocusDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [availability, setAvailability] = React.useState<AvailabilityConfig>(loadAvailability);

  const cancelMutation = useMutation({
    mutationFn: async (appointmentId: string) => {
      await apiClient.post(`/appointments/${appointmentId}/cancel`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['appointments'] });
      toast({ title: 'Appointment cancelled', variant: 'info' });
    },
    onError: (err: unknown) => {
      toast({ title: 'Cancel failed', description: mapApiError(err).message, variant: 'danger' });
    },
  });

  const saveAvailability = () => {
    try {
      window.localStorage.setItem(AVAIL_KEY, JSON.stringify(availability));
      toast({ title: 'Clinic availability updated', variant: 'success' });
    } catch {
      toast({ title: 'Could not save preferences', variant: 'danger' });
    }
  };

  if (apptsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (apptsQuery.isError) {
    return (
      <ErrorState
        title="Unable to load schedule"
        description={mapApiError(apptsQuery.error).message}
        onRetry={() => {
          void apptsQuery.refetch();
        }}
      />
    );
  }

  const startDay = new Date(`${focusDate}T00:00:00Z`);
  const daysCount = viewMode === 'DAY' ? 1 : 7;
  const calendarDays = Array.from({ length: daysCount }, (_, i) => {
    const d = new Date(startDay.getTime() + i * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });

  const appts = apptsQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-text">Clinic Schedule</h1>
          <p className="text-[13px] text-muted">
            Day and week consultation calendar with clinic availability management.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            aria-label="Calendar start date"
            value={focusDate}
            onChange={(e) => {
              setFocusDate(e.target.value);
            }}
            className="w-40"
          />
          <Button
            size="sm"
            variant={viewMode === 'DAY' ? 'primary' : 'secondary'}
            onClick={() => {
              setViewMode('DAY');
            }}
          >
            Day View
          </Button>
          <Button
            size="sm"
            variant={viewMode === 'WEEK' ? 'primary' : 'secondary'}
            onClick={() => {
              setViewMode('WEEK');
            }}
          >
            Week View
          </Button>
        </div>
      </div>

      {/* Calendar Grid */}
      <div className={`grid gap-3 ${viewMode === 'WEEK' ? 'md:grid-cols-2 lg:grid-cols-4' : ''}`}>
        {calendarDays.map((dayIso) => {
          const dayAppts = appts
            .filter((a) => a.scheduledAt.slice(0, 10) === dayIso)
            .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());

          return (
            <Card key={dayIso}>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between text-[14px]">
                  <span className="flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    {formatLocalDate(`${dayIso}T12:00:00Z`)}
                  </span>
                  <Badge variant="default">{dayAppts.length}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {dayAppts.length === 0 ? (
                  <p className="py-4 text-center text-[12px] text-muted">No consultations</p>
                ) : (
                  <ul className="space-y-2 text-[12px]">
                    {dayAppts.map((a) => (
                      <li
                        key={a.id}
                        className="rounded-control border border-border bg-surface-subtle/50 p-2.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="inline-flex items-center gap-1 font-semibold text-text">
                            <Clock className="h-3 w-3 text-primary" aria-hidden="true" />
                            {formatLocalTime(a.scheduledAt)}
                          </span>
                          <Badge variant={a.status === 'SCHEDULED' ? 'primary' : 'default'}>
                            {a.status}
                          </Badge>
                        </div>
                        <p className="text-muted">{a.reason ?? 'Consultation'}</p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <Button asChild size="sm" variant="secondary">
                            <Link to={`/portal/clinician/patients/${a.patientId}`}>Chart</Link>
                          </Button>
                          {a.status === 'SCHEDULED' ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                cancelMutation.mutate(a.id);
                              }}
                            >
                              <XCircle className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Availability Management */}
      <Card>
        <CardHeader>
          <CardTitle className="text-[15px]">Availability Management</CardTitle>
          <CardDescription>Configure working clinic days, consultation hours, and slot intervals.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            {Object.entries(availability.days).map(([day, active]) => (
              <div
                key={day}
                className="flex items-center gap-2 rounded-control border border-border bg-surface-subtle/40 px-3 py-1.5 text-[13px]"
              >
                <span className="font-medium text-text">{day}</span>
                <Switch
                  checked={active}
                  onCheckedChange={(checked) => {
                    setAvailability((prev) => ({
                      ...prev,
                      days: { ...prev.days, [day]: checked },
                    }));
                  }}
                  aria-label={`Available on ${day}`}
                />
              </div>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-3 max-w-xl">
            <div>
              <Label htmlFor="avail-start">Start Time</Label>
              <Input
                id="avail-start"
                type="time"
                value={availability.startTime}
                onChange={(e) => {
                  setAvailability((prev) => ({ ...prev, startTime: e.target.value }));
                }}
              />
            </div>
            <div>
              <Label htmlFor="avail-end">End Time</Label>
              <Input
                id="avail-end"
                type="time"
                value={availability.endTime}
                onChange={(e) => {
                  setAvailability((prev) => ({ ...prev, endTime: e.target.value }));
                }}
              />
            </div>
            <div>
              <Label htmlFor="avail-slot">Slot Length (min)</Label>
              <Input
                id="avail-slot"
                type="number"
                min={10}
                max={120}
                value={availability.slotMinutes}
                onChange={(e) => {
                  setAvailability((prev) => ({
                    ...prev,
                    slotMinutes: Math.max(10, Number(e.target.value) || 30),
                  }));
                }}
              />
            </div>
          </div>

          <Button onClick={saveAvailability}>
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>Save Availability</span>
          </Button>
        </CardContent>
      </Card>

      {appts.length === 0 ? (
        <EmptyState
          title="No appointments scheduled"
          description="Appointments booked by patients or front desk appear in your calendar above."
        />
      ) : null}
    </div>
  );
}


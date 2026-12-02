import { AppointmentStatus, QueuePriority, QueueStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../errors/AppError.js';
import { dispatchNotification } from './notification.service.js';

const PRIORITY_RANK: Record<QueuePriority, number> = {
  EMERGENCY: 3,
  URGENT: 2,
  NORMAL: 1,
};

export async function getAvailableSlots(params: {
  practitionerId: string;
  dateIso: string; // YYYY-MM-DD
  slotMinutes?: number;
}) {
  const slotMinutes = params.slotMinutes ?? 30;
  const practitioner = await prisma.practitioner.findUnique({
    where: { id: params.practitionerId },
  });
  if (!practitioner) throw new NotFoundError('Practitioner not found');

  const dayStart = new Date(`${params.dateIso.slice(0, 10)}T08:00:00.000Z`);
  const dayEnd = new Date(`${params.dateIso.slice(0, 10)}T17:00:00.000Z`);
  if (Number.isNaN(dayStart.getTime())) {
    throw new BadRequestError('Invalid date format; expected YYYY-MM-DD');
  }

  const booked = await prisma.appointment.findMany({
    where: {
      practitionerId: practitioner.id,
      scheduledAt: { gte: dayStart, lt: dayEnd },
      status: { notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.NO_SHOW] },
    },
    select: { scheduledAt: true, durationMinutes: true },
  });

  const slots: Array<{ start: string; end: string; available: boolean }> = [];
  for (let t = dayStart.getTime(); t < dayEnd.getTime(); t += slotMinutes * 60_000) {
    const slotStart = t;
    const slotEnd = t + slotMinutes * 60_000;
    const overlaps = booked.some((b) => {
      const bStart = b.scheduledAt.getTime();
      const bEnd = bStart + b.durationMinutes * 60_000;
      return slotStart < bEnd && bStart < slotEnd;
    });
    slots.push({
      start: new Date(slotStart).toISOString(),
      end: new Date(slotEnd).toISOString(),
      available: !overlaps,
    });
  }
  return slots;
}

export async function bookAppointment(params: {
  patientId: string;
  practitionerId: string;
  facilityId: string;
  departmentId?: string;
  scheduledAt: Date;
  durationMinutes?: number;
  reason?: string;
}) {
  const durationMinutes = params.durationMinutes ?? 30;
  if (params.scheduledAt <= new Date()) {
    throw new BadRequestError('Appointment must be scheduled in the future');
  }

  const [patient, practitioner] = await Promise.all([
    prisma.patient.findUnique({ where: { id: params.patientId } }),
    prisma.practitioner.findUnique({ where: { id: params.practitionerId } }),
  ]);
  if (!patient) throw new NotFoundError('Patient not found');
  if (!practitioner) throw new NotFoundError('Practitioner not found');

  const slotStart = params.scheduledAt.getTime();
  const slotEnd = slotStart + durationMinutes * 60_000;
  const windowStart = new Date(slotStart - 120 * 60_000);
  const windowEnd = new Date(slotEnd + 120 * 60_000);

  const nearby = await prisma.appointment.findMany({
    where: {
      practitionerId: practitioner.id,
      scheduledAt: { gte: windowStart, lte: windowEnd },
      status: { notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.NO_SHOW] },
    },
  });

  const conflict = nearby.some((a) => {
    const aStart = a.scheduledAt.getTime();
    const aEnd = aStart + a.durationMinutes * 60_000;
    return slotStart < aEnd && aStart < slotEnd;
  });
  if (conflict) {
    throw new ConflictError('Requested time slot conflicts with an existing appointment');
  }

  return prisma.appointment.create({
    data: {
      patientId: patient.id,
      practitionerId: practitioner.id,
      facilityId: params.facilityId,
      departmentId: params.departmentId ?? practitioner.departmentId ?? null,
      scheduledAt: params.scheduledAt,
      durationMinutes,
      reason: params.reason ?? null,
      status: AppointmentStatus.SCHEDULED,
    },
  });
}

export async function rescheduleAppointment(params: {
  appointmentId: string;
  scheduledAt: Date;
  durationMinutes?: number;
}) {
  const appt = await prisma.appointment.findUnique({ where: { id: params.appointmentId } });
  if (!appt) throw new NotFoundError('Appointment not found');
  if (appt.status === AppointmentStatus.CANCELLED || appt.status === AppointmentStatus.COMPLETED) {
    throw new BadRequestError(`Cannot reschedule appointment in status ${appt.status}`);
  }
  if (params.scheduledAt <= new Date()) {
    throw new BadRequestError('Rescheduled time must be in the future');
  }

  return prisma.appointment.update({
    where: { id: appt.id },
    data: {
      scheduledAt: params.scheduledAt,
      durationMinutes: params.durationMinutes ?? appt.durationMinutes,
      reminderSentAt: null,
    },
  });
}

export async function cancelAppointment(appointmentId: string) {
  const appt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
  if (!appt) throw new NotFoundError('Appointment not found');
  return prisma.appointment.update({
    where: { id: appt.id },
    data: { status: AppointmentStatus.CANCELLED },
  });
}

export async function listAppointments(params: {
  facilityId?: string | null;
  patientId?: string;
  practitionerId?: string;
}) {
  return prisma.appointment.findMany({
    where: {
      ...(params.facilityId ? { facilityId: params.facilityId } : {}),
      ...(params.patientId ? { patientId: params.patientId } : {}),
      ...(params.practitionerId ? { practitionerId: params.practitionerId } : {}),
    },
    orderBy: { scheduledAt: 'asc' },
    take: 100,
  });
}

/** Cron task: dispatches reminders for upcoming appointments within the next 24 hours. */
export async function sendUpcomingAppointmentReminders(): Promise<{ remindersSent: number }> {
  const now = new Date();
  const in24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const due = await prisma.appointment.findMany({
    where: {
      status: AppointmentStatus.SCHEDULED,
      reminderSentAt: null,
      scheduledAt: { gte: now, lte: in24h },
    },
    include: {
      patient: { select: { userId: true } },
      facility: { select: { name: true } },
    },
    take: 100,
  });

  let remindersSent = 0;
  for (const appt of due) {
    if (appt.patient.userId) {
      await dispatchNotification({
        userId: appt.patient.userId,
        template: 'APPOINTMENT_REMINDER',
        vars: {
          scheduledAt: appt.scheduledAt.toISOString(),
          facilityName: appt.facility.name,
        },
        channels: ['IN_APP', 'EMAIL', 'SMS'],
        data: { appointmentId: appt.id },
      });
    }
    await prisma.appointment.update({
      where: { id: appt.id },
      data: { reminderSentAt: new Date() },
    });
    remindersSent += 1;
  }

  return { remindersSent };
}

export async function checkInToQueue(params: {
  facilityId: string;
  departmentId?: string;
  patientId: string;
  appointmentId?: string;
  priority?: QueuePriority;
}) {
  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');

  const todayCount = await prisma.queueEntry.count({
    where: {
      facilityId: params.facilityId,
      checkedInAt: { gte: new Date(new Date().setUTCHours(0, 0, 0, 0)) },
    },
  });
  const priority = params.priority ?? QueuePriority.NORMAL;
  const prefix = priority === 'EMERGENCY' ? 'E' : priority === 'URGENT' ? 'U' : 'N';
  const ticketNumber = `${prefix}-${String(todayCount + 1).padStart(3, '0')}`;

  if (params.appointmentId) {
    await prisma.appointment
      .update({
        where: { id: params.appointmentId },
        data: { status: AppointmentStatus.CHECKED_IN },
      })
      .catch(() => undefined);
  }

  return prisma.queueEntry.create({
    data: {
      facilityId: params.facilityId,
      departmentId: params.departmentId ?? null,
      patientId: patient.id,
      appointmentId: params.appointmentId ?? null,
      ticketNumber,
      priority,
      status: QueueStatus.WAITING,
    },
  });
}

export async function listFacilityQueue(facilityId: string, departmentId?: string) {
  const entries = await prisma.queueEntry.findMany({
    where: {
      facilityId,
      ...(departmentId ? { departmentId } : {}),
      status: { in: [QueueStatus.WAITING, QueueStatus.CALLED, QueueStatus.IN_CONSULTATION] },
    },
    include: {
      patient: { select: { id: true, healthId: true } },
    },
    orderBy: { checkedInAt: 'asc' },
  });

  // Sort by triage priority (EMERGENCY > URGENT > NORMAL) then check-in FIFO
  return entries.sort((a, b) => {
    const pDiff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    if (pDiff !== 0) return pDiff;
    return a.checkedInAt.getTime() - b.checkedInAt.getTime();
  });
}

export async function updateQueueEntryStatus(entryId: string, status: QueueStatus) {
  const entry = await prisma.queueEntry.findUnique({ where: { id: entryId } });
  if (!entry) throw new NotFoundError('Queue entry not found');
  return prisma.queueEntry.update({
    where: { id: entry.id },
    data: {
      status,
      calledAt: status === QueueStatus.CALLED ? new Date() : entry.calledAt,
      completedAt:
        status === QueueStatus.COMPLETED || status === QueueStatus.LEFT
          ? new Date()
          : entry.completedAt,
    },
  });
}


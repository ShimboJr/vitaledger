import type { Request, Response } from 'express';
import { z } from 'zod';
import { QueuePriority, QueueStatus } from '@prisma/client';
import { Role } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError } from '../errors/AppError.js';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission, requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as schedulingService from '../services/scheduling.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const schedulingRouter = createAsyncRouter();

schedulingRouter.get('/appointments/slots', requireAuth, async (req: Request, res: Response) => {
  const practitionerId =
    typeof req.query.practitionerId === 'string' ? req.query.practitionerId : '';
  const date = typeof req.query.date === 'string' ? req.query.date : '';
  if (!practitionerId || !date) {
    throw new BadRequestError('practitionerId and date (YYYY-MM-DD) query params are required');
  }
  const slots = await schedulingService.getAvailableSlots({ practitionerId, dateIso: date });
  res.status(200).json({ slots });
});

const bookApptSchema = z.object({
  patientId: z.string().uuid().optional(),
  practitionerId: z.string().uuid(),
  facilityId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  scheduledAt: z.string().datetime(),
  durationMinutes: z.number().int().min(10).max(180).optional(),
  reason: z.string().max(300).optional(),
});

schedulingRouter.post(
  '/appointments',
  requireAuth,
  auditMiddleware('APPOINTMENT_BOOK'),
  validateBody(bookApptSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof bookApptSchema>;

    let patientId = body.patientId;
    if (auth.role === Role.PATIENT) {
      const patient = await prisma.patient.findUnique({ where: { userId: auth.userId } });
      if (!patient) throw new BadRequestError('Patient profile not found');
      patientId = patient.id;
    }
    if (!patientId) throw new BadRequestError('patientId is required');

    const practitioner = await prisma.practitioner.findUnique({
      where: { id: body.practitionerId },
    });
    const facilityId = body.facilityId ?? auth.facilityId ?? practitioner?.facilityId;
    if (!facilityId) throw new BadRequestError('facilityId is required');

    const appointment = await schedulingService.bookAppointment({
      patientId,
      practitionerId: body.practitionerId,
      facilityId,
      departmentId: body.departmentId,
      scheduledAt: new Date(body.scheduledAt),
      durationMinutes: body.durationMinutes,
      reason: body.reason,
    });
    res.status(201).json({ appointment });
  },
);

schedulingRouter.get('/appointments', requireAuth, async (req: Request, res: Response) => {
  const auth = getAuth(req);
  if (auth.role === Role.PATIENT) {
    const patient = await prisma.patient.findUnique({ where: { userId: auth.userId } });
    const items = patient ? await schedulingService.listAppointments({ patientId: patient.id }) : [];
    res.status(200).json({ items });
    return;
  }
  const items = await schedulingService.listAppointments({
    facilityId: auth.facilityId,
    practitionerId: typeof req.query.practitionerId === 'string' ? req.query.practitionerId : undefined,
  });
  res.status(200).json({ items });
});

schedulingRouter.patch(
  '/appointments/:appointmentId/reschedule',
  requireAuth,
  auditMiddleware('APPOINTMENT_RESCHEDULE'),
  validateBody(
    z.object({
      scheduledAt: z.string().datetime(),
      durationMinutes: z.number().int().min(10).max(180).optional(),
    }),
  ),
  async (req: Request, res: Response) => {
    const body = req.body as { scheduledAt: string; durationMinutes?: number };
    const appointment = await schedulingService.rescheduleAppointment({
      appointmentId: getParam(req, 'appointmentId'),
      scheduledAt: new Date(body.scheduledAt),
      durationMinutes: body.durationMinutes,
    });
    res.status(200).json({ appointment });
  },
);

schedulingRouter.post(
  '/appointments/:appointmentId/cancel',
  requireAuth,
  auditMiddleware('APPOINTMENT_CANCEL'),
  async (req: Request, res: Response) => {
    const appointment = await schedulingService.cancelAppointment(getParam(req, 'appointmentId'));
    res.status(200).json({ appointment });
  },
);

const checkInSchema = z.object({
  patientId: z.string().uuid(),
  departmentId: z.string().uuid().optional(),
  appointmentId: z.string().uuid().optional(),
  priority: z.nativeEnum(QueuePriority).optional(),
});

schedulingRouter.post(
  '/queue/check-in',
  requireAuth,
  requirePermission('schedule:manage'),
  auditMiddleware('QUEUE_CHECK_IN'),
  validateBody(checkInSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as z.infer<typeof checkInSchema>;
    const entry = await schedulingService.checkInToQueue({
      facilityId: auth.facilityId,
      departmentId: body.departmentId,
      patientId: body.patientId,
      appointmentId: body.appointmentId,
      priority: body.priority,
    });
    res.status(201).json({ entry });
  },
);

schedulingRouter.get(
  '/queue',
  requireAuth,
  requireRole(Role.FRONT_DESK, Role.NURSE, Role.DOCTOR, Role.FACILITY_ADMIN),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const departmentId = typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined;
    const items = await schedulingService.listFacilityQueue(auth.facilityId, departmentId);
    res.status(200).json({ items });
  },
);

schedulingRouter.patch(
  '/queue/:entryId/status',
  requireAuth,
  requirePermission('schedule:manage'),
  validateBody(z.object({ status: z.nativeEnum(QueueStatus) })),
  async (req: Request, res: Response) => {
    const body = req.body as { status: QueueStatus };
    const entry = await schedulingService.updateQueueEntryStatus(
      getParam(req, 'entryId'),
      body.status,
    );
    res.status(200).json({ entry });
  },
);


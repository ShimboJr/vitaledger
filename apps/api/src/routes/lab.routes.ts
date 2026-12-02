import type { Request, Response } from 'express';
import { z } from 'zod';
import { LabOrderStatus, QueuePriority } from '@prisma/client';
import { ConsentScope, Role } from '@vitaledger/shared';
import { BadRequestError } from '../errors/AppError.js';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import { blockNonClinicalAdminRoles, requirePermission, requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as labService from '../services/lab.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const labRouter = createAsyncRouter();

const createOrderSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid().optional(),
  testCode: z.string().min(2).max(20),
  priority: z.nativeEnum(QueuePriority).optional(),
  specimenType: z.string().max(100).optional(),
});

labRouter.post(
  '/orders',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('lab:order'),
  auditMiddleware('LAB_ORDER_CREATE', {
    scope: ConsentScope.LAB,
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  validateBody(createOrderSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as z.infer<typeof createOrderSchema>;
    const order = await labService.createLabOrder({
      orderedByUserId: auth.userId,
      facilityId: auth.facilityId,
      patientId: body.patientId,
      encounterId: body.encounterId,
      testCode: body.testCode,
      priority: body.priority,
      specimenType: body.specimenType,
    });
    res.status(201).json({ order });
  },
);

labRouter.get(
  '/orders',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireRole(Role.DOCTOR, Role.NURSE, Role.LAB_SCIENTIST),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status =
      statusParam && statusParam in LabOrderStatus ? (statusParam as LabOrderStatus) : undefined;
    const items = await labService.listFacilityLabOrders(auth.facilityId, status);
    res.status(200).json({ items });
  },
);

labRouter.post(
  '/orders/:orderId/collect',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireRole(Role.LAB_SCIENTIST, Role.NURSE),
  auditMiddleware('LAB_SPECIMEN_COLLECT', { scope: ConsentScope.LAB }),
  validateBody(z.object({ specimenId: z.string().max(80).optional() })),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as { specimenId?: string };
    const order = await labService.updateSpecimenStatus({
      orderId: getParam(req, 'orderId'),
      facilityId: auth.facilityId,
      action: 'COLLECT',
      specimenId: body.specimenId,
    });
    res.status(200).json({ order });
  },
);

labRouter.post(
  '/orders/:orderId/receive',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireRole(Role.LAB_SCIENTIST),
  auditMiddleware('LAB_SPECIMEN_RECEIVE', { scope: ConsentScope.LAB }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const order = await labService.updateSpecimenStatus({
      orderId: getParam(req, 'orderId'),
      facilityId: auth.facilityId,
      action: 'RECEIVE',
    });
    res.status(200).json({ order });
  },
);

const enterResultSchema = z.object({
  valueQuantity: z.number().optional(),
  valueString: z.string().max(1000).optional(),
  conclusion: z.string().max(2000).optional(),
});

labRouter.post(
  '/orders/:orderId/result',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('lab:result'),
  auditMiddleware('LAB_RESULT_ENTER', { scope: ConsentScope.LAB }),
  validateBody(enterResultSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as z.infer<typeof enterResultSchema>;
    const result = await labService.enterLabResult({
      orderId: getParam(req, 'orderId'),
      scientistUserId: auth.userId,
      scientistRole: auth.role,
      facilityId: auth.facilityId,
      valueQuantity: body.valueQuantity,
      valueString: body.valueString,
      conclusion: body.conclusion,
    });
    res.status(200).json(result);
  },
);

labRouter.post(
  '/orders/:orderId/verify',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('lab:verify'),
  auditMiddleware('LAB_RESULT_VERIFY', { scope: ConsentScope.LAB }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const order = await labService.verifyLabResult({
      orderId: getParam(req, 'orderId'),
      verifierUserId: auth.userId,
      facilityId: auth.facilityId,
    });
    res.status(200).json({ order });
  },
);

labRouter.post(
  '/orders/:orderId/publish',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('lab:verify'),
  auditMiddleware('LAB_RESULT_PUBLISH', { scope: ConsentScope.LAB }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const result = await labService.publishLabResult({
      orderId: getParam(req, 'orderId'),
      publisherUserId: auth.userId,
      publisherRole: auth.role,
      facilityId: auth.facilityId,
    });
    res.status(200).json(result);
  },
);

const amendLabSchema = z.object({
  amendReason: z.string().min(5).max(500),
  valueQuantity: z.number().optional(),
  valueString: z.string().max(1000).optional(),
  conclusion: z.string().max(2000).optional(),
});

labRouter.post(
  '/orders/:orderId/amend',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('lab:verify'),
  auditMiddleware('LAB_RESULT_AMEND', { scope: ConsentScope.LAB }),
  validateBody(amendLabSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as z.infer<typeof amendLabSchema>;
    const result = await labService.amendLabResult({
      orderId: getParam(req, 'orderId'),
      scientistUserId: auth.userId,
      scientistRole: auth.role,
      facilityId: auth.facilityId,
      amendReason: body.amendReason,
      valueQuantity: body.valueQuantity,
      valueString: body.valueString,
      conclusion: body.conclusion,
    });
    res.status(200).json(result);
  },
);

labRouter.get(
  '/turnaround',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireRole(Role.LAB_SCIENTIST, Role.DOCTOR),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const stats = await labService.getLabTurnaroundStats(auth.facilityId);
    res.status(200).json(stats);
  },
);


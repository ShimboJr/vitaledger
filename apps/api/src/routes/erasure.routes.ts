import type { Request, Response } from 'express';
import { z } from 'zod';
import { ErasureRequestStatus, ErasureRequestType } from '@prisma/client';
import { Role } from '@vitaledger/shared';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth, requireRecentMfa } from '../middleware/auth.js';
import { requirePermission, requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as erasureService from '../services/erasure.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const erasureRouter = createAsyncRouter();

const createErasureSchema = z.object({
  patientId: z.string().uuid(),
  type: z.nativeEnum(ErasureRequestType),
  reason: z.string().min(5).max(500),
});

const reviewErasureSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  legalRetentionNote: z.string().max(500).optional(),
});

erasureRouter.post(
  '/',
  requireAuth,
  requireRole(Role.PATIENT),
  requirePermission('erasure:request'),
  requireRecentMfa(5),
  auditMiddleware('ERASURE_REQUEST_CREATE', {
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  validateBody(createErasureSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof createErasureSchema>;
    const request = await erasureService.createErasureRequest({
      actorUserId: auth.userId,
      patientId: body.patientId,
      type: body.type,
      reason: body.reason,
    });
    res.status(201).json({ request });
  },
);

erasureRouter.get(
  '/',
  requireAuth,
  requireRole(Role.PATIENT, Role.FACILITY_ADMIN, Role.SUPER_ADMIN),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status =
      statusParam && statusParam in ErasureRequestStatus
        ? (statusParam as ErasureRequestStatus)
        : undefined;
    const items = await erasureService.listErasureRequests({
      actorUserId: auth.userId,
      actorRole: auth.role,
      facilityId: auth.facilityId,
      status,
    });
    res.status(200).json({ items });
  },
);

erasureRouter.post(
  '/:requestId/review',
  requireAuth,
  requireRole(Role.FACILITY_ADMIN, Role.SUPER_ADMIN),
  requirePermission('erasure:review'),
  auditMiddleware('ERASURE_REQUEST_REVIEW'),
  validateBody(reviewErasureSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof reviewErasureSchema>;
    const result = await erasureService.reviewErasureRequest({
      requestId: getParam(req, 'requestId'),
      reviewerUserId: auth.userId,
      reviewerRole: auth.role,
      reviewerFacilityId: auth.facilityId,
      decision: body.decision,
      legalRetentionNote: body.legalRetentionNote,
    });
    res.status(200).json(result);
  },
);


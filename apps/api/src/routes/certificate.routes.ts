import type { Request, Response } from 'express';
import { z } from 'zod';
import { MedicalCertificatePayloadSchema } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError } from '../errors/AppError.js';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import { blockNonClinicalAdminRoles, requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as certificateService from '../services/certificate.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth } from '../utils/http.js';

export const certificateRouter = createAsyncRouter();

certificateRouter.get(
  '/',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('certificate:issue'),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const items = await prisma.certificate.findMany({
      where: { issuedById: auth.userId },
      include: {
        patient: { select: { id: true, healthId: true } },
        facility: { select: { id: true, name: true, code: true } },
      },
      orderBy: { issuedAt: 'desc' },
      take: 50,
    });
    res.status(200).json({ items });
  },
);

const issueCertSchema = z.object({
  patientId: z.string().uuid(),
  certificate: MedicalCertificatePayloadSchema,
});

certificateRouter.post(
  '/',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('certificate:issue'),
  auditMiddleware('CERTIFICATE_ISSUE', {
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  validateBody(issueCertSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as z.infer<typeof issueCertSchema>;
    const result = await certificateService.issueMedicalCertificate({
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      patientId: body.patientId,
      payload: body.certificate,
    });
    res.status(201).json(result);
  },
);


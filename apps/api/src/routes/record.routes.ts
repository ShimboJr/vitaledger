import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  AmendClinicalRecordDtoSchema,
  CreateClinicalRecordDtoSchema,
  scopeMaskSchema,
} from '@vitaledger/shared';
import { BadRequestError } from '../errors/AppError.js';
import { prisma } from '../config/prisma.js';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import { blockNonClinicalAdminRoles, requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as recordService from '../services/record.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getOptionalParam, getParam } from '../utils/http.js';

export const recordRouter = createAsyncRouter();

const createRecordBodySchema = CreateClinicalRecordDtoSchema.extend({
  scope: scopeMaskSchema.optional(),
  signerWalletId: z.string().uuid().optional(),
});

const amendRecordBodySchema = AmendClinicalRecordDtoSchema.extend({
  signerWalletId: z.string().uuid().optional(),
});

recordRouter.post(
  '/',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:write'),
  auditMiddleware('RECORD_CREATE', {
    resolvePatientId: (req) => {
      const body = req.body as { patientId?: string } | undefined;
      return body?.patientId;
    },
  }),
  validateBody(createRecordBodySchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof createRecordBodySchema>;
    if (!auth.facilityId) {
      throw new BadRequestError('Practitioner must belong to a facility');
    }
    const record = await recordService.createClinicalRecord({
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      patientId: body.patientId,
      recordType: body.recordType,
      scope: body.scope,
      encounterId: body.encounterId,
      payload: body.payload,
      signerWalletId: body.signerWalletId,
    });
    res.status(201).json({ record });
  },
);

recordRouter.post(
  '/:recordId/amend',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:amend'),
  auditMiddleware('RECORD_AMEND', {
    resolveRecordId: (req) => getOptionalParam(req, 'recordId'),
  }),
  validateBody(amendRecordBodySchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof amendRecordBodySchema>;
    if (!auth.facilityId) {
      throw new BadRequestError('Practitioner must belong to a facility');
    }
    const record = await recordService.amendClinicalRecord({
      recordId: getParam(req, 'recordId'),
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      amendReason: body.amendReason,
      payload: body.payload,
      signerWalletId: body.signerWalletId,
    });
    res.status(201).json({ record });
  },
);

recordRouter.get(
  '/referrals',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:read'),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const items = await prisma.clinicalRecord.findMany({
      where: {
        recordType: 'Referral',
        ...(auth.facilityId ? { facilityId: auth.facilityId } : { authorId: auth.userId }),
      },
      include: {
        patient: { select: { id: true, healthId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.status(200).json({ items });
  },
);

recordRouter.get(
  '/patient/:patientId',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:read'),
  auditMiddleware('RECORD_LIST', {
    resolvePatientId: (req) => getOptionalParam(req, 'patientId'),
  }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const result = await recordService.listPatientRecords({
      patientId: getParam(req, 'patientId'),
      actorUserId: auth.userId,
      actorRole: auth.role,
    });
    res.status(200).json(result);
  },
);

// Integrity verification returns cryptographic hashes & status only (no clinical plaintext)
recordRouter.get(
  '/:recordId/verify',
  requireAuth,
  requirePermission('clinical:verify'),
  auditMiddleware('RECORD_VERIFY', {
    resolveRecordId: (req) => getOptionalParam(req, 'recordId'),
  }),
  async (req: Request, res: Response) => {
    const verification = await recordService.verifyClinicalRecordIntegrity(
      getParam(req, 'recordId'),
    );
    res.status(200).json(verification);
  },
);

recordRouter.get(
  '/:recordId/history',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:read'),
  auditMiddleware('RECORD_HISTORY', {
    resolveRecordId: (req) => getOptionalParam(req, 'recordId'),
  }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const history = await recordService.getClinicalRecordHistory({
      recordId: getParam(req, 'recordId'),
      actorUserId: auth.userId,
      actorRole: auth.role,
    });
    res.status(200).json({ history });
  },
);

recordRouter.get(
  '/:recordId',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:read'),
  auditMiddleware('RECORD_READ', {
    resolveRecordId: (req) => getOptionalParam(req, 'recordId'),
  }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const record = await recordService.readClinicalRecord({
      recordId: getParam(req, 'recordId'),
      actorUserId: auth.userId,
      actorRole: auth.role,
    });
    res.status(200).json({ record });
  },
);

import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  ConditionPayloadSchema,
  ConsentScope,
  EncounterPayloadSchema,
  VitalSignsPayloadSchema,
} from '@vitaledger/shared';
import { BadRequestError } from '../errors/AppError.js';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import { blockNonClinicalAdminRoles, requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as recordService from '../services/record.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getOptionalParam, getParam } from '../utils/http.js';

export const encounterRouter = createAsyncRouter();

const createDraftSchema = z.object({
  patientId: z.string().uuid(),
  payload: EncounterPayloadSchema,
});

const updateDraftSchema = z.object({
  payload: EncounterPayloadSchema,
});

const signEncounterSchema = z.object({
  signerWalletId: z.string().uuid().optional(),
});

const amendEncounterSchema = z.object({
  amendReason: z.string().min(5).max(500),
  payload: EncounterPayloadSchema,
  signerWalletId: z.string().uuid().optional(),
});

const attachVitalsSchema = z.object({
  patientId: z.string().uuid(),
  vitals: VitalSignsPayloadSchema,
});

const attachConditionSchema = z.object({
  patientId: z.string().uuid(),
  condition: ConditionPayloadSchema,
});

encounterRouter.post(
  '/',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:write'),
  auditMiddleware('ENCOUNTER_DRAFT_CREATE', {
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  validateBody(createDraftSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof createDraftSchema>;
    if (!auth.facilityId) {
      throw new BadRequestError('Practitioner must belong to a facility');
    }
    const encounter = await recordService.createDraftEncounter({
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      patientId: body.patientId,
      payload: body.payload,
    });
    res.status(201).json({ encounter });
  },
);

encounterRouter.patch(
  '/:encounterId',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:write'),
  auditMiddleware('ENCOUNTER_DRAFT_UPDATE', {
    resolveRecordId: (req) => getOptionalParam(req, 'encounterId'),
  }),
  validateBody(updateDraftSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof updateDraftSchema>;
    const encounter = await recordService.updateDraftEncounter({
      encounterId: getParam(req, 'encounterId'),
      authorUserId: auth.userId,
      authorRole: auth.role,
      payload: body.payload,
    });
    res.status(200).json({ encounter });
  },
);

encounterRouter.post(
  '/:encounterId/sign',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:write'),
  auditMiddleware('ENCOUNTER_SIGN', {
    resolveRecordId: (req) => getOptionalParam(req, 'encounterId'),
  }),
  validateBody(signEncounterSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof signEncounterSchema>;
    const encounter = await recordService.signEncounter({
      encounterId: getParam(req, 'encounterId'),
      authorUserId: auth.userId,
      authorRole: auth.role,
      signerWalletId: body.signerWalletId,
    });
    res.status(200).json({ encounter });
  },
);

encounterRouter.post(
  '/:encounterId/amend',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:amend'),
  auditMiddleware('ENCOUNTER_AMEND', {
    resolveRecordId: (req) => getOptionalParam(req, 'encounterId'),
  }),
  validateBody(amendEncounterSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof amendEncounterSchema>;
    if (!auth.facilityId) {
      throw new BadRequestError('Practitioner must belong to a facility');
    }
    const encounter = await recordService.amendClinicalRecord({
      recordId: getParam(req, 'encounterId'),
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      amendReason: body.amendReason,
      payload: body.payload,
      signerWalletId: body.signerWalletId,
    });
    res.status(201).json({ encounter });
  },
);

encounterRouter.post(
  '/:encounterId/vitals',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:write'),
  auditMiddleware('ENCOUNTER_ATTACH_VITALS', {
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  validateBody(attachVitalsSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof attachVitalsSchema>;
    if (!auth.facilityId) {
      throw new BadRequestError('Practitioner must belong to a facility');
    }
    const record = await recordService.createClinicalRecord({
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      patientId: body.patientId,
      encounterId: getParam(req, 'encounterId'),
      recordType: 'VitalSigns',
      scope: ConsentScope.VITALS,
      payload: body.vitals,
    });
    res.status(201).json({ record, computedBmi: body.vitals.bmi ?? null });
  },
);

encounterRouter.post(
  '/:encounterId/conditions',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:write'),
  auditMiddleware('ENCOUNTER_ATTACH_CONDITION', {
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  validateBody(attachConditionSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof attachConditionSchema>;
    if (!auth.facilityId) {
      throw new BadRequestError('Practitioner must belong to a facility');
    }
    const record = await recordService.createClinicalRecord({
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      patientId: body.patientId,
      encounterId: getParam(req, 'encounterId'),
      recordType: 'Condition',
      scope: ConsentScope.DIAGNOSES,
      payload: body.condition,
    });
    res.status(201).json({ record });
  },
);

encounterRouter.get(
  '/:encounterId/history',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:read'),
  auditMiddleware('ENCOUNTER_HISTORY', {
    resolveRecordId: (req) => getOptionalParam(req, 'encounterId'),
  }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const history = await recordService.getClinicalRecordHistory({
      recordId: getParam(req, 'encounterId'),
      actorUserId: auth.userId,
      actorRole: auth.role,
    });
    res.status(200).json({ history });
  },
);


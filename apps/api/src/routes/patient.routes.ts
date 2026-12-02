import type { Request, Response } from 'express';
import { z } from 'zod';
import { MergeRequestStatus } from '@prisma/client';
import { ConsentScope, CreatePatientDtoSchema, Role, scopeMaskSchema } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { auditMiddleware, recordAccessLog } from '../middleware/audit.js';
import { requireAuth, requireRecentMfa } from '../middleware/auth.js';
import {
  blockNonClinicalAdminRoles,
  requireConsent,
  requirePermission,
  requireRole,
} from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { cryptoShredPatient } from '../services/crypto.service.js';
import * as patientService from '../services/patient.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getOptionalParam, getParam } from '../utils/http.js';

export const patientRouter = createAsyncRouter();

const createPatientWithInsuranceSchema = CreatePatientDtoSchema.extend({
  insurance: z
    .object({
      provider: z.string().min(2).max(120),
      policyNumber: z.string().min(2).max(80),
      plan: z.string().max(80).optional(),
    })
    .optional(),
});

patientRouter.post(
  '/',
  requireAuth,
  requirePermission('patient:register'),
  validateBody(createPatientWithInsuranceSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof createPatientWithInsuranceSchema>;
    const result = await patientService.registerPatientProfile({
      facilityId: auth.facilityId,
      firstName: body.firstName,
      lastName: body.lastName,
      dob: new Date(body.dob),
      sex: body.sex,
      phone: body.phone,
      email: body.email,
      address: body.address,
      bloodGroup: body.bloodGroup,
      genotype: body.genotype,
      nextOfKin: body.nextOfKin,
      insurance: body.insurance,
    });
    res.status(201).json({
      patientId: result.patient.id,
      healthId: result.patient.healthId,
      identityId: result.patient.identityId,
    });
  },
);

patientRouter.get(
  '/search',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('patient:read_demographic'),
  auditMiddleware('PATIENT_SEARCH', { scope: ConsentScope.DEMOGRAPHICS }),
  async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      throw new BadRequestError('Search query q must be at least 2 characters');
    }
    const auth = getAuth(req);
    const items = await patientService.searchPatients({
      query: q,
      actorUserId: auth.userId,
      actorRole: auth.role,
      facilityId: auth.facilityId,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.status(200).json({ items });
  },
);

const duplicateCheckSchema = z.object({
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
  dob: z.string().datetime(),
  phone: z.string().min(5).max(30).optional(),
  excludePatientId: z.string().uuid().optional(),
});

patientRouter.post(
  '/duplicates/check',
  requireAuth,
  requirePermission('patient:read_demographic'),
  validateBody(duplicateCheckSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof duplicateCheckSchema>;
    const matches = await patientService.detectDuplicatePatients({
      firstName: body.firstName,
      lastName: body.lastName,
      dob: new Date(body.dob),
      phone: body.phone,
      excludePatientId: body.excludePatientId,
    });
    res.status(200).json({ matches });
  },
);

const mergeRequestSchema = z.object({
  primaryPatientId: z.string().uuid(),
  duplicatePatientId: z.string().uuid(),
  reason: z.string().min(5).max(300),
  similarityScore: z.number().min(0).max(1).optional(),
});

patientRouter.post(
  '/merge-requests',
  requireAuth,
  requirePermission('patient:merge'),
  auditMiddleware('PATIENT_MERGE_REQUEST'),
  validateBody(mergeRequestSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof mergeRequestSchema>;
    const mergeRequest = await patientService.createMergeRequest({
      primaryPatientId: body.primaryPatientId,
      duplicatePatientId: body.duplicatePatientId,
      requestedById: getAuth(req).userId,
      reason: body.reason,
      similarityScore: body.similarityScore,
    });
    res.status(201).json({ mergeRequest });
  },
);

patientRouter.get(
  '/merge-requests',
  requireAuth,
  requirePermission('patient:merge'),
  async (req: Request, res: Response) => {
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status =
      statusParam && statusParam in MergeRequestStatus
        ? (statusParam as MergeRequestStatus)
        : undefined;
    const items = await patientService.listMergeRequests(status);
    res.status(200).json({ items });
  },
);

patientRouter.post(
  '/merge-requests/:mergeRequestId/review',
  requireAuth,
  requireRole(Role.FACILITY_ADMIN, Role.SUPER_ADMIN),
  requirePermission('patient:merge'),
  auditMiddleware('PATIENT_MERGE_REVIEW'),
  validateBody(
    z.object({
      decision: z.enum(['APPROVE', 'REJECT']),
      reviewNotes: z.string().max(400).optional(),
    }),
  ),
  async (req: Request, res: Response) => {
    const body = req.body as { decision: 'APPROVE' | 'REJECT'; reviewNotes?: string };
    const mergeRequest = await patientService.reviewMergeRequest({
      mergeRequestId: getParam(req, 'mergeRequestId'),
      reviewerUserId: getAuth(req).userId,
      decision: body.decision,
    });
    res.status(200).json({ mergeRequest });
  },
);

patientRouter.get(
  '/me',
  requireAuth,
  requireRole(Role.PATIENT),
  auditMiddleware('PATIENT_SELF_READ', { scope: ConsentScope.DEMOGRAPHICS }),
  async (req: Request, res: Response) => {
    const patient = await prisma.patient.findUnique({ where: { userId: getAuth(req).userId } });
    if (!patient) throw new NotFoundError('Patient profile not found');
    const profile = await patientService.getPatientProfile(patient.id, {
      includeEmergencyQrToken: true,
    });
    res.status(200).json({ patient: profile });
  },
);

patientRouter.get(
  '/delegated-to-me',
  requireAuth,
  requireRole(Role.PATIENT),
  async (req: Request, res: Response) => {
    const me = await prisma.patient.findUnique({ where: { userId: getAuth(req).userId } });
    if (!me) {
      res.status(200).json({ items: [] });
      return;
    }
    const delegates = await prisma.delegate.findMany({
      where: {
        delegateIdentityId: me.identityId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: {
        patient: { select: { id: true, healthId: true, identityId: true, dob: true, sex: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.status(200).json({
      items: delegates.map((d) => ({
        delegateId: d.id,
        patientId: d.patient.id,
        healthId: d.patient.healthId,
        identityId: d.patient.identityId,
        label: d.delegateName ?? d.patient.healthId,
        relationship: d.relationship,
        scopeMask: d.scopeMask,
        expiresAt: d.expiresAt,
      })),
    });
  },
);

patientRouter.get(
  '/:patientId',
  requireAuth,
  blockNonClinicalAdminRoles,
  auditMiddleware('PATIENT_DEMOGRAPHICS_READ', {
    scope: ConsentScope.DEMOGRAPHICS,
    resolvePatientId: (req) => getOptionalParam(req, 'patientId'),
  }),
  requireConsent(ConsentScope.DEMOGRAPHICS, (req) => Promise.resolve(getParam(req, 'patientId'))),
  async (req: Request, res: Response) => {
    const profile = await patientService.getPatientProfile(getParam(req, 'patientId'));
    res.status(200).json({ patient: profile });
  },
);

const updateDemographicsSchema = z.object({
  firstName: z.string().min(1).max(80).optional(),
  lastName: z.string().min(1).max(80).optional(),
  phone: z.string().min(5).max(30).optional(),
  email: z.string().email().optional(),
  address: z.string().max(300).optional(),
  bloodGroup: z.string().max(10).optional(),
  genotype: z.string().max(10).optional(),
  nextOfKin: z
    .object({
      name: z.string().min(1).max(120),
      relationship: z.string().min(1).max(60),
      phone: z.string().min(5).max(30),
    })
    .optional(),
  insurance: z
    .object({
      provider: z.string().min(2).max(120),
      policyNumber: z.string().min(2).max(80),
      plan: z.string().max(80).optional(),
    })
    .optional(),
});

patientRouter.patch(
  '/:patientId/demographics',
  requireAuth,
  blockNonClinicalAdminRoles,
  auditMiddleware('PATIENT_DEMOGRAPHICS_UPDATE', {
    scope: ConsentScope.DEMOGRAPHICS,
    resolvePatientId: (req) => getOptionalParam(req, 'patientId'),
  }),
  validateBody(updateDemographicsSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof updateDemographicsSchema>;
    const updated = await patientService.updatePatientDemographics({
      patientId: getParam(req, 'patientId'),
      actorUserId: auth.userId,
      actorRole: auth.role,
      updates: body,
    });
    res.status(200).json({ patient: updated });
  },
);

const emergencyProfileSchema = z.object({
  enabled: z.boolean(),
  includeBloodGroup: z.boolean().default(true),
  includeGenotype: z.boolean().default(true),
  includeAllergies: z.boolean().default(true),
  includeChronicConditions: z.boolean().default(false),
  emergencyContact: z
    .object({
      name: z.string().min(1).max(120),
      relationship: z.string().min(1).max(60),
      phone: z.string().min(5).max(30),
    })
    .nullable()
    .optional(),
  rotateToken: z.boolean().optional(),
});

patientRouter.put(
  '/:patientId/emergency-profile',
  requireAuth,
  requireRole(Role.PATIENT),
  auditMiddleware('EMERGENCY_PROFILE_UPDATE', {
    resolvePatientId: (req) => getOptionalParam(req, 'patientId'),
  }),
  validateBody(emergencyProfileSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof emergencyProfileSchema>;
    const result = await patientService.updateEmergencyProfile({
      patientId: getParam(req, 'patientId'),
      actorUserId: getAuth(req).userId,
      config: {
        enabled: body.enabled,
        includeBloodGroup: body.includeBloodGroup,
        includeGenotype: body.includeGenotype,
        includeAllergies: body.includeAllergies,
        includeChronicConditions: body.includeChronicConditions,
        emergencyContact: body.emergencyContact ?? null,
      },
      rotateToken: body.rotateToken,
    });
    res.status(200).json(result);
  },
);

const appointDelegateSchema = z.object({
  delegateHealthIdOrIdentityId: z.string().min(6),
  delegateName: z.string().min(1).max(120).optional(),
  relationship: z.string().min(2).max(60),
  scopeMask: scopeMaskSchema,
  expiresAt: z.string().datetime(),
});

patientRouter.post(
  '/:patientId/delegates',
  requireAuth,
  requirePermission('patient:delegate_manage'),
  validateBody(appointDelegateSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof appointDelegateSchema>;
    const delegate = await patientService.appointDelegate({
      patientId: getParam(req, 'patientId'),
      actorUserId: getAuth(req).userId,
      delegateHealthIdOrIdentityId: body.delegateHealthIdOrIdentityId,
      delegateName: body.delegateName,
      relationship: body.relationship,
      scopeMask: body.scopeMask,
      expiresAt: new Date(body.expiresAt),
    });
    res.status(201).json({ delegate });
  },
);

patientRouter.delete(
  '/:patientId/delegates/:delegateId',
  requireAuth,
  requirePermission('patient:delegate_manage'),
  async (req: Request, res: Response) => {
    const delegate = await patientService.revokeDelegate({
      patientId: getParam(req, 'patientId'),
      delegateId: getParam(req, 'delegateId'),
      actorUserId: getAuth(req).userId,
    });
    res.status(200).json({ delegate });
  },
);

patientRouter.post(
  '/:patientId/erasure',
  requireAuth,
  requireRecentMfa(5),
  validateBody(z.object({ reason: z.string().min(5).max(300) })),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const patient = await prisma.patient.findUnique({ where: { id: getParam(req, 'patientId') } });
    if (!patient) throw new NotFoundError('Patient not found');

    const isOwner = auth.role === Role.PATIENT && patient.userId === auth.userId;
    const isAdmin = auth.role === Role.FACILITY_ADMIN || auth.role === Role.SUPER_ADMIN;
    if (!isOwner && !isAdmin) {
      throw new ForbiddenError('Not authorized to invoke erasure for this patient');
    }

    const { reason } = req.body as { reason: string };
    const shreddedCount = await cryptoShredPatient(patient.id, reason);

    await recordAccessLog({
      actorId: auth.userId,
      actorIdentityId: auth.identityId,
      patientId: patient.id,
      action: 'PATIENT_CRYPTO_SHREDDED',
      outcome: 'ALLOWED',
      ip: req.ip ?? null,
      ua: req.header('user-agent') ?? null,
      details: { shreddedCount, reason },
    });

    res.status(200).json({ shredded: true, shreddedKeyCount: shreddedCount });
  },
);

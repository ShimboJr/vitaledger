import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {
  Role,
  bytes32HexSchema,
  evmAddressSchema,
  hexSignatureSchema,
  scopeMaskSchema,
} from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { requireAuth, requireRecentMfa } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as consentService from '../services/consent.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const consentRouter = createAsyncRouter();

const prepareEip712Schema = z.object({
  granteeIdentityId: bytes32HexSchema,
  scopeMask: scopeMaskSchema,
  expiryPreset: z.enum(['24h', '7d', '30d', '90d', 'custom']).optional(),
  expiresAt: z.number().int().positive().optional(),
  purpose: z.string().min(3).max(300),
});

consentRouter.post(
  '/prepare-eip712',
  requireAuth,
  requirePermission('consent:grant'),
  validateBody(prepareEip712Schema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof prepareEip712Schema>;
    if (!auth.identityId) {
      throw new BadRequestError('Patient identityId required');
    }
    const expiresAt = consentService.resolveConsentExpiresAt(
      body.expiryPreset ?? (body.expiresAt ? 'custom' : '30d'),
      body.expiresAt,
    );
    const typedData = await consentService.prepareConsentEip712Payload({
      patientIdentityId: auth.identityId,
      granteeIdentityId: body.granteeIdentityId,
      scopeMask: body.scopeMask,
      expiresAt,
      purpose: body.purpose,
    });
    res.status(200).json(typedData);
  },
);

const grantConsentBodySchema = z.object({
  patientId: z.string().uuid().optional(),
  granteeIdentityId: bytes32HexSchema,
  scopeMask: scopeMaskSchema,
  expiryPreset: z.enum(['24h', '7d', '30d', '90d', 'custom']).optional(),
  expiresAt: z.number().int().positive().optional(),
  purpose: z.string().min(3).max(300),
  signingMode: z.enum(['MANAGED', 'EXTERNAL']).default('MANAGED'),
  signature: hexSignatureSchema.optional(),
  signerAddress: evmAddressSchema.optional(),
  deadline: z.number().int().positive().optional(),
});

function requireRecentMfaIfManaged(req: Request, res: Response, next: NextFunction): void {
  const body = req.body as { signingMode?: string } | undefined;
  const mode = body?.signingMode ?? 'MANAGED';
  if (mode === 'EXTERNAL') {
    next();
    return;
  }
  void requireRecentMfa(5)(req, res, next);
}

consentRouter.post(
  '/',
  requireAuth,
  requirePermission('consent:grant'),
  validateBody(grantConsentBodySchema),
  requireRecentMfaIfManaged,
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof grantConsentBodySchema>;
    const consent = await consentService.grantPatientConsent({
      actorUserId: auth.userId,
      patientId: body.patientId,
      granteeIdentityId: body.granteeIdentityId,
      scopeMask: body.scopeMask,
      expiryPreset: body.expiryPreset,
      expiresAt: body.expiresAt,
      purpose: body.purpose,
      signingMode: body.signingMode,
      externalSignature: body.signature,
      externalSignerAddress: body.signerAddress,
      externalDeadline: body.deadline,
      ip: req.ip,
      ua: req.header('user-agent'),
    });
    res.status(201).json({ consent });
  },
);

consentRouter.get('/mine', requireAuth, async (req: Request, res: Response) => {
  const consents = await consentService.listMyConsents(getAuth(req).userId);
  res.status(200).json({ consents });
});

consentRouter.get('/requests/mine', requireAuth, async (req: Request, res: Response) => {
  const auth = getAuth(req);
  const patient = await prisma.patient.findUnique({ where: { userId: auth.userId } });
  if (!patient) {
    res.status(200).json({ requests: [] });
    return;
  }
  const requests = await prisma.consentRequest.findMany({
    where: { patientId: patient.id },
    include: {
      requester: { select: { firstName: true, lastName: true, role: true, email: true } },
      facility: { select: { id: true, name: true, code: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.status(200).json({ requests });
});

consentRouter.get('/requests/sent', requireAuth, async (req: Request, res: Response) => {
  const auth = getAuth(req);
  const requests = await prisma.consentRequest.findMany({
    where: { requesterUserId: auth.userId },
    include: {
      patient: { select: { id: true, healthId: true } },
      facility: { select: { id: true, name: true, code: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.status(200).json({ requests });
});

consentRouter.get('/access-status/:patientId', requireAuth, async (req: Request, res: Response) => {
  const auth = getAuth(req);
  const patientId = getParam(req, 'patientId');
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) throw new NotFoundError('Patient not found');

  const now = new Date();
  if (auth.role === Role.PATIENT && patient.userId === auth.userId) {
    res.status(200).json({
      hasAccess: true,
      mode: 'SELF',
      consentId: null,
      scopeMask: 1023,
      expiresAt: null,
      justification: null,
    });
    return;
  }

  const practitioner = await prisma.practitioner.findUnique({
    where: { userId: auth.userId },
    include: { facility: true },
  });
  const granteeIds = practitioner
    ? [practitioner.identityId, practitioner.facility.identityId]
    : auth.facilityId
      ? (
          await prisma.facility.findMany({
            where: { id: auth.facilityId },
            select: { identityId: true },
          })
        ).map((f) => f.identityId)
      : [];

  const [consents, breakGlass] = await Promise.all([
    granteeIds.length > 0
      ? prisma.consentCache.findMany({
          where: {
            patientId: patient.id,
            granteeIdentityId: { in: granteeIds },
            revokedAt: null,
            expiresAt: { gt: now },
          },
          orderBy: { expiresAt: 'desc' },
        })
      : [],
    prisma.breakGlassEvent.findFirst({
      where: {
        patientId: patient.id,
        actorId: auth.userId,
        expiresAt: { gt: now },
      },
      orderBy: { expiresAt: 'desc' },
    }),
  ]);

  if (consents.length > 0) {
    const combinedMask = consents.reduce((acc, c) => acc | c.scopeMask, 0);
    const primary = consents[0];
    res.status(200).json({
      hasAccess: true,
      mode: 'CONSENT',
      consentId: primary?.id ?? null,
      scopeMask: combinedMask,
      expiresAt: primary?.expiresAt ?? null,
      justification: null,
    });
    return;
  }

  if (breakGlass) {
    res.status(200).json({
      hasAccess: true,
      mode: 'BREAK_GLASS',
      consentId: breakGlass.id,
      scopeMask: 1023,
      expiresAt: breakGlass.expiresAt,
      justification: breakGlass.justification,
    });
    return;
  }

  res.status(200).json({
    hasAccess: false,
    mode: 'NONE',
    consentId: null,
    scopeMask: 0,
    expiresAt: null,
    justification: null,
  });
});

consentRouter.get('/patient/:patientId', requireAuth, async (req: Request, res: Response) => {
  const auth = getAuth(req);
  const patient = await prisma.patient.findUnique({ where: { id: getParam(req, 'patientId') } });
  if (!patient) throw new NotFoundError('Patient not found');

  if (auth.role === Role.PATIENT && patient.userId !== auth.userId) {
    throw new ForbiddenError('Access denied');
  }
  if (
    auth.role !== Role.PATIENT &&
    auth.role !== Role.DOCTOR &&
    auth.role !== Role.NURSE &&
    auth.role !== Role.LAB_SCIENTIST &&
    auth.role !== Role.PHARMACIST &&
    auth.role !== Role.FRONT_DESK
  ) {
    throw new ForbiddenError('Not authorized to view patient consents');
  }

  const consents = await consentService.listConsentsForPatient(patient.id);
  res.status(200).json({ consents });
});

consentRouter.post(
  '/:id/revoke',
  requireAuth,
  requirePermission('consent:revoke'),
  async (req: Request, res: Response) => {
    const consent = await consentService.revokePatientConsent({
      actorUserId: getAuth(req).userId,
      consentId: getParam(req, 'id'),
      ip: req.ip,
      ua: req.header('user-agent'),
    });
    res.status(200).json({ consent });
  },
);

consentRouter.post(
  '/requests',
  requireAuth,
  requirePermission('consent:request'),
  validateBody(
    z.object({
      patientId: z.string().uuid(),
      scopeMask: scopeMaskSchema,
      purpose: z.string().min(3).max(300),
      expiresAt: z.string().datetime(),
    }),
  ),
  async (req: Request, res: Response) => {
    const body = req.body as {
      patientId: string;
      scopeMask: number;
      purpose: string;
      expiresAt: string;
    };
    const request = await consentService.createConsentRequest({
      requesterUserId: getAuth(req).userId,
      patientId: body.patientId,
      scopeMask: body.scopeMask,
      purpose: body.purpose,
      expiresAt: new Date(body.expiresAt),
    });
    res.status(201).json({ request });
  },
);

consentRouter.post(
  '/requests/:id/respond',
  requireAuth,
  requirePermission('consent:grant'),
  requireRecentMfa(5),
  validateBody(z.object({ decision: z.enum(['APPROVE', 'DENY']) })),
  async (req: Request, res: Response) => {
    const { decision } = req.body as { decision: 'APPROVE' | 'DENY' };
    const request = await consentService.respondToConsentRequest({
      actorUserId: getAuth(req).userId,
      requestId: getParam(req, 'id'),
      decision,
    });
    res.status(200).json({ request });
  },
);

consentRouter.post(
  '/assisted/initiate',
  requireAuth,
  requirePermission('consent:assisted_grant'),
  validateBody(
    z.object({
      patientId: z.string().uuid(),
      scopeMask: scopeMaskSchema,
      expiryPreset: z.enum(['24h', '7d', '30d', '90d']).optional(),
    }),
  ),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) {
      throw new BadRequestError('Front desk staff must belong to a facility');
    }
    const body = req.body as {
      patientId: string;
      scopeMask: number;
      expiryPreset?: '24h' | '7d' | '30d' | '90d';
    };
    const result = await consentService.initiateAssistedConsent({
      frontDeskUserId: auth.userId,
      facilityId: auth.facilityId,
      patientId: body.patientId,
      scopeMask: body.scopeMask,
      expiryPreset: body.expiryPreset,
    });
    res.status(201).json(result);
  },
);

consentRouter.post(
  '/assisted/confirm',
  requireAuth,
  requirePermission('consent:assisted_grant'),
  validateBody(
    z.object({
      challengeId: z.string().uuid(),
      otp: z.string().length(6),
    }),
  ),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) {
      throw new BadRequestError('Front desk staff must belong to a facility');
    }
    const body = req.body as { challengeId: string; otp: string };
    const consent = await consentService.confirmAssistedConsent({
      frontDeskUserId: auth.userId,
      facilityId: auth.facilityId,
      challengeId: body.challengeId,
      otp: body.otp,
    });
    res.status(201).json({ consent });
  },
);

import type { Request, Response } from 'express';
import { z } from 'zod';
import { Role } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { requireAuth, requireRecentMfa } from '../middleware/auth.js';
import { blockNonClinicalAdminRoles, requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as adminService from '../services/admin.service.js';
import * as auditService from '../services/audit.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const auditRouter = createAsyncRouter();

auditRouter.get(
  '/audit/my-access',
  requireAuth,
  requirePermission('audit:read_own'),
  async (req: Request, res: Response) => {
    const logs = await auditService.getPatientAccessLogs(getAuth(req).userId);
    res.status(200).json({ logs });
  },
);

auditRouter.get(
  '/audit/logs',
  requireAuth,
  requirePermission('audit:read_all'),
  async (req: Request, res: Response) => {
    const logs = await auditService.queryAllAccessLogs({
      patientId: typeof req.query.patientId === 'string' ? req.query.patientId : undefined,
      actorId: typeof req.query.actorId === 'string' ? req.query.actorId : undefined,
      action: typeof req.query.action === 'string' ? req.query.action : undefined,
      outcome: typeof req.query.outcome === 'string' ? req.query.outcome : undefined,
      limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined,
    });
    res.status(200).json({ logs });
  },
);

auditRouter.post(
  '/audit/batches',
  requireAuth,
  requirePermission('audit:batch_anchor'),
  async (_req: Request, res: Response) => {
    const batch = await auditService.buildAndAnchorAuditBatch();
    res.status(batch ? 201 : 200).json({ batch });
  },
);

auditRouter.get('/audit/logs/:seq/proof', requireAuth, async (req: Request, res: Response) => {
  const auth = getAuth(req);
  const seq = Number(getParam(req, 'seq'));
  if (!Number.isInteger(seq) || seq <= 0) {
    throw new BadRequestError('Valid positive integer seq required');
  }
  const entry = await prisma.accessLog.findUnique({ where: { seq } });
  if (!entry) throw new NotFoundError('AccessLog entry not found');

  if (auth.role !== Role.AUDITOR) {
    const patient = await prisma.patient.findUnique({ where: { userId: auth.userId } });
    if (!patient || entry.patientId !== patient.id) {
      throw new ForbiddenError('Not authorized to view Merkle proof for this entry');
    }
  }

  const proof = await auditService.getMerkleProofForAccessLog(seq);
  res.status(200).json(proof);
});

auditRouter.get(
  '/audit/anomalies',
  requireAuth,
  requirePermission('audit:read_all'),
  async (_req: Request, res: Response) => {
    const anomalies = await auditService.listWalletAnomalies();
    res.status(200).json({ anomalies });
  },
);

auditRouter.get(
  '/audit/anomalies/scan',
  requireAuth,
  requirePermission('audit:read_all'),
  async (req: Request, res: Response) => {
    const result = await adminService.scanAuditAnomalies({
      readsPerHourThreshold: req.query.readsThreshold ? Number(req.query.readsThreshold) : undefined,
      denialsPerHourThreshold: req.query.denialsThreshold
        ? Number(req.query.denialsThreshold)
        : undefined,
      lookbackHours: req.query.lookbackHours ? Number(req.query.lookbackHours) : undefined,
    });
    res.status(200).json(result);
  },
);

auditRouter.get(
  '/audit/tamper-alerts',
  requireAuth,
  requirePermission('audit:read_all'),
  async (_req: Request, res: Response) => {
    const alerts = await prisma.tamperAlert.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.status(200).json({ alerts });
  },
);

auditRouter.get(
  '/audit/break-glass',
  requireAuth,
  requirePermission('break_glass:review'),
  async (_req: Request, res: Response) => {
    const events = await prisma.breakGlassEvent.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.status(200).json({ events });
  },
);

auditRouter.get(
  '/audit/compliance-summary',
  requireAuth,
  requirePermission('audit:read_all'),
  async (_req: Request, res: Response) => {
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const [
      totalPatients,
      consentedPatientGroups,
      totalRecords,
      anchoredRecords,
      openTamperAlerts,
      unresolvedAnomalies,
      pendingBreakGlass,
      walletLinksThisWeek,
      auditBatchCount,
    ] = await Promise.all([
      prisma.patient.count({ where: { status: { not: 'SHREDDED' } } }),
      prisma.consentCache.groupBy({
        by: ['patientId'],
        where: { revokedAt: null, expiresAt: { gt: now } },
      }),
      prisma.clinicalRecord.count(),
      prisma.clinicalRecord.count({ where: { anchorStatus: 'ANCHORED' } }),
      prisma.tamperAlert.count({ where: { status: 'OPEN' } }),
      prisma.walletAnomaly.count({ where: { acknowledgedAt: null } }),
      prisma.breakGlassEvent.count({ where: { reviewStatus: 'PENDING_REVIEW' } }),
      prisma.wallet.count({ where: { createdAt: { gte: weekAgo } } }),
      prisma.auditBatch.count(),
    ]);

    const consentCoveragePct =
      totalPatients > 0 ? Math.round((consentedPatientGroups.length / totalPatients) * 100) : 0;
    const anchoredPct = totalRecords > 0 ? Math.round((anchoredRecords / totalRecords) * 100) : 100;

    res.status(200).json({
      totalPatients,
      consentedPatients: consentedPatientGroups.length,
      consentCoveragePct,
      totalRecords,
      anchoredRecords,
      anchoredPct,
      openTamperAlerts,
      unresolvedAnomalies,
      pendingBreakGlass,
      unresolvedAlertsTotal: openTamperAlerts + unresolvedAnomalies + pendingBreakGlass,
      walletLinksThisWeek,
      auditBatchCount,
      generatedAt: now.toISOString(),
    });
  },
);

auditRouter.post(
  '/audit/anomalies/:id/acknowledge',
  requireAuth,
  requirePermission('audit:read_all'),
  async (req: Request, res: Response) => {
    const anomaly = await auditService.acknowledgeWalletAnomaly(
      getAuth(req).userId,
      getParam(req, 'id'),
    );
    res.status(200).json({ anomaly });
  },
);

const breakGlassBodySchema = z.object({
  patientId: z.string().uuid(),
  reasonCategory: z.enum([
    'UNCONSCIOUS_PATIENT',
    'LIFE_THREATENING_EMERGENCY',
    'CRITICAL_ALLERGY_CHECK',
    'MASS_CASUALTY',
  ]),
  justification: z.string().min(15).max(500),
});

auditRouter.post(
  '/break-glass',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('break_glass:invoke'),
  requireRecentMfa(5),
  validateBody(breakGlassBodySchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof breakGlassBodySchema>;
    const event = await auditService.invokeBreakGlass({
      actorUserId: getAuth(req).userId,
      patientId: body.patientId,
      reasonCategory: body.reasonCategory,
      justification: body.justification,
      ip: req.ip,
      ua: req.header('user-agent'),
    });
    res.status(201).json({ breakGlass: event });
  },
);

auditRouter.post(
  '/break-glass/:id/review',
  requireAuth,
  requirePermission('break_glass:review'),
  validateBody(
    z.object({
      reviewStatus: z.enum(['APPROVED', 'FLAGGED']),
      reviewNotes: z.string().max(500).optional(),
    }),
  ),
  async (req: Request, res: Response) => {
    const body = req.body as { reviewStatus: 'APPROVED' | 'FLAGGED'; reviewNotes?: string };
    const event = await auditService.reviewBreakGlassEvent({
      auditorUserId: getAuth(req).userId,
      eventId: getParam(req, 'id'),
      reviewStatus: body.reviewStatus,
      reviewNotes: body.reviewNotes,
    });
    res.status(200).json({ breakGlass: event });
  },
);

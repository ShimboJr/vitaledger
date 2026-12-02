import type { Request, Response } from 'express';
import { Role } from '@vitaledger/shared';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission, requireRole } from '../middleware/rbac.js';
import * as explorerService from '../services/explorer.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getParam } from '../utils/http.js';

export const explorerRouter = createAsyncRouter();

const STAFF_EXPLORER_ROLES = [
  Role.DOCTOR,
  Role.NURSE,
  Role.FRONT_DESK,
  Role.LAB_SCIENTIST,
  Role.PHARMACIST,
  Role.FACILITY_ADMIN,
  Role.AUDITOR,
  Role.SUPER_ADMIN,
] as const;

explorerRouter.get(
  '/overview',
  requireAuth,
  requireRole(...STAFF_EXPLORER_ROLES),
  async (_req: Request, res: Response) => {
    const overview = await explorerService.getExplorerOverview();
    res.status(200).json(overview);
  },
);

explorerRouter.get(
  '/charts',
  requireAuth,
  requireRole(...STAFF_EXPLORER_ROLES),
  async (_req: Request, res: Response) => {
    const charts = await explorerService.getExplorerCharts();
    res.status(200).json(charts);
  },
);

explorerRouter.get(
  '/blocks',
  requireAuth,
  requireRole(...STAFF_EXPLORER_ROLES),
  async (req: Request, res: Response) => {
    const limit = req.query.limit ? Number(req.query.limit) : 10;
    const result = await explorerService.getRecentBlocks(limit);
    res.status(200).json(result);
  },
);

explorerRouter.get(
  '/tx/:txHash',
  requireAuth,
  requireRole(...STAFF_EXPLORER_ROLES),
  async (req: Request, res: Response) => {
    const result = await explorerService.getTransactionDetails(getParam(req, 'txHash'));
    res.status(200).json(result);
  },
);

explorerRouter.get(
  '/events',
  requireAuth,
  requirePermission('explorer:read'),
  async (req: Request, res: Response) => {
    const fromBlock = req.query.fromBlock ? Number(req.query.fromBlock) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const result = await explorerService.getRecentDecodedEvents(fromBlock, limit);
    res.status(200).json(result);
  },
);

explorerRouter.get(
  '/records',
  requireAuth,
  requireRole(...STAFF_EXPLORER_ROLES),
  async (req: Request, res: Response) => {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const items = await explorerService.listAnchoredRecordsMetadata(limit);
    res.status(200).json({ items });
  },
);

explorerRouter.get(
  '/records/search',
  requireAuth,
  requireRole(...STAFF_EXPLORER_ROLES),
  async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const items = await explorerService.searchAnchoredRecords(q);
    res.status(200).json({ items });
  },
);

explorerRouter.get(
  '/audit-batches',
  requireAuth,
  requirePermission('explorer:read'),
  async (req: Request, res: Response) => {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const items = await explorerService.listAuditBatches(limit);
    res.status(200).json({ items });
  },
);

explorerRouter.get(
  '/identities/lookup',
  requireAuth,
  requirePermission('explorer:read'),
  async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const result = await explorerService.lookupIdentityByQuery(q);
    res.status(200).json(result);
  },
);

explorerRouter.get(
  '/identities/:identityId',
  requireAuth,
  requirePermission('explorer:read'),
  async (req: Request, res: Response) => {
    const result = await explorerService.lookupIdentityOnChain(getParam(req, 'identityId'));
    res.status(200).json(result);
  },
);

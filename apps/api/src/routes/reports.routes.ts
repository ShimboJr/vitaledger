import type { Request, Response } from 'express';
import { Role } from '@vitaledger/shared';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import * as reportsService from '../services/reports.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth } from '../utils/http.js';

export const reportsRouter = createAsyncRouter();

reportsRouter.get(
  '/analytics',
  requireAuth,
  requirePermission('reports:read'),
  auditMiddleware('REPORTS_ANALYTICS_READ'),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const requestedFacilityId =
      typeof req.query.facilityId === 'string' ? req.query.facilityId : undefined;
    // Facility admin is scoped strictly to their own facility; SUPER_ADMIN/AUDITOR may query platform-wide
    const facilityId =
      auth.role === Role.FACILITY_ADMIN ? auth.facilityId : (requestedFacilityId ?? null);

    const fromDate =
      typeof req.query.from === 'string' && !Number.isNaN(Date.parse(req.query.from))
        ? new Date(req.query.from)
        : undefined;
    const toDate =
      typeof req.query.to === 'string' && !Number.isNaN(Date.parse(req.query.to))
        ? new Date(req.query.to)
        : undefined;

    const report = await reportsService.getAnalyticsReport({ facilityId, fromDate, toDate });
    res.status(200).json(report);
  },
);


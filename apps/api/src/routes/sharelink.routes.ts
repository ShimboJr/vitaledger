import type { Request, Response } from 'express';
import { z } from 'zod';
import { Role, scopeMaskSchema } from '@vitaledger/shared';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as shareLinkService from '../services/sharelink.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const shareLinkRouter = createAsyncRouter();

const createShareLinkSchema = z.object({
  scopes: scopeMaskSchema,
  recordIds: z.array(z.string().uuid()).max(50).optional(),
  expiresAt: z.string().datetime(),
  maxViews: z.number().int().min(1).max(100).optional(),
});

shareLinkRouter.post(
  '/',
  requireAuth,
  requireRole(Role.PATIENT),
  auditMiddleware('SHARE_LINK_CREATE'),
  validateBody(createShareLinkSchema),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof createShareLinkSchema>;
    const result = await shareLinkService.createShareLink({
      actorUserId: getAuth(req).userId,
      scopes: body.scopes,
      recordIds: body.recordIds,
      expiresAt: new Date(body.expiresAt),
      maxViews: body.maxViews,
    });
    res.status(201).json(result);
  },
);

shareLinkRouter.get(
  '/',
  requireAuth,
  requireRole(Role.PATIENT),
  async (req: Request, res: Response) => {
    const items = await shareLinkService.listPatientShareLinks(getAuth(req).userId);
    res.status(200).json({ items });
  },
);

shareLinkRouter.delete(
  '/:shareLinkId',
  requireAuth,
  requireRole(Role.PATIENT),
  auditMiddleware('SHARE_LINK_REVOKE'),
  async (req: Request, res: Response) => {
    const link = await shareLinkService.revokeShareLink(
      getAuth(req).userId,
      getParam(req, 'shareLinkId'),
    );
    res.status(200).json({ shareLink: link });
  },
);


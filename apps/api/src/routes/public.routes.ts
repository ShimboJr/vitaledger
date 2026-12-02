import type { Request, Response } from 'express';
import { z } from 'zod';
import { validateBody } from '../middleware/validate.js';
import * as certificateService from '../services/certificate.service.js';
import * as patientService from '../services/patient.service.js';
import * as shareLinkService from '../services/sharelink.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getParam } from '../utils/http.js';

/**
 * Unauthenticated public verification and patient-shared token endpoints.
 * Certificate verification NEVER exposes patient identity.
 */
export const publicRouter = createAsyncRouter();

publicRouter.get('/verify/:code', async (req: Request, res: Response) => {
  const result = await certificateService.verifyCertificateByCode(getParam(req, 'code'));
  res.status(200).json(result);
});

publicRouter.post(
  '/verify-hash',
  validateBody(z.object({ contentHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) })),
  async (req: Request, res: Response) => {
    const body = req.body as { contentHash: string };
    const result = await certificateService.verifyByContentHash(body.contentHash);
    res.status(200).json(result);
  },
);

publicRouter.get('/emergency/:token', async (req: Request, res: Response) => {
  const profile = await patientService.getEmergencyProfileByToken({
    token: getParam(req, 'token'),
    ip: req.ip ?? null,
    ua: req.header('user-agent') ?? null,
  });
  res.status(200).json({ emergencyProfile: profile });
});

publicRouter.get('/share/:token', async (req: Request, res: Response) => {
  const shared = await shareLinkService.viewShareLinkByToken({
    token: getParam(req, 'token'),
    ip: req.ip ?? null,
    ua: req.header('user-agent') ?? null,
  });
  res.status(200).json(shared);
});


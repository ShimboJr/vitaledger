import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  CreateWalletChallengeDtoSchema,
  evmAddressSchema,
  hexSignatureSchema,
} from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { requireAuth, requireRecentMfa } from '../middleware/auth.js';
import { walletRateLimiter } from '../middleware/rateLimiter.js';
import { requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as walletService from '../services/wallet.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const walletRouter = createAsyncRouter();
walletRouter.use(walletRateLimiter);

walletRouter.get('/', requireAuth, async (req: Request, res: Response) => {
  const wallets = await walletService.listUserWallets(getAuth(req).userId);
  res.status(200).json({ wallets });
});

walletRouter.get('/activity', requireAuth, async (req: Request, res: Response) => {
  const activity = await walletService.getWalletActivity(getAuth(req).userId);
  res.status(200).json({ activity });
});

walletRouter.get('/recovery/mine', requireAuth, async (req: Request, res: Response) => {
  const auth = getAuth(req);
  const recoveries = await prisma.walletRecoveryRequest.findMany({
    where: { requestedBy: auth.userId },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  res.status(200).json({ recoveries });
});

walletRouter.post(
  '/link/challenge',
  requireAuth,
  requireRecentMfa(5),
  validateBody(CreateWalletChallengeDtoSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof CreateWalletChallengeDtoSchema>;
    const challenge = await walletService.createExternalLinkChallenge({
      userId: auth.userId,
      identityId: auth.identityId,
      address: body.address,
      chainId: body.chainId,
      ip: req.ip,
    });
    res.status(200).json(challenge);
  },
);

const verifyExternalWalletSchema = z.object({
  challengeId: z.string().uuid(),
  address: evmAddressSchema,
  siweSignature: hexSignatureSchema,
  eip712Signature: hexSignatureSchema,
  deadline: z.number().int().positive(),
  label: z.string().min(1).max(80).optional(),
});

walletRouter.post(
  '/link/verify',
  requireAuth,
  requireRecentMfa(5),
  validateBody(verifyExternalWalletSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof verifyExternalWalletSchema>;
    const wallet = await walletService.verifyExternalWalletLink({
      userId: auth.userId,
      identityId: auth.identityId,
      challengeId: body.challengeId,
      address: body.address,
      siweSignature: body.siweSignature,
      eip712Signature: body.eip712Signature,
      deadline: body.deadline,
      label: body.label,
      ip: req.ip,
      ua: req.header('user-agent'),
    });
    res.status(201).json({ wallet });
  },
);

walletRouter.patch(
  '/:id',
  requireAuth,
  validateBody(z.object({ label: z.string().min(1).max(80) })),
  async (req: Request, res: Response) => {
    const { label } = req.body as { label: string };
    const wallet = await walletService.updateWalletLabel(
      getAuth(req).userId,
      getParam(req, 'id'),
      label,
    );
    res.status(200).json({ wallet });
  },
);

walletRouter.post(
  '/:id/primary',
  requireAuth,
  requireRecentMfa(5),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const wallet = await walletService.setPrimaryWallet({
      userId: auth.userId,
      identityId: auth.identityId,
      walletId: getParam(req, 'id'),
    });
    res.status(200).json({ wallet });
  },
);

const unlinkWalletBodySchema = z.object({
  replacementPrimaryWalletId: z.string().uuid().optional(),
  reason: z.string().min(3).max(240).optional(),
});

walletRouter.delete(
  '/:id',
  requireAuth,
  requireRecentMfa(5),
  validateBody(unlinkWalletBodySchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as z.infer<typeof unlinkWalletBodySchema>;
    const wallet = await walletService.unlinkWallet({
      userId: auth.userId,
      identityId: auth.identityId,
      walletId: getParam(req, 'id'),
      replacementPrimaryWalletId: body.replacementPrimaryWalletId,
      reason: body.reason,
    });
    res.status(200).json({ wallet });
  },
);

walletRouter.post(
  '/recovery/request',
  requireAuth,
  requirePermission('wallet:recovery_request'),
  validateBody(
    z.object({
      newAddress: evmAddressSchema,
      reason: z.string().min(5).max(300).optional(),
    }),
  ),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const body = req.body as { newAddress: string; reason?: string };
    const recovery = await walletService.requestWalletRecovery({
      userId: auth.userId,
      identityId: auth.identityId,
      newAddress: body.newAddress,
      reason: body.reason,
    });
    res.status(201).json({ recovery });
  },
);

walletRouter.post(
  '/recovery/:id/approve',
  requireAuth,
  requirePermission('wallet:recovery_approve'),
  async (req: Request, res: Response) => {
    const recovery = await walletService.approveWalletRecovery({
      adminUserId: getAuth(req).userId,
      requestId: getParam(req, 'id'),
    });
    res.status(200).json({ recovery });
  },
);

walletRouter.post(
  '/recovery/:id/cancel',
  requireAuth,
  requirePermission('wallet:manage_own'),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const recovery = await walletService.cancelWalletRecovery({
      userId: auth.userId,
      identityId: auth.identityId,
      requestId: getParam(req, 'id'),
    });
    res.status(200).json({ recovery });
  },
);

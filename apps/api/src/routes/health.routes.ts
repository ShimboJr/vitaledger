import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { chainService } from '../services/chain.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';

export const healthRouter = createAsyncRouter();

healthRouter.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    service: '@vitaledger/api',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    featureFlags: {
      externalWallets: env.FEATURE_EXTERNAL_WALLETS,
    },
    maxWalletsPerIdentity: env.MAX_WALLETS_PER_IDENTITY,
  });
});

healthRouter.get('/ready', async (_req: Request, res: Response) => {
  let dbConnected = false;
  let dbError: string | undefined;

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbConnected = true;
  } catch (err: unknown) {
    dbError = err instanceof Error ? err.message : 'Database check failed';
  }

  const chain = await chainService.getStatus();
  const statusCode = dbConnected ? 200 : 503;

  res.status(statusCode).json({
    status: dbConnected ? (chain.connected ? 'ready' : 'degraded') : 'unavailable',
    database: {
      connected: dbConnected,
      ...(dbError ? { error: dbError } : {}),
    },
    chain,
    timestamp: new Date().toISOString(),
  });
});

import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

declare global {
  var __vitaledgerPrisma: PrismaClient | undefined;
}

function buildDatasourceUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', '30');
    }
    if (!parsed.searchParams.has('connect_timeout')) {
      parsed.searchParams.set('connect_timeout', '30');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export const prisma: PrismaClient =
  globalThis.__vitaledgerPrisma ??
  new PrismaClient({
    datasources: {
      db: {
        url: buildDatasourceUrl(env.DATABASE_URL),
      },
    },
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (env.NODE_ENV !== 'production') {
  globalThis.__vitaledgerPrisma = prisma;
}

import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '@vitaledger/shared';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { ForbiddenError, UnauthorizedError } from '../errors/AppError.js';

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  role: Role;
  facilityId: string | null;
  identityId: string | null;
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing or invalid Authorization header');
    }
    const token = header.slice('Bearer '.length).trim();
    let decoded: AccessTokenPayload;
    try {
      decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
    } catch {
      throw new UnauthorizedError('Invalid or expired access token', 'INVALID_TOKEN');
    }

    const session = await prisma.session.findUnique({
      where: { id: decoded.sid },
      include: {
        user: {
          select: {
            id: true,
            status: true,
            role: true,
            facilityId: true,
            mfaEnabled: true,
          },
        },
      },
    });

    if (!session || session.revokedAt !== null || session.expiresAt <= new Date()) {
      throw new UnauthorizedError('Session has expired or been revoked', 'SESSION_INVALID');
    }
    if (session.user.status !== 'ACTIVE') {
      throw new ForbiddenError(`Account is ${session.user.status}`, 'ACCOUNT_INACTIVE');
    }

    req.auth = {
      userId: session.user.id,
      sessionId: session.id,
      role: session.user.role,
      facilityId: session.user.facilityId,
      identityId: decoded.identityId,
      mfaVerifiedAt: session.mfaVerifiedAt,
    };
    next();
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * Enforces recent MFA verification within `minutes` (default 5 minutes).
 * Required for sensitive operations: managed wallet signing, wallet link/unlink, erasure, break-glass.
 */
export function requireRecentMfa(minutes = 5) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError();
      }
      const user = await prisma.user.findUnique({
        where: { id: req.auth.userId },
        select: { mfaEnabled: true },
      });
      if (!user || !user.mfaEnabled) {
        throw new ForbiddenError(
          'MFA must be enabled before performing this sensitive action',
          'MFA_NOT_ENABLED',
        );
      }

      const session = await prisma.session.findUnique({
        where: { id: req.auth.sessionId },
        select: { mfaVerifiedAt: true },
      });
      const verifiedAt = session?.mfaVerifiedAt;
      const cutoff = new Date(Date.now() - minutes * 60 * 1000);
      if (!verifiedAt || verifiedAt < cutoff) {
        throw new ForbiddenError(
          `Recent MFA verification required (within the last ${String(minutes)} minutes)`,
          'RECENT_MFA_REQUIRED',
        );
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

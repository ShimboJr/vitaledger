import type { Request, Response, NextFunction } from 'express';
import { getOptionalParam } from '../utils/http.js';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';

export interface AuditLogInput {
  actorId?: string | null;
  actorIdentityId?: string | null;
  patientId?: string | null;
  recordId?: string | null;
  action: string;
  scope?: number | null;
  outcome: 'ALLOWED' | 'DENIED' | 'EMERGENCY' | 'ERROR';
  ip?: string | null;
  ua?: string | null;
  signerAddress?: string | null;
  details?: Record<string, unknown>;
}

export async function recordAccessLog(input: AuditLogInput): Promise<void> {
  try {
    await prisma.accessLog.create({
      data: {
        actorId: input.actorId ?? null,
        actorIdentityId: input.actorIdentityId ?? null,
        patientId: input.patientId ?? null,
        recordId: input.recordId ?? null,
        action: input.action,
        scope: input.scope ?? null,
        outcome: input.outcome,
        ip: input.ip ?? null,
        ua: input.ua ?? null,
        signerAddress: input.signerAddress ?? null,
        details: input.details ? (input.details as object) : undefined,
      },
    });
  } catch (err: unknown) {
    logger.error({ err, action: input.action }, 'Failed to persist AccessLog entry');
  }
}

/**
 * Middleware logging every PHI access attempt (allowed or denied) into AccessLog.
 */
export function auditMiddleware(
  action: string,
  options?: {
    scope?: number;
    resolvePatientId?: (req: Request) => string | undefined;
    resolveRecordId?: (req: Request) => string | undefined;
  },
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = Date.now();
    res.on('finish', () => {
      const outcome: AuditLogInput['outcome'] =
        res.statusCode >= 200 && res.statusCode < 400
          ? 'ALLOWED'
          : res.statusCode === 401 || res.statusCode === 403
            ? 'DENIED'
            : 'ERROR';

      const signerHeader = req.header('x-signer-address');
      void recordAccessLog({
        actorId: req.auth?.userId ?? null,
        actorIdentityId: req.auth?.identityId ?? null,
        patientId: options?.resolvePatientId?.(req) ?? getOptionalParam(req, 'patientId') ?? null,
        recordId: options?.resolveRecordId?.(req) ?? getOptionalParam(req, 'recordId') ?? null,
        action,
        scope: options?.scope ?? null,
        outcome,
        ip: req.ip ?? null,
        ua: req.header('user-agent') ?? null,
        signerAddress: signerHeader ?? null,
        details: {
          method: req.method,
          path: req.originalUrl,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
          requestId: req.requestId,
        },
      });
    });
    next();
  };
}

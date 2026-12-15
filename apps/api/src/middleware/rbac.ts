import type { Request, Response, NextFunction } from 'express';
import { ConsentScope, NON_CLINICAL_ADMIN_ROLES, Role, hasScope } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../errors/AppError.js';
import { chainService } from '../services/chain.service.js';

export type Permission =
  | 'clinical:read'
  | 'clinical:write'
  | 'clinical:amend'
  | 'clinical:verify'
  | 'patient:register'
  | 'patient:read_own'
  | 'patient:read_demographic'
  | 'patient:merge'
  | 'patient:delegate_manage'
  | 'consent:grant'
  | 'consent:revoke'
  | 'consent:request'
  | 'consent:assisted_grant'
  | 'pharmacy:dispense'
  | 'pharmacy:stock'
  | 'lab:order'
  | 'lab:result'
  | 'lab:verify'
  | 'document:upload'
  | 'schedule:manage'
  | 'certificate:issue'
  | 'erasure:request'
  | 'erasure:review'
  | 'reports:read'
  | 'explorer:read'
  | 'admin:contracts'
  | 'wallet:manage_own'
  | 'wallet:recovery_request'
  | 'wallet:recovery_approve'
  | 'audit:read_own'
  | 'audit:read_all'
  | 'audit:batch_anchor'
  | 'break_glass:invoke'
  | 'break_glass:review'
  | 'staff:invite'
  | 'facility:manage';

/**
 * Single source of truth mapping Role -> Permissions.
 * Separation of duties: FACILITY_ADMIN, AUDITOR and SUPER_ADMIN NEVER hold clinical:read or clinical:write.
 */
export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  [Role.PATIENT]: new Set<Permission>([
    'clinical:read',
    'clinical:verify',
    'patient:read_own',
    'patient:delegate_manage',
    'consent:grant',
    'consent:revoke',
    'erasure:request',
    'wallet:manage_own',
    'wallet:recovery_request',
    'audit:read_own',
  ]),
  [Role.DOCTOR]: new Set<Permission>([
    'clinical:read',
    'clinical:write',
    'clinical:amend',
    'clinical:verify',
    'patient:read_demographic',
    'consent:request',
    'lab:order',
    'document:upload',
    'schedule:manage',
    'certificate:issue',
    'wallet:manage_own',
    'wallet:recovery_request',
    'break_glass:invoke',
  ]),
  [Role.NURSE]: new Set<Permission>([
    'clinical:read',
    'clinical:write',
    'clinical:verify',
    'patient:read_demographic',
    'consent:request',
    'document:upload',
    'schedule:manage',
    'wallet:manage_own',
    'wallet:recovery_request',
    'break_glass:invoke',
  ]),
  [Role.LAB_SCIENTIST]: new Set<Permission>([
    'clinical:read',
    'clinical:write',
    'clinical:verify',
    'patient:read_demographic',
    'consent:request',
    'lab:result',
    'lab:verify',
    'document:upload',
    'wallet:manage_own',
    'wallet:recovery_request',
  ]),
  [Role.PHARMACIST]: new Set<Permission>([
    'clinical:read',
    'clinical:write',
    'clinical:verify',
    'patient:read_demographic',
    'consent:request',
    'pharmacy:dispense',
    'pharmacy:stock',
    'wallet:manage_own',
    'wallet:recovery_request',
  ]),
  [Role.FRONT_DESK]: new Set<Permission>([
    'patient:register',
    'patient:read_demographic',
    'patient:merge',
    'consent:assisted_grant',
    'schedule:manage',
    'wallet:manage_own',
  ]),
  [Role.FACILITY_ADMIN]: new Set<Permission>([
    'staff:invite',
    'facility:manage',
    'patient:merge',
    'erasure:review',
    'reports:read',
    'explorer:read',
    'wallet:manage_own',
    'wallet:recovery_approve',
  ]),
  [Role.AUDITOR]: new Set<Permission>([
    'clinical:verify',
    'audit:read_all',
    'audit:batch_anchor',
    'break_glass:review',
    'reports:read',
    'explorer:read',
    'wallet:manage_own',
  ]),
  [Role.SUPER_ADMIN]: new Set<Permission>([
    'staff:invite',
    'facility:manage',
    'patient:merge',
    'erasure:review',
    'reports:read',
    'explorer:read',
    'admin:contracts',
    'wallet:manage_own',
    'wallet:recovery_approve',
  ]),
  [Role.INSURER]: new Set<Permission>(['clinical:verify', 'wallet:manage_own']),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function requireRole(...allowedRoles: Role[]) {
  const allowed = new Set<Role>(allowedRoles);
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    if (!allowed.has(req.auth.role)) {
      next(new ForbiddenError(`Role ${req.auth.role} is not permitted for this resource`));
      return;
    }
    next();
  };
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    if (!hasPermission(req.auth.role, permission)) {
      next(new ForbiddenError(`Missing required permission: ${permission}`));
      return;
    }
    next();
  };
}

/**
 * Technical enforcement of Separation of Duties:
 * FACILITY_ADMIN, AUDITOR, and SUPER_ADMIN can NEVER reach clinical-content endpoints.
 */
export function blockNonClinicalAdminRoles(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(new UnauthorizedError());
    return;
  }
  if (NON_CLINICAL_ADMIN_ROLES.includes(req.auth.role)) {
    next(
      new ForbiddenError(
        `Separation of duties violation: ${req.auth.role} cannot access clinical content`,
        'SEPARATION_OF_DUTIES',
      ),
    );
    return;
  }
  next();
}

/**
 * Scopes staff access to their assigned facility (SUPER_ADMIN bypasses facility scope for non-clinical admin routes).
 */
export function requireFacilityScope(
  getTargetFacilityId: (
    req: Request,
  ) => string | undefined | null | Promise<string | undefined | null>,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError();
      }
      if (req.auth.role === Role.SUPER_ADMIN || req.auth.role === Role.AUDITOR) {
        next();
        return;
      }
      if (req.auth.role === Role.PATIENT) {
        next();
        return;
      }
      const targetFacilityId = await getTargetFacilityId(req);
      if (targetFacilityId && req.auth.facilityId !== targetFacilityId) {
        throw new ForbiddenError(
          'Access restricted to your assigned facility',
          'FACILITY_SCOPE_DENIED',
        );
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Enforces consent-first access for clinical scopes.
 * - Patients may access their own records directly.
 * - Administrative roles (FACILITY_ADMIN, AUDITOR, SUPER_ADMIN) are unconditionally blocked.
 * - Clinical roles require either valid consent (practitioner OR facility identity) covering `scope`
 *   OR an active 24h break-glass emergency override.
 */
export function requireConsent(scope: number, resolvePatientId: (req: Request) => Promise<string>) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError();
      }
      if (NON_CLINICAL_ADMIN_ROLES.includes(req.auth.role)) {
        throw new ForbiddenError(
          `Separation of duties: ${req.auth.role} cannot access clinical content`,
          'SEPARATION_OF_DUTIES',
        );
      }

      const patientId = await resolvePatientId(req);
      const patient = await prisma.patient.findUnique({ where: { id: patientId } });
      if (!patient) {
        throw new NotFoundError('Patient not found');
      }

      if (req.auth.role === Role.PATIENT) {
        if (patient.userId !== req.auth.userId) {
          throw new ForbiddenError('Patients may only access their own records');
        }
        next();
        return;
      }

      if (!hasPermission(req.auth.role, 'clinical:read')) {
        throw new ForbiddenError('Role is not authorised for clinical content');
      }

      const practitioner = await prisma.practitioner.findUnique({
        where: { userId: req.auth.userId },
        include: { facility: true },
      });
      if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
        throw new ForbiddenError(
          'Active verified practitioner profile required',
          'PROVIDER_INACTIVE',
        );
      }

      // Check active break-glass override first
      const now = new Date();
      const breakGlass = await prisma.breakGlassEvent.findFirst({
        where: {
          patientId: patient.id,
          actorId: req.auth.userId,
          expiresAt: { gt: now },
        },
      });
      if (breakGlass) {
        next();
        return;
      }

      // Check on-chain consent first; fall back to un-revoked pending/seeded ConsentCache (txHash: null)
      // or full ConsentCache when chain RPC is unreachable. On-chain revocations of anchored consents remain strictly authoritative.
      const granteeIds = [practitioner.identityId, practitioner.facility.identityId];
      const contracts = chainService.getContracts(chainService.getProvider());
      let chainResponded = false;
      if (contracts) {
        try {
          const allowedOnChain = (await contracts.consentManager.getFunction('hasConsent')(
            patient.identityId,
            practitioner.identityId,
            practitioner.facility.identityId,
            scope,
          )) as boolean;
          chainResponded = true;
          if (allowedOnChain) {
            next();
            return;
          }
        } catch {
          // Graceful degradation: fall back to ConsentCache when chain RPC is unreachable
        }
      }

      const cached = await prisma.consentCache.findMany({
        where: {
          patientId: patient.id,
          granteeIdentityId: { in: granteeIds },
          revokedAt: null,
          expiresAt: { gt: now },
          ...(chainResponded ? { txHash: null } : {}),
        },
      });
      const hasCachedConsent = cached.some((c) => hasScope(c.scopeMask, scope));
      if (!hasCachedConsent) {
        throw new ForbiddenError(
          `Patient consent required for scope ${String(scope)}`,
          'CONSENT_REQUIRED',
        );
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export { ConsentScope };

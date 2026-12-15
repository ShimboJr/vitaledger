import crypto from 'node:crypto';
import { ethers } from 'ethers';
import { FacilityStatus, ProviderStatus, type Regulator, UserStatus } from '@prisma/client';
import { Role } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../errors/AppError.js';
import { chainService, type ManagedContractName } from './chain.service.js';
import { deriveFacilityId, derivePractitionerId } from './crypto.service.js';
import { dispatchNotification } from './notification.service.js';
import { runIntegrityScan } from './record.service.js';
import { provisionManagedWallet } from './wallet.service.js';

const REGULATOR_PATTERNS: Record<Regulator, RegExp> = {
  MDCN: /^MDCN[-/]?[A-Z0-9]{4,16}$/i,
  NMCN: /^NMCN[-/]?[A-Z0-9]{4,16}$/i,
  PCN: /^PCN[-/]?[A-Z0-9]{4,16}$/i,
  MLSCN: /^MLSCN[-/]?[A-Z0-9]{4,16}$/i,
};

// ============================================================================
// Facilities & Departments
// ============================================================================

export async function createFacility(params: {
  name: string;
  code: string;
  type: string;
  address: string;
  state: string;
  phone: string;
  email: string;
}) {
  const code = params.code.trim().toUpperCase();
  const exists = await prisma.facility.findUnique({ where: { code } });
  if (exists) throw new ConflictError(`Facility with code ${code} already exists`);

  const id = crypto.randomUUID();
  const identityId = deriveFacilityId(id);

  return prisma.facility.create({
    data: {
      id,
      name: params.name.trim(),
      code,
      type: params.type.trim(),
      address: params.address.trim(),
      state: params.state.trim(),
      phone: params.phone.trim(),
      email: params.email.trim().toLowerCase(),
      identityId,
      status: FacilityStatus.PENDING,
    },
  });
}

export async function listFacilities() {
  return prisma.facility.findMany({
    include: { departments: true },
    orderBy: { createdAt: 'desc' },
  });
}

export async function updateFacility(
  facilityId: string,
  updates: {
    name?: string;
    address?: string;
    phone?: string;
    email?: string;
    status?: FacilityStatus;
  },
) {
  const facility = await prisma.facility.findUnique({ where: { id: facilityId } });
  if (!facility) throw new NotFoundError('Facility not found');

  return prisma.facility.update({
    where: { id: facility.id },
    data: {
      ...(updates.name ? { name: updates.name.trim() } : {}),
      ...(updates.address ? { address: updates.address.trim() } : {}),
      ...(updates.phone ? { phone: updates.phone.trim() } : {}),
      ...(updates.email ? { email: updates.email.trim().toLowerCase() } : {}),
      ...(updates.status ? { status: updates.status } : {}),
    },
  });
}

/**
 * Approves a facility, derives/ensures its identityId, and registers it on-chain in IdentityRegistry
 * (kind = 2 FACILITY) with an initial managed address.
 */
export async function approveFacility(facilityId: string) {
  const facility = await prisma.facility.findUnique({ where: { id: facilityId } });
  if (!facility) throw new NotFoundError('Facility not found');

  const identityId = facility.identityId || deriveFacilityId(facility.id);
  const initialWallet = ethers.Wallet.createRandom().address;

  const updated = await prisma.facility.update({
    where: { id: facility.id },
    data: {
      identityId,
      status: FacilityStatus.ACTIVE,
    },
  });

  await chainService.enqueueJob(
    'IDENTITY_CREATE',
    {
      identityId,
      kind: 2, // IdentityKind.FACILITY
      initialWallet,
    },
    `facility-approve:${facility.id}`,
  );
  await chainService.processPendingJobs(5);

  return updated;
}

export async function createDepartment(params: {
  facilityId: string;
  name: string;
  code: string;
}) {
  const facility = await prisma.facility.findUnique({ where: { id: params.facilityId } });
  if (!facility) throw new NotFoundError('Facility not found');

  return prisma.department.create({
    data: {
      facilityId: facility.id,
      name: params.name.trim(),
      code: params.code.trim().toUpperCase(),
    },
  });
}

export async function listDepartments(facilityId: string) {
  return prisma.department.findMany({
    where: { facilityId },
    orderBy: { name: 'asc' },
  });
}

// ============================================================================
// Staff & Practitioner Verification / Suspension
// ============================================================================

export async function listStaff(facilityId?: string | null) {
  return prisma.user.findMany({
    where: {
      role: { not: Role.PATIENT },
      ...(facilityId ? { facilityId } : {}),
    },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      status: true,
      facilityId: true,
      departmentId: true,
      mfaEnabled: true,
      lastLoginAt: true,
      createdAt: true,
      practitioner: {
        select: {
          id: true,
          identityId: true,
          regulator: true,
          licenceNumber: true,
          specialty: true,
          verifiedStatus: true,
          verifiedAt: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}

export async function disableStaffUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError('User not found');

  const [updated] = await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { status: UserStatus.DEACTIVATED },
      select: { id: true, email: true, role: true, status: true },
    }),
    prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
  return updated;
}

/**
 * Mock Nigerian regulator licence check (MDCN/NMCN/PCN/MLSCN) -> derives identityId,
 * ensures active managed wallet, registers & verifies in ProviderRegistry on-chain.
 */
export async function verifyPractitionerLicence(params: {
  practitionerId: string;
  licenceNumber?: string;
  regulator?: Regulator;
}) {
  const practitioner = await prisma.practitioner.findUnique({
    where: { id: params.practitionerId },
    include: { user: true, facility: true },
  });
  if (!practitioner) throw new NotFoundError('Practitioner not found');

  const regulator = params.regulator ?? practitioner.regulator;
  const licenceNumber = (params.licenceNumber ?? practitioner.licenceNumber).trim().toUpperCase();
  const pattern = REGULATOR_PATTERNS[regulator];
  if (!pattern.test(licenceNumber)) {
    throw new BadRequestError(
      `Mock ${regulator} regulator verification failed: invalid licence format "${licenceNumber}"`,
      'REGULATOR_VERIFICATION_FAILED',
    );
  }

  const identityId = practitioner.identityId || derivePractitionerId(practitioner.id);

  // Ensure active managed wallet exists
  const existingWallet = await prisma.wallet.findFirst({
    where: { userId: practitioner.userId, identityId, status: 'ACTIVE' },
    select: { id: true, address: true },
  });
  const wallet: { id: string; address: string } = existingWallet
    ? existingWallet
    : await provisionManagedWallet({
        userId: practitioner.userId,
        identityId,
        isPrimary: true,
        label: 'Primary Managed Wallet',
      });

  const updated = await prisma.practitioner.update({
    where: { id: practitioner.id },
    data: {
      regulator,
      licenceNumber,
      identityId,
      verifiedStatus: ProviderStatus.ACTIVE,
      verifiedAt: new Date(),
    },
  });

  // Register identity + provider + verify on-chain
  const licenceHash = ethers.keccak256(ethers.toUtf8Bytes(`${regulator}:${licenceNumber}`));
  const roleType = ethers.keccak256(ethers.toUtf8Bytes(practitioner.user.role));

  await chainService.enqueueJob(
    'IDENTITY_CREATE',
    {
      walletId: wallet.id,
      identityId,
      kind: 1, // IdentityKind.PROVIDER
      initialWallet: wallet.address,
    },
    `provider-id:${practitioner.id}`,
  );
  await chainService.enqueueJob(
    'PROVIDER_REGISTER',
    {
      identityId,
      licenceHash,
      roleType,
      facilityIdentityId: practitioner.facility.identityId,
    },
    `provider-reg:${practitioner.id}`,
  );
  await chainService.enqueueJob(
    'PROVIDER_VERIFY',
    { identityId },
    `provider-verify:${practitioner.id}`,
  );
  await chainService.processPendingJobs(10);

  return {
    practitioner: updated,
    regulatorCheck: { regulator, licenceNumber, verified: true, source: 'MOCK_REGULATOR_REGISTRY' },
    walletAddress: wallet.address,
  };
}

export async function setPractitionerSuspension(params: {
  practitionerId: string;
  suspend: boolean;
}) {
  const practitioner = await prisma.practitioner.findUnique({
    where: { id: params.practitionerId },
  });
  if (!practitioner) throw new NotFoundError('Practitioner not found');

  const updated = await prisma.practitioner.update({
    where: { id: practitioner.id },
    data: {
      verifiedStatus: params.suspend ? ProviderStatus.SUSPENDED : ProviderStatus.ACTIVE,
    },
  });

  await chainService.enqueueJob(
    params.suspend ? 'PROVIDER_SUSPEND' : 'PROVIDER_REACTIVATE',
    {
      identityId: practitioner.identityId,
      ...(params.suspend
        ? { reasonHash: ethers.keccak256(ethers.toUtf8Bytes('FACILITY_ADMIN_SUSPENDED')) }
        : {}),
    },
    `provider-${params.suspend ? 'suspend' : 'reactivate'}:${practitioner.id}:${String(Date.now())}`,
  );
  await chainService.processPendingJobs(5);

  return updated;
}

// ============================================================================
// Wallet Recovery Queue (zero clinical content) & Contract Pause/Unpause
// ============================================================================

export async function listWalletRecoveryQueue(status?: string) {
  return prisma.walletRecoveryRequest.findMany({
    where: status ? { status: status as never } : undefined,
    include: {
      requester: {
        select: { id: true, email: true, firstName: true, lastName: true, role: true },
      },
      approvedBy: {
        select: { id: true, email: true, role: true },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
}

export async function setContractPauseState(contractName: ManagedContractName, paused: boolean) {
  return chainService.setContractPaused(contractName, paused);
}

export async function listContractStates() {
  return chainService.getContractPauseStates();
}

// ============================================================================
// Integrity Scan & Auditor Anomaly Detection Engine
// ============================================================================

export async function executeIntegrityScanAndAlert(limit = 100) {
  const summary = await runIntegrityScan(limit, 'ADMIN_ON_DEMAND_SCAN');
  if (summary.tampered > 0) {
    const auditors = await prisma.user.findMany({
      where: { role: Role.AUDITOR, status: UserStatus.ACTIVE },
      select: { id: true },
    });
    const firstRecordId = summary.tamperedRecordIds[0] ?? 'multiple';
    const label =
      summary.tampered === 1
        ? firstRecordId
        : `${firstRecordId} (+${String(summary.tampered - 1)} more)`;

    // Create IN_APP notifications immediately; dispatch EMAIL asynchronously so slow SMTP/Brevo never stalls the scan HTTP response
    await Promise.allSettled(
      auditors.map((a) =>
        dispatchNotification({
          userId: a.id,
          template: 'TAMPER_ALERT',
          vars: { recordId: label },
          channels: ['IN_APP'],
          data: { recordId: firstRecordId, tamperedCount: summary.tampered },
        }),
      ),
    );
    void Promise.allSettled(
      auditors.map((a) =>
        dispatchNotification({
          userId: a.id,
          template: 'TAMPER_ALERT',
          vars: { recordId: label },
          channels: ['EMAIL'],
          data: { recordId: firstRecordId, tamperedCount: summary.tampered },
        }),
      ),
    );
  }
  return summary;
}

export interface AuditRuleFinding {
  rule:
    | 'EXCESSIVE_PATIENT_READS'
    | 'OFF_HOURS_ACCESS'
    | 'REPEATED_DENIALS'
    | 'SUSPICIOUS_WALLET_ACTIVITY';
  severity: 'MEDIUM' | 'HIGH' | 'CRITICAL';
  actorId: string | null;
  count: number;
  details: Record<string, unknown>;
}

/**
 * Auditor anomaly detection rules:
 * 1. > N distinct patient reads in 1 hour
 * 2. Off-hours clinical access (22:00 - 05:59 UTC)
 * 3. Repeated access denials (>= M in 1 hour)
 * 4. Unacknowledged suspicious wallet activity (WalletAnomaly)
 */
export async function scanAuditAnomalies(options?: {
  readsPerHourThreshold?: number;
  denialsPerHourThreshold?: number;
  lookbackHours?: number;
}) {
  const readsThreshold = options?.readsPerHourThreshold ?? 20;
  const denialsThreshold = options?.denialsPerHourThreshold ?? 5;
  const lookbackHours = options?.lookbackHours ?? 24;
  const since = new Date(Date.now() - lookbackHours * 60 * 60 * 1000);
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const logs = await prisma.accessLog.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: 2000,
  });

  const findings: AuditRuleFinding[] = [];

  // 1. Excessive distinct patient reads in last 1 hour
  const readsByActor = new Map<string, Set<string>>();
  // 2. Off-hours clinical reads (22:00 - 05:59 UTC)
  const offHoursByActor = new Map<string, number>();
  // 3. Repeated denials in last 1 hour
  const denialsByActor = new Map<string, number>();

  for (const log of logs) {
    if (!log.actorId) continue;
    const isRecentHour = log.createdAt >= oneHourAgo;
    const isReadAction =
      log.action.includes('READ') || log.action.includes('FHIR_') || log.action.includes('PREVIEW');

    if (isRecentHour && isReadAction && log.patientId) {
      const set = readsByActor.get(log.actorId) ?? new Set<string>();
      set.add(log.patientId);
      readsByActor.set(log.actorId, set);
    }

    const hourUtc = log.createdAt.getUTCHours();
    if (isReadAction && (hourUtc >= 22 || hourUtc < 6)) {
      offHoursByActor.set(log.actorId, (offHoursByActor.get(log.actorId) ?? 0) + 1);
    }

    if (isRecentHour && log.outcome === 'DENIED') {
      denialsByActor.set(log.actorId, (denialsByActor.get(log.actorId) ?? 0) + 1);
    }
  }

  for (const [actorId, patientSet] of readsByActor.entries()) {
    if (patientSet.size > readsThreshold) {
      findings.push({
        rule: 'EXCESSIVE_PATIENT_READS',
        severity: 'HIGH',
        actorId,
        count: patientSet.size,
        details: { distinctPatientsInLastHour: patientSet.size, threshold: readsThreshold },
      });
    }
  }

  for (const [actorId, count] of offHoursByActor.entries()) {
    if (count > 0) {
      findings.push({
        rule: 'OFF_HOURS_ACCESS',
        severity: 'MEDIUM',
        actorId,
        count,
        details: { offHoursReadsUtc22To06: count, lookbackHours },
      });
    }
  }

  for (const [actorId, count] of denialsByActor.entries()) {
    if (count >= denialsThreshold) {
      findings.push({
        rule: 'REPEATED_DENIALS',
        severity: 'HIGH',
        actorId,
        count,
        details: { deniedRequestsInLastHour: count, threshold: denialsThreshold },
      });
    }
  }

  // 4. Suspicious wallet activity
  const openWalletAnomalies = await prisma.walletAnomaly.findMany({
    where: { acknowledgedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  for (const wa of openWalletAnomalies) {
    findings.push({
      rule: 'SUSPICIOUS_WALLET_ACTIVITY',
      severity: 'CRITICAL',
      actorId: wa.userId,
      count: 1,
      details: {
        walletAnomalyId: wa.id,
        anomalyType: wa.type,
        identityId: wa.identityId,
        walletId: wa.walletId,
      },
    });
  }

  return {
    evaluatedLogs: logs.length,
    thresholds: { readsPerHour: readsThreshold, denialsPerHour: denialsThreshold, lookbackHours },
    findingCount: findings.length,
    findings,
  };
}

import crypto from 'node:crypto';
import type { Prisma, Sex } from '@prisma/client';
import { MergeRequestStatus } from '@prisma/client';
import { ConsentScope, NON_CLINICAL_ADMIN_ROLES, Role, hasScope } from '@vitaledger/shared';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../errors/AppError.js';
import { recordAccessLog } from '../middleware/audit.js';
import { callContractTx } from '../utils/http.js';
import { chainService } from './chain.service.js';
import {
  createPatientDek,
  decryptPiiBundle,
  decryptRecord,
  decryptSecretString,
  derivePatientId,
  encryptPiiBundle,
  encryptSecret,
  sha256Hex,
  type WrappedKeyPayload,
} from './crypto.service.js';
import { dispatchNotification } from './notification.service.js';
import { provisionManagedWallet } from './wallet.service.js';

export interface EmergencyProfileConfig {
  enabled: boolean;
  includeBloodGroup: boolean;
  includeGenotype: boolean;
  includeAllergies: boolean;
  includeChronicConditions: boolean;
  emergencyContact?: {
    name: string;
    relationship: string;
    phone: string;
  } | null;
}

interface StoredEmergencyProfile extends EmergencyProfileConfig {
  _qrTokenEnc?: WrappedKeyPayload | null;
}

function sanitizeEmergencyProfile(raw: unknown): EmergencyProfileConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Partial<StoredEmergencyProfile>;
  return {
    enabled: src.enabled ?? false,
    includeBloodGroup: src.includeBloodGroup ?? true,
    includeGenotype: src.includeGenotype ?? true,
    includeAllergies: src.includeAllergies ?? true,
    includeChronicConditions: src.includeChronicConditions ?? false,
    emergencyContact: src.emergencyContact ?? null,
  };
}

function extractEncryptedEmergencyToken(raw: unknown): WrappedKeyPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const enc = (raw as StoredEmergencyProfile)._qrTokenEnc;
  if (
    enc &&
    typeof enc === 'object' &&
    typeof enc.wrappedKey === 'string' &&
    typeof enc.iv === 'string' &&
    typeof enc.authTag === 'string' &&
    typeof enc.kekVersion === 'number'
  ) {
    return enc;
  }
  return null;
}

function decryptStoredEmergencyToken(raw: unknown): string | null {
  const enc = extractEncryptedEmergencyToken(raw);
  if (!enc) return null;
  try {
    return decryptSecretString(enc);
  } catch {
    return null;
  }
}

/** Normalises phone digits and computes a salted lookup hash. */
export function computePhoneHash(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^0-9+]/g, '').trim();
  if (digits.length < 5) return null;
  return sha256Hex(`${digits}:${env.IDENTITY_PEPPER}`);
}

/** Computes normalised Levenshtein similarity in [0, 1]. */
function stringSimilarity(a: string, b: string): number {
  const s1 = a.trim().toLowerCase();
  const s2 = b.trim().toLowerCase();
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;

  const m = s1.length;
  const n = s2.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let curr = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      const del = (prev[j] ?? 0) + 1;
      const ins = (curr[j - 1] ?? 0) + 1;
      const sub = (prev[j - 1] ?? 0) + cost;
      curr[j] = Math.min(del, ins, sub);
    }
    [prev, curr] = [curr, prev];
  }
  const dist = prev[n] ?? Math.max(m, n);
  return Math.max(0, 1 - dist / Math.max(m, n));
}

/** Computes a Luhn mod-10 check digit over an 8-digit body. */
function computeLuhnDigit(digits: string): string {
  let sum = 0;
  let shouldDouble = true;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return String((10 - (sum % 10)) % 10);
}

/** Generates a synthetic Health ID formatted as `VL-XXXXXXXX-C` with Luhn check digit. */
export function generateHealthId(): string {
  const num = crypto.randomInt(10_000_000, 99_999_999);
  const body = String(num);
  const check = computeLuhnDigit(body);
  return `VL-${body}-${check}`;
}

export function validateHealthId(healthId: string): boolean {
  const match = /^VL-(\d{8})-(\d)$/.exec(healthId.trim().toUpperCase());
  if (!match || !match[1] || !match[2]) return false;
  return computeLuhnDigit(match[1]) === match[2];
}

export async function registerPatientProfile(params: {
  userId?: string | null;
  facilityId?: string | null;
  firstName: string;
  lastName: string;
  dob: Date;
  sex: Sex;
  phone?: string;
  email?: string;
  address?: string;
  bloodGroup?: string;
  genotype?: string;
  nextOfKin?: { name: string; relationship: string; phone: string };
  insurance?: { provider: string; policyNumber: string; plan?: string };
}) {
  let healthId = generateHealthId();
  for (let attempt = 0; attempt < 5; attempt++) {
    const exists = await prisma.patient.findUnique({ where: { healthId } });
    if (!exists) break;
    healthId = generateHealthId();
  }

  const identityId = derivePatientId(healthId);
  const dekEntry = await createPatientDek();
  const pii = encryptPiiBundle(dekEntry, {
    firstName: params.firstName,
    lastName: params.lastName,
    phone: params.phone,
    email: params.email,
    address: params.address,
    nextOfKin: params.nextOfKin,
  });

  const patient = await prisma.patient.create({
    data: {
      userId: params.userId ?? null,
      healthId,
      identityId,
      facilityId: params.facilityId ?? null,
      ...pii,
      phoneHash: computePhoneHash(params.phone),
      dob: params.dob,
      sex: params.sex,
      bloodGroup: params.bloodGroup ?? null,
      genotype: params.genotype ?? null,
      insurance: params.insurance ? (params.insurance as Prisma.InputJsonValue) : undefined,
      demographicsVersion: 1,
    },
  });

  await prisma.keyVaultEntry.update({
    where: { id: dekEntry.id },
    data: { patientId: patient.id },
  });

  let walletAddress: string | null = null;
  if (params.userId) {
    const wallet = await provisionManagedWallet({
      userId: params.userId,
      identityId,
      isPrimary: true,
      label: 'Primary Managed Wallet',
    });
    walletAddress = wallet.address;

    await chainService.enqueueJob(
      'PATIENT_REGISTER',
      {
        walletId: wallet.id,
        identityId,
        initialWallet: wallet.address,
      },
      `patient-register:${patient.id}`,
    );
    await chainService.processPendingJobs(5);
  }

  return { patient, walletAddress };
}

export async function getPatientProfile(
  patientId: string,
  options?: { includeEmergencyQrToken?: boolean },
) {
  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    include: {
      delegates: {
        where: { revokedAt: null },
      },
    },
  });
  if (!patient) {
    throw new NotFoundError('Patient not found');
  }

  const decryptedPii = await decryptPiiBundle(patient);
  const emergencyProfile = sanitizeEmergencyProfile(patient.emergencyProfile);
  const emergencyQrToken =
    options?.includeEmergencyQrToken && emergencyProfile?.enabled && patient.emergencyTokenHash
      ? decryptStoredEmergencyToken(patient.emergencyProfile)
      : undefined;

  return {
    id: patient.id,
    userId: patient.userId,
    healthId: patient.healthId,
    identityId: patient.identityId,
    facilityId: patient.facilityId,
    dob: patient.dob,
    sex: patient.sex,
    bloodGroup: patient.bloodGroup,
    genotype: patient.genotype,
    insurance: patient.insurance,
    demographicsVersion: patient.demographicsVersion,
    emergencyProfile,
    ...(options?.includeEmergencyQrToken ? { emergencyQrToken: emergencyQrToken ?? null } : {}),
    status: patient.status,
    pii: decryptedPii,
    shredded: decryptedPii === null,
    delegates: patient.delegates,
    createdAt: patient.createdAt,
  };
}

/**
 * Consent-aware patient search by Health ID, phone number, or decrypted name.
 * Clinicians receive full demographics ONLY for patients with active DEMOGRAPHICS consent
 * (or active break-glass); other matching patients return pseudonymous metadata + consentRequired=true.
 */
export async function searchPatients(params: {
  query: string;
  actorUserId: string;
  actorRole: Role;
  facilityId?: string | null;
  limit?: number;
}) {
  if (NON_CLINICAL_ADMIN_ROLES.includes(params.actorRole)) {
    throw new ForbiddenError('Administrative roles cannot search patient demographics');
  }

  const q = params.query.trim();
  const qLower = q.toLowerCase();
  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
  const qPhoneHash = computePhoneHash(q);

  let granteeIdentityIds: string[] = [];
  if (params.actorRole !== Role.FRONT_DESK) {
    const practitioner = await prisma.practitioner.findUnique({
      where: { userId: params.actorUserId },
      include: { facility: true },
    });
    if (practitioner && practitioner.verifiedStatus === 'ACTIVE') {
      granteeIdentityIds = [practitioner.identityId, practitioner.facility.identityId];
    }
  }

  const now = new Date();
  const [consentedRows, breakGlassRows] =
    granteeIdentityIds.length > 0
      ? await Promise.all([
          prisma.consentCache.findMany({
            where: {
              granteeIdentityId: { in: granteeIdentityIds },
              revokedAt: null,
              expiresAt: { gt: now },
            },
            select: { patientId: true, scopeMask: true },
          }),
          prisma.breakGlassEvent.findMany({
            where: { actorId: params.actorUserId, expiresAt: { gt: now } },
            select: { patientId: true },
          }),
        ])
      : [[], []];

  const consentedPatientIds = new Set<string>();
  for (const c of consentedRows) {
    if (hasScope(c.scopeMask, ConsentScope.DEMOGRAPHICS)) {
      consentedPatientIds.add(c.patientId);
    }
  }
  for (const bg of breakGlassRows) {
    consentedPatientIds.add(bg.patientId);
  }

  // Fast-path exact Health ID or phone hash lookup, else scan active patients
  const candidates = await prisma.patient.findMany({
    where: {
      status: { not: 'SHREDDED' },
      ...(q.toUpperCase().startsWith('VL-')
        ? { healthId: { contains: q.toUpperCase(), mode: 'insensitive' } }
        : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 150,
  });

  const results: Array<Record<string, unknown>> = [];

  for (const p of candidates) {
    if (results.length >= limit) break;
    const pii = await decryptPiiBundle(p);
    const fullName = pii ? `${pii.firstName} ${pii.lastName}`.toLowerCase() : '';
    const phoneDigits = pii?.phone?.replace(/[^0-9+]/g, '') ?? '';
    const matchesHealthId = p.healthId.toLowerCase().includes(qLower);
    const matchesPhone =
      (qPhoneHash !== null && p.phoneHash === qPhoneHash) ||
      (qLower.length >= 4 && phoneDigits.includes(q.replace(/[^0-9+]/g, '')));
    const matchesName = qLower.length >= 2 && fullName.includes(qLower);

    if (!matchesHealthId && !matchesPhone && !matchesName) {
      continue;
    }

    const canSeeDemographics =
      params.actorRole === Role.FRONT_DESK || consentedPatientIds.has(p.id);

    if (canSeeDemographics && pii) {
      results.push({
        id: p.id,
        healthId: p.healthId,
        identityId: p.identityId,
        firstName: pii.firstName,
        lastName: pii.lastName,
        phone: pii.phone ?? null,
        dob: p.dob,
        sex: p.sex,
        bloodGroup: p.bloodGroup,
        genotype: p.genotype,
        consentGranted: true,
      });
    } else {
      results.push({
        id: p.id,
        healthId: p.healthId,
        identityId: p.identityId,
        consentGranted: false,
        consentRequired: true,
      });
    }
  }

  return results;
}

/**
 * Duplicate patient detection using fuzzy name similarity + exact DOB + phone hash match.
 */
export async function detectDuplicatePatients(params: {
  firstName: string;
  lastName: string;
  dob: Date;
  phone?: string;
  excludePatientId?: string;
}) {
  const targetName = `${params.firstName} ${params.lastName}`;
  const targetPhoneHash = computePhoneHash(params.phone);
  const dobStart = new Date(
    Date.UTC(params.dob.getUTCFullYear(), params.dob.getUTCMonth(), params.dob.getUTCDate()),
  );
  const dobEnd = new Date(dobStart.getTime() + 24 * 60 * 60 * 1000);

  const candidates = await prisma.patient.findMany({
    where: {
      status: { not: 'SHREDDED' },
      ...(params.excludePatientId ? { id: { not: params.excludePatientId } } : {}),
      OR: [
        { dob: { gte: dobStart, lt: dobEnd } },
        ...(targetPhoneHash ? [{ phoneHash: targetPhoneHash }] : []),
      ],
    },
    take: 100,
  });

  const matches: Array<{
    patientId: string;
    healthId: string;
    score: number;
    reasons: string[];
  }> = [];

  for (const c of candidates) {
    const pii = await decryptPiiBundle(c);
    if (!pii) continue;
    const candidateName = `${pii.firstName} ${pii.lastName}`;
    const nameSim = stringSimilarity(targetName, candidateName);
    const sameDob = c.dob.toISOString().slice(0, 10) === params.dob.toISOString().slice(0, 10);
    const samePhone = targetPhoneHash !== null && c.phoneHash === targetPhoneHash;

    let score = 0;
    const reasons: string[] = [];
    if (sameDob) {
      score += 0.35;
      reasons.push('EXACT_DOB_MATCH');
    }
    if (samePhone) {
      score += 0.35;
      reasons.push('EXACT_PHONE_MATCH');
    }
    if (nameSim >= 0.75) {
      score += nameSim * 0.3;
      reasons.push(`FUZZY_NAME_MATCH_${String(Math.round(nameSim * 100))}%`);
    }

    if (score >= 0.6) {
      matches.push({
        patientId: c.id,
        healthId: c.healthId,
        score: Math.round(score * 100) / 100,
        reasons,
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score);
}

export async function createMergeRequest(params: {
  primaryPatientId: string;
  duplicatePatientId: string;
  requestedById: string;
  reason: string;
  similarityScore?: number;
}) {
  if (params.primaryPatientId === params.duplicatePatientId) {
    throw new BadRequestError('Primary and duplicate patient IDs must differ');
  }
  const [primary, duplicate] = await Promise.all([
    prisma.patient.findUnique({ where: { id: params.primaryPatientId } }),
    prisma.patient.findUnique({ where: { id: params.duplicatePatientId } }),
  ]);
  if (!primary || !duplicate) {
    throw new NotFoundError('Primary or duplicate patient not found');
  }

  return prisma.patientMergeRequest.create({
    data: {
      sourcePatientId: duplicate.id,
      targetPatientId: primary.id,
      requestedById: params.requestedById,
      similarityScore: params.similarityScore ?? 0.85,
      reason: params.reason.trim(),
      status: MergeRequestStatus.PENDING,
    },
  });
}

export async function listMergeRequests(status?: MergeRequestStatus) {
  return prisma.patientMergeRequest.findMany({
    where: status ? { status } : undefined,
    include: {
      sourcePatient: { select: { id: true, healthId: true, status: true } },
      targetPatient: { select: { id: true, healthId: true, status: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function reviewMergeRequest(params: {
  mergeRequestId: string;
  reviewerUserId: string;
  decision: 'APPROVE' | 'REJECT';
}) {
  const reqRow = await prisma.patientMergeRequest.findUnique({
    where: { id: params.mergeRequestId },
  });
  if (!reqRow) throw new NotFoundError('Merge request not found');
  if (reqRow.status !== MergeRequestStatus.PENDING) {
    throw new BadRequestError('Merge request has already been reviewed');
  }

  if (params.decision === 'REJECT') {
    return prisma.patientMergeRequest.update({
      where: { id: reqRow.id },
      data: {
        status: MergeRequestStatus.REJECTED,
        reviewedById: params.reviewerUserId,
        reviewedAt: new Date(),
      },
    });
  }

  return prisma.$transaction(async (tx) => {
    await tx.clinicalRecord.updateMany({
      where: { patientId: reqRow.sourcePatientId },
      data: { patientId: reqRow.targetPatientId },
    });
    await tx.appointment.updateMany({
      where: { patientId: reqRow.sourcePatientId },
      data: { patientId: reqRow.targetPatientId },
    });
    await tx.labOrder.updateMany({
      where: { patientId: reqRow.sourcePatientId },
      data: { patientId: reqRow.targetPatientId },
    });
    await tx.document.updateMany({
      where: { patientId: reqRow.sourcePatientId },
      data: { patientId: reqRow.targetPatientId },
    });
    await tx.patient.update({
      where: { id: reqRow.sourcePatientId },
      data: { status: 'RESTRICTED' },
    });
    return tx.patientMergeRequest.update({
      where: { id: reqRow.id },
      data: {
        status: MergeRequestStatus.MERGED,
        reviewedById: params.reviewerUserId,
        reviewedAt: new Date(),
      },
    });
  });
}

/**
 * Versioned patient demographics update (updates encrypted PII, bloodGroup, genotype, insurance, nextOfKin).
 */
export async function updatePatientDemographics(params: {
  patientId: string;
  actorUserId: string;
  actorRole: Role;
  updates: {
    firstName?: string;
    lastName?: string;
    phone?: string;
    email?: string;
    address?: string;
    bloodGroup?: string;
    genotype?: string;
    nextOfKin?: { name: string; relationship: string; phone: string };
    insurance?: { provider: string; policyNumber: string; plan?: string };
  };
}) {
  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');
  if (params.actorRole === Role.PATIENT && patient.userId !== params.actorUserId) {
    throw new ForbiddenError('Patients may only update their own demographics');
  }
  if (patient.status === 'SHREDDED') {
    throw new ForbiddenError('Cannot update shredded patient demographics');
  }

  const existingPii = await decryptPiiBundle(patient);
  if (!existingPii) {
    throw new ForbiddenError('Patient encryption key is unavailable');
  }

  const dekEntry = await prisma.keyVaultEntry.findUnique({ where: { id: patient.piiDekId } });
  if (!dekEntry) throw new NotFoundError('Patient DEK entry not found');

  const mergedPii = {
    firstName: params.updates.firstName ?? existingPii.firstName,
    lastName: params.updates.lastName ?? existingPii.lastName,
    phone: params.updates.phone ?? existingPii.phone,
    email: params.updates.email ?? existingPii.email,
    address: params.updates.address ?? existingPii.address,
    nextOfKin: params.updates.nextOfKin ?? existingPii.nextOfKin,
  };

  const reEncrypted = encryptPiiBundle(dekEntry, mergedPii);
  const updated = await prisma.patient.update({
    where: { id: patient.id },
    data: {
      ...reEncrypted,
      phoneHash: computePhoneHash(mergedPii.phone),
      bloodGroup: params.updates.bloodGroup ?? patient.bloodGroup,
      genotype: params.updates.genotype ?? patient.genotype,
      insurance:
        params.updates.insurance !== undefined
          ? (params.updates.insurance as Prisma.InputJsonValue)
          : undefined,
      demographicsVersion: { increment: 1 },
    },
  });

  return {
    id: updated.id,
    healthId: updated.healthId,
    demographicsVersion: updated.demographicsVersion,
    bloodGroup: updated.bloodGroup,
    genotype: updated.genotype,
    insurance: updated.insurance,
    pii: mergedPii,
  };
}

/**
 * Configures the patient-chosen emergency subset and issues a signed QR token (stored hashed).
 */
export async function updateEmergencyProfile(params: {
  patientId: string;
  actorUserId: string;
  config: EmergencyProfileConfig;
  rotateToken?: boolean;
}) {
  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');
  if (patient.userId !== params.actorUserId) {
    throw new ForbiddenError('Only the patient may configure their emergency profile');
  }

  let rawToken: string | undefined;
  let tokenHash = patient.emergencyTokenHash;
  let qrTokenEnc = extractEncryptedEmergencyToken(patient.emergencyProfile);

  if (params.config.enabled && (params.rotateToken || !tokenHash)) {
    rawToken = `emg_${crypto.randomBytes(24).toString('base64url')}`;
    tokenHash = sha256Hex(rawToken);
    qrTokenEnc = encryptSecret(rawToken);
  } else if (!params.config.enabled) {
    tokenHash = null;
    qrTokenEnc = null;
  }

  const storedProfile: StoredEmergencyProfile = {
    ...params.config,
    ...(qrTokenEnc ? { _qrTokenEnc: qrTokenEnc } : {}),
  };

  const updated = await prisma.patient.update({
    where: { id: patient.id },
    data: {
      emergencyProfile: storedProfile as unknown as Prisma.InputJsonValue,
      emergencyTokenHash: tokenHash,
    },
  });

  const activeToken =
    rawToken ?? (params.config.enabled && tokenHash ? decryptStoredEmergencyToken(updated.emergencyProfile) : null);

  return {
    emergencyProfile: sanitizeEmergencyProfile(updated.emergencyProfile),
    tokenIssued: Boolean(rawToken),
    ...(activeToken
      ? {
          qrToken: activeToken,
          qrUrlPath: `/public/emergency/${activeToken}`,
        }
      : {}),
  };
}

/**
 * Public emergency QR viewer: exposes ONLY patient-chosen subset, logs view to AccessLog,
 * and sends a real-time + in-app notification to the patient.
 */
export async function getEmergencyProfileByToken(params: {
  token: string;
  ip?: string | null;
  ua?: string | null;
}) {
  const tokenHash = sha256Hex(params.token);
  const patient = await prisma.patient.findUnique({ where: { emergencyTokenHash: tokenHash } });
  if (!patient || patient.status === 'SHREDDED') {
    throw new NotFoundError('Emergency profile not found or disabled');
  }

  const config = (patient.emergencyProfile as EmergencyProfileConfig | null) ?? null;
  if (!config || !config.enabled) {
    throw new NotFoundError('Emergency profile is disabled');
  }

  const subset: Record<string, unknown> = {
    healthId: patient.healthId,
    bloodGroup: config.includeBloodGroup ? patient.bloodGroup : undefined,
    genotype: config.includeGenotype ? patient.genotype : undefined,
    emergencyContact: config.emergencyContact ?? undefined,
  };

  if (config.includeAllergies) {
    const allergyRows = await prisma.clinicalRecord.findMany({
      where: { patientId: patient.id, recordType: 'AllergyIntolerance', status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    subset.allergies = await Promise.all(
      allergyRows.map(async (r) => {
        const dec = await decryptRecord(r);
        return dec.payload;
      }),
    );
  }

  if (config.includeChronicConditions) {
    const condRows = await prisma.clinicalRecord.findMany({
      where: { patientId: patient.id, recordType: 'Condition', status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    const decryptedConditions = await Promise.all(
      condRows.map(async (r) => {
        const dec = await decryptRecord(r);
        return dec.payload;
      }),
    );
    // Exclude sensitive conditions from public QR profile
    subset.chronicConditions = decryptedConditions.filter((c) => c.isSensitive !== true);
  }

  await recordAccessLog({
    actorId: null,
    patientId: patient.id,
    action: 'EMERGENCY_PROFILE_VIEWED',
    scope: ConsentScope.DEMOGRAPHICS,
    outcome: 'ALLOWED',
    ip: params.ip ?? null,
    ua: params.ua ?? null,
    details: { via: 'EMERGENCY_QR' },
  });

  if (patient.userId) {
    await dispatchNotification({
      userId: patient.userId,
      template: 'EMERGENCY_PROFILE_VIEWED',
      vars: { timestamp: new Date().toISOString() },
      channels: ['IN_APP', 'EMAIL'],
      data: { ip: params.ip ?? null },
    });
  }

  return subset;
}

export async function appointDelegate(params: {
  patientId: string;
  actorUserId: string;
  delegateHealthIdOrIdentityId: string;
  delegateName?: string;
  relationship: string;
  scopeMask: number;
  expiresAt: Date;
}) {
  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');
  if (patient.userId !== params.actorUserId) {
    throw new ForbiddenError('Only the patient may appoint delegates');
  }
  if (params.expiresAt <= new Date()) {
    throw new BadRequestError('Delegate expiry must be in the future');
  }

  let delegateIdentityId = params.delegateHealthIdOrIdentityId;
  if (!/^0x[0-9a-fA-F]{64}$/.test(delegateIdentityId)) {
    const target = await prisma.patient.findUnique({
      where: { healthId: params.delegateHealthIdOrIdentityId },
    });
    if (!target) {
      throw new NotFoundError('Delegate patient identity not found');
    }
    delegateIdentityId = target.identityId;
  }

  if (delegateIdentityId === patient.identityId) {
    throw new ConflictError('Cannot appoint self as delegate');
  }

  const delegate = await prisma.delegate.create({
    data: {
      patientId: patient.id,
      delegateIdentityId,
      delegateName: params.delegateName ?? null,
      relationship: params.relationship,
      scopeMask: params.scopeMask,
      expiresAt: params.expiresAt,
    },
  });

  const contracts = chainService.getContracts();
  if (contracts) {
    try {
      await chainService.withRelayerLock(async () => {
        const receipt = await callContractTx(contracts.patientRegistry, 'setDelegate', [
          patient.identityId,
          delegateIdentityId,
          Math.floor(params.expiresAt.getTime() / 1000),
        ]);
        await prisma.delegate.update({
          where: { id: delegate.id },
          data: { txHash: receipt.hash },
        });
      });
    } catch {
      // Graceful degradation
    }
  }

  return prisma.delegate.findUniqueOrThrow({ where: { id: delegate.id } });
}

export async function revokeDelegate(params: {
  patientId: string;
  delegateId: string;
  actorUserId: string;
}) {
  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');
  if (patient.userId !== params.actorUserId) {
    throw new ForbiddenError('Only the patient may revoke delegates');
  }
  const delegate = await prisma.delegate.findUnique({ where: { id: params.delegateId } });
  if (!delegate || delegate.patientId !== patient.id) {
    throw new NotFoundError('Delegate not found');
  }

  const updated = await prisma.delegate.update({
    where: { id: delegate.id },
    data: { revokedAt: new Date() },
  });

  const contracts = chainService.getContracts();
  if (contracts) {
    try {
      await chainService.withRelayerLock(async () => {
        await callContractTx(contracts.patientRegistry, 'revokeDelegate', [
          patient.identityId,
          delegate.delegateIdentityId,
        ]);
      });
    } catch {
      // Graceful degradation
    }
  }

  return updated;
}

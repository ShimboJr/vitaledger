import crypto from 'node:crypto';
import { ethers } from 'ethers';
import {
  CLINICAL_RECORD_TYPE_TO_SCOPE,
  ConsentScope,
  EncounterPayloadSchema,
  NON_CLINICAL_ADMIN_ROLES,
  Role,
  hasScope,
  hashRecord,
  validateClinicalPayload,
  type ClinicalRecordType,
} from '@vitaledger/shared';
import {
  AnchorStatus,
  RecordStatus,
  WalletStatus,
  type Prisma,
  type TamperSeverity,
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { chainService } from './chain.service.js';
import { decryptRecord, encryptRecord } from './crypto.service.js';

export type IntegrityStatus = 'VERIFIED' | 'TAMPERED' | 'PENDING' | 'NOT_ANCHORED';

async function resolveActiveSigningWallet(
  userId: string,
  identityId: string,
  signerWalletId?: string,
) {
  if (signerWalletId) {
    const wallet = await prisma.wallet.findFirst({
      where: {
        id: signerWalletId,
        userId,
        identityId,
        status: WalletStatus.ACTIVE,
      },
    });
    if (!wallet) {
      throw new ForbiddenError(
        'Specified signing wallet is not an active linked wallet for this practitioner',
        'INVALID_SIGNING_WALLET',
      );
    }
    return wallet;
  }

  const primary = await prisma.wallet.findFirst({
    where: { userId, identityId, status: WalletStatus.ACTIVE, isPrimary: true },
  });
  if (primary) return primary;

  return prisma.wallet.findFirst({
    where: { userId, identityId, status: WalletStatus.ACTIVE },
    orderBy: { createdAt: 'asc' },
  });
}

function computeAgeBand(dob: Date): string {
  const ageYears = Math.max(
    0,
    Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000)),
  );
  const bandStart = Math.floor(ageYears / 10) * 10;
  return `${String(bandStart)}-${String(bandStart + 9)}`;
}

async function resolveActiveGranteeScopes(
  patientId: string,
  patientIdentityId: string,
  practitionerIdentityId: string,
  facilityIdentityId: string,
  actorUserId: string,
): Promise<{ fullAccess: boolean; allowedMask: number; chainWarning?: string }> {
  const now = new Date();
  const breakGlass = await prisma.breakGlassEvent.findFirst({
    where: { patientId, actorId: actorUserId, expiresAt: { gt: now } },
  });
  if (breakGlass) {
    return { fullAccess: true, allowedMask: 1023 };
  }

  let chainWarning: string | undefined;
  const contracts = chainService.getContracts(chainService.getProvider());
  if (!contracts) {
    chainWarning = 'CHAIN_DEPLOYMENT_NOT_CONFIGURED_USING_CACHE';
  } else {
    try {
      await chainService.getProvider().getBlockNumber();
    } catch {
      chainWarning = 'BLOCKCHAIN_UNAVAILABLE_USING_CACHE';
    }
  }

  const caches = await prisma.consentCache.findMany({
    where: {
      patientId,
      patientIdentityId,
      granteeIdentityId: { in: [practitionerIdentityId, facilityIdentityId] },
      revokedAt: null,
      expiresAt: { gt: now },
    },
  });

  const allowedMask = caches.reduce((acc, c) => acc | c.scopeMask, 0);
  return { fullAccess: false, allowedMask, chainWarning };
}

export async function createClinicalRecord(params: {
  authorUserId: string;
  authorRole: Role;
  facilityId: string;
  patientId: string;
  recordType: string;
  scope?: number;
  encounterId?: string;
  payload: Record<string, unknown>;
  signerWalletId?: string;
  signerAddress?: string;
  encounterStatus?: 'DRAFT' | 'SIGNED';
  skipAnchor?: boolean;
  storageRefHash?: string;
}) {
  if (NON_CLINICAL_ADMIN_ROLES.includes(params.authorRole)) {
    throw new ForbiddenError('Administrative roles cannot create clinical records');
  }

  const practitioner = await prisma.practitioner.findUnique({
    where: { userId: params.authorUserId },
  });
  if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active verified practitioner required to author records');
  }

  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');
  if (patient.status === 'SHREDDED') {
    throw new ForbiddenError('Patient record key has been crypto-shredded');
  }
  if (patient.status === 'RESTRICTED') {
    throw new ForbiddenError('Patient records are currently restricted from modification');
  }

  const validatedPayload = validateClinicalPayload(params.recordType, params.payload);

  // Auto-elevate scope to SENSITIVE when an ICD-10 diagnosis is flagged sensitive
  let derivedScope =
    params.scope ??
    (CLINICAL_RECORD_TYPE_TO_SCOPE as Record<string, number | undefined>)[
      params.recordType as ClinicalRecordType
    ] ??
    ConsentScope.NOTES;

  const diagCode =
    typeof validatedPayload.icd10Code === 'string'
      ? validatedPayload.icd10Code
      : typeof validatedPayload.diagnosisCode === 'string'
        ? validatedPayload.diagnosisCode
        : null;

  if (diagCode) {
    const icd = await prisma.icd10Code.findUnique({ where: { code: diagCode } });
    if (icd?.isSensitive || validatedPayload.isSensitive === true) {
      derivedScope = derivedScope | ConsentScope.SENSITIVE;
    }
  }

  const signingWallet = params.signerAddress
    ? null
    : await resolveActiveSigningWallet(
        params.authorUserId,
        practitioner.identityId,
        params.signerWalletId,
      );
  const resolvedSignerAddress = params.signerAddress ?? signingWallet?.address ?? null;

  const chainRecordId = ethers.keccak256(ethers.toUtf8Bytes(crypto.randomUUID()));
  const prevHash = ethers.ZeroHash;
  const encrypted = await encryptRecord(patient.id, validatedPayload);

  const isSigned = params.encounterStatus === 'SIGNED';
  const record = await prisma.clinicalRecord.create({
    data: {
      chainRecordId,
      patientId: patient.id,
      facilityId: params.facilityId,
      authorId: params.authorUserId,
      encounterId: params.encounterId ?? null,
      recordType: params.recordType,
      scope: derivedScope,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      dekId: encrypted.dekId,
      version: 1,
      prevHash,
      contentHash: encrypted.contentHash,
      anchorStatus: AnchorStatus.PENDING,
      anchoredByIdentityId: practitioner.identityId,
      signerAddress: resolvedSignerAddress,
      encounterStatus: params.encounterStatus ?? null,
      signedAt: isSigned ? new Date() : null,
      status: RecordStatus.ACTIVE,
    },
  });

  if (signingWallet) {
    await prisma.wallet.update({
      where: { id: signingWallet.id },
      data: { lastUsedAt: new Date() },
    });
  }

  // Write-through anonymised AnalyticsEvent (zero PHI)
  if (diagCode) {
    await prisma.analyticsEvent.create({
      data: {
        facilityId: params.facilityId,
        diagnosisCode: diagCode,
        ageBand: computeAgeBand(patient.dob),
        sex: patient.sex,
        eventType: params.recordType,
        occurredAt: new Date(),
      },
    });
  }

  if (!params.skipAnchor) {
    await chainService.enqueueJob(
      'RECORD_ANCHOR',
      {
        clinicalRecordDbId: record.id,
        recordId: chainRecordId,
        patientIdentityId: patient.identityId,
        recordType: ethers.keccak256(ethers.toUtf8Bytes(params.recordType)),
        contentHash: encrypted.contentHash,
        prevHash,
        version: 1,
        storageRefHash: params.storageRefHash ?? ethers.ZeroHash,
        authorIdentityId: practitioner.identityId,
      },
      `record-anchor:${record.id}`,
    );
    await chainService.processPendingJobs(5);
  }

  return prisma.clinicalRecord.findUniqueOrThrow({ where: { id: record.id } });
}

export async function createDraftEncounter(params: {
  authorUserId: string;
  authorRole: Role;
  facilityId: string;
  patientId: string;
  payload: Record<string, unknown>;
}) {
  const parsed = EncounterPayloadSchema.parse(params.payload);
  return createClinicalRecord({
    authorUserId: params.authorUserId,
    authorRole: params.authorRole,
    facilityId: params.facilityId,
    patientId: params.patientId,
    recordType: 'Encounter',
    scope: ConsentScope.NOTES,
    payload: parsed,
    encounterStatus: 'DRAFT',
    skipAnchor: true,
  });
}

export async function updateDraftEncounter(params: {
  encounterId: string;
  authorUserId: string;
  authorRole: Role;
  payload: Record<string, unknown>;
}) {
  if (NON_CLINICAL_ADMIN_ROLES.includes(params.authorRole)) {
    throw new ForbiddenError('Administrative roles cannot edit encounters');
  }
  const existing = await prisma.clinicalRecord.findUnique({ where: { id: params.encounterId } });
  if (!existing || existing.recordType !== 'Encounter') {
    throw new NotFoundError('Encounter not found');
  }
  if (existing.encounterStatus === 'SIGNED') {
    throw new ForbiddenError(
      'Signed encounters are locked; create an amendment with a reason instead',
      'ENCOUNTER_LOCKED',
    );
  }

  const parsed = EncounterPayloadSchema.parse(params.payload);
  const encrypted = await encryptRecord(existing.patientId, parsed);
  return prisma.clinicalRecord.update({
    where: { id: existing.id },
    data: {
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      dekId: encrypted.dekId,
      contentHash: encrypted.contentHash,
    },
  });
}

export async function signEncounter(params: {
  encounterId: string;
  authorUserId: string;
  authorRole: Role;
  signerWalletId?: string;
}) {
  if (NON_CLINICAL_ADMIN_ROLES.includes(params.authorRole)) {
    throw new ForbiddenError('Administrative roles cannot sign encounters');
  }
  const practitioner = await prisma.practitioner.findUnique({
    where: { userId: params.authorUserId },
  });
  if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active verified practitioner required to sign encounters');
  }

  const encounter = await prisma.clinicalRecord.findUnique({
    where: { id: params.encounterId },
    include: { patient: true },
  });
  if (!encounter || encounter.recordType !== 'Encounter') {
    throw new NotFoundError('Encounter not found');
  }
  if (encounter.encounterStatus === 'SIGNED') {
    throw new BadRequestError('Encounter is already signed and locked');
  }

  const signingWallet = await resolveActiveSigningWallet(
    params.authorUserId,
    practitioner.identityId,
    params.signerWalletId,
  );
  if (!signingWallet) {
    throw new ForbiddenError('No active linked wallet available to sign this encounter');
  }

  const signed = await prisma.$transaction(async (tx) => {
    await tx.wallet.update({
      where: { id: signingWallet.id },
      data: { lastUsedAt: new Date() },
    });
    return tx.clinicalRecord.update({
      where: { id: encounter.id },
      data: {
        encounterStatus: 'SIGNED',
        signedAt: new Date(),
        anchoredByIdentityId: practitioner.identityId,
        signerAddress: signingWallet.address,
      },
    });
  });

  // Record anonymised visit analytics event
  await prisma.analyticsEvent.create({
    data: {
      facilityId: encounter.facilityId,
      diagnosisCode: 'ENCOUNTER_VISIT',
      ageBand: computeAgeBand(encounter.patient.dob),
      sex: encounter.patient.sex,
      eventType: 'ENCOUNTER_VISIT',
      occurredAt: new Date(),
    },
  });

  await chainService.enqueueJob(
    'RECORD_ANCHOR',
    {
      clinicalRecordDbId: signed.id,
      recordId: signed.chainRecordId,
      patientIdentityId: encounter.patient.identityId,
      recordType: ethers.keccak256(ethers.toUtf8Bytes(signed.recordType)),
      contentHash: signed.contentHash,
      prevHash: signed.prevHash,
      version: signed.version,
      storageRefHash: ethers.ZeroHash,
      authorIdentityId: practitioner.identityId,
    },
    `record-anchor:${signed.id}`,
  );
  await chainService.processPendingJobs(5);

  return prisma.clinicalRecord.findUniqueOrThrow({ where: { id: signed.id } });
}

export async function amendClinicalRecord(params: {
  recordId: string;
  authorUserId: string;
  authorRole: Role;
  facilityId: string;
  amendReason: string;
  payload: Record<string, unknown>;
  signerWalletId?: string;
}) {
  if (NON_CLINICAL_ADMIN_ROLES.includes(params.authorRole)) {
    throw new ForbiddenError('Administrative roles cannot amend clinical records');
  }
  if (params.amendReason.trim().length < 5) {
    throw new BadRequestError('Amendment reason must be at least 5 characters');
  }

  const practitioner = await prisma.practitioner.findUnique({
    where: { userId: params.authorUserId },
  });
  if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active verified practitioner required');
  }

  const target = await prisma.clinicalRecord.findUnique({ where: { id: params.recordId } });
  if (!target) throw new NotFoundError('Clinical record not found');

  const latest = await prisma.clinicalRecord.findFirst({
    where: { chainRecordId: target.chainRecordId },
    orderBy: { version: 'desc' },
  });
  if (!latest) throw new NotFoundError('Clinical record chain not found');
  if (latest.encounterStatus === 'DRAFT') {
    throw new BadRequestError('Draft encounters should be edited directly before signing');
  }

  const signingWallet = await resolveActiveSigningWallet(
    params.authorUserId,
    practitioner.identityId,
    params.signerWalletId,
  );

  const patient = await prisma.patient.findUniqueOrThrow({ where: { id: latest.patientId } });
  const validatedPayload = validateClinicalPayload(latest.recordType, params.payload);
  const encrypted = await encryptRecord(patient.id, validatedPayload);
  const nextVersion = latest.version + 1;

  const amended = await prisma.$transaction(async (tx) => {
    await tx.clinicalRecord.update({
      where: { id: latest.id },
      data: { status: RecordStatus.AMENDED },
    });
    if (signingWallet) {
      await tx.wallet.update({
        where: { id: signingWallet.id },
        data: { lastUsedAt: new Date() },
      });
    }
    return tx.clinicalRecord.create({
      data: {
        chainRecordId: latest.chainRecordId,
        patientId: latest.patientId,
        facilityId: params.facilityId,
        authorId: params.authorUserId,
        encounterId: latest.encounterId,
        recordType: latest.recordType,
        scope: latest.scope,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        dekId: encrypted.dekId,
        version: nextVersion,
        prevHash: latest.contentHash,
        contentHash: encrypted.contentHash,
        anchorStatus: AnchorStatus.PENDING,
        amendReason: params.amendReason.trim(),
        anchoredByIdentityId: practitioner.identityId,
        signerAddress: signingWallet?.address ?? null,
        encounterStatus: latest.encounterStatus === 'SIGNED' ? 'SIGNED' : latest.encounterStatus,
        signedAt: latest.encounterStatus === 'SIGNED' ? new Date() : null,
        status: RecordStatus.ACTIVE,
      },
    });
  });

  await chainService.enqueueJob(
    'RECORD_ANCHOR',
    {
      clinicalRecordDbId: amended.id,
      recordId: amended.chainRecordId,
      patientIdentityId: patient.identityId,
      recordType: ethers.keccak256(ethers.toUtf8Bytes(amended.recordType)),
      contentHash: encrypted.contentHash,
      prevHash: latest.contentHash,
      version: nextVersion,
      storageRefHash: ethers.ZeroHash,
      authorIdentityId: practitioner.identityId,
    },
    `record-anchor:${amended.id}`,
  );
  await chainService.processPendingJobs(5);

  return prisma.clinicalRecord.findUniqueOrThrow({ where: { id: amended.id } });
}

export async function readClinicalRecord(params: {
  recordId: string;
  actorUserId: string;
  actorRole: Role;
}) {
  if (NON_CLINICAL_ADMIN_ROLES.includes(params.actorRole)) {
    throw new ForbiddenError(
      'Separation of duties: administrative roles cannot read clinical records',
    );
  }

  const record = await prisma.clinicalRecord.findUnique({
    where: { id: params.recordId },
    include: { patient: true },
  });
  if (!record) throw new NotFoundError('Clinical record not found');

  let chainWarning: string | undefined;

  if (params.actorRole === Role.PATIENT) {
    if (record.patient.userId !== params.actorUserId) {
      throw new ForbiddenError('Patients may only read their own records');
    }
  } else {
    const practitioner = await prisma.practitioner.findUnique({
      where: { userId: params.actorUserId },
      include: { facility: true },
    });
    if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
      throw new ForbiddenError('Active verified practitioner profile required');
    }

    const access = await resolveActiveGranteeScopes(
      record.patient.id,
      record.patient.identityId,
      practitioner.identityId,
      practitioner.facility.identityId,
      params.actorUserId,
    );
    chainWarning = access.chainWarning;

    if (!access.fullAccess && !hasScope(access.allowedMask, record.scope)) {
      throw new ForbiddenError(
        `Consent missing for record scope ${String(record.scope)}`,
        'CONSENT_REQUIRED',
      );
    }
  }

  const decrypted = await decryptRecord(record);
  return {
    id: record.id,
    chainRecordId: record.chainRecordId,
    patientId: record.patientId,
    facilityId: record.facilityId,
    authorId: record.authorId,
    authorIdentityId: record.anchoredByIdentityId,
    recordType: record.recordType,
    scope: record.scope,
    version: record.version,
    prevHash: record.prevHash,
    contentHash: record.contentHash,
    txHash: record.txHash,
    anchorStatus: record.anchorStatus,
    encounterStatus: record.encounterStatus,
    signedAt: record.signedAt,
    amendReason: record.amendReason,
    anchoredByIdentityId: record.anchoredByIdentityId,
    signerAddress: record.signerAddress,
    status: record.status,
    createdAt: record.createdAt,
    payload: decrypted.payload,
    ...(chainWarning ? { chainWarning } : {}),
  };
}

export async function listPatientRecords(params: {
  patientId: string;
  actorUserId: string;
  actorRole: Role;
  recordType?: string;
}) {
  if (NON_CLINICAL_ADMIN_ROLES.includes(params.actorRole)) {
    throw new ForbiddenError(
      'Separation of duties: administrative roles cannot list clinical records',
    );
  }

  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');

  let allowedMask = 1023;
  let fullAccess = false;
  let chainWarning: string | undefined;

  if (params.actorRole === Role.PATIENT) {
    if (patient.userId !== params.actorUserId) {
      throw new ForbiddenError('Patients may only list their own records');
    }
    fullAccess = true;
  } else {
    const practitioner = await prisma.practitioner.findUnique({
      where: { userId: params.actorUserId },
      include: { facility: true },
    });
    if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
      throw new ForbiddenError('Active verified practitioner profile required');
    }
    const access = await resolveActiveGranteeScopes(
      patient.id,
      patient.identityId,
      practitioner.identityId,
      practitioner.facility.identityId,
      params.actorUserId,
    );
    allowedMask = access.allowedMask;
    fullAccess = access.fullAccess;
    chainWarning = access.chainWarning;
    if (!fullAccess && allowedMask === 0) {
      throw new ForbiddenError('No active consent found for this patient', 'CONSENT_REQUIRED');
    }
  }

  const records = await prisma.clinicalRecord.findMany({
    where: {
      patientId: patient.id,
      ...(params.recordType ? { recordType: params.recordType } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
  });

  const filtered = records.filter((r) => fullAccess || hasScope(allowedMask, r.scope));
  return {
    items: filtered.map((r) => ({
      id: r.id,
      chainRecordId: r.chainRecordId,
      patientId: r.patientId,
      facilityId: r.facilityId,
      authorId: r.authorId,
      authorIdentityId: r.anchoredByIdentityId,
      recordType: r.recordType,
      scope: r.scope,
      version: r.version,
      prevHash: r.prevHash,
      contentHash: r.contentHash,
      txHash: r.txHash,
      anchorStatus: r.anchorStatus,
      encounterStatus: r.encounterStatus,
      signedAt: r.signedAt,
      amendReason: r.amendReason,
      anchoredByIdentityId: r.anchoredByIdentityId,
      signerAddress: r.signerAddress,
      status: r.status,
      createdAt: r.createdAt,
    })),
    ...(chainWarning ? { chainWarning } : {}),
  };
}

export async function getClinicalRecordHistory(params: {
  recordId: string;
  actorUserId: string;
  actorRole: Role;
}) {
  if (NON_CLINICAL_ADMIN_ROLES.includes(params.actorRole)) {
    throw new ForbiddenError('Administrative roles cannot access clinical record history');
  }

  const target = await prisma.clinicalRecord.findUnique({
    where: { id: params.recordId },
    include: { patient: true },
  });
  if (!target) throw new NotFoundError('Clinical record not found');

  if (params.actorRole === Role.PATIENT && target.patient.userId !== params.actorUserId) {
    throw new ForbiddenError('Access denied');
  } else if (params.actorRole !== Role.PATIENT) {
    const practitioner = await prisma.practitioner.findUnique({
      where: { userId: params.actorUserId },
      include: { facility: true },
    });
    if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
      throw new ForbiddenError('Active practitioner required');
    }
    const access = await resolveActiveGranteeScopes(
      target.patient.id,
      target.patient.identityId,
      practitioner.identityId,
      practitioner.facility.identityId,
      params.actorUserId,
    );
    if (!access.fullAccess && !hasScope(access.allowedMask, target.scope)) {
      throw new ForbiddenError('Consent required for record history', 'CONSENT_REQUIRED');
    }
  }

  const versions = await prisma.clinicalRecord.findMany({
    where: { chainRecordId: target.chainRecordId },
    orderBy: { version: 'asc' },
  });

  return Promise.all(
    versions.map(async (v) => {
      const dec = await decryptRecord(v);
      return {
        id: v.id,
        version: v.version,
        prevHash: v.prevHash,
        contentHash: v.contentHash,
        txHash: v.txHash,
        anchorStatus: v.anchorStatus,
        encounterStatus: v.encounterStatus,
        signedAt: v.signedAt,
        amendReason: v.amendReason,
        authorIdentityId: v.anchoredByIdentityId,
        anchoredByIdentityId: v.anchoredByIdentityId,
        signerAddress: v.signerAddress,
        status: v.status,
        createdAt: v.createdAt,
        payload: dec.payload,
      };
    }),
  );
}

/**
 * Recomputes salted keccak256 hash from encrypted record content and compares against
 * both DB `contentHash` and on-chain `RecordRegistry`. Returns VERIFIED | TAMPERED | PENDING | NOT_ANCHORED.
 */
async function upsertOpenTamperAlert(params: {
  recordId: string;
  patientId: string;
  expectedHash: string;
  actualHash: string;
  detectedBy: string;
  severity: TamperSeverity;
  details: Prisma.InputJsonValue;
}) {
  const existing = await prisma.tamperAlert.findFirst({
    where: { recordId: params.recordId, status: 'OPEN' },
    select: { id: true },
  });
  if (existing) {
    return prisma.tamperAlert.update({
      where: { id: existing.id },
      data: {
        expectedHash: params.expectedHash,
        actualHash: params.actualHash,
        detectedBy: params.detectedBy,
        severity: params.severity,
        details: params.details,
      },
    });
  }
  return prisma.tamperAlert.create({
    data: {
      recordId: params.recordId,
      patientId: params.patientId,
      expectedHash: params.expectedHash,
      actualHash: params.actualHash,
      detectedBy: params.detectedBy,
      severity: params.severity,
      details: params.details,
    },
  });
}

export async function verifyClinicalRecordIntegrity(
  recordId: string,
  detectedBy = 'RECORD_VERIFY_ENDPOINT',
): Promise<{
  recordId: string;
  chainRecordId: string;
  version: number;
  status: IntegrityStatus;
  storedHash: string;
  recomputedHash: string | null;
  onChainMatch: boolean | null;
  txHash: string | null;
  details?: string;
}> {
  const record = await prisma.clinicalRecord.findUnique({ where: { id: recordId } });
  if (!record) throw new NotFoundError('Clinical record not found');

  let recomputedHash: string | null = null;
  try {
    const decrypted = await decryptRecord(record);
    recomputedHash = hashRecord(decrypted.payload, decrypted.salt);
  } catch {
    await upsertOpenTamperAlert({
      recordId: record.id,
      patientId: record.patientId,
      expectedHash: record.contentHash,
      actualHash: 'DECRYPTION_AUTH_FAILED',
      detectedBy,
      severity: 'CRITICAL',
      details: { reason: 'AES-GCM decryption or authTag verification failed' },
    });
    return {
      recordId: record.id,
      chainRecordId: record.chainRecordId,
      version: record.version,
      status: 'TAMPERED',
      storedHash: record.contentHash,
      recomputedHash: null,
      onChainMatch: null,
      txHash: record.txHash,
      details: 'Ciphertext authentication tag verification failed',
    };
  }

  if (recomputedHash !== record.contentHash) {
    await upsertOpenTamperAlert({
      recordId: record.id,
      patientId: record.patientId,
      expectedHash: record.contentHash,
      actualHash: recomputedHash,
      detectedBy,
      severity: 'HIGH',
      details: { reason: 'Recomputed hash mismatches stored contentHash' },
    });
    return {
      recordId: record.id,
      chainRecordId: record.chainRecordId,
      version: record.version,
      status: 'TAMPERED',
      storedHash: record.contentHash,
      recomputedHash,
      onChainMatch: false,
      txHash: record.txHash,
      details: 'Recomputed content hash differs from stored hash',
    };
  }

  if (
    record.anchorStatus === AnchorStatus.PENDING ||
    record.anchorStatus === AnchorStatus.SUBMITTED
  ) {
    return {
      recordId: record.id,
      chainRecordId: record.chainRecordId,
      version: record.version,
      status: 'PENDING',
      storedHash: record.contentHash,
      recomputedHash,
      onChainMatch: null,
      txHash: record.txHash,
    };
  }

  if (record.anchorStatus === AnchorStatus.FAILED && !record.txHash) {
    return {
      recordId: record.id,
      chainRecordId: record.chainRecordId,
      version: record.version,
      status: 'NOT_ANCHORED',
      storedHash: record.contentHash,
      recomputedHash,
      onChainMatch: null,
      txHash: null,
    };
  }

  const contracts = chainService.getContracts(chainService.getProvider());
  if (!contracts) {
    return {
      recordId: record.id,
      chainRecordId: record.chainRecordId,
      version: record.version,
      status: 'NOT_ANCHORED',
      storedHash: record.contentHash,
      recomputedHash,
      onChainMatch: null,
      txHash: record.txHash,
      details: 'Chain deployment not configured',
    };
  }

  try {
    const latestOnChain = (await contracts.recordRegistry.getFunction('latestVersion')(
      record.chainRecordId,
    )) as bigint;
    if (Number(latestOnChain) < record.version) {
      return {
        recordId: record.id,
        chainRecordId: record.chainRecordId,
        version: record.version,
        status: 'PENDING',
        storedHash: record.contentHash,
        recomputedHash,
        onChainMatch: null,
        txHash: record.txHash,
      };
    }

    const onChainMatch = (await contracts.recordRegistry.getFunction('verifyRecord')(
      record.chainRecordId,
      record.version,
      recomputedHash,
    )) as boolean;

    if (!onChainMatch) {
      await upsertOpenTamperAlert({
        recordId: record.id,
        patientId: record.patientId,
        expectedHash: 'ON_CHAIN_MISMATCH',
        actualHash: recomputedHash,
        detectedBy,
        severity: 'CRITICAL',
        details: { chainRecordId: record.chainRecordId, version: record.version },
      });
    } else {
      await prisma.tamperAlert.updateMany({
        where: { recordId: record.id, status: 'OPEN' },
        data: { status: 'RESOLVED', resolvedAt: new Date() },
      });
    }

    return {
      recordId: record.id,
      chainRecordId: record.chainRecordId,
      version: record.version,
      status: onChainMatch ? 'VERIFIED' : 'TAMPERED',
      storedHash: record.contentHash,
      recomputedHash,
      onChainMatch,
      txHash: record.txHash,
    };
  } catch {
    return {
      recordId: record.id,
      chainRecordId: record.chainRecordId,
      version: record.version,
      status: 'NOT_ANCHORED',
      storedHash: record.contentHash,
      recomputedHash,
      onChainMatch: null,
      txHash: record.txHash,
      details: 'Blockchain RPC unreachable during verification',
    };
  }
}

/**
 * Integrity scan job (nightly + on-demand) that verifies anchored clinical records against
 * their encrypted payloads and on-chain hashes, creating TamperAlerts for any discrepancies.
 */
export async function runIntegrityScan(limit = 100, detectedBy = 'INTEGRITY_SCAN_JOB') {
  const records = await prisma.clinicalRecord.findMany({
    where: {
      anchorStatus: AnchorStatus.ANCHORED,
      status: { not: RecordStatus.SHREDDED },
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { id: true },
  });

  let verified = 0;
  let tampered = 0;
  let pendingOrSkipped = 0;
  const tamperedRecordIds: string[] = [];

  const batchSize = 5;
  for (let i = 0; i < records.length; i += batchSize) {
    const batch = records.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map((r) => verifyClinicalRecordIntegrity(r.id, detectedBy)),
    );
    for (let j = 0; j < results.length; j += 1) {
      const result = results[j];
      const rec = batch[j];
      if (!result || !rec) continue;
      if (result.status === 'VERIFIED') {
        verified += 1;
      } else if (result.status === 'TAMPERED') {
        tampered += 1;
        tamperedRecordIds.push(rec.id);
      } else {
        pendingOrSkipped += 1;
      }
    }
  }

  return {
    scanned: records.length,
    verified,
    tampered,
    pendingOrSkipped,
    tamperedRecordIds,
  };
}

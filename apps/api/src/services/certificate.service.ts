import crypto from 'node:crypto';
import {
  ConsentScope,
  MedicalCertificatePayloadSchema,
  type Role,
  type MedicalCertificatePayload,
} from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { NotFoundError } from '../errors/AppError.js';
import { chainService } from './chain.service.js';
import * as recordService from './record.service.js';

function generateVerificationCode(): string {
  const token = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `VL-CERT-${token.slice(0, 4)}-${token.slice(4, 8)}-${token.slice(8, 12)}`;
}

export async function issueMedicalCertificate(params: {
  authorUserId: string;
  authorRole: Role;
  facilityId: string;
  patientId: string;
  payload: MedicalCertificatePayload;
}) {
  const validated = MedicalCertificatePayloadSchema.parse(params.payload);
  const verificationCode = generateVerificationCode();

  // Anchor encrypted certificate record via RecordService
  const record = await recordService.createClinicalRecord({
    authorUserId: params.authorUserId,
    authorRole: params.authorRole,
    facilityId: params.facilityId,
    patientId: params.patientId,
    recordType: 'MedicalCertificate',
    scope: ConsentScope.NOTES,
    payload: {
      ...validated,
      verificationCode,
    },
  });

  const certificate = await prisma.certificate.create({
    data: {
      patientId: params.patientId,
      facilityId: params.facilityId,
      issuedById: params.authorUserId,
      recordId: record.id,
      type: validated.certificateType,
      verificationCode,
      recordHash: record.contentHash,
      txHash: record.txHash,
      expiresAt: new Date(validated.validUntil),
    },
  });

  return {
    certificate,
    record,
    qrPayload: {
      verificationCode,
      recordHash: record.contentHash,
      verifyPath: `/public/verify/${verificationCode}`,
    },
  };
}

/**
 * PUBLIC certificate verification by verificationCode.
 * Strictly returns ONLY anchor status, timestamp, and issuing facility — NEVER patient identity.
 */
export async function verifyCertificateByCode(code: string) {
  const cert = await prisma.certificate.findUnique({
    where: { verificationCode: code.trim().toUpperCase() },
    include: {
      facility: { select: { name: true, code: true, state: true, type: true } },
      record: { select: { chainRecordId: true, version: true, anchorStatus: true, txHash: true } },
    },
  });
  if (!cert) {
    throw new NotFoundError('Certificate verification code not found');
  }

  let onChainVerified: boolean | null = null;
  if (cert.record && cert.record.anchorStatus === 'ANCHORED') {
    const contracts = chainService.getContracts(chainService.getProvider());
    if (contracts) {
      try {
        onChainVerified = (await contracts.recordRegistry.getFunction('verifyRecord')(
          cert.record.chainRecordId,
          cert.record.version,
          cert.recordHash,
        )) as boolean;
      } catch {
        onChainVerified = null;
      }
    }
  }

  return {
    verified: !cert.revokedAt && (onChainVerified !== false),
    certificateType: cert.type,
    anchorStatus: cert.record?.anchorStatus ?? 'PENDING',
    onChainVerified,
    issuedAt: cert.issuedAt,
    expiresAt: cert.expiresAt,
    revoked: Boolean(cert.revokedAt),
    txHash: cert.record?.txHash ?? cert.txHash,
    issuingFacility: {
      name: cert.facility.name,
      code: cert.facility.code,
      state: cert.facility.state,
      type: cert.facility.type,
    },
  };
}

/**
 * PUBLIC record/certificate hash verification.
 * Strictly returns ONLY anchor status, timestamp, and issuing facility — NEVER patient identity.
 */
export async function verifyByContentHash(contentHash: string) {
  const normalized = contentHash.trim();
  const record = await prisma.clinicalRecord.findFirst({
    where: { contentHash: normalized },
    include: {
      facility: { select: { name: true, code: true, state: true, type: true } },
    },
  });
  if (!record) {
    return {
      verified: false,
      anchorStatus: 'NOT_FOUND',
      onChainVerified: false,
      anchoredAt: null,
      issuingFacility: null,
    };
  }

  let onChainVerified: boolean | null = null;
  const contracts = chainService.getContracts(chainService.getProvider());
  if (contracts && record.anchorStatus === 'ANCHORED') {
    try {
      onChainVerified = (await contracts.recordRegistry.getFunction('verifyRecord')(
        record.chainRecordId,
        record.version,
        record.contentHash,
      )) as boolean;
    } catch {
      onChainVerified = null;
    }
  }

  return {
    verified: record.anchorStatus === 'ANCHORED' && onChainVerified !== false,
    anchorStatus: record.anchorStatus,
    onChainVerified,
    anchoredAt: record.createdAt,
    txHash: record.txHash,
    issuingFacility: {
      name: record.facility.name,
      code: record.facility.code,
      state: record.facility.state,
      type: record.facility.type,
    },
  };
}


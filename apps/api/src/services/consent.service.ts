import crypto from 'node:crypto';
import { ethers } from 'ethers';
import { GRANT_CONSENT_TYPES, buildEip712Domain, isValidScopeMask } from '@vitaledger/shared';
import { ConsentRequestStatus, VerificationTokenType, WalletStatus } from '@prisma/client';
import { env } from '../config/env.js';
import { sendMail } from '../config/mailer.js';
import { prisma } from '../config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../errors/AppError.js';
import { recordAccessLog } from '../middleware/audit.js';
import { chainService } from './chain.service.js';
import { callContractTx } from '../utils/http.js';
import { decryptSecretBuffer, sha256Hex, zeroBuffer } from './crypto.service.js';
import {
  ManagedSigner,
  checkConsentAfterNewWalletAnomaly,
  verifyIdentityTypedDataSignature,
} from './wallet.service.js';

export type ConsentExpiryPreset = '24h' | '7d' | '30d' | '90d' | 'custom';

export function resolveConsentExpiresAt(
  preset: ConsentExpiryPreset = '30d',
  customExpiresAt?: number,
): number {
  const nowSec = Math.floor(Date.now() / 1000);
  switch (preset) {
    case '24h':
      return nowSec + 24 * 60 * 60;
    case '7d':
      return nowSec + 7 * 24 * 60 * 60;
    case '30d':
      return nowSec + 30 * 24 * 60 * 60;
    case '90d':
      return nowSec + 90 * 24 * 60 * 60;
    case 'custom': {
      if (!customExpiresAt || customExpiresAt <= nowSec) {
        throw new BadRequestError('Custom expiry timestamp must be in the future');
      }
      return customExpiresAt;
    }
  }
}

async function resolveGranteeMetadata(granteeIdentityId: string) {
  const practitioner = await prisma.practitioner.findUnique({
    where: { identityId: granteeIdentityId },
  });
  if (practitioner) {
    return {
      granteeType: 'PRACTITIONER',
      practitionerId: practitioner.id,
      facilityId: practitioner.facilityId,
    };
  }
  const facility = await prisma.facility.findUnique({
    where: { identityId: granteeIdentityId },
  });
  if (facility) {
    return {
      granteeType: 'FACILITY',
      practitionerId: null,
      facilityId: facility.id,
    };
  }
  throw new NotFoundError('Grantee practitioner or facility identity not found');
}

async function getConsentManagerNonce(patientIdentityId: string): Promise<bigint> {
  const contracts = chainService.getContracts(chainService.getProvider());
  if (!contracts) return 0n;
  try {
    return (await contracts.consentManager.getFunction('nonces')(patientIdentityId)) as bigint;
  } catch {
    return 0n;
  }
}

export async function prepareConsentEip712Payload(params: {
  patientIdentityId: string;
  granteeIdentityId: string;
  scopeMask: number;
  expiresAt: number;
  purpose: string;
}) {
  const addresses = chainService.getAddresses();
  if (!addresses) {
    throw new BadRequestError('Smart contracts not deployed for current chainId');
  }
  const nonce = await getConsentManagerNonce(params.patientIdentityId);
  const purposeHash = ethers.keccak256(ethers.toUtf8Bytes(params.purpose));
  const deadline = Math.floor(Date.now() / 1000) + 600;
  return {
    domain: buildEip712Domain(env.CHAIN_ID, addresses.ConsentManager),
    types: {
      GrantConsent: GRANT_CONSENT_TYPES.GrantConsent.map((f) => ({ ...f })),
    },
    value: {
      patientIdentityId: params.patientIdentityId,
      granteeIdentityId: params.granteeIdentityId,
      scopeMask: params.scopeMask,
      expiresAt: params.expiresAt,
      purposeHash,
      nonce: nonce.toString(),
      deadline,
    },
  };
}

export async function grantPatientConsent(params: {
  actorUserId: string;
  patientId?: string;
  granteeIdentityId: string;
  scopeMask: number;
  expiryPreset?: ConsentExpiryPreset;
  expiresAt?: number;
  purpose: string;
  signingMode: 'MANAGED' | 'EXTERNAL';
  externalSignature?: string;
  externalSignerAddress?: string;
  externalDeadline?: number;
  ip?: string;
  ua?: string;
}) {
  if (!isValidScopeMask(params.scopeMask)) {
    throw new BadRequestError('Invalid consent scope bitmask');
  }

  const patient = params.patientId
    ? await prisma.patient.findUnique({ where: { id: params.patientId } })
    : await prisma.patient.findUnique({ where: { userId: params.actorUserId } });

  if (!patient) throw new NotFoundError('Patient profile not found');
  if (patient.userId !== params.actorUserId) {
    // Check if actor is an active delegate
    const actorPatient = await prisma.patient.findUnique({ where: { userId: params.actorUserId } });
    const delegate = actorPatient
      ? await prisma.delegate.findFirst({
          where: {
            patientId: patient.id,
            delegateIdentityId: actorPatient.identityId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        })
      : null;
    if (!delegate) {
      throw new ForbiddenError('Only the patient or an active delegate may grant consent');
    }
  }

  const granteeMeta = await resolveGranteeMetadata(params.granteeIdentityId);
  const expiresAtSec = resolveConsentExpiresAt(
    params.expiryPreset ?? (params.expiresAt ? 'custom' : '30d'),
    params.expiresAt,
  );
  const purposeHash = ethers.keccak256(ethers.toUtf8Bytes(params.purpose));

  const addresses = chainService.getAddresses();
  const domain = buildEip712Domain(env.CHAIN_ID, addresses?.ConsentManager ?? ethers.ZeroAddress);
  const nonce = await getConsentManagerNonce(patient.identityId);

  let signerAddress: string;
  let signature: string;
  let deadline: number;

  if (params.signingMode === 'EXTERNAL') {
    if (!params.externalSignature || !params.externalSignerAddress || !params.externalDeadline) {
      throw new BadRequestError(
        'External consent signing requires signature, signerAddress, and deadline',
      );
    }
    if (params.externalDeadline <= Math.floor(Date.now() / 1000)) {
      throw new BadRequestError('Signature deadline has expired');
    }
    deadline = params.externalDeadline;

    signerAddress = await verifyIdentityTypedDataSignature({
      identityId: patient.identityId,
      signerAddress: params.externalSignerAddress,
      domain,
      types: {
        GrantConsent: GRANT_CONSENT_TYPES.GrantConsent.map((f) => ({ ...f })),
      },
      value: {
        patientIdentityId: patient.identityId,
        granteeIdentityId: params.granteeIdentityId,
        scopeMask: params.scopeMask,
        expiresAt: expiresAtSec,
        purposeHash,
        nonce,
        deadline,
      },
      signature: params.externalSignature,
    });
    signature = params.externalSignature;
  } else {
    deadline = Math.floor(Date.now() / 1000) + 600;
    const signed = await ManagedSigner.signTypedData({
      userId: params.actorUserId,
      identityId: patient.identityId,
      domain,
      types: {
        GrantConsent: GRANT_CONSENT_TYPES.GrantConsent.map((f) => ({ ...f })),
      },
      value: {
        patientIdentityId: patient.identityId,
        granteeIdentityId: params.granteeIdentityId,
        scopeMask: params.scopeMask,
        expiresAt: expiresAtSec,
        purposeHash,
        nonce,
        deadline,
      },
      action: 'CONSENT_SIGNED_MANAGED',
      patientId: patient.id,
    });
    signerAddress = signed.signerAddress;
    signature = signed.signature;
  }

  const expiresDate = new Date(expiresAtSec * 1000);
  const consent = await prisma.consentCache.upsert({
    where: {
      patientIdentityId_granteeIdentityId: {
        patientIdentityId: patient.identityId,
        granteeIdentityId: params.granteeIdentityId,
      },
    },
    update: {
      scopeMask: params.scopeMask,
      purposeHash,
      expiresAt: expiresDate,
      revokedAt: null,
      grantedBySigner: signerAddress,
    },
    create: {
      patientId: patient.id,
      patientIdentityId: patient.identityId,
      granteeIdentityId: params.granteeIdentityId,
      granteeType: granteeMeta.granteeType,
      facilityId: granteeMeta.facilityId,
      practitionerId: granteeMeta.practitionerId,
      scopeMask: params.scopeMask,
      purposeHash,
      expiresAt: expiresDate,
      grantedBySigner: signerAddress,
    },
  });

  await chainService.enqueueJob('CONSENT_GRANT_WITH_SIG', {
    patientIdentityId: patient.identityId,
    granteeIdentityId: params.granteeIdentityId,
    scopeMask: params.scopeMask,
    expiresAt: expiresAtSec,
    purposeHash,
    deadline,
    signerWallet: signerAddress,
    signature,
  });
  await chainService.processPendingJobs(5);

  await recordAccessLog({
    actorId: params.actorUserId,
    actorIdentityId: patient.identityId,
    patientId: patient.id,
    action: 'CONSENT_GRANTED',
    scope: params.scopeMask,
    outcome: 'ALLOWED',
    ip: params.ip ?? null,
    ua: params.ua ?? null,
    signerAddress,
    details: { granteeIdentityId: params.granteeIdentityId, signingMode: params.signingMode },
  });

  await checkConsentAfterNewWalletAnomaly({
    userId: params.actorUserId,
    identityId: patient.identityId,
    signerAddress,
  });

  return prisma.consentCache.findUniqueOrThrow({ where: { id: consent.id } });
}

export async function revokePatientConsent(params: {
  actorUserId: string;
  consentId: string;
  ip?: string;
  ua?: string;
}) {
  const consent = await prisma.consentCache.findUnique({
    where: { id: params.consentId },
    include: { patient: true },
  });
  if (!consent) throw new NotFoundError('Consent not found');
  if (consent.patient.userId !== params.actorUserId) {
    throw new ForbiddenError('Only the patient may revoke this consent');
  }

  const updated = await prisma.consentCache.update({
    where: { id: consent.id },
    data: { revokedAt: new Date() },
  });

  // Anchor revocation on-chain using patient's managed wallet if available
  const managedWallet = await prisma.wallet.findFirst({
    where: {
      userId: params.actorUserId,
      identityId: consent.patientIdentityId,
      type: 'SYSTEM_MANAGED',
      status: WalletStatus.ACTIVE,
    },
    include: { keyVaultEntry: true },
  });

  const contracts = chainService.getContracts(chainService.getProvider());
  if (contracts && managedWallet?.keyVaultEntry) {
    const keyBuf = decryptSecretBuffer(managedWallet.keyVaultEntry);
    try {
      const ethWallet = new ethers.Wallet(keyBuf.toString('utf8'), chainService.getProvider());
      await chainService.ensureGasForManagedWallet(ethWallet.address);
      const receipt = await callContractTx(
        contracts.consentManager.connect(ethWallet),
        'revokeConsent',
        [consent.patientIdentityId, consent.granteeIdentityId],
      );
      await prisma.consentCache.update({
        where: { id: consent.id },
        data: { txHash: receipt.hash },
      });
    } catch {
      // Graceful degradation
    } finally {
      zeroBuffer(keyBuf);
    }
  }

  await recordAccessLog({
    actorId: params.actorUserId,
    actorIdentityId: consent.patientIdentityId,
    patientId: consent.patientId,
    action: 'CONSENT_REVOKED',
    scope: consent.scopeMask,
    outcome: 'ALLOWED',
    ip: params.ip ?? null,
    ua: params.ua ?? null,
    signerAddress: managedWallet?.address ?? null,
    details: { granteeIdentityId: consent.granteeIdentityId },
  });

  return prisma.consentCache.findUniqueOrThrow({ where: { id: updated.id } });
}

export async function listMyConsents(userId: string) {
  const patient = await prisma.patient.findUnique({ where: { userId } });
  if (patient) {
    return prisma.consentCache.findMany({
      where: { patientId: patient.id },
      orderBy: { createdAt: 'desc' },
    });
  }
  const practitioner = await prisma.practitioner.findUnique({
    where: { userId },
    include: { facility: true },
  });
  if (practitioner) {
    return prisma.consentCache.findMany({
      where: {
        granteeIdentityId: { in: [practitioner.identityId, practitioner.facility.identityId] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }
  return [];
}

export async function listConsentsForPatient(patientId: string) {
  return prisma.consentCache.findMany({
    where: { patientId },
    orderBy: { createdAt: 'desc' },
  });
}

export async function createConsentRequest(params: {
  requesterUserId: string;
  patientId: string;
  scopeMask: number;
  purpose: string;
  expiresAt: Date;
}) {
  if (!isValidScopeMask(params.scopeMask)) {
    throw new BadRequestError('Invalid consent scope mask');
  }
  const practitioner = await prisma.practitioner.findUnique({
    where: { userId: params.requesterUserId },
  });
  if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active practitioner required to request consent');
  }
  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');

  const purposeHash = ethers.keccak256(ethers.toUtf8Bytes(params.purpose));
  const req = await prisma.consentRequest.create({
    data: {
      patientId: patient.id,
      requesterIdentityId: practitioner.identityId,
      requesterUserId: params.requesterUserId,
      facilityId: practitioner.facilityId,
      scopeMask: params.scopeMask,
      purpose: params.purpose,
      purposeHash,
      status: ConsentRequestStatus.PENDING,
      expiresAt: params.expiresAt,
    },
  });

  if (patient.userId) {
    await prisma.notification.create({
      data: {
        userId: patient.userId,
        type: 'CONSENT_REQUESTED',
        title: 'New clinical access request',
        message: `A clinician requested consent for scope ${String(params.scopeMask)} (${params.purpose}).`,
        metadata: { consentRequestId: req.id },
      },
    });
  }

  return req;
}

export async function respondToConsentRequest(params: {
  actorUserId: string;
  requestId: string;
  decision: 'APPROVE' | 'DENY';
}) {
  const req = await prisma.consentRequest.findUnique({
    where: { id: params.requestId },
    include: { patient: true },
  });
  if (!req) throw new NotFoundError('Consent request not found');
  if (req.patient.userId !== params.actorUserId) {
    throw new ForbiddenError('Only the patient may respond to this consent request');
  }
  if (req.status !== ConsentRequestStatus.PENDING) {
    throw new ConflictError(`Consent request is already ${req.status}`);
  }
  if (req.expiresAt <= new Date()) {
    await prisma.consentRequest.update({
      where: { id: req.id },
      data: { status: ConsentRequestStatus.EXPIRED },
    });
    throw new BadRequestError('Consent request has expired');
  }

  if (params.decision === 'DENY') {
    return prisma.consentRequest.update({
      where: { id: req.id },
      data: { status: ConsentRequestStatus.REJECTED, respondedAt: new Date() },
    });
  }

  const granted = await grantPatientConsent({
    actorUserId: params.actorUserId,
    patientId: req.patientId,
    granteeIdentityId: req.requesterIdentityId,
    scopeMask: req.scopeMask,
    expiresAt: Math.floor(req.expiresAt.getTime() / 1000),
    purpose: req.purpose,
    signingMode: 'MANAGED',
  });

  return prisma.consentRequest.update({
    where: { id: req.id },
    data: {
      status: ConsentRequestStatus.APPROVED,
      respondedAt: new Date(),
      txHash: granted.txHash,
    },
  });
}

export async function initiateAssistedConsent(params: {
  frontDeskUserId: string;
  facilityId: string;
  patientId: string;
  scopeMask: number;
  expiryPreset?: ConsentExpiryPreset;
}) {
  if (!isValidScopeMask(params.scopeMask)) {
    throw new BadRequestError('Invalid consent scope mask');
  }
  const patient = await prisma.patient.findUnique({
    where: { id: params.patientId },
    include: { user: true },
  });
  if (!patient || !patient.user) {
    throw new NotFoundError('Registered patient portal account not found');
  }

  const otp = String(crypto.randomInt(100_000, 999_999));
  const challenge = await prisma.verificationToken.create({
    data: {
      userId: patient.user.id,
      email: patient.user.email,
      type: VerificationTokenType.CONSENT_OTP,
      tokenHash: sha256Hex(otp),
      metadata: {
        patientId: patient.id,
        facilityId: params.facilityId,
        scopeMask: params.scopeMask,
        expiryPreset: params.expiryPreset ?? '30d',
        initiatedBy: params.frontDeskUserId,
      },
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  });

  await sendMail({
    to: patient.user.email,
    subject: 'VitaLedger Assisted Consent Verification OTP',
    text: `Share this one-time code with the facility front desk only if you authorise facility treatment access: ${otp}`,
  });

  return { challengeId: challenge.id, expiresAt: challenge.expiresAt };
}

export async function confirmAssistedConsent(params: {
  frontDeskUserId: string;
  facilityId: string;
  challengeId: string;
  otp: string;
}) {
  const token = await prisma.verificationToken.findUnique({ where: { id: params.challengeId } });
  if (!token || token.type !== VerificationTokenType.CONSENT_OTP) {
    throw new NotFoundError('Assisted consent challenge not found');
  }
  if (token.usedAt || token.expiresAt <= new Date()) {
    throw new BadRequestError('Assisted consent OTP expired or already used');
  }
  if (token.tokenHash !== sha256Hex(params.otp.trim())) {
    throw new ForbiddenError('Invalid assisted consent OTP');
  }

  const meta = token.metadata as {
    patientId: string;
    facilityId: string;
    scopeMask: number;
    expiryPreset: ConsentExpiryPreset;
  };
  if (meta.facilityId !== params.facilityId) {
    throw new ForbiddenError('Facility mismatch on assisted consent');
  }

  const facility = await prisma.facility.findUniqueOrThrow({ where: { id: meta.facilityId } });
  const patient = await prisma.patient.findUniqueOrThrow({ where: { id: meta.patientId } });
  if (!patient.userId) {
    throw new BadRequestError('Patient has no user account for managed consent signing');
  }

  await prisma.verificationToken.update({
    where: { id: token.id },
    data: { usedAt: new Date() },
  });

  return grantPatientConsent({
    actorUserId: patient.userId,
    patientId: patient.id,
    granteeIdentityId: facility.identityId,
    scopeMask: meta.scopeMask,
    expiryPreset: meta.expiryPreset,
    purpose: 'TREATMENT',
    signingMode: 'MANAGED',
  });
}

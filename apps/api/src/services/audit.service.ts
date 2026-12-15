import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { ethers } from 'ethers';
import { AuditBatchStatus, BreakGlassReviewStatus, Role, WalletStatus } from '@prisma/client';
import { sendMail } from '../config/mailer.js';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { recordAccessLog } from '../middleware/audit.js';
import { chainService } from './chain.service.js';
import { callContractTx } from '../utils/http.js';
import { decryptSecretBuffer, zeroBuffer } from './crypto.service.js';

type AccessLogLeaf = [string, string, string, string, string, string];
const MERKLE_LEAF_TYPES: string[] = ['uint256', 'string', 'string', 'string', 'string', 'string'];

function toLeaf(log: {
  seq: number;
  actorId: string | null;
  patientId: string | null;
  action: string;
  outcome: string;
  createdAt: Date;
}): AccessLogLeaf {
  return [
    String(log.seq),
    log.actorId ?? '',
    log.patientId ?? '',
    log.action,
    log.outcome,
    log.createdAt.toISOString(),
  ];
}

export async function getPatientAccessLogs(userId: string) {
  const patient = await prisma.patient.findUnique({ where: { userId } });
  if (!patient) throw new NotFoundError('Patient profile not found');

  return prisma.accessLog.findMany({
    where: { patientId: patient.id },
    orderBy: { seq: 'desc' },
    take: 100,
    include: {
      actor: {
        select: { id: true, firstName: true, lastName: true, role: true },
      },
      merkleBatch: {
        select: { id: true, merkleRoot: true, txHash: true, status: true },
      },
    },
  });
}

export async function queryAllAccessLogs(filters: {
  patientId?: string;
  actorId?: string;
  action?: string;
  outcome?: string;
  limit?: number;
}) {
  return prisma.accessLog.findMany({
    where: {
      ...(filters.patientId ? { patientId: filters.patientId } : {}),
      ...(filters.actorId ? { actorId: filters.actorId } : {}),
      ...(filters.action ? { action: filters.action } : {}),
      ...(filters.outcome ? { outcome: filters.outcome } : {}),
    },
    orderBy: { seq: 'desc' },
    take: Math.min(filters.limit ?? 100, 500),
    include: {
      actor: { select: { id: true, firstName: true, lastName: true, email: true, role: true } },
      merkleBatch: { select: { id: true, merkleRoot: true, txHash: true, status: true } },
    },
  });
}

export async function buildAndAnchorAuditBatch() {
  const logs = await prisma.accessLog.findMany({
    where: { merkleBatchId: null },
    orderBy: { seq: 'asc' },
    take: 500,
  });
  if (logs.length === 0) {
    return null;
  }

  const leaves = logs.map(toLeaf);
  const tree = StandardMerkleTree.of(leaves, MERKLE_LEAF_TYPES);
  const fromSeq = logs[0]?.seq ?? 0;
  const toSeq = logs[logs.length - 1]?.seq ?? 0;

  const batch = await prisma.$transaction(async (tx) => {
    const created = await tx.auditBatch.create({
      data: {
        merkleRoot: tree.root,
        fromSeq,
        toSeq,
        eventCount: logs.length,
        status: AuditBatchStatus.PENDING,
      },
    });
    await tx.accessLog.updateMany({
      where: { seq: { in: logs.map((l) => l.seq) } },
      data: { merkleBatchId: created.id },
    });
    return created;
  });

  await chainService.enqueueJob(
    'AUDIT_BATCH_ANCHOR',
    {
      auditBatchId: batch.id,
      merkleRoot: tree.root,
      fromSeq,
      toSeq,
      count: logs.length,
    },
    `audit-batch:${batch.id}`,
  );
  await chainService.processPendingJobs(5);

  return prisma.auditBatch.findUniqueOrThrow({ where: { id: batch.id } });
}

export async function getMerkleProofForAccessLog(seq: number) {
  const entry = await prisma.accessLog.findUnique({ where: { seq } });
  if (!entry) throw new NotFoundError('AccessLog entry not found');
  if (!entry.merkleBatchId) {
    throw new BadRequestError('AccessLog entry has not been batched into a Merkle root yet');
  }

  const batch = await prisma.auditBatch.findUniqueOrThrow({ where: { id: entry.merkleBatchId } });
  const batchLogs = await prisma.accessLog.findMany({
    where: { merkleBatchId: batch.id },
    orderBy: { seq: 'asc' },
  });

  const tree = StandardMerkleTree.of(batchLogs.map(toLeaf), MERKLE_LEAF_TYPES);
  const targetLeaf = toLeaf(entry);

  let proof: string[] = [];
  for (const [i, value] of tree.entries()) {
    if (value[0] === String(seq)) {
      proof = tree.getProof(i);
      break;
    }
  }

  const verified = StandardMerkleTree.verify(
    batch.merkleRoot,
    MERKLE_LEAF_TYPES,
    targetLeaf,
    proof,
  );

  return {
    seq,
    batchId: batch.id,
    merkleRoot: batch.merkleRoot,
    txHash: batch.txHash,
    status: batch.status,
    leaf: targetLeaf,
    proof,
    verified,
  };
}

export async function invokeBreakGlass(params: {
  actorUserId: string;
  patientId: string;
  reasonCategory: string;
  justification: string;
  ip?: string;
  ua?: string;
}) {
  if (params.justification.trim().length < 15) {
    throw new BadRequestError('Break-glass justification must be at least 15 characters');
  }

  const practitioner = await prisma.practitioner.findUnique({
    where: { userId: params.actorUserId },
  });
  if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Only active verified practitioners may invoke break-glass access');
  }

  const patient = await prisma.patient.findUnique({
    where: { id: params.patientId },
    include: { user: true },
  });
  if (!patient) throw new NotFoundError('Patient not found');

  const justificationHash = ethers.keccak256(
    ethers.toUtf8Bytes(`${params.reasonCategory}:${params.justification.trim()}`),
  );
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  let txHash: string | null = null;
  let signerAddress: string | null = null;

  const managedWallet = await prisma.wallet.findFirst({
    where: {
      userId: params.actorUserId,
      identityId: practitioner.identityId,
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
      signerAddress = ethWallet.address;
      await chainService.ensureGasForManagedWallet(ethWallet.address);
      const receipt = await callContractTx(
        contracts.consentManager.connect(ethWallet),
        'emergencyAccess',
        [patient.identityId, justificationHash],
      );
      txHash = receipt.hash;
    } catch {
      // Graceful degradation if chain unreachable
    } finally {
      zeroBuffer(keyBuf);
    }
  }

  const event = await prisma.breakGlassEvent.create({
    data: {
      patientId: patient.id,
      patientIdentityId: patient.identityId,
      actorId: params.actorUserId,
      actorIdentityId: practitioner.identityId,
      facilityId: practitioner.facilityId,
      reasonCategory: params.reasonCategory,
      justification: params.justification.trim(),
      justificationHash,
      expiresAt,
      txHash,
      signerAddress: signerAddress ?? managedWallet?.address ?? null,
      reviewStatus: BreakGlassReviewStatus.PENDING_REVIEW,
    },
  });

  // Notify patient immediately (in-app + email)
  if (patient.user) {
    await prisma.notification.create({
      data: {
        userId: patient.user.id,
        type: 'BREAK_GLASS_ALERT',
        title: 'Emergency Break-Glass Access Invoked',
        message: `Emergency access (${params.reasonCategory}) was triggered on your medical record for 24 hours.`,
        metadata: { breakGlassId: event.id, txHash },
      },
    });
    await sendMail({
      to: patient.user.email,
      subject: 'URGENT: VitaLedger Emergency Break-Glass Access Alert',
      text: `Emergency break-glass access (${params.reasonCategory}) was invoked on your record by practitioner identity ${practitioner.identityId}. Reason: ${params.justification.trim()}`,
    });
  }

  // Flag for auditors
  const auditors = await prisma.user.findMany({
    where: { role: Role.AUDITOR, status: 'ACTIVE' },
    select: { id: true },
  });
  if (auditors.length > 0) {
    await prisma.notification.createMany({
      data: auditors.map((a) => ({
        userId: a.id,
        type: 'BREAK_GLASS_REVIEW',
        title: 'Break-Glass Event Pending Review',
        message: `Emergency override (${params.reasonCategory}) invoked for patient ${patient.healthId}.`,
        metadata: { breakGlassId: event.id },
      })),
    });
  }

  await recordAccessLog({
    actorId: params.actorUserId,
    actorIdentityId: practitioner.identityId,
    patientId: patient.id,
    action: 'BREAK_GLASS_INVOKED',
    outcome: 'EMERGENCY',
    ip: params.ip ?? null,
    ua: params.ua ?? null,
    signerAddress: signerAddress ?? managedWallet?.address ?? null,
    details: { reasonCategory: params.reasonCategory, breakGlassId: event.id },
  });

  return event;
}

export async function reviewBreakGlassEvent(params: {
  auditorUserId: string;
  eventId: string;
  reviewStatus: 'APPROVED' | 'FLAGGED';
  reviewNotes?: string;
}) {
  const existing = await prisma.breakGlassEvent.findUnique({ where: { id: params.eventId } });
  if (!existing) throw new NotFoundError('Break-glass event not found');

  return prisma.breakGlassEvent.update({
    where: { id: params.eventId },
    data: {
      reviewStatus:
        params.reviewStatus === 'APPROVED'
          ? BreakGlassReviewStatus.APPROVED
          : BreakGlassReviewStatus.FLAGGED,
      reviewedById: params.auditorUserId,
      reviewedAt: new Date(),
      reviewNotes: params.reviewNotes ?? null,
    },
  });
}

export async function listWalletAnomalies() {
  return prisma.walletAnomaly.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
}

export async function acknowledgeWalletAnomaly(auditorUserId: string, anomalyId: string) {
  const existing = await prisma.walletAnomaly.findUnique({ where: { id: anomalyId } });
  if (!existing) throw new NotFoundError('Wallet anomaly not found');
  return prisma.walletAnomaly.update({
    where: { id: anomalyId },
    data: { acknowledgedAt: new Date(), acknowledgedById: auditorUserId },
  });
}

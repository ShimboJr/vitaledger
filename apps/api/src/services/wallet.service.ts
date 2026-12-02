import crypto from 'node:crypto';
import { ethers } from 'ethers';
import {
  LINK_WALLET_TYPES,
  WalletStatus,
  WalletType,
  buildEip712Domain,
  buildWalletLinkSiweMessage,
} from '@vitaledger/shared';
import {
  KeyVaultType,
  type Prisma,
  Role,
  WalletAnomalyType,
  WalletRecoveryStatus,
} from '@prisma/client';
import { callContractTx } from '../utils/http.js';
import { env } from '../config/env.js';
import { sendMail } from '../config/mailer.js';
import { prisma } from '../config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  FeatureDisabledError,
  ForbiddenError,
  NotFoundError,
} from '../errors/AppError.js';
import { recordAccessLog } from '../middleware/audit.js';
import { chainService } from './chain.service.js';
import { decryptSecretBuffer, encryptSecret, zeroBuffer } from './crypto.service.js';

export interface SanitizedWallet {
  id: string;
  userId: string;
  identityId: string | null;
  address: string;
  type: string;
  status: string;
  isPrimary: boolean;
  label: string | null;
  chainId: number;
  linkTxHash: string | null;
  linkedAt: Date | null;
  verifiedAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokeReason: string | null;
  createdAt: Date;
}

export function sanitizeWallet(wallet: {
  id: string;
  userId: string;
  identityId: string | null;
  address: string;
  type: string;
  status: string;
  isPrimary: boolean;
  label: string | null;
  chainId: number;
  linkTxHash: string | null;
  linkedAt: Date | null;
  verifiedAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokeReason: string | null;
  createdAt: Date;
}): SanitizedWallet {
  return {
    id: wallet.id,
    userId: wallet.userId,
    identityId: wallet.identityId,
    address: wallet.address,
    type: wallet.type,
    status: wallet.status,
    isPrimary: wallet.isPrimary,
    label: wallet.label,
    chainId: wallet.chainId,
    linkTxHash: wallet.linkTxHash,
    linkedAt: wallet.linkedAt,
    verifiedAt: wallet.verifiedAt,
    lastUsedAt: wallet.lastUsedAt,
    revokedAt: wallet.revokedAt,
    revokeReason: wallet.revokeReason,
    createdAt: wallet.createdAt,
  };
}

async function flagAnomalyAndNotifyAuditors(params: {
  userId: string;
  identityId: string;
  walletId?: string;
  type: WalletAnomalyType;
  details: Record<string, unknown>;
  title: string;
  message: string;
}): Promise<void> {
  await prisma.walletAnomaly.create({
    data: {
      userId: params.userId,
      identityId: params.identityId,
      walletId: params.walletId ?? null,
      type: params.type,
      details: params.details as Prisma.InputJsonValue,
    },
  });

  const auditors = await prisma.user.findMany({
    where: { role: Role.AUDITOR, status: 'ACTIVE' },
    select: { id: true },
  });
  if (auditors.length > 0) {
    await prisma.notification.createMany({
      data: auditors.map((a) => ({
        userId: a.id,
        type: `WALLET_ANOMALY_${params.type}`,
        title: params.title,
        message: params.message,
        metadata: params.details as Prisma.InputJsonValue,
      })),
    });
  }
}

async function checkExcessiveChurn(
  userId: string,
  identityId: string,
  walletId?: string,
): Promise<void> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recentEvents = await prisma.accessLog.count({
    where: {
      actorId: userId,
      action: { in: ['WALLET_EXTERNAL_LINKED', 'WALLET_UNLINKED'] },
      createdAt: { gte: since },
    },
  });
  if (recentEvents > 3) {
    await flagAnomalyAndNotifyAuditors({
      userId,
      identityId,
      walletId,
      type: WalletAnomalyType.EXCESSIVE_WALLET_CHURN,
      details: { recentEventsIn24h: recentEvents },
      title: 'Suspicious wallet link/unlink frequency',
      message: `Identity ${identityId.slice(0, 14)}... performed ${String(recentEvents)} wallet link/unlink actions in 24h.`,
    });
  }
}

export async function checkConsentAfterNewWalletAnomaly(params: {
  userId: string;
  identityId: string;
  signerAddress: string;
}): Promise<void> {
  const wallet = await prisma.wallet.findFirst({
    where: {
      identityId: params.identityId,
      addressLower: params.signerAddress.toLowerCase(),
      status: WalletStatus.ACTIVE,
    },
  });
  if (!wallet || !wallet.linkedAt) return;

  const ageMs = Date.now() - wallet.linkedAt.getTime();
  // Only flag externally linked or newly added wallets (when >1 wallet exists or recent external link)
  if (ageMs <= 10 * 60 * 1000 && wallet.type !== WalletType.SYSTEM_MANAGED) {
    await flagAnomalyAndNotifyAuditors({
      userId: params.userId,
      identityId: params.identityId,
      walletId: wallet.id,
      type: WalletAnomalyType.CONSENT_AFTER_NEW_WALLET,
      details: {
        walletAddress: wallet.address,
        secondsSinceLinked: Math.round(ageMs / 1000),
      },
      title: 'Consent granted shortly after new wallet link',
      message: `A consent grant was signed by ${wallet.address} within 10 minutes of linking.`,
    });
  }
}

/**
 * Provisions a SYSTEM_MANAGED wallet, stores its encrypted private key in KeyVaultEntry,
 * and creates the ACTIVE primary Wallet row. Never exposes the private key.
 */
export async function provisionManagedWallet(params: {
  userId: string;
  identityId: string | null;
  isPrimary?: boolean;
  label?: string;
}): Promise<SanitizedWallet> {
  const randomWallet = ethers.Wallet.createRandom();
  const keyBuf = Buffer.from(randomWallet.privateKey, 'utf8');
  let wrapped;
  try {
    wrapped = encryptSecret(keyBuf);
  } finally {
    zeroBuffer(keyBuf);
  }

  const checksummed = ethers.getAddress(randomWallet.address);
  const created = await prisma.$transaction(async (tx) => {
    const vaultEntry = await tx.keyVaultEntry.create({
      data: {
        type: KeyVaultType.WALLET_KEY,
        wrappedKey: wrapped.wrappedKey,
        iv: wrapped.iv,
        authTag: wrapped.authTag,
        kekVersion: wrapped.kekVersion,
      },
    });

    return tx.wallet.create({
      data: {
        userId: params.userId,
        identityId: params.identityId,
        address: checksummed,
        addressLower: checksummed.toLowerCase(),
        type: WalletType.SYSTEM_MANAGED,
        status: WalletStatus.ACTIVE,
        isPrimary: params.isPrimary ?? true,
        label: params.label ?? 'VitaLedger Managed Wallet',
        chainId: env.CHAIN_ID,
        keyVaultEntryId: vaultEntry.id,
        linkedAt: new Date(),
        verifiedAt: new Date(),
      },
    });
  });

  return sanitizeWallet(created);
}

/**
 * ManagedSigner: decrypts a user's SYSTEM_MANAGED wallet key strictly in-memory,
 * signs EIP-712 typed data, wipes key buffers immediately, and records usage + audit log.
 */
export const ManagedSigner = {
  async signTypedData(params: {
    userId: string;
    identityId: string;
    walletId?: string;
    domain: ethers.TypedDataDomain;
    types: Record<string, ethers.TypedDataField[]>;
    value: Record<string, unknown>;
    action: string;
    patientId?: string;
  }): Promise<{ signature: string; signerAddress: string; walletId: string }> {
    const wallet = await prisma.wallet.findFirst({
      where: {
        ...(params.walletId ? { id: params.walletId } : { isPrimary: true }),
        userId: params.userId,
        identityId: params.identityId,
        type: WalletType.SYSTEM_MANAGED,
        status: WalletStatus.ACTIVE,
      },
      include: { keyVaultEntry: true },
    });

    const fallbackWallet =
      wallet ??
      (await prisma.wallet.findFirst({
        where: {
          userId: params.userId,
          identityId: params.identityId,
          type: WalletType.SYSTEM_MANAGED,
          status: WalletStatus.ACTIVE,
        },
        include: { keyVaultEntry: true },
      }));

    if (!fallbackWallet || !fallbackWallet.keyVaultEntry) {
      throw new NotFoundError('No active system-managed wallet found for identity');
    }

    const keyBuf = decryptSecretBuffer(fallbackWallet.keyVaultEntry);
    try {
      const signer = new ethers.Wallet(keyBuf.toString('utf8'));
      const signature = await signer.signTypedData(params.domain, params.types, params.value);

      await prisma.wallet.update({
        where: { id: fallbackWallet.id },
        data: { lastUsedAt: new Date() },
      });

      await recordAccessLog({
        actorId: params.userId,
        actorIdentityId: params.identityId,
        patientId: params.patientId ?? null,
        action: params.action,
        outcome: 'ALLOWED',
        signerAddress: fallbackWallet.address,
        details: { walletId: fallbackWallet.id, signingMode: 'SYSTEM_MANAGED' },
      });

      return {
        signature,
        signerAddress: fallbackWallet.address,
        walletId: fallbackWallet.id,
      };
    } finally {
      zeroBuffer(keyBuf);
    }
  },
};

export async function verifyIdentityTypedDataSignature(params: {
  identityId: string;
  signerAddress: string;
  domain: ethers.TypedDataDomain;
  types: Record<string, ethers.TypedDataField[]>;
  value: Record<string, unknown>;
  signature: string;
}): Promise<string> {
  const checksummed = ethers.getAddress(params.signerAddress);
  const dbWallet = await prisma.wallet.findFirst({
    where: {
      identityId: params.identityId,
      addressLower: checksummed.toLowerCase(),
      status: WalletStatus.ACTIVE,
    },
  });
  if (!dbWallet) {
    throw new ForbiddenError(
      'Signer wallet is not an ACTIVE wallet linked to this identity',
      'WALLET_NOT_LINKED',
    );
  }

  let recovered: string;
  try {
    recovered = ethers.verifyTypedData(params.domain, params.types, params.value, params.signature);
  } catch {
    throw new BadRequestError('Malformed EIP-712 signature', 'INVALID_SIGNATURE');
  }

  if (ethers.getAddress(recovered) !== checksummed) {
    throw new ForbiddenError(
      'Signature does not match claimed signer address',
      'INVALID_SIGNATURE',
    );
  }

  const contracts = chainService.getContracts(chainService.getProvider());
  if (contracts) {
    try {
      const onChainLinked = (await contracts.identityRegistry.getFunction('isWalletOf')(
        params.identityId,
        checksummed,
      )) as boolean;
      if (!onChainLinked) {
        throw new ForbiddenError(
          'Wallet is not linked to this identity on-chain',
          'WALLET_NOT_LINKED_ON_CHAIN',
        );
      }
    } catch (err: unknown) {
      if (err instanceof ForbiddenError) throw err;
      // Graceful degradation if RPC is temporarily unreachable; DB ACTIVE check already succeeded
    }
  }

  return checksummed;
}

export async function listUserWallets(userId: string): Promise<SanitizedWallet[]> {
  const rows = await prisma.wallet.findMany({
    where: { userId },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
  });
  return rows.map(sanitizeWallet);
}

export async function getWalletActivity(userId: string) {
  const logs = await prisma.accessLog.findMany({
    where: {
      actorId: userId,
      action: {
        in: [
          'WALLET_EXTERNAL_LINKED',
          'WALLET_UNLINKED',
          'WALLET_PRIMARY_CHANGED',
          'WALLET_MANAGED_SIGN',
          'WALLET_RECOVERY_REQUESTED',
          'WALLET_RECOVERY_CANCELLED',
        ],
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return logs;
}

function ensureExternalWalletsEnabled(): void {
  if (!env.FEATURE_EXTERNAL_WALLETS) {
    throw new FeatureDisabledError(
      'External wallet linking is currently disabled (FEATURE_EXTERNAL_WALLETS=false)',
    );
  }
}

export async function createExternalLinkChallenge(params: {
  userId: string;
  identityId: string | null;
  address: string;
  chainId?: number;
  ip?: string;
}) {
  ensureExternalWalletsEnabled();
  if (!params.identityId) {
    throw new ForbiddenError('This account role does not hold an on-chain identity');
  }

  const checksummed = ethers.getAddress(params.address);
  const existing = await prisma.wallet.findFirst({
    where: { addressLower: checksummed.toLowerCase(), status: { not: WalletStatus.REVOKED } },
  });
  if (existing) {
    throw new ConflictError('Wallet address is already linked to an identity');
  }

  const activeCount = await prisma.wallet.count({
    where: { identityId: params.identityId, status: { not: WalletStatus.REVOKED } },
  });
  if (activeCount >= env.MAX_WALLETS_PER_IDENTITY) {
    throw new ConflictError(
      `Maximum of ${String(env.MAX_WALLETS_PER_IDENTITY)} wallets per identity reached`,
    );
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + 10 * 60 * 1000);
  const chainId = params.chainId ?? env.CHAIN_ID;
  const domainHost = new URL(env.APP_ORIGIN).host;

  const message = buildWalletLinkSiweMessage({
    domain: domainHost,
    address: checksummed,
    statement: `Link external wallet ${checksummed} to VitaLedger identity ${params.identityId}`,
    uri: env.APP_ORIGIN,
    chainId,
    nonce,
    issuedAt: issuedAt.toISOString(),
    expirationTime: expiresAt.toISOString(),
  });

  const challenge = await prisma.walletLinkChallenge.create({
    data: {
      userId: params.userId,
      address: checksummed,
      addressLower: checksummed.toLowerCase(),
      nonce,
      message,
      expiresAt,
      ip: params.ip ?? null,
    },
  });

  // Read current on-chain nonce & IdentityRegistry address so caller can sign EIP-712 LinkWallet
  const addresses = chainService.getAddresses();
  const contracts = chainService.getContracts(chainService.getProvider());
  let identityNonce = 0n;
  if (contracts) {
    try {
      identityNonce = (await contracts.identityRegistry.getFunction('nonces')(
        params.identityId,
      )) as bigint;
    } catch {
      identityNonce = 0n;
    }
  }

  const deadline = Math.floor(Date.now() / 1000) + 600;
  return {
    challengeId: challenge.id,
    nonce,
    message,
    expiresAt: expiresAt.toISOString(),
    eip712: addresses
      ? {
          domain: buildEip712Domain(chainId, addresses.IdentityRegistry),
          types: LINK_WALLET_TYPES,
          value: {
            identityId: params.identityId,
            wallet: checksummed,
            nonce: identityNonce.toString(),
            deadline,
          },
        }
      : null,
  };
}

export async function verifyExternalWalletLink(params: {
  userId: string;
  identityId: string | null;
  challengeId: string;
  address: string;
  siweSignature: string;
  eip712Signature: string;
  deadline: number;
  label?: string;
  ip?: string;
  ua?: string;
}): Promise<SanitizedWallet> {
  ensureExternalWalletsEnabled();
  if (!params.identityId) {
    throw new ForbiddenError('This account role does not hold an on-chain identity');
  }

  const checksummed = ethers.getAddress(params.address);
  const challenge = await prisma.walletLinkChallenge.findUnique({
    where: { id: params.challengeId },
  });

  if (!challenge || challenge.userId !== params.userId) {
    throw new NotFoundError('Wallet link challenge not found');
  }
  if (challenge.usedAt) {
    throw new ConflictError('Wallet link challenge has already been used');
  }
  if (challenge.expiresAt <= new Date()) {
    throw new BadRequestError('Wallet link challenge has expired');
  }
  if (challenge.addressLower !== checksummed.toLowerCase()) {
    throw new BadRequestError('Wallet address does not match challenge');
  }
  if (params.deadline <= Math.floor(Date.now() / 1000)) {
    throw new BadRequestError('EIP-712 signature deadline has expired');
  }

  // 1. Verify SIWE proof of control
  let siweSigner: string;
  try {
    siweSigner = ethers.verifyMessage(challenge.message, params.siweSignature);
  } catch {
    throw new BadRequestError('Invalid SIWE signature');
  }
  if (ethers.getAddress(siweSigner) !== checksummed) {
    throw new ForbiddenError('SIWE signature does not match wallet address');
  }

  // 2. Verify EIP-712 LinkWallet typed data signature
  const addresses = chainService.getAddresses();
  const contracts = chainService.getContracts(chainService.getProvider());
  let onChainNonce = 0n;
  if (contracts) {
    try {
      onChainNonce = (await contracts.identityRegistry.getFunction('nonces')(
        params.identityId,
      )) as bigint;
    } catch {
      onChainNonce = 0n;
    }
  }
  if (addresses) {
    const domain = buildEip712Domain(env.CHAIN_ID, addresses.IdentityRegistry);
    const recoveredEip712 = ethers.verifyTypedData(
      domain,
      {
        LinkWallet: LINK_WALLET_TYPES.LinkWallet.map((f) => ({ ...f })),
      },
      {
        identityId: params.identityId,
        wallet: checksummed,
        nonce: onChainNonce,
        deadline: params.deadline,
      },
      params.eip712Signature,
    );
    if (ethers.getAddress(recoveredEip712) !== checksummed) {
      throw new ForbiddenError('EIP-712 LinkWallet signature does not match wallet address');
    }
  }

  // 3. Enforce DB constraints and persist wallet
  const activeCount = await prisma.wallet.count({
    where: { identityId: params.identityId, status: { not: WalletStatus.REVOKED } },
  });
  if (activeCount >= env.MAX_WALLETS_PER_IDENTITY) {
    throw new ConflictError(
      `Maximum of ${String(env.MAX_WALLETS_PER_IDENTITY)} wallets per identity reached`,
    );
  }
  const existingAddr = await prisma.wallet.findFirst({
    where: { addressLower: checksummed.toLowerCase(), status: { not: WalletStatus.REVOKED } },
  });
  if (existingAddr) {
    throw new ConflictError('Wallet address is already linked to an identity');
  }

  const wallet = await prisma.$transaction(async (tx) => {
    await tx.walletLinkChallenge.update({
      where: { id: challenge.id },
      data: { usedAt: new Date() },
    });
    return tx.wallet.create({
      data: {
        userId: params.userId,
        identityId: params.identityId,
        address: checksummed,
        addressLower: checksummed.toLowerCase(),
        type: WalletType.EXTERNAL,
        status: WalletStatus.ACTIVE,
        isPrimary: false,
        label: params.label ?? 'External Wallet',
        chainId: env.CHAIN_ID,
        keyVaultEntryId: null,
        linkedAt: new Date(),
        verifiedAt: new Date(),
      },
    });
  });

  // 4. Link on-chain via relayer (enqueue + immediate attempt for synchronous responsiveness)
  await chainService.enqueueJob(
    'WALLET_LINK_BY_RELAYER',
    {
      walletId: wallet.id,
      identityId: params.identityId,
      newWallet: checksummed,
      deadline: params.deadline,
      signature: params.eip712Signature,
    },
    `wallet-link:${wallet.id}`,
  );
  await chainService.processPendingJobs(5);

  const refreshed = await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } });

  await prisma.notification.create({
    data: {
      userId: params.userId,
      type: 'WALLET_LINKED',
      title: 'New external wallet linked',
      message: `Wallet ${checksummed} was linked to your VitaLedger identity.`,
      metadata: { walletId: wallet.id, address: checksummed },
    },
  });

  await recordAccessLog({
    actorId: params.userId,
    actorIdentityId: params.identityId,
    action: 'WALLET_EXTERNAL_LINKED',
    outcome: 'ALLOWED',
    ip: params.ip ?? null,
    ua: params.ua ?? null,
    signerAddress: checksummed,
    details: { walletId: wallet.id },
  });

  await checkExcessiveChurn(params.userId, params.identityId, wallet.id);
  return sanitizeWallet(refreshed);
}

export async function updateWalletLabel(userId: string, walletId: string, label: string) {
  const wallet = await prisma.wallet.findUnique({ where: { id: walletId } });
  if (!wallet || wallet.userId !== userId) {
    throw new NotFoundError('Wallet not found');
  }
  const updated = await prisma.wallet.update({
    where: { id: walletId },
    data: { label },
  });
  return sanitizeWallet(updated);
}

export async function setPrimaryWallet(params: {
  userId: string;
  identityId: string | null;
  walletId: string;
}): Promise<SanitizedWallet> {
  const wallet = await prisma.wallet.findUnique({ where: { id: params.walletId } });
  if (!wallet || wallet.userId !== params.userId) {
    throw new NotFoundError('Wallet not found');
  }
  if (wallet.status !== WalletStatus.ACTIVE) {
    throw new ConflictError('Only ACTIVE wallets can be set as primary');
  }

  await prisma.$transaction(async (tx) => {
    await tx.wallet.updateMany({
      where: {
        userId: params.userId,
        ...(wallet.identityId ? { identityId: wallet.identityId } : {}),
        isPrimary: true,
      },
      data: { isPrimary: false },
    });
    await tx.wallet.update({
      where: { id: wallet.id },
      data: { isPrimary: true },
    });
  });

  if (wallet.identityId) {
    await chainService.enqueueJob('WALLET_SET_PRIMARY', {
      identityId: wallet.identityId,
      wallet: wallet.address,
    });
    await chainService.processPendingJobs(5);
  }

  await recordAccessLog({
    actorId: params.userId,
    actorIdentityId: params.identityId,
    action: 'WALLET_PRIMARY_CHANGED',
    outcome: 'ALLOWED',
    signerAddress: wallet.address,
    details: { walletId: wallet.id },
  });

  const updated = await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
  return sanitizeWallet(updated);
}

export async function unlinkWallet(params: {
  userId: string;
  identityId: string | null;
  walletId: string;
  replacementPrimaryWalletId?: string;
  reason?: string;
}): Promise<SanitizedWallet> {
  const wallet = await prisma.wallet.findUnique({ where: { id: params.walletId } });
  if (!wallet || wallet.userId !== params.userId) {
    throw new NotFoundError('Wallet not found');
  }
  if (wallet.status === WalletStatus.REVOKED) {
    throw new ConflictError('Wallet is already revoked');
  }

  const activeWallets = await prisma.wallet.findMany({
    where: {
      userId: params.userId,
      ...(wallet.identityId ? { identityId: wallet.identityId } : {}),
      status: WalletStatus.ACTIVE,
    },
  });
  if (activeWallets.length <= 1) {
    throw new ConflictError('Cannot unlink the last remaining active wallet', 'LAST_WALLET');
  }

  let replacement: (typeof activeWallets)[number] | undefined;
  if (wallet.isPrimary) {
    if (!params.replacementPrimaryWalletId) {
      throw new BadRequestError(
        'Unlinking the primary wallet requires specifying replacementPrimaryWalletId',
        'REPLACEMENT_PRIMARY_REQUIRED',
      );
    }
    replacement = activeWallets.find(
      (w) => w.id === params.replacementPrimaryWalletId && w.id !== wallet.id,
    );
    if (!replacement) {
      throw new BadRequestError('Invalid replacementPrimaryWalletId');
    }
  }

  // If on-chain identity exists, execute on-chain unlink if node is reachable using managed/direct sig
  if (wallet.identityId) {
    const contracts = chainService.getContracts(chainService.getProvider());
    if (contracts) {
      try {
        const signerWallet =
          activeWallets.find((w) => w.type === WalletType.SYSTEM_MANAGED) ?? wallet;
        if (signerWallet.type === WalletType.SYSTEM_MANAGED) {
          const entry = await prisma.keyVaultEntry.findUnique({
            where: { id: signerWallet.keyVaultEntryId ?? '' },
          });
          if (entry) {
            const keyBuf = decryptSecretBuffer(entry);
            try {
              const ethWallet = new ethers.Wallet(
                keyBuf.toString('utf8'),
                chainService.getProvider(),
              );
              await chainService.ensureGasForManagedWallet(ethWallet.address);
              const connectedRegistry = contracts.identityRegistry.connect(ethWallet);
              if (wallet.isPrimary && replacement) {
                await callContractTx(connectedRegistry, 'unlinkPrimaryWallet', [
                  wallet.identityId,
                  wallet.address,
                  replacement.address,
                ]);
              } else {
                await callContractTx(connectedRegistry, 'unlinkWallet', [
                  wallet.identityId,
                  wallet.address,
                ]);
              }
            } finally {
              zeroBuffer(keyBuf);
            }
          }
        }
      } catch {
        // Graceful degradation: DB revocation proceeds; reconciliation syncs state
      }
    }
  }

  const revoked = await prisma.$transaction(async (tx) => {
    const updated = await tx.wallet.update({
      where: { id: wallet.id },
      data: {
        status: WalletStatus.REVOKED,
        isPrimary: false,
        revokedAt: new Date(),
        revokeReason: params.reason ?? 'User unlinked wallet',
      },
    });
    if (replacement) {
      await tx.wallet.update({
        where: { id: replacement.id },
        data: { isPrimary: true },
      });
    }
    return updated;
  });

  await prisma.notification.create({
    data: {
      userId: params.userId,
      type: 'WALLET_UNLINKED',
      title: 'Wallet unlinked',
      message: `Wallet ${wallet.address} was unlinked from your account.`,
    },
  });

  await recordAccessLog({
    actorId: params.userId,
    actorIdentityId: params.identityId,
    action: 'WALLET_UNLINKED',
    outcome: 'ALLOWED',
    signerAddress: wallet.address,
    details: { walletId: wallet.id, replacementPrimaryWalletId: replacement?.id ?? null },
  });

  if (params.identityId) {
    await checkExcessiveChurn(params.userId, params.identityId, wallet.id);
  }

  return sanitizeWallet(revoked);
}

export async function requestWalletRecovery(params: {
  userId: string;
  identityId: string | null;
  newAddress: string;
  reason?: string;
}) {
  if (!params.identityId) {
    throw new ForbiddenError('Account does not hold an on-chain identity');
  }
  const checksummed = ethers.getAddress(params.newAddress);
  const existingAddr = await prisma.wallet.findFirst({
    where: { addressLower: checksummed.toLowerCase(), status: { not: WalletStatus.REVOKED } },
  });
  if (existingAddr) {
    throw new ConflictError('Target recovery address is already linked');
  }

  const activeRecovery = await prisma.walletRecoveryRequest.findFirst({
    where: {
      identityId: params.identityId,
      status: { in: [WalletRecoveryStatus.PENDING, WalletRecoveryStatus.APPROVED] },
    },
  });
  if (activeRecovery) {
    throw new ConflictError('An active recovery request already exists for this identity');
  }

  const executeAfter = new Date(Date.now() + 48 * 60 * 60 * 1000);
  const request = await prisma.walletRecoveryRequest.create({
    data: {
      identityId: params.identityId,
      newAddress: checksummed,
      newAddressLower: checksummed.toLowerCase(),
      requestedBy: params.userId,
      reason: params.reason ?? 'Lost wallet recovery',
      status: WalletRecoveryStatus.PENDING,
      executeAfter,
    },
  });

  await recordAccessLog({
    actorId: params.userId,
    actorIdentityId: params.identityId,
    action: 'WALLET_RECOVERY_REQUESTED',
    outcome: 'ALLOWED',
    details: { recoveryRequestId: request.id, newAddress: checksummed },
  });

  return request;
}

export async function approveWalletRecovery(params: { adminUserId: string; requestId: string }) {
  const req = await prisma.walletRecoveryRequest.findUnique({
    where: { id: params.requestId },
    include: { requester: { select: { id: true, email: true } } },
  });
  if (!req) {
    throw new NotFoundError('Wallet recovery request not found');
  }
  if (req.status !== WalletRecoveryStatus.PENDING) {
    throw new ConflictError(`Recovery request is already ${req.status}`);
  }

  const executeAfter = new Date(Date.now() + 48 * 60 * 60 * 1000);
  await prisma.walletRecoveryRequest.update({
    where: { id: req.id },
    data: {
      status: WalletRecoveryStatus.APPROVED,
      approvedById: params.adminUserId,
      approvedAt: new Date(),
      executeAfter,
    },
  });

  await chainService.enqueueJob(
    'WALLET_START_RECOVERY',
    {
      recoveryRequestId: req.id,
      identityId: req.identityId,
      newWallet: req.newAddress,
    },
    `recovery-start:${req.id}`,
  );
  await chainService.processPendingJobs(5);

  await prisma.notification.create({
    data: {
      userId: req.requestedBy,
      type: 'WALLET_RECOVERY_STARTED',
      title: 'Wallet recovery cooling-off started (48h)',
      message: `Recovery to ${req.newAddress} has been approved and will execute after ${executeAfter.toISOString()}. Any active wallet can cancel it beforehand.`,
      metadata: { recoveryRequestId: req.id },
    },
  });

  await sendMail({
    to: req.requester.email,
    subject: 'VitaLedger Wallet Recovery Cooling-Off Notice (48 Hours)',
    text: `A wallet recovery request to ${req.newAddress} was approved. It will execute after ${executeAfter.toISOString()} unless cancelled by an active wallet on your account.`,
  });

  return prisma.walletRecoveryRequest.findUniqueOrThrow({ where: { id: req.id } });
}

export async function cancelWalletRecovery(params: {
  userId: string;
  identityId: string | null;
  requestId: string;
}) {
  const req = await prisma.walletRecoveryRequest.findUnique({ where: { id: params.requestId } });
  if (!req) {
    throw new NotFoundError('Wallet recovery request not found');
  }
  if (req.requestedBy !== params.userId && req.identityId !== params.identityId) {
    throw new ForbiddenError('Not authorized to cancel this recovery request');
  }
  if (
    req.status === WalletRecoveryStatus.CANCELLED ||
    req.status === WalletRecoveryStatus.EXECUTED
  ) {
    throw new ConflictError(`Recovery request is already ${req.status}`);
  }

  // Must have at least one active wallet to cancel
  const activeWallet = await prisma.wallet.findFirst({
    where: {
      identityId: req.identityId,
      status: WalletStatus.ACTIVE,
    },
    include: { keyVaultEntry: true },
  });
  if (!activeWallet) {
    throw new ForbiddenError('An active wallet is required to cancel recovery');
  }

  if (
    req.status === WalletRecoveryStatus.APPROVED &&
    activeWallet.type === WalletType.SYSTEM_MANAGED &&
    activeWallet.keyVaultEntry
  ) {
    const contracts = chainService.getContracts(chainService.getProvider());
    if (contracts) {
      const keyBuf = decryptSecretBuffer(activeWallet.keyVaultEntry);
      try {
        const ethWallet = new ethers.Wallet(keyBuf.toString('utf8'), chainService.getProvider());
        await chainService.ensureGasForManagedWallet(ethWallet.address);
        await callContractTx(contracts.identityRegistry.connect(ethWallet), 'cancelRecovery', [
          req.identityId,
        ]);
      } catch {
        // If not yet started on-chain or node unavailable, DB cancellation still applies
      } finally {
        zeroBuffer(keyBuf);
      }
    }
  }

  const cancelled = await prisma.walletRecoveryRequest.update({
    where: { id: req.id },
    data: {
      status: WalletRecoveryStatus.CANCELLED,
      cancelledAt: new Date(),
    },
  });

  await recordAccessLog({
    actorId: params.userId,
    actorIdentityId: params.identityId,
    action: 'WALLET_RECOVERY_CANCELLED',
    outcome: 'ALLOWED',
    details: { recoveryRequestId: req.id },
  });

  return cancelled;
}

export async function processDueWalletRecoveries(): Promise<number> {
  const due = await prisma.walletRecoveryRequest.findMany({
    where: {
      status: WalletRecoveryStatus.APPROVED,
      executeAfter: { lte: new Date() },
    },
  });

  let executed = 0;
  for (const req of due) {
    await chainService.enqueueJob(
      'WALLET_EXECUTE_RECOVERY',
      {
        recoveryRequestId: req.id,
        identityId: req.identityId,
      },
      `recovery-exec:${req.id}`,
    );
    await chainService.processPendingJobs(5);

    const updated = await prisma.walletRecoveryRequest.findUnique({ where: { id: req.id } });
    if (updated?.status === WalletRecoveryStatus.EXECUTED) {
      await prisma.$transaction(async (tx) => {
        await tx.wallet.updateMany({
          where: { identityId: req.identityId, isPrimary: true },
          data: { isPrimary: false },
        });
        const existingWallet = await tx.wallet.findFirst({
          where: { addressLower: req.newAddressLower, status: { not: WalletStatus.REVOKED } },
        });
        if (!existingWallet) {
          await tx.wallet.create({
            data: {
              userId: req.requestedBy,
              identityId: req.identityId,
              address: req.newAddress,
              addressLower: req.newAddressLower,
              type: WalletType.EXTERNAL,
              status: WalletStatus.ACTIVE,
              isPrimary: true,
              label: 'Recovered Wallet',
              chainId: env.CHAIN_ID,
              linkTxHash: updated.txHash,
              linkedAt: new Date(),
              verifiedAt: new Date(),
            },
          });
        }
      });
      executed += 1;
    }
  }
  return executed;
}

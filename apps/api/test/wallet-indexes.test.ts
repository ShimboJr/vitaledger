import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient, WalletStatus, WalletType } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });
dotenv.config();

const prisma = new PrismaClient();

describe('Wallet partial unique indexes (PostgreSQL)', () => {
  const testRunId = Date.now().toString(36);
  const identityA = `0x${'aa'.repeat(30)}${testRunId.slice(-4).padStart(4, '0')}`;
  const identityB = `0x${'bb'.repeat(30)}${testRunId.slice(-4).padStart(4, '0')}`;
  const sharedAddr = '0x1111111111111111111111111111111111111111';
  const sharedAddrLower = sharedAddr.toLowerCase();
  const secondAddr = '0x2222222222222222222222222222222222222222';
  const secondAddrLower = secondAddr.toLowerCase();

  let userAId = '';
  let userBId = '';

  beforeAll(async () => {
    const userA = await prisma.user.create({
      data: {
        email: `wallet-idx-a-${testRunId}@vitaledger.test`,
        passwordHash: 'test-hash-not-used',
        firstName: 'Wallet',
        lastName: 'TesterA',
        role: 'PATIENT',
      },
    });
    const userB = await prisma.user.create({
      data: {
        email: `wallet-idx-b-${testRunId}@vitaledger.test`,
        passwordHash: 'test-hash-not-used',
        firstName: 'Wallet',
        lastName: 'TesterB',
        role: 'PATIENT',
      },
    });
    userAId = userA.id;
    userBId = userB.id;
  }, 30_000);

  afterAll(async () => {
    await prisma.wallet.deleteMany({
      where: { userId: { in: [userAId, userBId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [userAId, userBId] } },
    });
    await prisma.$disconnect();
  }, 30_000);

  it('prevents two non-REVOKED wallets from sharing addressLower across identities', async () => {
    const w1 = await prisma.wallet.create({
      data: {
        userId: userAId,
        identityId: identityA,
        address: sharedAddr,
        addressLower: sharedAddrLower,
        type: WalletType.EXTERNAL,
        status: WalletStatus.ACTIVE,
        isPrimary: true,
        chainId: 31337,
      },
    });

    await expect(
      prisma.wallet.create({
        data: {
          userId: userBId,
          identityId: identityB,
          address: sharedAddr,
          addressLower: sharedAddrLower,
          type: WalletType.EXTERNAL,
          status: WalletStatus.PENDING,
          isPrimary: false,
          chainId: 31337,
        },
      }),
    ).rejects.toThrow();

    // Once revoked, the audit row stays and the address can be re-linked cleanly
    await prisma.wallet.update({
      where: { id: w1.id },
      data: {
        status: WalletStatus.REVOKED,
        revokedAt: new Date(),
        revokeReason: 'Test rotation',
      },
    });

    const w2 = await prisma.wallet.create({
      data: {
        userId: userBId,
        identityId: identityB,
        address: sharedAddr,
        addressLower: sharedAddrLower,
        type: WalletType.EXTERNAL,
        status: WalletStatus.ACTIVE,
        isPrimary: true,
        chainId: 31337,
      },
    });

    expect(w2.id).toBeTruthy();

    // Cleanup for next test
    await prisma.wallet.deleteMany({
      where: { id: { in: [w1.id, w2.id] } },
    });
  }, 30_000);

  it('enforces at most one isPrimary ACTIVE wallet per identityId', async () => {
    const primaryWallet = await prisma.wallet.create({
      data: {
        userId: userAId,
        identityId: identityA,
        address: sharedAddr,
        addressLower: sharedAddrLower,
        type: WalletType.SYSTEM_MANAGED,
        status: WalletStatus.ACTIVE,
        isPrimary: true,
        chainId: 31337,
      },
    });

    // Adding a second isPrimary=true ACTIVE wallet for the same identityId must fail
    await expect(
      prisma.wallet.create({
        data: {
          userId: userAId,
          identityId: identityA,
          address: secondAddr,
          addressLower: secondAddrLower,
          type: WalletType.EXTERNAL,
          status: WalletStatus.ACTIVE,
          isPrimary: true,
          chainId: 31337,
        },
      }),
    ).rejects.toThrow();

    // Adding a secondary (isPrimary=false) ACTIVE wallet for the same identityId succeeds
    const secondaryWallet = await prisma.wallet.create({
      data: {
        userId: userAId,
        identityId: identityA,
        address: secondAddr,
        addressLower: secondAddrLower,
        type: WalletType.EXTERNAL,
        status: WalletStatus.ACTIVE,
        isPrimary: false,
        chainId: 31337,
      },
    });

    expect(secondaryWallet.isPrimary).toBe(false);

    await prisma.wallet.deleteMany({
      where: { id: { in: [primaryWallet.id, secondaryWallet.id] } },
    });
  }, 30_000);
});

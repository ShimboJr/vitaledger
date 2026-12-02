import { ethers } from 'ethers';
import { ConsentScope } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { chainService } from '../services/chain.service.js';

/**
 * Simulates an external wallet (Hardhat test account #6) linking to a patient identity
 * and signing an on-chain EIP-712 consent grant WITHOUT requiring MetaMask.
 *
 * Pre-requisites:
 *   1. Local Hardhat node running (`pnpm chain:node` + `pnpm chain:deploy`)
 *   2. API server running with `FEATURE_EXTERNAL_WALLETS=true` and `MFA_TEST_MODE=true`
 *   3. Database seeded (`pnpm db:seed`)
 */

const API_URL = process.env.API_URL ?? 'http://localhost:4000';
const DEMO_EMAIL = process.env.DEMO_PATIENT_EMAIL ?? 'patient02@demo.vitaledger.org';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'VitaLedger#2026!';
const DEMO_MFA_CODE = process.env.DEMO_MFA_CODE ?? '000000';

// Well-known Hardhat Account #6 (local development ONLY — never use on mainnet)
const EXTERNAL_WALLET_KEY =
  process.env.DEMO_EXTERNAL_PRIVATE_KEY ??
  '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356';

async function apiJson<T>(
  pathname: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`${API_URL}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    throw new Error(`HTTP ${String(res.status)} on ${pathname}: ${JSON.stringify(data)}`);
  }
  return data as T;
}

async function main(): Promise<void> {
  const externalWallet = new ethers.Wallet(EXTERNAL_WALLET_KEY);
  console.log('\n============================================================');
  console.log('VitaLedger External Multi-Wallet Link & Consent Demo');
  console.log('============================================================');
  console.log(`API Target:      ${API_URL}`);
  console.log(`Demo Patient:    ${DEMO_EMAIL}`);
  console.log(`External Wallet: ${externalWallet.address} (Hardhat Account #6)\n`);

  // 1. Login as demo patient (completing MFA challenge with test code when enabled)
  const loginRes = await apiJson<{
    mfaRequired?: boolean;
    mfaChallengeToken?: string;
    accessToken?: string;
    user?: { id: string; email: string; identityId: string | null };
  }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
  });

  let accessToken = loginRes.accessToken;
  if (loginRes.mfaRequired && loginRes.mfaChallengeToken) {
    const mfaLogin = await apiJson<{ accessToken: string }>('/api/v1/auth/login/mfa', {
      method: 'POST',
      body: { mfaChallengeToken: loginRes.mfaChallengeToken, code: DEMO_MFA_CODE },
    });
    accessToken = mfaLogin.accessToken;
  }

  if (!accessToken) {
    throw new Error('Login did not return an accessToken');
  }
  console.log('1. Logged in as patient and completed MFA.');

  // Step-up MFA verify (required within 5 minutes for wallet linking)
  await apiJson('/api/v1/auth/mfa/verify', {
    method: 'POST',
    token: accessToken,
    body: { code: DEMO_MFA_CODE },
  });
  console.log('2. Step-up MFA verified for wallet operations.');

  // 2. Check existing linked wallets
  const { wallets } = await apiJson<{
    wallets: { id: string; address: string; type: string; status: string; isPrimary: boolean }[];
  }>('/api/v1/wallets', { token: accessToken });

  const alreadyLinked = wallets.find(
    (w) =>
      w.address.toLowerCase() === externalWallet.address.toLowerCase() && w.status === 'ACTIVE',
  );

  if (alreadyLinked) {
    console.log(`3. External wallet already ACTIVE (${alreadyLinked.id}); skipping link step.`);
  } else {
    // Request SIWE + EIP-712 LinkWallet challenge
    const challenge = await apiJson<{
      challengeId: string;
      message: string;
      eip712: {
        domain: ethers.TypedDataDomain;
        types: Record<string, ethers.TypedDataField[]>;
        value: Record<string, unknown> & { deadline: number };
      } | null;
    }>('/api/v1/wallets/link/challenge', {
      method: 'POST',
      token: accessToken,
      body: { address: externalWallet.address, chainId: 31337 },
    });

    if (!challenge.eip712) {
      throw new Error('API did not return EIP-712 payload — ensure contracts are deployed.');
    }

    const siweSignature = await externalWallet.signMessage(challenge.message);
    const eip712Signature = await externalWallet.signTypedData(
      challenge.eip712.domain,
      challenge.eip712.types,
      challenge.eip712.value,
    );

    const linked = await apiJson<{
      wallet: { id: string; address: string; status: string; linkTxHash: string | null };
    }>('/api/v1/wallets/link/verify', {
      method: 'POST',
      token: accessToken,
      body: {
        challengeId: challenge.challengeId,
        address: externalWallet.address,
        siweSignature,
        eip712Signature,
        deadline: challenge.eip712.value.deadline,
        label: 'Hardhat External Demo Wallet #6',
      },
    });
    console.log(
      `3. Linked external wallet! walletId=${linked.wallet.id} txHash=${linked.wallet.linkTxHash ?? 'flushing queue...'}`,
    );
  }

  // Ensure any queued WALLET_LINK_BY_RELAYER job is mined on-chain before external-wallet consent
  await prisma.chainJob.deleteMany({
    where: { idempotencyKey: { startsWith: 'seed-' }, status: { not: 'CONFIRMED' } },
  });
  await chainService.processPendingJobs(25);

  // 3. Grant consent signed by the SECOND (external) wallet using EIP-712 GrantConsent
  const drFolake = await prisma.user.findUnique({
    where: { email: 'doctor.eko@demo.vitaledger.org' },
    include: { practitioner: true },
  });
  if (!drFolake?.practitioner) {
    throw new Error('Seeded practitioner doctor.eko@demo.vitaledger.org not found');
  }

  const scopeMask = ConsentScope.VITALS | ConsentScope.LAB | ConsentScope.MEDICATIONS;
  const purpose = 'Multi-wallet external signature demo: endocrine second opinion';

  const prepared = await apiJson<{
    domain: ethers.TypedDataDomain;
    types: Record<string, ethers.TypedDataField[]>;
    value: {
      patientIdentityId: string;
      granteeIdentityId: string;
      scopeMask: number;
      expiresAt: number;
      purposeHash: string;
      nonce: string;
      deadline: number;
    };
  }>('/api/v1/consents/prepare-eip712', {
    method: 'POST',
    token: accessToken,
    body: {
      granteeIdentityId: drFolake.practitioner.identityId,
      scopeMask,
      expiryPreset: '30d',
      purpose,
    },
  });

  const consentSignature = await externalWallet.signTypedData(
    prepared.domain,
    prepared.types,
    prepared.value,
  );

  const consentRes = await apiJson<{
    consent: { id: string; txHash: string | null; grantedBySigner: string | null };
  }>('/api/v1/consents', {
    method: 'POST',
    token: accessToken,
    body: {
      granteeIdentityId: drFolake.practitioner.identityId,
      scopeMask,
      expiryPreset: 'custom',
      expiresAt: prepared.value.expiresAt,
      purpose,
      signingMode: 'EXTERNAL',
      signature: consentSignature,
      signerAddress: externalWallet.address,
      deadline: prepared.value.deadline,
    },
  });

  console.log('4. Consent granted using the SECOND (external) wallet!');
  console.log(`   Consent ID:     ${consentRes.consent.id}`);
  console.log(`   Signer Address: ${consentRes.consent.grantedBySigner ?? externalWallet.address}`);
  console.log(`   On-chain Tx:    ${consentRes.consent.txHash ?? 'pending'}`);
  console.log('\nDemo complete! Both managed and external wallets are now active under the same identityId.\n');
}

main()
  .catch((err: unknown) => {
    console.error('Demo link-wallet script failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });


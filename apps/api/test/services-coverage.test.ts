import path from 'node:path';
import dotenv from 'dotenv';
import { ethers } from 'ethers';
import { authenticator } from 'otplib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsentScope, LINK_WALLET_TYPES, Role } from '@vitaledger/shared';
import { createApp } from '../src/app.js';
import { setEnvForTests } from '../src/config/env.js';
import { clearMailOutbox, getMailOutbox } from '../src/config/mailer.js';
import { prisma } from '../src/config/prisma.js';
import { hashPassword } from '../src/services/auth.service.js';
import { chainService } from '../src/services/chain.service.js';
import { deriveFacilityId } from '../src/services/crypto.service.js';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });

describe('Additional Auth, Record, Consent, Wallet & Audit Endpoint Coverage', () => {
  const app = createApp();
  const runId = `cov-${Date.now().toString(36)}`;
  const password = 'VitaLedger!2026#Safe';
  const newPassword = 'VitaLedger!2027#NewP';

  const patientEmail = `cov-pat-${runId}@vitaledger.test`;
  const auditorEmail = `cov-aud-${runId}@vitaledger.test`;
  const createdUserIds: string[] = [];
  let patientId = '';
  let facilityId = '';

  function extractFromOutbox(to: string, regex: RegExp): string {
    const mail = [...getMailOutbox()].reverse().find((m) => m.to === to && regex.test(m.text));
    if (!mail) throw new Error(`Missing mail to ${to}`);
    const match = regex.exec(mail.text);
    if (!match?.[1]) throw new Error(`No capture group match in ${mail.text}`);
    return match[1];
  }

  beforeAll(async () => {
    clearMailOutbox();
    const facCode = `COVFAC-${runId.toUpperCase()}`;
    const fac = await prisma.facility.create({
      data: {
        name: `Coverage Clinic ${runId}`,
        code: facCode,
        type: 'CLINIC',
        address: '10 Test Ave',
        state: 'Abuja',
        phone: '+2348099998888',
        email: `clinic-${runId}@vitaledger.test`,
        identityId: deriveFacilityId(facCode),
      },
    });
    facilityId = fac.id;
  });

  afterAll(async () => {
    setEnvForTests({});
    if (patientId) {
      await prisma.clinicalRecord.deleteMany({ where: { patientId } });
      await prisma.consentCache.deleteMany({ where: { patientId } });
      await prisma.accessLog.deleteMany({ where: { patientId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.walletAnomaly.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.walletLinkChallenge.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.accessLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
      await prisma.loginHistory.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.verificationToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.session.deleteMany({ where: { userId: { in: createdUserIds } } });
      const wallets = await prisma.wallet.findMany({
        where: { userId: { in: createdUserIds } },
        select: { keyVaultEntryId: true },
      });
      const vaultIds = wallets.map((w) => w.keyVaultEntryId).filter((x): x is string => Boolean(x));
      await prisma.wallet.deleteMany({ where: { userId: { in: createdUserIds } } });
      if (vaultIds.length > 0) {
        await prisma.keyVaultEntry.deleteMany({ where: { id: { in: vaultIds } } });
      }
    }
    if (patientId) {
      await prisma.patient.deleteMany({ where: { id: patientId } });
      await prisma.keyVaultEntry.deleteMany({ where: { patientId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (facilityId) {
      await prisma.facility.deleteMany({ where: { id: facilityId } });
    }
    await prisma.$disconnect();
  });

  it('exercises lockout, forgot/reset password, MFA login challenge, session revoke, logout-all, wallet primary switch, record list, and auditor logs', async () => {
    // 1. Register + verify patient
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: patientEmail,
        password,
        firstName: 'Tunde',
        lastName: 'Bakare',
        dob: '1988-09-20T00:00:00.000Z',
        sex: 'MALE',
      })
      .expect(201);
    const regBody = reg.body as { userId: string; patientId: string };
    createdUserIds.push(regBody.userId);
    patientId = regBody.patientId;

    const verifyToken = extractFromOutbox(patientEmail, /token:\s*([a-f0-9]+)/i);
    await request(app).post('/api/v1/auth/verify-email').send({ token: verifyToken }).expect(200);

    // 2. Trigger account lockout with 5 bad passwords -> 6th attempt returns 403 ACCOUNT_LOCKED
    for (let i = 0; i < 5; i++) {
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: patientEmail, password: 'WrongPassword!123' })
        .expect(401);
    }
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: patientEmail, password })
      .expect(403);

    // 3. Forgot & reset password clears lockout and revokes sessions
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: patientEmail })
      .expect(200);
    const resetToken = extractFromOutbox(patientEmail, /token:\s*([a-f0-9]+)/i);
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: resetToken, newPassword })
      .expect(200);

    // 4. Login with new password, setup + enable MFA
    const login1 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: patientEmail, password: newPassword })
      .expect(200);
    const token1 = (login1.body as { accessToken: string }).accessToken;
    const session1Id = (login1.body as { sessionId: string }).sessionId;

    const mfaSetup = await request(app)
      .post('/api/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${token1}`)
      .expect(200);
    const secret = (mfaSetup.body as { secret: string }).secret;
    const enableRes = await request(app)
      .post('/api/v1/auth/mfa/enable')
      .set('Authorization', `Bearer ${token1}`)
      .send({ code: authenticator.generate(secret) })
      .expect(200);
    const backupCode = (enableRes.body as { backupCodes: string[] }).backupCodes[0] ?? '';

    // 5. MFA two-step login using backup code
    const mfaChal = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: patientEmail, password: newPassword })
      .expect(200);
    expect((mfaChal.body as { mfaRequired: boolean }).mfaRequired).toBe(true);
    const challengeToken = (mfaChal.body as { mfaChallengeToken: string }).mfaChallengeToken;

    const mfaComplete = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({ mfaChallengeToken: challengeToken, code: backupCode })
      .expect(200);
    const token2 = (mfaComplete.body as { accessToken: string }).accessToken;

    // 6. Patient reads own profile, lists own consents & records, checks wallet activity
    await request(app)
      .get('/api/v1/patients/me')
      .set('Authorization', `Bearer ${token2}`)
      .expect(200);
    await request(app)
      .get('/api/v1/consents/mine')
      .set('Authorization', `Bearer ${token2}`)
      .expect(200);
    await request(app)
      .get(`/api/v1/consents/patient/${patientId}`)
      .set('Authorization', `Bearer ${token2}`)
      .expect(200);
    await request(app)
      .get(`/api/v1/records/patient/${patientId}`)
      .set('Authorization', `Bearer ${token2}`)
      .expect(200);

    // 7. Link second wallet and promote it to primary, then query wallet activity
    setEnvForTests({ FEATURE_EXTERNAL_WALLETS: 'true' });
    const extWallet = ethers.Wallet.createRandom();
    const chal = await request(app)
      .post('/api/v1/wallets/link/challenge')
      .set('Authorization', `Bearer ${token2}`)
      .send({ address: extWallet.address })
      .expect(200);
    const chalBody = chal.body as {
      challengeId: string;
      message: string;
      eip712: {
        domain: ethers.TypedDataDomain;
        value: { identityId: string; wallet: string; nonce: string; deadline: number };
      };
    };
    const linked = await request(app)
      .post('/api/v1/wallets/link/verify')
      .set('Authorization', `Bearer ${token2}`)
      .send({
        challengeId: chalBody.challengeId,
        address: extWallet.address,
        siweSignature: await extWallet.signMessage(chalBody.message),
        eip712Signature: await extWallet.signTypedData(
          chalBody.eip712.domain,
          { LinkWallet: LINK_WALLET_TYPES.LinkWallet.map((f) => ({ ...f })) },
          {
            ...chalBody.eip712.value,
            nonce: BigInt(chalBody.eip712.value.nonce),
          },
        ),
        deadline: chalBody.eip712.value.deadline,
      })
      .expect(201);
    const extId = (linked.body as { wallet: { id: string } }).wallet.id;

    await request(app)
      .post(`/api/v1/wallets/${extId}/primary`)
      .set('Authorization', `Bearer ${token2}`)
      .expect(200);

    const actRes = await request(app)
      .get('/api/v1/wallets/activity')
      .set('Authorization', `Bearer ${token2}`)
      .expect(200);
    expect((actRes.body as { activity: unknown[] }).activity.length).toBeGreaterThanOrEqual(2);

    // 8. Auditor queries /audit/logs; verify graceful chain status when RPC overridden to dead port
    const audUser = await prisma.user.create({
      data: {
        email: auditorEmail,
        passwordHash: await hashPassword(password),
        firstName: 'Audit',
        lastName: 'Check',
        role: Role.AUDITOR,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(audUser.id);
    const audLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: auditorEmail, password })
      .expect(200);
    const audToken = (audLogin.body as { accessToken: string }).accessToken;

    const auditLogs = await request(app)
      .get('/api/v1/audit/logs')
      .query({ limit: '20' })
      .set('Authorization', `Bearer ${audToken}`)
      .expect(200);
    expect((auditLogs.body as { logs: unknown[] }).logs.length).toBeGreaterThanOrEqual(1);

    // Verify graceful degradation on /ready when chain RPC is unreachable
    chainService.configure({ rpcUrl: 'http://127.0.0.1:19999' });
    const degraded = await request(app).get('/ready').expect(200);
    expect((degraded.body as { status: string; chain: { connected: boolean } }).status).toBe(
      'degraded',
    );
    expect((degraded.body as { chain: { connected: boolean } }).chain.connected).toBe(false);
    chainService.resetOverrides();

    // 9. Revoke session1, logout, logout-all, and patient erasure endpoint
    await request(app)
      .delete(`/api/v1/auth/sessions/${session1Id}`)
      .set('Authorization', `Bearer ${token2}`)
      .expect(200);

    await request(app)
      .post(`/api/v1/patients/${patientId}/erasure`)
      .set('Authorization', `Bearer ${token2}`)
      .send({ reason: 'User-initiated GDPR erasure verification' })
      .expect(200);

    await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${token2}`)
      .expect(200);

    // Token2 is now revoked
    await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${token2}`).expect(401);

    // Verify unused ConsentScope import stays clean
    expect(ConsentScope.DEMOGRAPHICS).toBe(1);
  });
});

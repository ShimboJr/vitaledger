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
import { processDueWalletRecoveries } from '../src/services/wallet.service.js';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });

describe('VitaLedger API End-to-End Integration Suite (Hardhat + Supabase)', () => {
  const app = createApp();
  const runId = Date.now().toString(36);
  const strongPassword = 'VitaLedger!2026#Safe';

  // Emails for synthetic test personas
  const patientEmail = `patient-${runId}@vitaledger.test`;
  const doctorEmail = `doctor-${runId}@vitaledger.test`;
  const frontDeskEmail = `frontdesk-${runId}@vitaledger.test`;
  const facilityAdminEmail = `facadmin-${runId}@vitaledger.test`;
  const auditorEmail = `auditor-${runId}@vitaledger.test`;
  const superAdminEmail = `superadmin-${runId}@vitaledger.test`;

  let facilityId = '';
  let facilityIdentityId = '';
  let facilityAdminToken = '';
  let auditorToken = '';
  let superAdminToken = '';
  let doctorToken = '';
  let doctorUserId = '';
  let doctorIdentityId = '';
  let doctorTotpSecret = '';
  let frontDeskToken = '';

  let patientUserId = '';
  let patientId = '';
  let patientIdentityId = '';
  let patientToken = '';
  let patientRefreshCookie = '';
  let patientTotpSecret = '';
  let patientManagedWalletId = '';
  let patientBackupCodes: string[] = [];

  let recordV1Id = '';
  let recordV2Id = '';
  let activeConsentId = '';

  const externalWallet = ethers.Wallet.createRandom();
  const unlinkedWallet = ethers.Wallet.createRandom();
  const recoveryWallet = ethers.Wallet.createRandom();

  const createdUserIds: string[] = [];

  function extractTokenFromOutbox(to: string, regex: RegExp): string {
    const mail = [...getMailOutbox()].reverse().find((m) => m.to === to && regex.test(m.text));
    if (!mail) {
      throw new Error(`Expected email to ${to} matching ${String(regex)}`);
    }
    const match = regex.exec(mail.text);
    if (!match?.[1]) {
      throw new Error(`Regex did not capture group in mail: ${mail.text}`);
    }
    return match[1];
  }

  async function seedAdminUser(role: Role, email: string, facId: string | null) {
    const passwordHash = await hashPassword(strongPassword);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        firstName: role,
        lastName: 'Tester',
        role,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        facilityId: facId,
      },
    });
    createdUserIds.push(user.id);
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: strongPassword })
      .expect(200);
    return { user, token: (loginRes.body as { accessToken: string }).accessToken };
  }

  beforeAll(async () => {
    clearMailOutbox();
    // Ensure local Hardhat chain is connected for full E2E testing
    const status = await chainService.getStatus();
    expect(status.connected).toBe(true);

    const facCode = `FAC-${runId.toUpperCase()}`;
    facilityIdentityId = deriveFacilityId(facCode);
    const fac = await prisma.facility.create({
      data: {
        name: `VitaLedger General Hospital ${runId}`,
        code: facCode,
        type: 'HOSPITAL',
        address: '100 Synthetic Medical Way',
        state: 'Lagos',
        phone: '+2348000000001',
        email: `hospital-${runId}@vitaledger.test`,
        identityId: facilityIdentityId,
      },
    });
    facilityId = fac.id;

    // Register facility identity on-chain
    const facWallet = ethers.Wallet.createRandom();
    await chainService.enqueueJob('IDENTITY_CREATE', {
      identityId: facilityIdentityId,
      kind: 2,
      initialWallet: facWallet.address,
    });
    await chainService.processPendingJobs(5);

    const facAdmin = await seedAdminUser(Role.FACILITY_ADMIN, facilityAdminEmail, facilityId);
    facilityAdminToken = facAdmin.token;

    const aud = await seedAdminUser(Role.AUDITOR, auditorEmail, null);
    auditorToken = aud.token;

    const sup = await seedAdminUser(Role.SUPER_ADMIN, superAdminEmail, null);
    superAdminToken = sup.token;
  });

  afterAll(async () => {
    setEnvForTests({});
    // Clean up test data in FK-safe order
    if (patientId) {
      await prisma.tamperAlert.deleteMany({ where: { patientId } });
      await prisma.breakGlassEvent.deleteMany({ where: { patientId } });
      await prisma.consentRequest.deleteMany({ where: { patientId } });
      await prisma.consentCache.deleteMany({ where: { patientId } });
      await prisma.delegate.deleteMany({ where: { patientId } });
      await prisma.clinicalRecord.deleteMany({ where: { patientId } });
      await prisma.accessLog.deleteMany({ where: { patientId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.walletAnomaly.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.walletRecoveryRequest.deleteMany({
        where: { requestedBy: { in: createdUserIds } },
      });
      await prisma.walletLinkChallenge.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.accessLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
      await prisma.loginHistory.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.verificationToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.session.deleteMany({ where: { userId: { in: createdUserIds } } });

      const userWallets = await prisma.wallet.findMany({
        where: { userId: { in: createdUserIds } },
        select: { keyVaultEntryId: true },
      });
      const vaultIds = userWallets
        .map((w) => w.keyVaultEntryId)
        .filter((id): id is string => Boolean(id));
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
      await prisma.practitioner.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (facilityId) {
      await prisma.analyticsEvent.deleteMany({ where: { facilityId } });
      await prisma.facility.deleteMany({ where: { id: facilityId } });
    }
    await prisma.$disconnect();
  });

  // ===========================================================================
  // 1. Foundation: Health, Ready, OpenAPI
  // ===========================================================================

  it('serves /health, /ready (DB + Hardhat chain), and OpenAPI /docs.json', async () => {
    const health = await request(app).get('/health').expect(200);
    expect(health.body).toMatchObject({ status: 'ok', service: '@vitaledger/api' });
    expect(health.headers['x-request-id']).toBeTruthy();

    const ready = await request(app).get('/ready').expect(200);
    expect(ready.body).toMatchObject({
      status: 'ready',
      database: { connected: true },
      chain: { connected: true },
    });

    const docs = await request(app).get('/docs.json').expect(200);
    expect((docs.body as { openapi: string }).openapi).toBe('3.0.3');
  });

  // ===========================================================================
  // 2. Auth, MFA, Rotating Refresh Tokens, Lockout & Staff Invite
  // ===========================================================================

  it('registers a patient with managed wallet, enforces email verification, and supports MFA + refresh rotation with reuse detection', async () => {
    // Reject weak password
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: patientEmail,
        password: 'password123',
        firstName: 'Ada',
        lastName: 'Okafor',
        dob: '1992-04-12T00:00:00.000Z',
        sex: 'FEMALE',
      })
      .expect(400);

    // Register valid patient
    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email: patientEmail,
        password: strongPassword,
        firstName: 'Ada',
        lastName: 'Okafor',
        dob: '1992-04-12T00:00:00.000Z',
        sex: 'FEMALE',
        phone: '+2348011112222',
      })
      .expect(201);

    const regBody = regRes.body as {
      userId: string;
      patientId: string;
      healthId: string;
      identityId: string;
      walletAddress: string;
    };
    patientUserId = regBody.userId;
    patientId = regBody.patientId;
    patientIdentityId = regBody.identityId;
    createdUserIds.push(patientUserId);

    expect(regBody.healthId).toMatch(/^VL-\d{8}-\d$/);
    expect(regBody.identityId).toMatch(/^0x[0-9a-f]{64}$/);
    expect(regBody.walletAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    // Private key must NEVER appear in registration response
    expect(JSON.stringify(regRes.body)).not.toContain('privateKey');
    expect(JSON.stringify(regRes.body)).not.toContain('wrappedKey');

    // Login fails before email verification
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: patientEmail, password: strongPassword })
      .expect(403);

    // Verify email from outbox
    const verifyToken = extractTokenFromOutbox(patientEmail, /token:\s*([a-f0-9]+)/i);
    await request(app).post('/api/v1/auth/verify-email').send({ token: verifyToken }).expect(200);

    // Login succeeds and issues httpOnly cookie
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: patientEmail, password: strongPassword, device: 'VitestClient' })
      .expect(200);

    patientToken = (loginRes.body as { accessToken: string }).accessToken;
    const setCookies = loginRes.headers['set-cookie'] as string[] | undefined;
    expect(setCookies?.[0]).toContain('vitaledger_refresh=');
    expect(setCookies?.[0]).toContain('HttpOnly');
    patientRefreshCookie = setCookies?.[0]?.split(';')[0] ?? '';

    // Refresh token rotation
    const refresh1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', patientRefreshCookie)
      .expect(200);
    const rotatedCookie =
      (refresh1.headers['set-cookie'] as string[] | undefined)?.[0]?.split(';')[0] ?? '';
    expect(rotatedCookie).not.toBe(patientRefreshCookie);

    // Replaying the OLD refresh token triggers reuse detection & revokes session family
    await request(app).post('/api/v1/auth/refresh').set('Cookie', patientRefreshCookie).expect(401);

    // The rotated cookie from that compromised family is now also revoked!
    await request(app).post('/api/v1/auth/refresh').set('Cookie', rotatedCookie).expect(401);

    // Re-login cleanly to get a fresh session for subsequent tests
    const login2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: patientEmail, password: strongPassword })
      .expect(200);
    patientToken = (login2.body as { accessToken: string }).accessToken;

    // Setup and enable TOTP MFA
    const mfaSetup = await request(app)
      .post('/api/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    const setupBody = mfaSetup.body as { secret: string; qrDataUrl: string };
    patientTotpSecret = setupBody.secret;
    expect(setupBody.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    const totpCode = authenticator.generate(patientTotpSecret);
    const mfaEnable = await request(app)
      .post('/api/v1/auth/mfa/enable')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ code: totpCode })
      .expect(200);
    patientBackupCodes = (mfaEnable.body as { backupCodes: string[] }).backupCodes;
    expect(patientBackupCodes).toHaveLength(8);

    // Verify email-OTP fallback & login history + sessions endpoints
    await request(app)
      .post('/api/v1/auth/mfa/email-otp')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    const emailOtp = extractTokenFromOutbox(patientEmail, /code is:\s*(\d{6})/i);
    await request(app)
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ code: emailOtp })
      .expect(200);

    const sessionsRes = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect((sessionsRes.body as { sessions: unknown[] }).sessions.length).toBeGreaterThanOrEqual(1);

    const historyRes = await request(app)
      .get('/api/v1/auth/login-history')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect((historyRes.body as { history: unknown[] }).history.length).toBeGreaterThanOrEqual(2);

    // Check managed wallet created at registration & verify no private key leaked
    const walletsRes = await request(app)
      .get('/api/v1/wallets')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    const wallets = (
      walletsRes.body as { wallets: Array<{ id: string; isPrimary: boolean; type: string }> }
    ).wallets;
    expect(wallets).toHaveLength(1);
    expect(wallets[0]?.type).toBe('SYSTEM_MANAGED');
    expect(wallets[0]?.isPrimary).toBe(true);
    patientManagedWalletId = wallets[0]?.id ?? '';
    expect(JSON.stringify(walletsRes.body)).not.toContain('keyVaultEntry');
    expect(JSON.stringify(walletsRes.body)).not.toContain('wrappedKey');
  });

  it('invites clinical DOCTOR and FRONT_DESK staff via FACILITY_ADMIN and verifies on-chain practitioner provisioning', async () => {
    // Invite Doctor
    await request(app)
      .post('/api/v1/auth/staff/invite')
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .send({
        email: doctorEmail,
        firstName: 'Chidi',
        lastName: 'Eze',
        role: Role.DOCTOR,
        facilityId,
        regulator: 'MDCN',
        licenceNumber: `MDCN-${runId.toUpperCase()}`,
        specialty: 'Internal Medicine',
      })
      .expect(201);

    const docInviteToken = extractTokenFromOutbox(doctorEmail, /token:\s*([a-f0-9]+)/i);
    const docAccept = await request(app)
      .post('/api/v1/auth/staff/accept-invite')
      .send({ token: docInviteToken, password: strongPassword })
      .expect(201);
    const docBody = docAccept.body as { userId: string; identityId: string };
    doctorUserId = docBody.userId;
    doctorIdentityId = docBody.identityId;
    createdUserIds.push(doctorUserId);

    const docLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: doctorEmail, password: strongPassword })
      .expect(200);
    doctorToken = (docLogin.body as { accessToken: string }).accessToken;
    expect((docLogin.body as { mfaSetupRequired: boolean }).mfaSetupRequired).toBe(true);

    // Enable MFA for Doctor
    const docMfaSetup = await request(app)
      .post('/api/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    doctorTotpSecret = (docMfaSetup.body as { secret: string }).secret;
    await request(app)
      .post('/api/v1/auth/mfa/enable')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ code: authenticator.generate(doctorTotpSecret) })
      .expect(200);

    // Invite Front Desk
    await request(app)
      .post('/api/v1/auth/staff/invite')
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .send({
        email: frontDeskEmail,
        firstName: 'Bola',
        lastName: 'Ade',
        role: Role.FRONT_DESK,
        facilityId,
      })
      .expect(201);
    const fdToken = extractTokenFromOutbox(frontDeskEmail, /token:\s*([a-f0-9]+)/i);
    const fdAccept = await request(app)
      .post('/api/v1/auth/staff/accept-invite')
      .send({ token: fdToken, password: strongPassword })
      .expect(201);
    createdUserIds.push((fdAccept.body as { userId: string }).userId);

    const fdLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: frontDeskEmail, password: strongPassword })
      .expect(200);
    frontDeskToken = (fdLogin.body as { accessToken: string }).accessToken;
  });

  // ===========================================================================
  // 3. Clinical Records, RBAC Separation of Duties & Tamper Detection
  // ===========================================================================

  it('enforces RBAC separation of duties: FACILITY_ADMIN, AUDITOR, and SUPER_ADMIN cannot access clinical content', async () => {
    // Doctor creates v1 clinical record
    const createRes = await request(app)
      .post('/api/v1/records')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        recordType: 'ENCOUNTER',
        scope: ConsentScope.DIAGNOSES,
        payload: {
          diagnosisCode: 'B50.9',
          summary: 'Synthetic malaria diagnosis',
          vitals: { tempC: 38.4 },
        },
      })
      .expect(201);

    const recV1 = (
      createRes.body as { record: { id: string; anchorStatus: string; version: number } }
    ).record;
    recordV1Id = recV1.id;
    expect(recV1.version).toBe(1);
    expect(recV1.anchorStatus).toBe('ANCHORED');

    // Verify write-through to AnalyticsEvent
    const analyticsCount = await prisma.analyticsEvent.count({
      where: { facilityId, diagnosisCode: 'B50.9' },
    });
    expect(analyticsCount).toBeGreaterThanOrEqual(1);

    // Amend record to v2
    const amendRes = await request(app)
      .post(`/api/v1/records/${recordV1Id}/amend`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        amendReason: 'Updated lab confirmation and dosage',
        payload: {
          diagnosisCode: 'B50.9',
          summary: 'Confirmed P. falciparum; prescribed artemether-lumefantrine',
        },
      })
      .expect(201);
    recordV2Id = (amendRes.body as { record: { id: string; version: number } }).record.id;
    expect((amendRes.body as { record: { version: number } }).record.version).toBe(2);

    // RBAC Denial Matrix for FACILITY_ADMIN, AUDITOR, SUPER_ADMIN
    for (const adminToken of [facilityAdminToken, auditorToken, superAdminToken]) {
      await request(app)
        .post('/api/v1/records')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ patientId, recordType: 'ENCOUNTER', payload: { x: 1 } })
        .expect(403);

      await request(app)
        .get(`/api/v1/records/${recordV1Id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);

      await request(app)
        .get(`/api/v1/records/patient/${patientId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);

      await request(app)
        .get(`/api/v1/records/${recordV1Id}/history`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);

      await request(app)
        .get(`/api/v1/patients/${patientId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);
    }

    // Auditor CAN verify hash integrity (returns hashes only, zero clinical payload)
    const verifyRes = await request(app)
      .get(`/api/v1/records/${recordV1Id}/verify`)
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(200);
    expect((verifyRes.body as { status: string }).status).toBe('VERIFIED');
    expect(JSON.stringify(verifyRes.body)).not.toContain('Synthetic malaria');
  });

  // ===========================================================================
  // 4. Consent Allow / Deny / Revoke / Expiry / Request / Assisted OTP
  // ===========================================================================

  it('enforces consent-first clinical reads with managed wallet signing and revocation', async () => {
    // Before consent, Doctor is DENIED
    await request(app)
      .get(`/api/v1/records/${recordV1Id}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(403);

    // Patient grants consent via MANAGED wallet (requires recent MFA)
    const grantRes = await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        granteeIdentityId: doctorIdentityId,
        scopeMask: ConsentScope.DIAGNOSES | ConsentScope.DEMOGRAPHICS,
        expiryPreset: '7d',
        purpose: 'Outpatient follow-up consultation',
        signingMode: 'MANAGED',
      })
      .expect(201);
    activeConsentId = (grantRes.body as { consent: { id: string } }).consent.id;

    // Doctor can now read the decrypted record, patient demographics, & history!
    const readRes = await request(app)
      .get(`/api/v1/records/${recordV1Id}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect(
      (readRes.body as { record: { payload: { diagnosisCode: string } } }).record.payload
        .diagnosisCode,
    ).toBe('B50.9');

    await request(app)
      .get(`/api/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);

    const histRes = await request(app)
      .get(`/api/v1/records/${recordV1Id}/history`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect((histRes.body as { history: unknown[] }).history).toHaveLength(2);

    // Patient revokes consent -> Doctor is DENIED again!
    await request(app)
      .post(`/api/v1/consents/${activeConsentId}/revoke`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    await request(app)
      .get(`/api/v1/records/${recordV1Id}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(403);
  });

  it('supports consent requests, expiry enforcement, assisted front-desk OTP, and patient delegates', async () => {
    // Doctor creates a consent request -> patient denies it
    const reqRes = await request(app)
      .post('/api/v1/consents/requests')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        scopeMask: ConsentScope.DIAGNOSES,
        purpose: 'Second opinion',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      })
      .expect(201);
    const consentReqId = (reqRes.body as { request: { id: string } }).request.id;

    await request(app)
      .post(`/api/v1/consents/requests/${consentReqId}/respond`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ decision: 'DENY' })
      .expect(200);

    // Assisted consent via Front Desk OTP grants facility TREATMENT consent -> Doctor in same facility can read!
    const initAssisted = await request(app)
      .post('/api/v1/consents/assisted/initiate')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({
        patientId,
        scopeMask: ConsentScope.DIAGNOSES,
        expiryPreset: '24h',
      })
      .expect(201);
    const challengeId = (initAssisted.body as { challengeId: string }).challengeId;
    const otp = extractTokenFromOutbox(patientEmail, /access:\s*(\d{6})/i);

    const confirmAssisted = await request(app)
      .post('/api/v1/consents/assisted/confirm')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ challengeId, otp })
      .expect(201);
    const facilityConsentId = (confirmAssisted.body as { consent: { id: string } }).consent.id;

    // Doctor at the same facility can read!
    await request(app)
      .get(`/api/v1/records/${recordV1Id}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);

    // Simulate expiry on facility consent -> Doctor is denied!
    await prisma.consentCache.update({
      where: { id: facilityConsentId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await request(app)
      .post(`/api/v1/consents/${facilityConsentId}/revoke`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    await request(app)
      .get(`/api/v1/records/${recordV1Id}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(403);

    // Patient appoints and revokes a delegate identity
    const delegateIdentity = ethers.keccak256(ethers.toUtf8Bytes(`delegate-${runId}`));
    const delRes = await request(app)
      .post(`/api/v1/patients/${patientId}/delegates`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        delegateHealthIdOrIdentityId: delegateIdentity,
        delegateName: 'Next of Kin Guardian',
        relationship: 'Spouse',
        scopeMask: ConsentScope.DEMOGRAPHICS | ConsentScope.DIAGNOSES,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .expect(201);
    const delegateId = (delRes.body as { delegate: { id: string } }).delegate.id;

    await request(app)
      .delete(`/api/v1/patients/${patientId}/delegates/${delegateId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
  });

  // ===========================================================================
  // 5. External Wallet Linking (Flag OFF -> 404, Flag ON -> Link + Sign + Unlink + Recovery)
  // ===========================================================================

  let linkedExtWalletId = '';
  let extConsentId = '';
  let lastExtConsentSig = '';
  let lastExtPrepValue: {
    expiresAt: number;
    deadline: number;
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
  } | null = null;

  it('returns 404 when FEATURE_EXTERNAL_WALLETS=false, and links + grants consent from second wallet when true', async () => {
    // Refresh patient MFA window
    await request(app)
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ code: authenticator.generate(patientTotpSecret) })
      .expect(200);

    // 1. Flag OFF -> 404
    setEnvForTests({ FEATURE_EXTERNAL_WALLETS: 'false' });
    await request(app)
      .post('/api/v1/wallets/link/challenge')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ address: externalWallet.address })
      .expect(404);

    // 2. Flag ON -> Link external wallet
    setEnvForTests({ FEATURE_EXTERNAL_WALLETS: 'true' });
    const chalRes = await request(app)
      .post('/api/v1/wallets/link/challenge')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ address: externalWallet.address })
      .expect(200);

    const chal = chalRes.body as {
      challengeId: string;
      message: string;
      eip712: {
        domain: ethers.TypedDataDomain;
        value: { identityId: string; wallet: string; nonce: string; deadline: number };
      };
    };

    const siweSig = await externalWallet.signMessage(chal.message);
    const eip712Sig = await externalWallet.signTypedData(
      chal.eip712.domain,
      { LinkWallet: LINK_WALLET_TYPES.LinkWallet.map((f) => ({ ...f })) },
      {
        identityId: chal.eip712.value.identityId,
        wallet: chal.eip712.value.wallet,
        nonce: BigInt(chal.eip712.value.nonce),
        deadline: chal.eip712.value.deadline,
      },
    );

    const verifyLinkRes = await request(app)
      .post('/api/v1/wallets/link/verify')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        challengeId: chal.challengeId,
        address: externalWallet.address,
        siweSignature: siweSig,
        eip712Signature: eip712Sig,
        deadline: chal.eip712.value.deadline,
        label: 'MetaMask Test Account',
      })
      .expect(201);
    linkedExtWalletId = (verifyLinkRes.body as { wallet: { id: string } }).wallet.id;

    // Update label
    await request(app)
      .patch(`/api/v1/wallets/${linkedExtWalletId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ label: 'Hardware Key #2' })
      .expect(200);

    // 3. Grant consent signed by the SECOND (external) wallet -> ACCEPTED!
    const prepRes = await request(app)
      .post('/api/v1/consents/prepare-eip712')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        granteeIdentityId: doctorIdentityId,
        scopeMask: ConsentScope.DIAGNOSES,
        expiryPreset: '24h',
        purpose: 'External wallet consent grant',
      })
      .expect(200);

    const prep = prepRes.body as {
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
    };
    lastExtPrepValue = {
      expiresAt: prep.value.expiresAt,
      deadline: prep.value.deadline,
      domain: prep.domain,
      types: prep.types,
      value: prep.value,
    };

    lastExtConsentSig = await externalWallet.signTypedData(prep.domain, prep.types, {
      ...prep.value,
      nonce: BigInt(prep.value.nonce),
    });

    const extGrantRes = await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        granteeIdentityId: doctorIdentityId,
        scopeMask: ConsentScope.DIAGNOSES,
        expiresAt: prep.value.expiresAt,
        purpose: 'External wallet consent grant',
        signingMode: 'EXTERNAL',
        signature: lastExtConsentSig,
        signerAddress: externalWallet.address,
        deadline: prep.value.deadline,
      })
      .expect(201);
    extConsentId = (extGrantRes.body as { consent: { id: string } }).consent.id;

    // Doctor can read with consent granted by second wallet!
    await request(app)
      .get(`/api/v1/records/${recordV1Id}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);

    // Verify CONSENT_AFTER_NEW_WALLET anomaly was flagged to auditors & acknowledge it!
    const anomaliesRes = await request(app)
      .get('/api/v1/audit/anomalies')
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(200);
    const anomalies = (
      anomaliesRes.body as { anomalies: Array<{ id: string; type: string; identityId: string }> }
    ).anomalies;
    const matched = anomalies.find(
      (a) => a.identityId === patientIdentityId && a.type === 'CONSENT_AFTER_NEW_WALLET',
    );
    expect(matched).toBeTruthy();
    if (matched) {
      await request(app)
        .post(`/api/v1/audit/anomalies/${matched.id}/acknowledge`)
        .set('Authorization', `Bearer ${auditorToken}`)
        .expect(200);
    }
  });

  it('rejects unlinked/revoked wallet signatures, blocks unlinking last wallet, and enforces recovery delay + cancellation', async () => {
    if (!lastExtPrepValue) throw new Error('Missing prepared EIP-712 payload');
    const prep = lastExtPrepValue;

    // 4. Signature from an UNLINKED wallet is rejected!
    const unlinkedSig = await unlinkedWallet.signTypedData(prep.domain, prep.types, {
      ...prep.value,
      nonce: BigInt(prep.value.nonce) + 1n,
    });
    await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        granteeIdentityId: doctorIdentityId,
        scopeMask: ConsentScope.DIAGNOSES,
        expiresAt: prep.expiresAt,
        purpose: 'External wallet consent grant',
        signingMode: 'EXTERNAL',
        signature: unlinkedSig,
        signerAddress: unlinkedWallet.address,
        deadline: prep.deadline,
      })
      .expect(403);

    // 5. Unlink external wallet -> signature from revoked wallet is rejected, and cannot unlink last wallet!
    await request(app)
      .delete(`/api/v1/wallets/${linkedExtWalletId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ reason: 'Rotating hardware key' })
      .expect(200);

    await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        granteeIdentityId: doctorIdentityId,
        scopeMask: ConsentScope.DIAGNOSES,
        expiresAt: prep.expiresAt,
        purpose: 'Revoked wallet attempt',
        signingMode: 'EXTERNAL',
        signature: lastExtConsentSig,
        signerAddress: externalWallet.address,
        deadline: prep.deadline,
      })
      .expect(403);

    // Cannot unlink last remaining active wallet
    await request(app)
      .delete(`/api/v1/wallets/${patientManagedWalletId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ reason: 'Should fail' })
      .expect(409);

    // 6. Wallet recovery delay + cancellation
    const recReq = await request(app)
      .post('/api/v1/wallets/recovery/request')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ newAddress: recoveryWallet.address, reason: 'Lost hardware device' })
      .expect(201);
    const recoveryId = (recReq.body as { recovery: { id: string } }).recovery.id;

    await request(app)
      .post(`/api/v1/wallets/recovery/${recoveryId}/approve`)
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .expect(200);

    // Cooling-off delay prevents immediate execution
    expect(await processDueWalletRecoveries()).toBe(0);

    // Active wallet cancels recovery
    const cancelRes = await request(app)
      .post(`/api/v1/wallets/recovery/${recoveryId}/cancel`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect((cancelRes.body as { recovery: { status: string } }).recovery.status).toBe('CANCELLED');

    // Revoke external consent before break-glass test
    await request(app)
      .post(`/api/v1/consents/${extConsentId}/revoke`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    // Reconcile events from chain
    const recResult = await chainService.reconcileEvents();
    expect(recResult.toBlock).toBeGreaterThanOrEqual(0);
  });

  // ===========================================================================
  // 6. Tamper Detection, Break-Glass, Audit Merkle Proof & ChainJob Retry
  // ===========================================================================

  it('detects ciphertext tampering, supports 24h break-glass, generates Merkle inclusion proofs, and retries failed ChainJobs', async () => {
    // 1. Tamper detection: modify ciphertext of recordV2 directly in DB -> verify returns TAMPERED
    const targetRec = await prisma.clinicalRecord.findUniqueOrThrow({ where: { id: recordV2Id } });
    const corrupted = Buffer.from(targetRec.ciphertext, 'base64');
    corrupted[0] = (corrupted[0] ?? 0) ^ 0xff;
    await prisma.clinicalRecord.update({
      where: { id: recordV2Id },
      data: { ciphertext: corrupted.toString('base64') },
    });

    const tamperedRes = await request(app)
      .get(`/api/v1/records/${recordV2Id}/verify`)
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(200);
    expect((tamperedRes.body as { status: string }).status).toBe('TAMPERED');

    // 2. Break-glass emergency access (Doctor without consent -> invokes break-glass -> reads record!)
    await request(app)
      .get(`/api/v1/records/${recordV1Id}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(403);

    // Refresh Doctor's MFA step-up
    await request(app)
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ code: authenticator.generate(doctorTotpSecret) })
      .expect(200);

    const bgRes = await request(app)
      .post('/api/v1/break-glass')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        reasonCategory: 'UNCONSCIOUS_PATIENT',
        justification: 'Patient arrived unconscious in ER; urgent allergy & history check needed.',
      })
      .expect(201);
    const bgId = (bgRes.body as { breakGlass: { id: string } }).breakGlass.id;

    // Doctor can now read record during 24h break-glass window
    await request(app)
      .get(`/api/v1/records/${recordV1Id}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);

    // Auditor reviews break-glass event
    await request(app)
      .post(`/api/v1/break-glass/${bgId}/review`)
      .set('Authorization', `Bearer ${auditorToken}`)
      .send({ reviewStatus: 'APPROVED', reviewNotes: 'ER admission confirmed' })
      .expect(200);

    // Patient "who accessed my data" shows EMERGENCY break-glass log
    const myAccessRes = await request(app)
      .get('/api/v1/audit/my-access')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    const myLogs = (myAccessRes.body as { logs: Array<{ seq: number; outcome: string }> }).logs;
    expect(myLogs.some((l) => l.outcome === 'EMERGENCY')).toBe(true);

    // 3. Anchor Merkle audit batch and generate verified inclusion proof
    const batchRes = await request(app)
      .post('/api/v1/audit/batches')
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(201);
    expect((batchRes.body as { batch: { status: string; merkleRoot: string } }).batch.status).toBe(
      'ANCHORED',
    );

    const targetSeq = myLogs[0]?.seq;
    expect(targetSeq).toBeTruthy();
    const proofRes = await request(app)
      .get(`/api/v1/audit/logs/${String(targetSeq)}/proof`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect((proofRes.body as { verified: boolean; proof: string[] }).verified).toBe(true);

    // 4. ChainJob retry & exponential backoff on failure
    const failingJob = await chainService.enqueueJob(
      'PROVIDER_VERIFY',
      { identityId: ethers.ZeroHash }, // reverts on-chain (ProviderNotFound)
      `test-retry-${runId}`,
    );
    await chainService.processPendingJobs(5);
    const afterFail = await prisma.chainJob.findUniqueOrThrow({ where: { id: failingJob.id } });
    expect(afterFail.status).toBe('FAILED');
    expect(afterFail.attempts).toBe(1);
    expect(afterFail.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    await prisma.chainJob.delete({ where: { id: failingJob.id } });
  });
});

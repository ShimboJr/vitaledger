import path from 'node:path';
import dotenv from 'dotenv';
import { ethers } from 'ethers';
import { authenticator } from 'otplib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsentScope, Role } from '@vitaledger/shared';
import { createApp } from '../src/app.js';
import { clearMailOutbox } from '../src/config/mailer.js';
import { prisma } from '../src/config/prisma.js';
import { hashPassword } from '../src/services/auth.service.js';
import { chainService } from '../src/services/chain.service.js';
import { deriveFacilityId, derivePractitionerId } from '../src/services/crypto.service.js';
import { registerPatientProfile } from '../src/services/patient.service.js';
import { sendUpcomingAppointmentReminders } from '../src/services/scheduling.service.js';
import { provisionManagedWallet } from '../src/services/wallet.service.js';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });

describe('VitaLedger Prompt 03 Clinical & Operational Modules Suite', () => {
  const app = createApp();
  const runId = `p3${Date.now().toString(36)}`;
  const password = 'VitaLedger!2026#Safe';

  let facilityId = '';
  let facilityIdentityId = '';
  let approvedFacilityId = '';

  let superAdminToken = '';
  let facilityAdminToken = '';
  let auditorToken = '';
  let auditorUserId = '';
  let frontDeskToken = '';
  let doctorToken = '';
  let doctorUserId = '';
  let doctorPractitionerId = '';
  let doctorIdentityId = '';
  let doctorWalletAddress = '';
  let doctor2Token = '';
  let doctor2PractitionerId = '';
  let pharmacistToken = '';
  let labSci1Token = '';
  let labSci2Token = '';

  let patientToken = '';
  let patientId = '';
  let patientHealthId = '';
  let patientIdentityId = '';
  let patientTotpSecret = '';
  let duplicatePatientId = '';

  const createdUserIds: string[] = [];
  const createdPatientIds: string[] = [];
  const createdFacilityIds: string[] = [];
  const createdRecordIdsForTamper: string[] = [];

  let sharedPasswordHash = '';

  async function createStaffUserWithWallet(params: {
    role: Role;
    email: string;
    facId: string | null;
    regulator?: 'MDCN' | 'NMCN' | 'PCN' | 'MLSCN';
    licenceNumber?: string;
    specialty?: string;
  }) {
    const user = await prisma.user.create({
      data: {
        email: params.email,
        passwordHash: sharedPasswordHash,
        firstName: params.role,
        lastName: runId,
        role: params.role,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        facilityId: params.facId,
      },
    });
    createdUserIds.push(user.id);

    let practitionerId = '';
    let identityId = '';
    let walletAddress = '';

    if (
      params.facId &&
      [Role.DOCTOR, Role.NURSE, Role.LAB_SCIENTIST, Role.PHARMACIST].includes(params.role)
    ) {
      const pracId = crypto.randomUUID();
      identityId = derivePractitionerId(pracId);
      const prac = await prisma.practitioner.create({
        data: {
          id: pracId,
          userId: user.id,
          identityId,
          regulator: params.regulator ?? 'MDCN',
          licenceNumber: params.licenceNumber ?? `MDCN-${runId.toUpperCase()}`,
          specialty: params.specialty ?? 'General Medicine',
          facilityId: params.facId,
          verifiedStatus: 'ACTIVE',
          verifiedAt: new Date(),
        },
      });
      practitionerId = prac.id;

      const wallet = await provisionManagedWallet({
        userId: user.id,
        identityId,
        isPrimary: true,
        label: 'Primary Managed Wallet',
      });
      walletAddress = wallet.address;

      await chainService.enqueueJob('IDENTITY_CREATE', {
        walletId: wallet.id,
        identityId,
        kind: 1,
        initialWallet: wallet.address,
      });
      await chainService.enqueueJob('PROVIDER_REGISTER', {
        identityId,
        licenceHash: ethers.keccak256(ethers.toUtf8Bytes(prac.licenceNumber)),
        roleType: ethers.keccak256(ethers.toUtf8Bytes(params.role)),
        facilityIdentityId,
      });
      await chainService.enqueueJob('PROVIDER_VERIFY', { identityId });
    }

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: params.email, password })
      .expect(200);

    return {
      user,
      token: (loginRes.body as { accessToken: string }).accessToken,
      practitionerId,
      identityId,
      walletAddress,
    };
  }

  beforeAll(async () => {
    clearMailOutbox();
    // Clear stale failed/pending chain jobs from prior Hardhat resets
    await prisma.chainJob.deleteMany({ where: { status: { in: ['PENDING', 'FAILED'] } } });
    sharedPasswordHash = await hashPassword(password);

    const status = await chainService.getStatus();
    expect(status.connected).toBe(true);

    // Primary test facility
    const facCode = `CLN-${runId.toUpperCase()}`;
    facilityIdentityId = deriveFacilityId(facCode);
    const fac = await prisma.facility.create({
      data: {
        name: `VitaLedger Clinical Hospital ${runId}`,
        code: facCode,
        type: 'HOSPITAL',
        address: '42 Lagos Marina Way',
        state: 'Lagos',
        phone: '+2348099990001',
        email: `clin-${runId}@vitaledger.test`,
        identityId: facilityIdentityId,
        status: 'ACTIVE',
      },
    });
    facilityId = fac.id;
    createdFacilityIds.push(fac.id);

    await chainService.enqueueJob('IDENTITY_CREATE', {
      identityId: facilityIdentityId,
      kind: 2,
      initialWallet: ethers.Wallet.createRandom().address,
    });

    const [sup, facAdmin, aud, fd, doc1, doc2, pharm, lab1, lab2] = await Promise.all([
      createStaffUserWithWallet({
        role: Role.SUPER_ADMIN,
        email: `sup-${runId}@vitaledger.test`,
        facId: null,
      }),
      createStaffUserWithWallet({
        role: Role.FACILITY_ADMIN,
        email: `fadm-${runId}@vitaledger.test`,
        facId: facilityId,
      }),
      createStaffUserWithWallet({
        role: Role.AUDITOR,
        email: `aud-${runId}@vitaledger.test`,
        facId: null,
      }),
      createStaffUserWithWallet({
        role: Role.FRONT_DESK,
        email: `fd-${runId}@vitaledger.test`,
        facId: facilityId,
      }),
      createStaffUserWithWallet({
        role: Role.DOCTOR,
        email: `doc1-${runId}@vitaledger.test`,
        facId: facilityId,
        regulator: 'MDCN',
        licenceNumber: `MDCN1001${runId.slice(-4).toUpperCase()}`,
      }),
      createStaffUserWithWallet({
        role: Role.DOCTOR,
        email: `doc2-${runId}@vitaledger.test`,
        facId: facilityId,
        regulator: 'MDCN',
        licenceNumber: `MDCN2002${runId.slice(-4).toUpperCase()}`,
      }),
      createStaffUserWithWallet({
        role: Role.PHARMACIST,
        email: `pharm-${runId}@vitaledger.test`,
        facId: facilityId,
        regulator: 'PCN',
        licenceNumber: `PCN3003${runId.slice(-4).toUpperCase()}`,
        specialty: 'Clinical Pharmacy',
      }),
      createStaffUserWithWallet({
        role: Role.LAB_SCIENTIST,
        email: `lab1-${runId}@vitaledger.test`,
        facId: facilityId,
        regulator: 'MLSCN',
        licenceNumber: `MLSCN4001${runId.slice(-4).toUpperCase()}`,
        specialty: 'Hematology',
      }),
      createStaffUserWithWallet({
        role: Role.LAB_SCIENTIST,
        email: `lab2-${runId}@vitaledger.test`,
        facId: facilityId,
        regulator: 'MLSCN',
        licenceNumber: `MLSCN4002${runId.slice(-4).toUpperCase()}`,
        specialty: 'Chemical Pathology',
      }),
    ]);

    superAdminToken = sup.token;
    facilityAdminToken = facAdmin.token;
    auditorToken = aud.token;
    auditorUserId = aud.user.id;
    frontDeskToken = fd.token;
    doctorToken = doc1.token;
    doctorUserId = doc1.user.id;
    doctorPractitionerId = doc1.practitionerId;
    doctorIdentityId = doc1.identityId;
    doctorWalletAddress = doc1.walletAddress;
    doctor2Token = doc2.token;
    doctor2PractitionerId = doc2.practitionerId;
    pharmacistToken = pharm.token;
    labSci1Token = lab1.token;
    labSci2Token = lab2.token;

    // Process all enqueued chain registrations in one batch
    await chainService.processPendingJobs(30);

    // Create primary patient user + profile + enable TOTP MFA
    const patEmail = `pat-${runId}@vitaledger.test`;
    const patUser = await prisma.user.create({
      data: {
        email: patEmail,
        passwordHash: sharedPasswordHash,
        firstName: 'Adaeze',
        lastName: `Okonkwo${runId}`,
        role: Role.PATIENT,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(patUser.id);

    const patReg = await registerPatientProfile({
      userId: patUser.id,
      facilityId,
      firstName: 'Adaeze',
      lastName: `Okonkwo${runId}`,
      dob: new Date('1994-05-15T00:00:00.000Z'),
      sex: 'FEMALE',
      phone: `+234803${runId.replace(/[^0-9]/g, '').padEnd(7, '5').slice(0, 7)}`,
      email: patEmail,
      bloodGroup: 'O+',
      genotype: 'AA',
    });
    patientId = patReg.patient.id;
    patientHealthId = patReg.patient.healthId;
    patientIdentityId = patReg.patient.identityId;
    createdPatientIds.push(patientId);

    const patLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: patEmail, password })
      .expect(200);
    patientToken = (patLogin.body as { accessToken: string }).accessToken;

    const mfaSetup = await request(app)
      .post('/api/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    patientTotpSecret = (mfaSetup.body as { secret: string }).secret;

    await request(app)
      .post('/api/v1/auth/mfa/enable')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ code: authenticator.generate(patientTotpSecret) })
      .expect(200);
  });

  afterAll(async () => {
    if (createdPatientIds.length > 0) {
      await prisma.certificate.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.shareLink.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.erasureRequest.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.patientMergeRequest.deleteMany({
        where: {
          OR: [
            { sourcePatientId: { in: createdPatientIds } },
            { targetPatientId: { in: createdPatientIds } },
          ],
        },
      });
      await prisma.dispense.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.labOrder.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.queueEntry.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.appointment.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.document.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.tamperAlert.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.consentRequest.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.consentCache.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.clinicalRecord.deleteMany({ where: { patientId: { in: createdPatientIds } } });
      await prisma.accessLog.deleteMany({ where: { patientId: { in: createdPatientIds } } });
    }
    if (createdFacilityIds.length > 0) {
      await prisma.analyticsEvent.deleteMany({ where: { facilityId: { in: createdFacilityIds } } });
      await prisma.drugStock.deleteMany({ where: { facilityId: { in: createdFacilityIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.accessLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
      await prisma.loginHistory.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.session.deleteMany({ where: { userId: { in: createdUserIds } } });
      const wallets = await prisma.wallet.findMany({
        where: { userId: { in: createdUserIds } },
        select: { keyVaultEntryId: true },
      });
      const walletKvIds = wallets
        .map((w) => w.keyVaultEntryId)
        .filter((id): id is string => Boolean(id));
      await prisma.wallet.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.keyVaultEntry.deleteMany({
        where: {
          OR: [
            ...(walletKvIds.length > 0 ? [{ id: { in: walletKvIds } }] : []),
            ...(createdPatientIds.length > 0 ? [{ patientId: { in: createdPatientIds } }] : []),
          ],
        },
      });
      await prisma.practitioner.deleteMany({ where: { userId: { in: createdUserIds } } });
    }
    if (createdPatientIds.length > 0) {
      await prisma.patient.deleteMany({ where: { id: { in: createdPatientIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (createdFacilityIds.length > 0) {
      await prisma.department.deleteMany({ where: { facilityId: { in: createdFacilityIds } } });
      await prisma.facility.deleteMany({ where: { id: { in: createdFacilityIds } } });
    }
  });

  // ============================================================================
  // 1. Seeded Clinical Lookups
  // ============================================================================
  it('1. serves seeded ICD-10, LOINC, Nigeria drugs, and NPI immunization lookups', async () => {
    const icdHiv = await request(app)
      .get('/api/v1/lookups/icd10?q=B20')
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    const hivItems = (icdHiv.body as { items: Array<{ code: string; isSensitive: boolean }> }).items;
    expect(hivItems.some((c) => c.code === 'B20' && c.isSensitive)).toBe(true);

    const loincHb = await request(app)
      .get('/api/v1/lookups/loinc?q=718-7')
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect((loincHb.body as { items: unknown[] }).items.length).toBeGreaterThan(0);

    const drugs = await request(app)
      .get('/api/v1/lookups/drugs?q=Artemether')
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect((drugs.body as { items: unknown[] }).items.length).toBeGreaterThan(0);

    const imm = await request(app)
      .get('/api/v1/lookups/immunizations')
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect((imm.body as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(20);
  });

  // ============================================================================
  // 2. Patients: Consent-aware search, Duplicates, Merge, Demographics, Emergency QR
  // ============================================================================
  it('2. handles consent-aware patient search, duplicate merge, versioned demographics & emergency QR', async () => {
    // Unconsented doctor search hides PII and flags consentRequired
    const unconsentedSearch = await request(app)
      .get(`/api/v1/patients/search?q=${encodeURIComponent(patientHealthId)}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    const unconsentedItem = (
      unconsentedSearch.body as { items: Array<{ id: string; consentRequired?: boolean; firstName?: string }> }
    ).items.find((i) => i.id === patientId);
    expect(unconsentedItem?.consentRequired).toBe(true);
    expect(unconsentedItem?.firstName).toBeUndefined();

    // Admin roles strictly blocked from patient search
    await request(app)
      .get(`/api/v1/patients/search?q=${encodeURIComponent(patientHealthId)}`)
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .expect(403);

    // Patient grants PRACTITIONER consent to doctor1 (all non-sensitive scopes)
    await request(app)
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ code: authenticator.generate(patientTotpSecret) })
      .expect(200);

    const standardScopes =
      ConsentScope.DEMOGRAPHICS |
      ConsentScope.ALLERGIES |
      ConsentScope.MEDICATIONS |
      ConsentScope.DIAGNOSES |
      ConsentScope.VITALS |
      ConsentScope.LAB |
      ConsentScope.IMAGING |
      ConsentScope.NOTES |
      ConsentScope.IMMUNIZATIONS;

    await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        granteeIdentityId: doctorIdentityId,
        scopeMask: standardScopes,
        expiresAt: Math.floor(Date.now() / 1000) + 86400,
        purpose: 'Direct care by Dr. 1',
      })
      .expect(201);

    // Now doctor1 sees full demographics in search
    const consentedSearch = await request(app)
      .get(`/api/v1/patients/search?q=${encodeURIComponent(patientHealthId)}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    const consentedItem = (
      consentedSearch.body as { items: Array<{ id: string; consentGranted: boolean; firstName?: string }> }
    ).items.find((i) => i.id === patientId);
    expect(consentedItem?.consentGranted).toBe(true);
    expect(consentedItem?.firstName).toBe('Adaeze');

    // Register near-duplicate patient via front desk and detect duplicate
    const dupReg = await request(app)
      .post('/api/v1/patients')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({
        firstName: 'Adaeze',
        lastName: `Okonkwo${runId}`,
        dob: '1994-05-15T00:00:00.000Z',
        sex: 'FEMALE',
        phone: '+2348035555555',
      })
      .expect(201);
    duplicatePatientId = (dupReg.body as { patientId: string }).patientId;
    createdPatientIds.push(duplicatePatientId);

    const dupCheck = await request(app)
      .post('/api/v1/patients/duplicates/check')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({
        firstName: 'Adaeze',
        lastName: `Okonkwo${runId}`,
        dob: '1994-05-15T00:00:00.000Z',
        excludePatientId: duplicatePatientId,
      })
      .expect(200);
    expect(
      (dupCheck.body as { matches: Array<{ patientId: string }> }).matches.some(
        (m) => m.patientId === patientId,
      ),
    ).toBe(true);

    // Merge request workflow
    const mergeCreate = await request(app)
      .post('/api/v1/patients/merge-requests')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({
        primaryPatientId: patientId,
        duplicatePatientId,
        reason: 'Confirmed same DOB and fuzzy name match',
        similarityScore: 0.95,
      })
      .expect(201);
    const mergeId = (mergeCreate.body as { mergeRequest: { id: string } }).mergeRequest.id;

    const mergeApprove = await request(app)
      .post(`/api/v1/patients/merge-requests/${mergeId}/review`)
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .send({ decision: 'APPROVE' })
      .expect(200);
    expect((mergeApprove.body as { mergeRequest: { status: string } }).mergeRequest.status).toBe(
      'MERGED',
    );

    // Versioned demographics update (insurance + nextOfKin)
    const demoUpdate = await request(app)
      .patch(`/api/v1/patients/${patientId}/demographics`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        insurance: { provider: 'NHIA', policyNumber: `NHIA-${runId}`, plan: 'Gold' },
        nextOfKin: { name: 'Chidi Okonkwo', relationship: 'Brother', phone: '+2348031112222' },
      })
      .expect(200);
    expect((demoUpdate.body as { patient: { demographicsVersion: number } }).patient.demographicsVersion).toBe(2);

    // Configure Emergency QR profile & fetch publicly
    const emgUpdate = await request(app)
      .put(`/api/v1/patients/${patientId}/emergency-profile`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        enabled: true,
        includeBloodGroup: true,
        includeGenotype: true,
        includeAllergies: true,
        includeChronicConditions: false,
        emergencyContact: { name: 'Chidi Okonkwo', relationship: 'Brother', phone: '+2348031112222' },
      })
      .expect(200);
    const qrToken = (emgUpdate.body as { qrToken: string }).qrToken;
    expect(qrToken).toMatch(/^emg_/);

    const emgPublic = await request(app).get(`/public/emergency/${qrToken}`).expect(200);
    expect(
      (emgPublic.body as { emergencyProfile: { bloodGroup: string; genotype: string } })
        .emergencyProfile.bloodGroup,
    ).toBe('O+');

    // Verify patient received notification for emergency QR view
    const notifs = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect(
      (notifs.body as { items: Array<{ type: string }> }).items.some(
        (n) => n.type === 'EMERGENCY_PROFILE_VIEWED',
      ),
    ).toBe(true);
  });

  // ============================================================================
  // 3. Encounter Lifecycle (Draft -> Signed Locked -> Amend with authorIdentityId & signerAddress)
  //    + Both Practitioner & Facility Consent Honoured + RBAC Denial
  // ============================================================================
  it('3. enforces encounter draft->signed->amend lifecycle, records authorIdentityId & signerAddress, and honours facility consent', async () => {
    // Separation of duties: FACILITY_ADMIN, AUDITOR, SUPER_ADMIN blocked on clinical endpoints
    for (const adminTok of [facilityAdminToken, auditorToken, superAdminToken]) {
      await request(app)
        .post('/api/v1/encounters')
        .set('Authorization', `Bearer ${adminTok}`)
        .send({
          patientId,
          payload: { chiefComplaint: 'Fever', subjective: '2 days fever' },
        })
        .expect(403);
    }

    // Create draft encounter
    const draftRes = await request(app)
      .post('/api/v1/encounters')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        payload: {
          encounterClass: 'OUTPATIENT',
          chiefComplaint: 'High fever and chills',
          subjective: 'Patient reports 3 days of intermittent fever',
        },
      })
      .expect(201);
    const encounterId = (draftRes.body as { encounter: { id: string; encounterStatus: string } }).encounter.id;
    expect((draftRes.body as { encounter: { encounterStatus: string } }).encounter.encounterStatus).toBe('DRAFT');

    // Update draft while still unlocked
    await request(app)
      .patch(`/api/v1/encounters/${encounterId}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        payload: {
          encounterClass: 'OUTPATIENT',
          chiefComplaint: 'High fever and chills',
          subjective: '3 days fever, headache',
          objective: 'Temp 38.9C, alert',
          assessment: 'Uncomplicated Plasmodium falciparum malaria',
          plan: 'Start ACT and paracetamol',
        },
      })
      .expect(200);

    // Attach VitalSigns with auto-BMI computation (70kg, 175cm -> BMI = 22.9)
    const vitalsRes = await request(app)
      .post(`/api/v1/encounters/${encounterId}/vitals`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        vitals: {
          temperatureC: 38.9,
          systolicBpMmHg: 118,
          diastolicBpMmHg: 76,
          heartRateBpm: 92,
          weightKg: 70,
          heightCm: 175,
        },
      })
      .expect(201);
    expect((vitalsRes.body as { computedBmi: number }).computedBmi).toBe(22.9);

    // Attach Malaria Condition (B50.9) and SENSITIVE HIV Condition (B20)
    await request(app)
      .post(`/api/v1/encounters/${encounterId}/conditions`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        condition: {
          icd10Code: 'B50.9',
          display: 'Plasmodium falciparum malaria',
          clinicalStatus: 'ACTIVE',
          verificationStatus: 'CONFIRMED',
        },
      })
      .expect(201);

    const sensitiveCond = await request(app)
      .post(`/api/v1/encounters/${encounterId}/conditions`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        condition: {
          icd10Code: 'B20',
          display: 'HIV disease',
          clinicalStatus: 'ACTIVE',
          verificationStatus: 'CONFIRMED',
        },
      })
      .expect(201);
    const sensitiveScope = (sensitiveCond.body as { record: { scope: number } }).record.scope;
    expect((sensitiveScope & ConsentScope.SENSITIVE) === ConsentScope.SENSITIVE).toBe(true);

    // Sign & lock encounter
    const signRes = await request(app)
      .post(`/api/v1/encounters/${encounterId}/sign`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({})
      .expect(200);
    const signedEnc = (signRes.body as {
      encounter: {
        id: string;
        encounterStatus: string;
        anchorStatus: string;
        anchoredByIdentityId: string;
        signerAddress: string;
      };
    }).encounter;
    expect(signedEnc.encounterStatus).toBe('SIGNED');
    expect(signedEnc.anchorStatus).toBe('ANCHORED');
    expect(signedEnc.anchoredByIdentityId).toBe(doctorIdentityId);
    expect(signedEnc.signerAddress).toBe(doctorWalletAddress);
    createdRecordIdsForTamper.push(signedEnc.id);

    // Editing signed encounter directly is blocked (locked)
    await request(app)
      .patch(`/api/v1/encounters/${encounterId}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        payload: { chiefComplaint: 'Attempted overwrite', subjective: 'Blocked' },
      })
      .expect(403);

    // Amend signed encounter with reason -> version 2
    const amendRes = await request(app)
      .post(`/api/v1/encounters/${encounterId}/amend`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        amendReason: 'Addendum: added hydration advice and follow-up review',
        payload: {
          encounterClass: 'OUTPATIENT',
          chiefComplaint: 'High fever and chills',
          subjective: '3 days fever, headache',
          objective: 'Temp 38.9C',
          assessment: 'Uncomplicated P. falciparum malaria',
          plan: 'Start ACT, paracetamol, oral fluids, review in 48h',
        },
      })
      .expect(201);
    expect((amendRes.body as { encounter: { version: number } }).encounter.version).toBe(2);

    // Version history shows authorIdentityId and signerAddress on every version!
    const historyRes = await request(app)
      .get(`/api/v1/encounters/${encounterId}/history`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    const history = (historyRes.body as {
      history: Array<{ version: number; authorIdentityId: string; signerAddress: string }>;
    }).history;
    expect(history.length).toBe(2);
    expect(history[0]?.authorIdentityId).toBe(doctorIdentityId);
    expect(history[0]?.signerAddress).toBe(doctorWalletAddress);
    expect(history[1]?.authorIdentityId).toBe(doctorIdentityId);
    expect(history[1]?.signerAddress).toBe(doctorWalletAddress);

    // Doctor 2 initially has NO consent -> blocked 403
    await request(app)
      .get(`/api/v1/encounters/${encounterId}/history`)
      .set('Authorization', `Bearer ${doctor2Token}`)
      .expect(403);

    // Grant FACILITY consent -> Doctor 2 (same facility) is now honoured!
    await request(app)
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ code: authenticator.generate(patientTotpSecret) })
      .expect(200);

    await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        granteeIdentityId: facilityIdentityId,
        scopeMask:
          ConsentScope.DEMOGRAPHICS |
          ConsentScope.NOTES |
          ConsentScope.LAB |
          ConsentScope.IMAGING |
          ConsentScope.DIAGNOSES |
          ConsentScope.ALLERGIES |
          ConsentScope.MEDICATIONS |
          ConsentScope.IMMUNIZATIONS,
        expiresAt: Math.floor(Date.now() / 1000) + 86400,
        purpose: 'Facility-wide clinical care',
      })
      .expect(201);

    await request(app)
      .get(`/api/v1/encounters/${encounterId}/history`)
      .set('Authorization', `Bearer ${doctor2Token}`)
      .expect(200);
  });

  // ============================================================================
  // 4. Pharmacy: Allergy Conflict, Drug-Drug Interaction Override, Dispense & Low-Stock Alert
  // ============================================================================
  it('4. enforces allergy & drug-drug interaction warnings with override, stock decrement & low-stock alerts', async () => {
    // Record Penicillin allergy
    await request(app)
      .post('/api/v1/records')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        recordType: 'AllergyIntolerance',
        scope: ConsentScope.ALLERGIES,
        payload: {
          substance: 'Penicillin',
          category: 'MEDICATION',
          criticality: 'HIGH',
          clinicalStatus: 'ACTIVE',
          reaction: 'Anaphylaxis / urticaria',
          severity: 'SEVERE',
        },
      })
      .expect(201);

    // Prescribing Amoxicillin (ABX-AMX) without overrideReason -> blocked 409!
    const allergyConflict = await request(app)
      .post('/api/v1/pharmacy/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        prescription: {
          drugCode: 'ABX-AMX',
          drugName: 'Amoxicillin',
          dose: '500mg',
          frequency: 'TDS',
          route: 'ORAL',
          durationDays: 5,
          quantity: 15,
        },
      })
      .expect(409);
    expect((allergyConflict.body as { error: { code: string } }).error.code).toBe(
      'CLINICAL_SAFETY_WARNING',
    );

    // Prescribe Warfarin (CV-WRF) cleanly first
    await request(app)
      .post('/api/v1/pharmacy/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        prescription: {
          drugCode: 'CV-WRF',
          drugName: 'Warfarin Sodium',
          dose: '5mg',
          frequency: 'OD',
          route: 'ORAL',
          durationDays: 14,
          quantity: 14,
        },
      })
      .expect(201);

    // Add Aspirin stock batch (quantity 12, reorderLevel 5)
    const stockRes = await request(app)
      .post('/api/v1/pharmacy/stock')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        sku: 'CV-ASA',
        drugName: 'Vasoprin',
        genericName: 'Aspirin (Low Dose)',
        batchNumber: `B-${runId}`,
        quantity: 12,
        unit: 'tablets',
        reorderLevel: 5,
        expiryDate: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .expect(201);
    const stockId = (stockRes.body as { stock: { id: string } }).stock.id;

    // Prescribing Aspirin (CV-ASA) interacts with Warfarin -> blocked 409 without override
    await request(app)
      .post('/api/v1/pharmacy/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        drugStockId: stockId,
        prescription: {
          drugCode: 'CV-ASA',
          drugName: 'Aspirin (Low Dose)',
          dose: '75mg',
          frequency: 'OD',
          route: 'ORAL',
          durationDays: 10,
          quantity: 10,
        },
      })
      .expect(409);

    // With explicit overrideReason -> succeeds & queues PENDING dispense
    const rxWithOverride = await request(app)
      .post('/api/v1/pharmacy/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        drugStockId: stockId,
        prescription: {
          drugCode: 'CV-ASA',
          drugName: 'Aspirin (Low Dose)',
          dose: '75mg',
          frequency: 'OD',
          route: 'ORAL',
          durationDays: 10,
          quantity: 10,
          overrideReason: 'Cardiology specialist co-prescribed with weekly INR monitoring',
        },
      })
      .expect(201);
    const dispenseId = (rxWithOverride.body as { dispense: { id: string } }).dispense.id;

    // Pharmacist dispenses 10 tablets -> stock drops from 12 to 2 (<= reorderLevel 5) -> low-stock alert!
    const dispRes = await request(app)
      .post(`/api/v1/pharmacy/dispenses/${dispenseId}/process`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ decision: 'DISPENSED', drugStockId: stockId })
      .expect(200);
    expect(
      (dispRes.body as { stock: { quantity: number }; lowStockAlertTriggered: boolean }).stock
        .quantity,
    ).toBe(2);
    expect(
      (dispRes.body as { lowStockAlertTriggered: boolean }).lowStockAlertTriggered,
    ).toBe(true);
  });

  // ============================================================================
  // 5. Lab: Order -> Specimen -> Result (Critical Flag) -> Dual Verification -> Publish
  // ============================================================================
  it('5. runs lab workflow with abnormal/critical auto-flag, dual-scientist verify & critical alert', async () => {
    const orderRes = await request(app)
      .post('/api/v1/lab/orders')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ patientId, testCode: '718-7', priority: 'URGENT' })
      .expect(201);
    const orderId = (orderRes.body as { order: { id: string } }).order.id;

    await request(app)
      .post(`/api/v1/lab/orders/${orderId}/collect`)
      .set('Authorization', `Bearer ${labSci1Token}`)
      .send({ specimenId: `EDTA-${runId}` })
      .expect(200);

    await request(app)
      .post(`/api/v1/lab/orders/${orderId}/receive`)
      .set('Authorization', `Bearer ${labSci1Token}`)
      .expect(200);

    // Enter critically low Hemoglobin (5.5 g/dL, criticalLow = 7.0)
    const resEntry = await request(app)
      .post(`/api/v1/lab/orders/${orderId}/result`)
      .set('Authorization', `Bearer ${labSci1Token}`)
      .send({ valueQuantity: 5.5, conclusion: 'Severe anaemia; urgent clinical review advised' })
      .expect(200);
    expect((resEntry.body as { abnormalFlag: boolean; criticalFlag: boolean }).abnormalFlag).toBe(true);
    expect((resEntry.body as { criticalFlag: boolean }).criticalFlag).toBe(true);

    // Scientist #1 cannot self-verify -> 403 DUAL_VERIFICATION_REQUIRED
    await request(app)
      .post(`/api/v1/lab/orders/${orderId}/verify`)
      .set('Authorization', `Bearer ${labSci1Token}`)
      .expect(403);

    // Scientist #2 verifies & publishes -> anchored on-chain + critical alert sent to doctor!
    await request(app)
      .post(`/api/v1/lab/orders/${orderId}/verify`)
      .set('Authorization', `Bearer ${labSci2Token}`)
      .expect(200);

    const pubRes = await request(app)
      .post(`/api/v1/lab/orders/${orderId}/publish`)
      .set('Authorization', `Bearer ${labSci2Token}`)
      .expect(200);
    expect(
      (pubRes.body as { publishedRecord: { anchorStatus: string } }).publishedRecord.anchorStatus,
    ).toBe('ANCHORED');

    const docNotifs = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect(
      (docNotifs.body as { items: Array<{ type: string }> }).items.some(
        (n) => n.type === 'CRITICAL_LAB_VALUE',
      ),
    ).toBe(true);
  });

  // ============================================================================
  // 6. Imaging & Documents: Magic-byte rejection + Encrypted Upload/Preview/Download
  // ============================================================================
  it('6. validates file magic bytes, stores encrypted documents & serves consent-gated preview/download', async () => {
    // Spoofed PDF with invalid magic bytes -> 400
    await request(app)
      .post('/api/v1/documents/upload')
      .set('Authorization', `Bearer ${doctorToken}`)
      .field('patientId', patientId)
      .attach('file', Buffer.from('NOT_A_REAL_PDF_CONTENT'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);

    // Valid PDF magic bytes
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
    const uploadRes = await request(app)
      .post('/api/v1/documents/upload')
      .set('Authorization', `Bearer ${doctorToken}`)
      .field('patientId', patientId)
      .field('modality', 'XRAY')
      .field('bodySite', 'Chest')
      .attach('file', validPdf, { filename: '../chest_xray.pdf', contentType: 'application/pdf' })
      .expect(201);
    const docId = (uploadRes.body as { document: { id: string; fileName: string } }).document.id;
    expect((uploadRes.body as { document: { fileName: string } }).document.fileName).toBe(
      'chest_xray.pdf',
    );

    // Preview returns inline PDF with exact decrypted bytes
    const previewRes = await request(app)
      .get(`/api/v1/documents/${docId}/preview`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect(previewRes.headers['content-disposition']).toContain('inline');
    expect(Buffer.compare(previewRes.body as Buffer, validPdf)).toBe(0);

    // Facility admin blocked from document preview
    await request(app)
      .get(`/api/v1/documents/${docId}/preview`)
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .expect(403);
  });

  // ============================================================================
  // 7. Scheduling (Appointments + Reminder + Triage Walk-in Queue)
  // ============================================================================
  it('7. manages appointment slots, booking, rescheduling, reminders & triage-prioritized queue', async () => {
    const tomorrow = new Date(Date.now() + 12 * 60 * 60 * 1000);
    const slotDate = tomorrow.toISOString().slice(0, 10);

    const slotsRes = await request(app)
      .get(`/api/v1/appointments/slots?practitionerId=${doctorPractitionerId}&date=${slotDate}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect((slotsRes.body as { slots: unknown[] }).slots.length).toBeGreaterThan(10);

    const bookRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        practitionerId: doctorPractitionerId,
        scheduledAt: tomorrow.toISOString(),
        reason: 'Follow-up malaria review',
      })
      .expect(201);
    const apptId = (bookRes.body as { appointment: { id: string } }).appointment.id;

    // Trigger reminder cron helper -> sends APPOINTMENT_REMINDER
    const rem = await sendUpcomingAppointmentReminders();
    expect(rem.remindersSent).toBeGreaterThanOrEqual(1);

    // Reschedule then cancel
    await request(app)
      .patch(`/api/v1/appointments/${apptId}/reschedule`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ scheduledAt: new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString() })
      .expect(200);

    await request(app)
      .post(`/api/v1/appointments/${apptId}/cancel`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);

    // Walk-in triage queue: NORMAL checked in first, EMERGENCY second -> EMERGENCY appears first!
    await request(app)
      .post('/api/v1/queue/check-in')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ patientId, priority: 'NORMAL' })
      .expect(201);

    await request(app)
      .post('/api/v1/queue/check-in')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ patientId: duplicatePatientId, priority: 'EMERGENCY' })
      .expect(201);

    const queueRes = await request(app)
      .get('/api/v1/queue')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .expect(200);
    const queue = (queueRes.body as { items: Array<{ priority: string }> }).items;
    expect(queue[0]?.priority).toBe('EMERGENCY');
  });

  // ============================================================================
  // 8. Certificates + Anonymous Public Verify & Share Links
  // ============================================================================
  it('8. issues anchored medical certificates with anonymous public verification and expiring share links', async () => {
    const certRes = await request(app)
      .post('/api/v1/certificates')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        certificate: {
          certificateType: 'SICK_LEAVE',
          validFrom: new Date().toISOString(),
          validUntil: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
          daysOff: 3,
          recommendation: 'Rest advised for 3 days following acute febrile illness.',
          fitForDuty: false,
        },
      })
      .expect(201);
    const qrPayload = (certRes.body as { qrPayload: { verificationCode: string; recordHash: string } })
      .qrPayload;

    // Public verification by code: NO patient identity anywhere in response!
    const pubVerify = await request(app)
      .get(`/public/verify/${qrPayload.verificationCode}`)
      .expect(200);
    const verifyBodyStr = JSON.stringify(pubVerify.body);
    expect((pubVerify.body as { verified: boolean; anchorStatus: string }).verified).toBe(true);
    expect((pubVerify.body as { anchorStatus: string }).anchorStatus).toBe('ANCHORED');
    expect(verifyBodyStr).not.toContain('Adaeze');
    expect(verifyBodyStr).not.toContain(patientHealthId);
    expect(verifyBodyStr).not.toContain(patientId);
    expect(verifyBodyStr).not.toContain(patientIdentityId);

    // Public verification by contentHash
    const hashVerify = await request(app)
      .post('/public/verify-hash')
      .send({ contentHash: qrPayload.recordHash })
      .expect(200);
    expect((hashVerify.body as { verified: boolean }).verified).toBe(true);

    // Patient creates Share Link with maxViews = 1
    const shareRes = await request(app)
      .post('/api/v1/share-links')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        scopes: ConsentScope.NOTES | ConsentScope.DIAGNOSES,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        maxViews: 1,
      })
      .expect(201);
    const shareToken = (shareRes.body as { token: string }).token;

    // First view succeeds
    const view1 = await request(app).get(`/public/share/${shareToken}`).expect(200);
    expect((view1.body as { viewsRemaining: number; records: unknown[] }).viewsRemaining).toBe(0);
    expect((view1.body as { records: unknown[] }).records.length).toBeGreaterThan(0);

    // Second view blocked (exhausted)
    await request(app).get(`/public/share/${shareToken}`).expect(403);
  });

  // ============================================================================
  // 9. Interop (FHIR R4 Read, Bundle/PDF Export, Bundle Import) & Reports (k >= 5)
  // ============================================================================
  it('9. supports consent-gated FHIR R4 endpoints, Bundle/PDF export, FHIR import, and k>=5 report suppression', async () => {
    // FHIR R4 Patient & Condition read
    const fhirPat = await request(app)
      .get(`/fhir/Patient/${patientId}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect((fhirPat.body as { resourceType: string }).resourceType).toBe('Patient');

    const fhirCond = await request(app)
      .get(`/fhir/Condition?patient=${patientId}`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .expect(200);
    expect((fhirCond.body as { resourceType: string; total: number }).resourceType).toBe('Bundle');
    expect((fhirCond.body as { total: number }).total).toBeGreaterThanOrEqual(1);

    // Admin blocked from FHIR
    await request(app)
      .get(`/fhir/Patient/${patientId}`)
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(403);

    // Export FHIR Bundle & human-readable PDF
    const exportBundle = await request(app)
      .get(`/api/v1/interop/export/fhir/${patientId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect((exportBundle.body as { resourceType: string; total: number }).total).toBeGreaterThan(2);

    const exportPdf = await request(app)
      .get(`/api/v1/interop/export/pdf/${patientId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    expect((exportPdf.body as Buffer).subarray(0, 4).toString('utf8')).toBe('%PDF');

    // Import FHIR Bundle (facility onboarding) -> encrypted & anchored via RecordService
    const importRes = await request(app)
      .post('/api/v1/interop/import/fhir')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patientId,
        bundle: {
          resourceType: 'Bundle',
          entry: [
            {
              resource: {
                resourceType: 'Immunization',
                vaccineCode: { coding: [{ code: 'YF', display: 'Yellow Fever Vaccine' }] },
                lotNumber: `LOT-${runId}`,
                occurrenceDateTime: new Date().toISOString(),
              },
            },
          ],
        },
      })
      .expect(201);
    expect((importRes.body as { importedCount: number }).importedCount).toBe(1);

    // Reports k >= 5 suppression test: seed 3 rare code events (<5, suppressed) + 6 common code events (>=5, visible)
    const rareCode = `RARE_${runId}`;
    const commonCode = `COMM_${runId}`;
    await prisma.analyticsEvent.createMany({
      data: [
        ...Array.from({ length: 3 }, () => ({
          facilityId,
          diagnosisCode: rareCode,
          ageBand: '30-39',
          sex: 'FEMALE' as const,
          eventType: 'Condition',
          occurredAt: new Date(),
        })),
        ...Array.from({ length: 6 }, () => ({
          facilityId,
          diagnosisCode: commonCode,
          ageBand: '30-39',
          sex: 'FEMALE' as const,
          eventType: 'Condition',
          occurredAt: new Date(),
        })),
      ],
    });

    const reportRes = await request(app)
      .get('/api/v1/reports/analytics')
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .expect(200);
    const topDiag = (
      reportRes.body as { topDiagnoses: { items: Array<{ diagnosisCode: string; count: number }>; suppressedGroups: number } }
    ).topDiagnoses;
    expect(topDiag.items.some((d) => d.diagnosisCode === commonCode && d.count === 6)).toBe(true);
    expect(topDiag.items.some((d) => d.diagnosisCode === rareCode)).toBe(false);
    expect(topDiag.suppressedGroups).toBeGreaterThanOrEqual(1);
  });

  // ============================================================================
  // 10. Erasure/Restriction, Admin Platform, Chain Explorer, Tamper Scan & Auditor Anomalies
  // ============================================================================
  it('10. executes erasure review, admin facility/provider/pause controls, chain explorer, integrity scan tamper test & anomaly rules', async () => {
    // 10a. Admin creates & approves new facility (registers on-chain)
    const newFac = await request(app)
      .post('/api/v1/admin/facilities')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: `Abuja Specialty Clinic ${runId}`,
        code: `ABJ-${runId.toUpperCase()}`,
        type: 'CLINIC',
        address: '10 Wuse II',
        state: 'FCT',
        phone: '+2348090001122',
        email: `abj-${runId}@vitaledger.test`,
      })
      .expect(201);
    approvedFacilityId = (newFac.body as { facility: { id: string } }).facility.id;
    createdFacilityIds.push(approvedFacilityId);

    const approveFac = await request(app)
      .post(`/api/v1/admin/facilities/${approvedFacilityId}/approve`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect((approveFac.body as { facility: { status: string } }).facility.status).toBe('ACTIVE');

    // 10b. Practitioner suspend & reactivate reflected on-chain
    await request(app)
      .post(`/api/v1/admin/practitioners/${doctor2PractitionerId}/suspend`)
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/practitioners/${doctor2PractitionerId}/reactivate`)
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .expect(200);

    // 10c. Contract pause & unpause for RecordRegistry (SUPER_ADMIN)
    await request(app)
      .post('/api/v1/admin/contracts/RecordRegistry/pause')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);

    const pausedList = await request(app)
      .get('/api/v1/admin/contracts')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);
    expect(
      (pausedList.body as { contracts: Array<{ name: string; paused: boolean }> }).contracts.find(
        (c) => c.name === 'RecordRegistry',
      )?.paused,
    ).toBe(true);

    await request(app)
      .post('/api/v1/admin/contracts/RecordRegistry/unpause')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(200);

    // 10d. Chain Explorer API (blocks, events, records, identity lookup with wallets)
    const blocksRes = await request(app)
      .get('/api/v1/explorer/blocks?limit=5')
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(200);
    expect((blocksRes.body as { blocks: unknown[] }).blocks.length).toBeGreaterThan(0);

    const idLookup = await request(app)
      .get(`/api/v1/explorer/identities/${doctorIdentityId}`)
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(200);
    expect(
      (idLookup.body as { dbWallets: Array<{ address: string }>; onChain: { activeWallets: string[] } })
        .onChain.activeWallets,
    ).toContain(doctorWalletAddress);

    // 10e. Integrity scan tamper test: tamper ciphertext of an anchored record -> detects TAMPERED & creates TamperAlert!
    const targetRecordId = createdRecordIdsForTamper[0];
    expect(targetRecordId).toBeTruthy();
    await prisma.clinicalRecord.update({
      where: { id: targetRecordId },
      data: { ciphertext: 'VGFtcGVyZWRDaXBoZXJ0ZXh0MTIzNDU2Nzg=' },
    });

    const scanRes = await request(app)
      .post('/api/v1/admin/integrity-scan?limit=25')
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(200);
    expect((scanRes.body as { tampered: number; tamperedRecordIds: string[] }).tampered).toBeGreaterThanOrEqual(1);
    expect(
      (scanRes.body as { tamperedRecordIds: string[] }).tamperedRecordIds,
    ).toContain(targetRecordId);

    const audNotifs = await prisma.notification.findMany({
      where: { userId: auditorUserId, type: 'TAMPER_ALERT' },
    });
    expect(audNotifs.length).toBeGreaterThanOrEqual(1);

    // 10f. Auditor anomaly rules scan (seed repeated denials for doctorUserId)
    await prisma.accessLog.createMany({
      data: Array.from({ length: 5 }, () => ({
        actorId: doctorUserId,
        patientId,
        action: 'RECORD_READ',
        outcome: 'DENIED',
      })),
    });
    const anomalyScan = await request(app)
      .get('/api/v1/audit/anomalies/scan?denialsThreshold=5')
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(200);
    expect(
      (anomalyScan.body as { findings: Array<{ rule: string }> }).findings.some(
        (f) => f.rule === 'REPEATED_DENIALS',
      ),
    ).toBe(true);

    // 10g. Patient submits RESTRICT erasure request -> Facility Admin reviews (zero clinical content) & approves
    await request(app)
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ code: authenticator.generate(patientTotpSecret) })
      .expect(200);

    const erReq = await request(app)
      .post('/api/v1/erasure-requests')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        patientId,
        type: 'RESTRICT',
        reason: 'Temporarily restricting processing under NDPR',
      })
      .expect(201);
    const erasureId = (erReq.body as { request: { id: string } }).request.id;

    const erList = await request(app)
      .get('/api/v1/erasure-requests')
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .expect(200);
    expect(JSON.stringify(erList.body)).not.toContain('Plasmodium');

    const erApprove = await request(app)
      .post(`/api/v1/erasure-requests/${erasureId}/review`)
      .set('Authorization', `Bearer ${facilityAdminToken}`)
      .send({ decision: 'APPROVE', legalRetentionNote: 'Restricted per NDPR; statutory 7y retention active' })
      .expect(200);
    expect((erApprove.body as { request: { status: string } }).request.status).toBe('APPROVED');
  });
});


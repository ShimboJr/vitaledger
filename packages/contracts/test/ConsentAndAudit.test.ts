import { expect } from 'chai';
import { ethers } from 'hardhat';
import { loadFixture, time } from '@nomicfoundation/hardhat-toolbox/network-helpers';
import { deployVitaLedgerFixture, idOf, signGrantConsent, signLinkWallet } from './helpers/fixture';

describe('ConsentManager & AccessAudit', () => {
  const PATIENT_ID = idOf('PATIENT:VL-0001');
  const DOCTOR_ID = idOf('PRACTITIONER:doc-1');
  const FACILITY_ID = idOf('FACILITY:fac-1');
  const DELEGATE_ID = idOf('PATIENT:VL-DELEGATE');
  const PURPOSE_HASH = idOf('OUTPATIENT_CONSULTATION');
  const SCOPE_DIAG_LAB = 8 | 32; // DIAGNOSES | LAB

  async function setupConsentFixture() {
    const base = await deployVitaLedgerFixture();
    const {
      identityRegistry,
      providerRegistry,
      patientRegistry,
      registrar,
      regulator,
      relayer,
      patientWallet1,
      patientWallet2,
      doctorWallet1,
      facilityWallet1,
      delegateWallet1,
      chainId,
    } = base;

    await patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address);
    await identityRegistry.connect(registrar).createIdentity(DOCTOR_ID, 1, doctorWallet1.address);
    await identityRegistry
      .connect(registrar)
      .createIdentity(FACILITY_ID, 2, facilityWallet1.address);
    await identityRegistry
      .connect(registrar)
      .createIdentity(DELEGATE_ID, 0, delegateWallet1.address);

    await providerRegistry
      .connect(regulator)
      .registerProvider(DOCTOR_ID, idOf('MDCN:101'), idOf('DOCTOR'), FACILITY_ID);
    await providerRegistry.connect(regulator).verifyProvider(DOCTOR_ID);

    // Link patientWallet2 as a SECOND wallet for PATIENT_ID
    const idAddr = await identityRegistry.getAddress();
    const nonce = await identityRegistry.nonces(PATIENT_ID);
    const deadline = (await time.latest()) + 3600;
    const sig = await signLinkWallet(patientWallet2, idAddr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      nonce,
      deadline,
    });
    await identityRegistry
      .connect(relayer)
      .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig);

    return base;
  }

  describe('ConsentManager', () => {
    it('grants consent from primary wallet and resolves practitioner or facility scope', async () => {
      const { consentManager, patientWallet1 } = await loadFixture(setupConsentFixture);
      const expiresAt = (await time.latest()) + 86400;

      await expect(
        consentManager
          .connect(patientWallet1)
          .grantConsent(PATIENT_ID, DOCTOR_ID, SCOPE_DIAG_LAB, expiresAt, PURPOSE_HASH),
      )
        .to.emit(consentManager, 'ConsentGranted')
        .withArgs(
          PATIENT_ID,
          DOCTOR_ID,
          SCOPE_DIAG_LAB,
          expiresAt,
          PURPOSE_HASH,
          patientWallet1.address,
        );

      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 8)).to.equal(true);
      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 32)).to.equal(
        true,
      );
      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 512)).to.equal(
        false,
      );
    });

    it('grants consent from a SECOND linked wallet of the patient', async () => {
      const { consentManager, patientWallet2 } = await loadFixture(setupConsentFixture);
      const expiresAt = (await time.latest()) + 86400;

      await expect(
        consentManager
          .connect(patientWallet2)
          .grantConsent(PATIENT_ID, FACILITY_ID, 1 | 16, expiresAt, PURPOSE_HASH),
      )
        .to.emit(consentManager, 'ConsentGranted')
        .withArgs(PATIENT_ID, FACILITY_ID, 1 | 16, expiresAt, PURPOSE_HASH, patientWallet2.address);

      // Facility-level consent covers practitioner within that facility
      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 16)).to.equal(
        true,
      );
    });

    it('rejects consent granted from an unlinked wallet', async () => {
      const { consentManager, stranger } = await loadFixture(setupConsentFixture);
      const expiresAt = (await time.latest()) + 86400;

      await expect(
        consentManager
          .connect(stranger)
          .grantConsent(PATIENT_ID, DOCTOR_ID, SCOPE_DIAG_LAB, expiresAt, PURPOSE_HASH),
      ).to.be.revertedWithCustomError(consentManager, 'UnauthorizedCaller');
    });

    it('allows an active delegate wallet to grant and revoke consent', async () => {
      const { consentManager, patientRegistry, patientWallet1, delegateWallet1 } =
        await loadFixture(setupConsentFixture);

      const delExpiry = (await time.latest()) + 86400;
      await patientRegistry.connect(patientWallet1).setDelegate(PATIENT_ID, DELEGATE_ID, delExpiry);

      const consentExpiry = (await time.latest()) + 43200;
      await expect(
        consentManager
          .connect(delegateWallet1)
          .grantConsent(PATIENT_ID, DOCTOR_ID, 8, consentExpiry, PURPOSE_HASH),
      )
        .to.emit(consentManager, 'ConsentGranted')
        .withArgs(PATIENT_ID, DOCTOR_ID, 8, consentExpiry, PURPOSE_HASH, delegateWallet1.address);

      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 8)).to.equal(true);

      await expect(
        consentManager.connect(delegateWallet1).revokeConsent(PATIENT_ID, DOCTOR_ID),
      ).to.emit(consentManager, 'ConsentRevoked');

      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 8)).to.equal(
        false,
      );
    });

    it('accepts grantConsentWithSig from any linked wallet and rejects wrong signer/replay/expiry', async () => {
      const { consentManager, patientWallet2, stranger, relayer, chainId } =
        await loadFixture(setupConsentFixture);
      const cmAddr = await consentManager.getAddress();
      const expiresAt = (await time.latest()) + 86400;
      const deadline = (await time.latest()) + 3600;
      const nonce = await consentManager.nonces(PATIENT_ID);

      // Unlinked signer fails
      const strangerSig = await signGrantConsent(stranger, cmAddr, chainId, {
        patientIdentityId: PATIENT_ID,
        granteeIdentityId: DOCTOR_ID,
        scopeMask: SCOPE_DIAG_LAB,
        expiresAt,
        purposeHash: PURPOSE_HASH,
        nonce,
        deadline,
      });
      await expect(
        consentManager
          .connect(relayer)
          .grantConsentWithSig(
            PATIENT_ID,
            DOCTOR_ID,
            SCOPE_DIAG_LAB,
            expiresAt,
            PURPOSE_HASH,
            deadline,
            stranger.address,
            strangerSig,
          ),
      ).to.be.revertedWithCustomError(consentManager, 'UnauthorizedCaller');

      // Wrong signature for claimed linked wallet fails
      await expect(
        consentManager
          .connect(relayer)
          .grantConsentWithSig(
            PATIENT_ID,
            DOCTOR_ID,
            SCOPE_DIAG_LAB,
            expiresAt,
            PURPOSE_HASH,
            deadline,
            patientWallet2.address,
            strangerSig,
          ),
      ).to.be.revertedWithCustomError(consentManager, 'InvalidSignature');

      // Valid signature from second linked wallet succeeds
      const validSig = await signGrantConsent(patientWallet2, cmAddr, chainId, {
        patientIdentityId: PATIENT_ID,
        granteeIdentityId: DOCTOR_ID,
        scopeMask: SCOPE_DIAG_LAB,
        expiresAt,
        purposeHash: PURPOSE_HASH,
        nonce,
        deadline,
      });
      await expect(
        consentManager
          .connect(relayer)
          .grantConsentWithSig(
            PATIENT_ID,
            DOCTOR_ID,
            SCOPE_DIAG_LAB,
            expiresAt,
            PURPOSE_HASH,
            deadline,
            patientWallet2.address,
            validSig,
          ),
      )
        .to.emit(consentManager, 'ConsentGranted')
        .withArgs(
          PATIENT_ID,
          DOCTOR_ID,
          SCOPE_DIAG_LAB,
          expiresAt,
          PURPOSE_HASH,
          patientWallet2.address,
        );

      // Replayed signature (same nonce) fails
      await expect(
        consentManager
          .connect(relayer)
          .grantConsentWithSig(
            PATIENT_ID,
            DOCTOR_ID,
            SCOPE_DIAG_LAB,
            expiresAt,
            PURPOSE_HASH,
            deadline,
            patientWallet2.address,
            validSig,
          ),
      ).to.be.revertedWithCustomError(consentManager, 'InvalidSignature');

      // Expired deadline fails
      const expired = (await time.latest()) - 5;
      const nonce2 = await consentManager.nonces(PATIENT_ID);
      const expiredSig = await signGrantConsent(patientWallet2, cmAddr, chainId, {
        patientIdentityId: PATIENT_ID,
        granteeIdentityId: DOCTOR_ID,
        scopeMask: SCOPE_DIAG_LAB,
        expiresAt,
        purposeHash: PURPOSE_HASH,
        nonce: nonce2,
        deadline: expired,
      });
      await expect(
        consentManager
          .connect(relayer)
          .grantConsentWithSig(
            PATIENT_ID,
            DOCTOR_ID,
            SCOPE_DIAG_LAB,
            expiresAt,
            PURPOSE_HASH,
            expired,
            patientWallet2.address,
            expiredSig,
          ),
      ).to.be.revertedWithCustomError(consentManager, 'DeadlineExpired');
    });

    it('invalidates expired consents', async () => {
      const { consentManager, patientWallet1 } = await loadFixture(setupConsentFixture);
      const expiresAt = (await time.latest()) + 600;

      await consentManager
        .connect(patientWallet1)
        .grantConsent(PATIENT_ID, DOCTOR_ID, SCOPE_DIAG_LAB, expiresAt, PURPOSE_HASH);

      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 8)).to.equal(true);
      await time.increase(601);
      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 8)).to.equal(
        false,
      );
    });

    it('preserves consents across wallet unlinking, primary rotation, and 48h recovery', async () => {
      const {
        consentManager,
        identityRegistry,
        recovery,
        patientWallet1,
        patientWallet2,
        patientWallet3,
      } = await loadFixture(setupConsentFixture);

      const expiresAt = (await time.latest()) + 10 * 86400;
      await consentManager
        .connect(patientWallet1)
        .grantConsent(PATIENT_ID, DOCTOR_ID, SCOPE_DIAG_LAB, expiresAt, PURPOSE_HASH);

      // Unlink original primary wallet (patientWallet1), promoting patientWallet2
      await identityRegistry
        .connect(patientWallet2)
        .unlinkPrimaryWallet(PATIENT_ID, patientWallet1.address, patientWallet2.address);
      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 8)).to.equal(true);

      // Execute 48h recovery to patientWallet3
      await identityRegistry.connect(recovery).startRecovery(PATIENT_ID, patientWallet3.address);
      await time.increase(48 * 3600 + 1);
      await identityRegistry.connect(recovery).executeRecovery(PATIENT_ID);

      // Consent survives because it is keyed by patientIdentityId!
      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 8)).to.equal(true);

      // New recovered wallet can now revoke the consent
      await consentManager.connect(patientWallet3).revokeConsent(PATIENT_ID, DOCTOR_ID);
      expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 8)).to.equal(
        false,
      );
    });

    it('handles requestAccess and 24-hour emergency break-glass access', async () => {
      const { consentManager, providerRegistry, regulator, doctorWallet1, stranger } =
        await loadFixture(setupConsentFixture);

      await expect(
        consentManager.connect(stranger).requestAccess(PATIENT_ID, 8, PURPOSE_HASH),
      ).to.be.revertedWithCustomError(consentManager, 'UnauthorizedCaller');

      await expect(consentManager.connect(doctorWallet1).requestAccess(PATIENT_ID, 8, PURPOSE_HASH))
        .to.emit(consentManager, 'AccessRequested')
        .withArgs(PATIENT_ID, DOCTOR_ID, 8, PURPOSE_HASH, doctorWallet1.address);

      const justHash = idOf('ER_UNCONSCIOUS_PATIENT');
      await expect(
        consentManager.connect(stranger).emergencyAccess(PATIENT_ID, justHash),
      ).to.be.revertedWithCustomError(consentManager, 'UnauthorizedCaller');

      await expect(
        consentManager.connect(doctorWallet1).emergencyAccess(PATIENT_ID, ethers.ZeroHash),
      ).to.be.revertedWithCustomError(consentManager, 'ZeroJustificationHash');

      await expect(
        consentManager.connect(doctorWallet1).emergencyAccess(PATIENT_ID, justHash),
      ).to.emit(consentManager, 'BreakGlass');
      expect(await consentManager.hasEmergencyAccess(PATIENT_ID, DOCTOR_ID)).to.equal(true);

      await time.increase(24 * 3600 + 1);
      expect(await consentManager.hasEmergencyAccess(PATIENT_ID, DOCTOR_ID)).to.equal(false);

      // Suspended provider cannot trigger emergency access
      await providerRegistry.connect(regulator).suspendProvider(DOCTOR_ID, idOf('SUSPENDED'));
      await expect(
        consentManager.connect(doctorWallet1).emergencyAccess(PATIENT_ID, justHash),
      ).to.be.revertedWithCustomError(consentManager, 'InactiveProvider');
    });

    it('blocks ConsentManager mutations when paused and validates bad inputs', async () => {
      const { consentManager, admin, patientWallet1 } = await loadFixture(setupConsentFixture);
      const future = (await time.latest()) + 3600;

      await expect(
        consentManager
          .connect(patientWallet1)
          .grantConsent(PATIENT_ID, PATIENT_ID, 1, future, PURPOSE_HASH),
      ).to.be.revertedWithCustomError(consentManager, 'SelfConsentNotAllowed');

      await expect(
        consentManager
          .connect(patientWallet1)
          .grantConsent(PATIENT_ID, DOCTOR_ID, 0, future, PURPOSE_HASH),
      ).to.be.revertedWithCustomError(consentManager, 'InvalidScopeMask');

      await expect(
        consentManager.connect(patientWallet1).revokeConsent(PATIENT_ID, DOCTOR_ID),
      ).to.be.revertedWithCustomError(consentManager, 'ConsentNotFound');

      await consentManager.connect(admin).pause();
      await expect(
        consentManager
          .connect(patientWallet1)
          .grantConsent(PATIENT_ID, DOCTOR_ID, 1, future, PURPOSE_HASH),
      ).to.be.revertedWithCustomError(consentManager, 'EnforcedPause');
    });
  });

  describe('AccessAudit', () => {
    it('logs access events and anchors sequential Merkle audit batches', async () => {
      const { accessAudit, auditor, relayer, doctorWallet1 } =
        await loadFixture(deployVitaLedgerFixture);

      const recId = idOf('REC:100');
      const action = idOf('READ_RECORD');
      await expect(
        accessAudit
          .connect(relayer)
          .logAccess(PATIENT_ID, DOCTOR_ID, recId, action, doctorWallet1.address),
      ).to.emit(accessAudit, 'AccessLogged');

      const root1 = idOf('MERKLE_ROOT_1');
      await expect(accessAudit.connect(auditor).anchorAuditBatch(root1, 1, 50, 50))
        .to.emit(accessAudit, 'AuditBatchAnchored')
        .withArgs(0, root1, 1, 50, 50, auditor.address, await time.latest().then((t) => t + 1));

      expect(await accessAudit.batchCount()).to.equal(1n);
      expect(await accessAudit.lastAnchoredToSeq()).to.equal(50n);

      const batch0 = await accessAudit.getBatch(0);
      expect(batch0.merkleRoot).to.equal(root1);
      expect(batch0.count).to.equal(50n);

      const root2 = idOf('MERKLE_ROOT_2');
      await expect(accessAudit.connect(relayer).anchorAuditBatch(root2, 51, 100, 50)).to.emit(
        accessAudit,
        'AuditBatchAnchored',
      );
    });

    it('rejects unauthorized callers, bad sequence ranges, non-monotonic batches, and paused state', async () => {
      const { accessAudit, admin, auditor, stranger, doctorWallet1 } =
        await loadFixture(deployVitaLedgerFixture);

      await expect(
        accessAudit
          .connect(stranger)
          .logAccess(PATIENT_ID, DOCTOR_ID, idOf('R1'), idOf('READ'), doctorWallet1.address),
      ).to.be.revertedWithCustomError(accessAudit, 'UnauthorizedCaller');

      await expect(
        accessAudit.connect(stranger).anchorAuditBatch(idOf('ROOT'), 1, 10, 10),
      ).to.be.revertedWithCustomError(accessAudit, 'UnauthorizedCaller');

      await expect(
        accessAudit.connect(auditor).anchorAuditBatch(ethers.ZeroHash, 1, 10, 10),
      ).to.be.revertedWithCustomError(accessAudit, 'ZeroMerkleRoot');

      await expect(
        accessAudit.connect(auditor).anchorAuditBatch(idOf('ROOT'), 10, 5, 5),
      ).to.be.revertedWithCustomError(accessAudit, 'InvalidSequenceRange');

      await expect(
        accessAudit.connect(auditor).anchorAuditBatch(idOf('ROOT'), 1, 5, 0),
      ).to.be.revertedWithCustomError(accessAudit, 'InvalidSequenceRange');

      await accessAudit.connect(auditor).anchorAuditBatch(idOf('ROOT_1'), 1, 10, 10);

      await expect(
        accessAudit.connect(auditor).anchorAuditBatch(idOf('ROOT_2'), 10, 20, 11),
      ).to.be.revertedWithCustomError(accessAudit, 'NonMonotonicSequence');

      await expect(accessAudit.getBatch(99)).to.be.revertedWithCustomError(
        accessAudit,
        'BatchNotFound',
      );

      await accessAudit.connect(admin).pause();
      await expect(
        accessAudit.connect(auditor).anchorAuditBatch(idOf('ROOT_3'), 11, 20, 10),
      ).to.be.revertedWithCustomError(accessAudit, 'EnforcedPause');
    });
  });
});

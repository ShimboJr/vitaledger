import { expect } from 'chai';
import { ethers } from 'hardhat';
import { loadFixture, time } from '@nomicfoundation/hardhat-toolbox/network-helpers';
import { deployVitaLedgerFixture, idOf, signLinkWallet } from './helpers/fixture';

describe('ProviderRegistry & PatientRegistry', () => {
  const DOCTOR_ID = idOf('PRACTITIONER:doc-1');
  const FACILITY_ID = idOf('FACILITY:fac-1');
  const LICENCE_HASH = idOf('MDCN:12345');
  const ROLE_DOCTOR = idOf('DOCTOR');
  const PATIENT_ID = idOf('PATIENT:VL-0001');
  const DELEGATE_ID = idOf('PATIENT:VL-DELEGATE-1');

  describe('ProviderRegistry', () => {
    it('registers, verifies, suspends, reactivates, and revokes providers', async () => {
      const { providerRegistry, regulator } = await loadFixture(deployVitaLedgerFixture);

      await expect(
        providerRegistry
          .connect(regulator)
          .registerProvider(DOCTOR_ID, LICENCE_HASH, ROLE_DOCTOR, FACILITY_ID),
      )
        .to.emit(providerRegistry, 'ProviderRegistered')
        .withArgs(DOCTOR_ID, LICENCE_HASH, ROLE_DOCTOR, FACILITY_ID);

      expect(await providerRegistry.isActiveProvider(DOCTOR_ID)).to.equal(false);

      await expect(providerRegistry.connect(regulator).verifyProvider(DOCTOR_ID))
        .to.emit(providerRegistry, 'ProviderVerified')
        .withArgs(DOCTOR_ID, regulator.address);
      expect(await providerRegistry.isActiveProvider(DOCTOR_ID)).to.equal(true);

      await expect(
        providerRegistry.connect(regulator).suspendProvider(DOCTOR_ID, idOf('AUDIT_PENDING')),
      ).to.emit(providerRegistry, 'ProviderSuspended');
      expect(await providerRegistry.isActiveProvider(DOCTOR_ID)).to.equal(false);

      await expect(providerRegistry.connect(regulator).reactivateProvider(DOCTOR_ID)).to.emit(
        providerRegistry,
        'ProviderReactivated',
      );
      expect(await providerRegistry.isActiveProvider(DOCTOR_ID)).to.equal(true);

      await expect(
        providerRegistry.connect(regulator).revokeProvider(DOCTOR_ID, idOf('EXPIRED_LICENCE')),
      ).to.emit(providerRegistry, 'ProviderRevoked');
      expect(await providerRegistry.isActiveProvider(DOCTOR_ID)).to.equal(false);
    });

    it('rejects unauthorized callers and invalid state transitions', async () => {
      const { providerRegistry, regulator, stranger } = await loadFixture(deployVitaLedgerFixture);

      await expect(
        providerRegistry
          .connect(stranger)
          .registerProvider(DOCTOR_ID, LICENCE_HASH, ROLE_DOCTOR, FACILITY_ID),
      ).to.be.revertedWithCustomError(providerRegistry, 'AccessControlUnauthorizedAccount');

      await expect(
        providerRegistry
          .connect(regulator)
          .registerProvider(ethers.ZeroHash, LICENCE_HASH, ROLE_DOCTOR, FACILITY_ID),
      ).to.be.revertedWithCustomError(providerRegistry, 'ZeroIdentityId');

      await expect(
        providerRegistry
          .connect(regulator)
          .registerProvider(DOCTOR_ID, ethers.ZeroHash, ROLE_DOCTOR, FACILITY_ID),
      ).to.be.revertedWithCustomError(providerRegistry, 'InvalidLicenceHash');

      await providerRegistry
        .connect(regulator)
        .registerProvider(DOCTOR_ID, LICENCE_HASH, ROLE_DOCTOR, FACILITY_ID);

      await expect(
        providerRegistry
          .connect(regulator)
          .registerProvider(DOCTOR_ID, LICENCE_HASH, ROLE_DOCTOR, FACILITY_ID),
      ).to.be.revertedWithCustomError(providerRegistry, 'ProviderAlreadyExists');

      // Cannot suspend a PENDING provider
      await expect(
        providerRegistry.connect(regulator).suspendProvider(DOCTOR_ID, idOf('REASON')),
      ).to.be.revertedWithCustomError(providerRegistry, 'InvalidStatusTransition');

      await providerRegistry.connect(regulator).verifyProvider(DOCTOR_ID);
      // Cannot verify an already ACTIVE provider
      await expect(
        providerRegistry.connect(regulator).verifyProvider(DOCTOR_ID),
      ).to.be.revertedWithCustomError(providerRegistry, 'InvalidStatusTransition');

      // Cannot reactivate an ACTIVE provider
      await expect(
        providerRegistry.connect(regulator).reactivateProvider(DOCTOR_ID),
      ).to.be.revertedWithCustomError(providerRegistry, 'InvalidStatusTransition');
    });

    it('blocks provider mutations when paused', async () => {
      const { providerRegistry, admin, regulator } = await loadFixture(deployVitaLedgerFixture);
      await providerRegistry.connect(admin).pause();
      await expect(
        providerRegistry
          .connect(regulator)
          .registerProvider(DOCTOR_ID, LICENCE_HASH, ROLE_DOCTOR, FACILITY_ID),
      ).to.be.revertedWithCustomError(providerRegistry, 'EnforcedPause');
    });
  });

  describe('PatientRegistry', () => {
    it('registers a patient via IdentityRegistry and supports identity-based delegates', async () => {
      const {
        patientRegistry,
        identityRegistry,
        registrar,
        relayer,
        patientWallet1,
        delegateWallet1,
        patientWallet2,
        chainId,
      } = await loadFixture(deployVitaLedgerFixture);

      await expect(
        patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address),
      )
        .to.emit(patientRegistry, 'PatientRegistered')
        .withArgs(PATIENT_ID, patientWallet1.address, registrar.address);

      expect(await patientRegistry.isRegisteredPatient(PATIENT_ID)).to.equal(true);
      expect(await identityRegistry.resolveIdentity(patientWallet1.address)).to.equal(PATIENT_ID);

      // Create delegate identity with delegateWallet1, then link a second wallet (patientWallet2) to the delegate
      await identityRegistry
        .connect(registrar)
        .createIdentity(DELEGATE_ID, 0, delegateWallet1.address);

      const idAddr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(DELEGATE_ID);
      const deadline = (await time.latest()) + 3600;
      const sig = await signLinkWallet(patientWallet2, idAddr, chainId, {
        identityId: DELEGATE_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });
      await identityRegistry
        .connect(relayer)
        .linkWalletByRelayer(DELEGATE_ID, patientWallet2.address, deadline, sig);

      const expiry = (await time.latest()) + 7200;
      await expect(
        patientRegistry.connect(patientWallet1).setDelegate(PATIENT_ID, DELEGATE_ID, expiry),
      )
        .to.emit(patientRegistry, 'DelegateSet')
        .withArgs(PATIENT_ID, DELEGATE_ID, expiry, patientWallet1.address);

      expect(await patientRegistry.isActiveDelegate(PATIENT_ID, DELEGATE_ID)).to.equal(true);
      // Both wallets of the delegate identity are recognized!
      expect(
        await patientRegistry.isActiveDelegateWallet(PATIENT_ID, delegateWallet1.address),
      ).to.equal(true);
      expect(
        await patientRegistry.isActiveDelegateWallet(PATIENT_ID, patientWallet2.address),
      ).to.equal(true);

      // Expiry invalidates delegate
      await time.increase(7201);
      expect(
        await patientRegistry.isActiveDelegateWallet(PATIENT_ID, delegateWallet1.address),
      ).to.equal(false);
    });

    it('revokes delegates and enforces negative-path guards', async () => {
      const { patientRegistry, registrar, patientWallet1, stranger } =
        await loadFixture(deployVitaLedgerFixture);

      await expect(
        patientRegistry.connect(stranger).registerPatient(PATIENT_ID, patientWallet1.address),
      ).to.be.revertedWithCustomError(patientRegistry, 'AccessControlUnauthorizedAccount');

      await patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address);

      await expect(
        patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address),
      ).to.be.revertedWithCustomError(patientRegistry, 'PatientAlreadyRegistered');

      const future = (await time.latest()) + 3600;
      await expect(
        patientRegistry.connect(patientWallet1).setDelegate(PATIENT_ID, PATIENT_ID, future),
      ).to.be.revertedWithCustomError(patientRegistry, 'SelfDelegationNotAllowed');

      await expect(
        patientRegistry
          .connect(patientWallet1)
          .setDelegate(PATIENT_ID, DELEGATE_ID, (await time.latest()) - 1),
      ).to.be.revertedWithCustomError(patientRegistry, 'InvalidExpiry');

      await expect(
        patientRegistry.connect(stranger).setDelegate(PATIENT_ID, DELEGATE_ID, future),
      ).to.be.revertedWithCustomError(patientRegistry, 'UnauthorizedCaller');

      await patientRegistry.connect(patientWallet1).setDelegate(PATIENT_ID, DELEGATE_ID, future);
      expect(await patientRegistry.isActiveDelegate(PATIENT_ID, DELEGATE_ID)).to.equal(true);

      await expect(
        patientRegistry.connect(stranger).revokeDelegate(PATIENT_ID, DELEGATE_ID),
      ).to.be.revertedWithCustomError(patientRegistry, 'UnauthorizedCaller');

      await expect(patientRegistry.connect(patientWallet1).revokeDelegate(PATIENT_ID, DELEGATE_ID))
        .to.emit(patientRegistry, 'DelegateRevoked')
        .withArgs(PATIENT_ID, DELEGATE_ID, patientWallet1.address);

      expect(await patientRegistry.isActiveDelegate(PATIENT_ID, DELEGATE_ID)).to.equal(false);
    });

    it('blocks PatientRegistry mutations when paused', async () => {
      const { patientRegistry, admin, registrar, patientWallet1 } =
        await loadFixture(deployVitaLedgerFixture);
      await patientRegistry.connect(admin).pause();
      await expect(
        patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address),
      ).to.be.revertedWithCustomError(patientRegistry, 'EnforcedPause');
    });
  });
});

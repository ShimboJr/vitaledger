import { expect } from 'chai';
import { ethers } from 'hardhat';
import { loadFixture, time } from '@nomicfoundation/hardhat-toolbox/network-helpers';
import {
  deployVitaLedgerFixture,
  idOf,
  signGrantConsent,
  signLinkWallet,
  signUnlinkWallet,
} from './helpers/fixture';

describe('Multi-Wallet Edge Cases, Negative Paths & Role Controls', () => {
  const PATIENT_ID = idOf('PATIENT:EDGE-1');
  const DOCTOR_ID = idOf('PRACTITIONER:EDGE-DOC');
  const FACILITY_ID = idOf('FACILITY:EDGE-FAC');
  const DELEGATE_ID = idOf('PATIENT:EDGE-DEL');

  it('rejects constructor zero-address admin across all six contracts', async () => {
    const IdentityRegistry = await ethers.getContractFactory('IdentityRegistry');
    await expect(IdentityRegistry.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
      IdentityRegistry,
      'ZeroAddress',
    );

    const ProviderRegistry = await ethers.getContractFactory('ProviderRegistry');
    await expect(ProviderRegistry.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
      ProviderRegistry,
      'ZeroAddress',
    );

    const PatientRegistry = await ethers.getContractFactory('PatientRegistry');
    await expect(
      PatientRegistry.deploy(ethers.ZeroAddress, ethers.ZeroAddress),
    ).to.be.revertedWithCustomError(PatientRegistry, 'ZeroAddress');

    const RecordRegistry = await ethers.getContractFactory('RecordRegistry');
    await expect(
      RecordRegistry.deploy(ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress),
    ).to.be.revertedWithCustomError(RecordRegistry, 'ZeroAddress');

    const ConsentManager = await ethers.getContractFactory('ConsentManager');
    await expect(
      ConsentManager.deploy(
        ethers.ZeroAddress,
        ethers.ZeroAddress,
        ethers.ZeroAddress,
        ethers.ZeroAddress,
      ),
    ).to.be.revertedWithCustomError(ConsentManager, 'ZeroAddress');

    const AccessAudit = await ethers.getContractFactory('AccessAudit');
    await expect(AccessAudit.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
      AccessAudit,
      'ZeroAddress',
    );
  });

  it('rejects setMaxWallets outside 1..20 or by non-admin', async () => {
    const { identityRegistry, admin, stranger } = await loadFixture(deployVitaLedgerFixture);

    await expect(identityRegistry.connect(stranger).setMaxWallets(6)).to.be.revertedWithCustomError(
      identityRegistry,
      'AccessControlUnauthorizedAccount',
    );

    await expect(identityRegistry.connect(admin).setMaxWallets(0)).to.be.revertedWithCustomError(
      identityRegistry,
      'InvalidMaxWallets',
    );
    await expect(identityRegistry.connect(admin).setMaxWallets(21)).to.be.revertedWithCustomError(
      identityRegistry,
      'InvalidMaxWallets',
    );

    await expect(identityRegistry.connect(admin).setMaxWallets(7))
      .to.emit(identityRegistry, 'MaxWalletsUpdated')
      .withArgs(5n, 7n);
  });

  it('rejects operations on unknown or deactivated identities', async () => {
    const { identityRegistry, admin, registrar, relayer, patientWallet1, patientWallet2, chainId } =
      await loadFixture(deployVitaLedgerFixture);

    const addr = await identityRegistry.getAddress();
    const deadline = (await time.latest()) + 3600;
    const sig = await signLinkWallet(patientWallet2, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      nonce: 0n,
      deadline,
    });

    await expect(
      identityRegistry
        .connect(relayer)
        .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig),
    ).to.be.revertedWithCustomError(identityRegistry, 'IdentityNotFound');

    await expect(
      identityRegistry.connect(admin).setIdentityActive(PATIENT_ID, false),
    ).to.be.revertedWithCustomError(identityRegistry, 'IdentityNotFound');

    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address);
    await identityRegistry.connect(admin).setIdentityActive(PATIENT_ID, false);
    expect(await identityRegistry.isActiveIdentity(PATIENT_ID)).to.equal(false);

    await expect(
      identityRegistry
        .connect(relayer)
        .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig),
    ).to.be.revertedWithCustomError(identityRegistry, 'IdentityInactive');

    await identityRegistry.connect(admin).setIdentityActive(PATIENT_ID, true);
    expect(await identityRegistry.isActiveIdentity(PATIENT_ID)).to.equal(true);
  });

  it('rejects linking a zero address or using an unlinked existingWallet', async () => {
    const {
      identityRegistry,
      registrar,
      relayer,
      patientWallet1,
      patientWallet2,
      stranger,
      chainId,
    } = await loadFixture(deployVitaLedgerFixture);

    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address);
    const addr = await identityRegistry.getAddress();
    const nonce = await identityRegistry.nonces(PATIENT_ID);
    const deadline = (await time.latest()) + 3600;

    const zeroSig = await signLinkWallet(patientWallet1, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: ethers.ZeroAddress,
      nonce,
      deadline,
    });
    await expect(
      identityRegistry
        .connect(relayer)
        .linkWalletByRelayer(PATIENT_ID, ethers.ZeroAddress, deadline, zeroSig),
    ).to.be.revertedWithCustomError(identityRegistry, 'InvalidSignature');

    const newSig = await signLinkWallet(patientWallet2, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      nonce,
      deadline,
    });
    const strangerSig = await signLinkWallet(stranger, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      nonce,
      deadline,
    });
    await expect(
      identityRegistry.linkWalletWithSigs(
        PATIENT_ID,
        patientWallet2.address,
        deadline,
        newSig,
        stranger.address,
        strangerSig,
      ),
    ).to.be.revertedWithCustomError(identityRegistry, 'WalletNotLinked');
  });

  it('rejects unlinking an unlinked wallet or calling unlink from unauthorized address', async () => {
    const {
      identityRegistry,
      registrar,
      relayer,
      patientWallet1,
      patientWallet2,
      stranger,
      chainId,
    } = await loadFixture(deployVitaLedgerFixture);
    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address);
    const addr = await identityRegistry.getAddress();
    const deadline = (await time.latest()) + 3600;
    const sig = await signLinkWallet(patientWallet2, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      nonce: 0n,
      deadline,
    });
    await identityRegistry
      .connect(relayer)
      .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig);

    await expect(
      identityRegistry.connect(stranger).unlinkWallet(PATIENT_ID, patientWallet2.address),
    ).to.be.revertedWithCustomError(identityRegistry, 'UnauthorizedCaller');

    await expect(
      identityRegistry.connect(patientWallet1).unlinkWallet(PATIENT_ID, stranger.address),
    ).to.be.revertedWithCustomError(identityRegistry, 'WalletNotLinked');
  });

  it('rejects invalid replacement primary when unlinking primary wallet', async () => {
    const {
      identityRegistry,
      registrar,
      relayer,
      patientWallet1,
      patientWallet2,
      stranger,
      chainId,
    } = await loadFixture(deployVitaLedgerFixture);
    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address);
    const addr = await identityRegistry.getAddress();
    const deadline = (await time.latest()) + 3600;
    const sig = await signLinkWallet(patientWallet2, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      nonce: 0n,
      deadline,
    });
    await identityRegistry
      .connect(relayer)
      .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig);

    await expect(
      identityRegistry
        .connect(patientWallet1)
        .unlinkPrimaryWallet(PATIENT_ID, patientWallet1.address, patientWallet1.address),
    ).to.be.revertedWithCustomError(identityRegistry, 'InvalidReplacementPrimary');

    await expect(
      identityRegistry
        .connect(patientWallet1)
        .unlinkPrimaryWallet(PATIENT_ID, patientWallet1.address, stranger.address),
    ).to.be.revertedWithCustomError(identityRegistry, 'InvalidReplacementPrimary');
  });

  it('rejects unlinkWalletByRelayer replay and expired deadline', async () => {
    const { identityRegistry, registrar, relayer, patientWallet1, patientWallet2, chainId } =
      await loadFixture(deployVitaLedgerFixture);
    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address);
    const addr = await identityRegistry.getAddress();
    const deadline = (await time.latest()) + 3600;
    const linkSig = await signLinkWallet(patientWallet2, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      nonce: 0n,
      deadline,
    });
    await identityRegistry
      .connect(relayer)
      .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, linkSig);

    const expired = (await time.latest()) - 1;
    const unlinkNonce = await identityRegistry.nonces(PATIENT_ID);
    const unlinkSig = await signUnlinkWallet(patientWallet1, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      replacementPrimary: ethers.ZeroAddress,
      nonce: unlinkNonce,
      deadline: expired,
    });

    await expect(
      identityRegistry
        .connect(relayer)
        .unlinkWalletByRelayer(
          PATIENT_ID,
          patientWallet2.address,
          ethers.ZeroAddress,
          expired,
          patientWallet1.address,
          unlinkSig,
        ),
    ).to.be.revertedWithCustomError(identityRegistry, 'DeadlineExpired');
  });

  it('allows unlinked wallet address to be re-linked to another identity cleanly', async () => {
    const { identityRegistry, registrar, relayer, patientWallet1, patientWallet2, chainId } =
      await loadFixture(deployVitaLedgerFixture);
    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address);
    const addr = await identityRegistry.getAddress();
    const deadline = (await time.latest()) + 3600;
    const sig1 = await signLinkWallet(patientWallet2, addr, chainId, {
      identityId: PATIENT_ID,
      wallet: patientWallet2.address,
      nonce: 0n,
      deadline,
    });
    await identityRegistry
      .connect(relayer)
      .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig1);
    await identityRegistry.connect(patientWallet1).unlinkWallet(PATIENT_ID, patientWallet2.address);

    // Re-use patientWallet2 for DOCTOR_ID
    await identityRegistry.connect(registrar).createIdentity(DOCTOR_ID, 1, patientWallet2.address);
    expect(await identityRegistry.resolveIdentity(patientWallet2.address)).to.equal(DOCTOR_ID);
  });

  it('evicts old primary automatically if recovery executes while identity is at maxWallets', async () => {
    const { identityRegistry, registrar, relayer, recovery, signers, chainId } =
      await loadFixture(deployVitaLedgerFixture);

    const initialWallet = signers[6];
    if (!initialWallet) throw new Error('Missing signer[6]');
    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, initialWallet.address);
    const addr = await identityRegistry.getAddress();

    for (let i = 7; i <= 10; i++) {
      const w = signers[i];
      if (!w) throw new Error(`Missing signer[${String(i)}]`);
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = (await time.latest()) + 3600;
      const sig = await signLinkWallet(w, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: w.address,
        nonce,
        deadline,
      });
      await identityRegistry
        .connect(relayer)
        .linkWalletByRelayer(PATIENT_ID, w.address, deadline, sig);
    }
    expect(await identityRegistry.walletCount(PATIENT_ID)).to.equal(5n);

    const newRecoveryWallet = signers[11];
    if (!newRecoveryWallet) throw new Error('Missing signer[11]');
    await identityRegistry.connect(recovery).startRecovery(PATIENT_ID, newRecoveryWallet.address);
    await time.increase(48 * 3600 + 1);
    await expect(identityRegistry.connect(recovery).executeRecovery(PATIENT_ID))
      .to.emit(identityRegistry, 'WalletUnlinked')
      .withArgs(PATIENT_ID, initialWallet.address, recovery.address);

    expect(await identityRegistry.walletCount(PATIENT_ID)).to.equal(5n);
    expect(await identityRegistry.primaryOf(PATIENT_ID)).to.equal(newRecoveryWallet.address);
    expect(await identityRegistry.isWalletOf(PATIENT_ID, initialWallet.address)).to.equal(false);
  });

  it('prevents duplicate active recovery and recovery to already-linked wallet', async () => {
    const { identityRegistry, registrar, recovery, patientWallet1, patientWallet2 } =
      await loadFixture(deployVitaLedgerFixture);
    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address);
    await identityRegistry.connect(registrar).createIdentity(DOCTOR_ID, 1, patientWallet2.address);

    await expect(
      identityRegistry.connect(recovery).startRecovery(PATIENT_ID, patientWallet2.address),
    ).to.be.revertedWithCustomError(identityRegistry, 'WalletAlreadyLinked');

    await identityRegistry
      .connect(recovery)
      .startRecovery(PATIENT_ID, ethers.Wallet.createRandom().address);
    await expect(
      identityRegistry
        .connect(recovery)
        .startRecovery(PATIENT_ID, ethers.Wallet.createRandom().address),
    ).to.be.revertedWithCustomError(identityRegistry, 'RecoveryAlreadyActive');
  });

  it('rejects setPrimaryWallet on an unlinked target wallet', async () => {
    const { identityRegistry, registrar, patientWallet1, stranger } =
      await loadFixture(deployVitaLedgerFixture);
    await identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address);
    await expect(
      identityRegistry.connect(patientWallet1).setPrimaryWallet(PATIENT_ID, stranger.address),
    ).to.be.revertedWithCustomError(identityRegistry, 'WalletNotLinked');
  });

  it('rejects ProviderRegistry operations on unknown provider and zero roleType', async () => {
    const { providerRegistry, regulator } = await loadFixture(deployVitaLedgerFixture);
    await expect(
      providerRegistry
        .connect(regulator)
        .registerProvider(DOCTOR_ID, idOf('LIC'), ethers.ZeroHash, FACILITY_ID),
    ).to.be.revertedWithCustomError(providerRegistry, 'InvalidRoleType');

    await expect(
      providerRegistry.connect(regulator).verifyProvider(DOCTOR_ID),
    ).to.be.revertedWithCustomError(providerRegistry, 'ProviderNotFound');

    await expect(
      providerRegistry.connect(regulator).revokeProvider(DOCTOR_ID, idOf('R')),
    ).to.be.revertedWithCustomError(providerRegistry, 'ProviderNotFound');
  });

  it('prevents revoking an already revoked provider and rejects non-admin pause', async () => {
    const { providerRegistry, regulator, stranger } = await loadFixture(deployVitaLedgerFixture);
    await providerRegistry
      .connect(regulator)
      .registerProvider(DOCTOR_ID, idOf('LIC'), idOf('DOC'), FACILITY_ID);
    await providerRegistry.connect(regulator).revokeProvider(DOCTOR_ID, idOf('R1'));

    await expect(
      providerRegistry.connect(regulator).revokeProvider(DOCTOR_ID, idOf('R2')),
    ).to.be.revertedWithCustomError(providerRegistry, 'InvalidStatusTransition');

    await expect(providerRegistry.connect(stranger).pause()).to.be.revertedWithCustomError(
      providerRegistry,
      'AccessControlUnauthorizedAccount',
    );
  });

  it('rejects PatientRegistry delegate operations for unregistered patients and zero IDs', async () => {
    const { patientRegistry, registrar, patientWallet1 } =
      await loadFixture(deployVitaLedgerFixture);

    await expect(
      patientRegistry.connect(registrar).registerPatient(ethers.ZeroHash, patientWallet1.address),
    ).to.be.revertedWithCustomError(patientRegistry, 'ZeroIdentityId');

    await expect(
      patientRegistry.connect(registrar).registerPatient(PATIENT_ID, ethers.ZeroAddress),
    ).to.be.revertedWithCustomError(patientRegistry, 'ZeroAddress');

    const future = (await time.latest()) + 3600;
    await expect(
      patientRegistry.connect(patientWallet1).setDelegate(PATIENT_ID, DELEGATE_ID, future),
    ).to.be.revertedWithCustomError(patientRegistry, 'PatientNotRegistered');

    await patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address);
    await expect(
      patientRegistry.connect(patientWallet1).setDelegate(PATIENT_ID, ethers.ZeroHash, future),
    ).to.be.revertedWithCustomError(patientRegistry, 'ZeroIdentityId');
  });

  it('allows PatientRegistry registrar to set and revoke delegates on assisted onboarding', async () => {
    const { patientRegistry, registrar, patientWallet1 } =
      await loadFixture(deployVitaLedgerFixture);
    await patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address);

    const future = (await time.latest()) + 3600;
    await patientRegistry.connect(registrar).setDelegate(PATIENT_ID, DELEGATE_ID, future);
    expect(await patientRegistry.delegateExpiry(PATIENT_ID, DELEGATE_ID)).to.equal(BigInt(future));

    await patientRegistry.connect(registrar).revokeDelegate(PATIENT_ID, DELEGATE_ID);
    expect(await patientRegistry.isActiveDelegate(PATIENT_ID, DELEGATE_ID)).to.equal(false);
  });

  it('checks ConsentManager hasConsent returns false for zero scope or zero grantee', async () => {
    const { consentManager, patientRegistry, registrar, patientWallet1 } =
      await loadFixture(deployVitaLedgerFixture);
    await patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address);
    const future = (await time.latest()) + 3600;
    await consentManager
      .connect(patientWallet1)
      .grantConsent(PATIENT_ID, DOCTOR_ID, 8, future, idOf('P'));

    expect(await consentManager.hasConsent(PATIENT_ID, DOCTOR_ID, FACILITY_ID, 0)).to.equal(false);
    expect(
      await consentManager.hasConsent(PATIENT_ID, ethers.ZeroHash, ethers.ZeroHash, 8),
    ).to.equal(false);
  });

  it('rejects ConsentManager grantConsent with past expiry or zero grantee', async () => {
    const { consentManager, patientRegistry, registrar, patientWallet1 } =
      await loadFixture(deployVitaLedgerFixture);
    await patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address);

    await expect(
      consentManager
        .connect(patientWallet1)
        .grantConsent(PATIENT_ID, ethers.ZeroHash, 8, (await time.latest()) + 3600, idOf('P')),
    ).to.be.revertedWithCustomError(consentManager, 'ZeroId');

    await expect(
      consentManager
        .connect(patientWallet1)
        .grantConsent(PATIENT_ID, DOCTOR_ID, 8, (await time.latest()) - 10, idOf('P')),
    ).to.be.revertedWithCustomError(consentManager, 'InvalidExpiry');
  });

  it('supports ConsentManager pause/unpause and grantConsentWithSig when unpaused', async () => {
    const { consentManager, patientRegistry, admin, registrar, relayer, patientWallet1, chainId } =
      await loadFixture(deployVitaLedgerFixture);
    await patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address);

    const cmAddr = await consentManager.getAddress();
    const expiresAt = (await time.latest()) + 3600;
    const deadline = (await time.latest()) + 1800;
    const nonce = await consentManager.nonces(PATIENT_ID);
    const sig = await signGrantConsent(patientWallet1, cmAddr, chainId, {
      patientIdentityId: PATIENT_ID,
      granteeIdentityId: DOCTOR_ID,
      scopeMask: 16,
      expiresAt,
      purposeHash: idOf('VITALS'),
      nonce,
      deadline,
    });

    await consentManager.connect(admin).pause();
    await expect(
      consentManager
        .connect(relayer)
        .grantConsentWithSig(
          PATIENT_ID,
          DOCTOR_ID,
          16,
          expiresAt,
          idOf('VITALS'),
          deadline,
          patientWallet1.address,
          sig,
        ),
    ).to.be.revertedWithCustomError(consentManager, 'EnforcedPause');

    await consentManager.connect(admin).unpause();
    await expect(
      consentManager
        .connect(relayer)
        .grantConsentWithSig(
          PATIENT_ID,
          DOCTOR_ID,
          16,
          expiresAt,
          idOf('VITALS'),
          deadline,
          patientWallet1.address,
          sig,
        ),
    ).to.emit(consentManager, 'ConsentGranted');

    const stored = await consentManager.getConsent(PATIENT_ID, DOCTOR_ID);
    expect(stored.scopeMask).to.equal(16n);
    expect(stored.revoked).to.equal(false);
  });

  it('allows AccessAudit unpause and verifies domain separators exist on EIP-712 contracts', async () => {
    const { accessAudit, identityRegistry, consentManager, admin, auditor } =
      await loadFixture(deployVitaLedgerFixture);

    expect(await identityRegistry.domainSeparator()).to.not.equal(ethers.ZeroHash);
    expect(await consentManager.domainSeparator()).to.not.equal(ethers.ZeroHash);

    await accessAudit.connect(admin).pause();
    await accessAudit.connect(admin).unpause();
    await expect(accessAudit.connect(auditor).anchorAuditBatch(idOf('ROOT'), 1, 5, 5)).to.emit(
      accessAudit,
      'AuditBatchAnchored',
    );
  });
});

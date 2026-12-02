import { expect } from 'chai';
import { ethers } from 'hardhat';
import { loadFixture, time } from '@nomicfoundation/hardhat-toolbox/network-helpers';
import { deployVitaLedgerFixture, idOf, signLinkWallet } from './helpers/fixture';

describe('RecordRegistry', () => {
  const PATIENT_ID = idOf('PATIENT:VL-0001');
  const DOCTOR_ID = idOf('PRACTITIONER:doc-1');
  const FACILITY_ID = idOf('FACILITY:fac-1');
  const RECORD_ID = idOf('REC:001');
  const RECORD_TYPE = idOf('ENCOUNTER');
  const HASH_V1 = idOf('CONTENT_V1');
  const HASH_V2 = idOf('CONTENT_V2');
  const STORAGE_REF = idOf('STORAGE:obj-1');

  async function setupActiveActorsFixture() {
    const base = await deployVitaLedgerFixture();
    const {
      identityRegistry,
      providerRegistry,
      patientRegistry,
      registrar,
      regulator,
      patientWallet1,
      doctorWallet1,
    } = base;

    await patientRegistry.connect(registrar).registerPatient(PATIENT_ID, patientWallet1.address);
    await identityRegistry.connect(registrar).createIdentity(DOCTOR_ID, 1, doctorWallet1.address);
    await providerRegistry
      .connect(regulator)
      .registerProvider(DOCTOR_ID, idOf('MDCN:999'), idOf('DOCTOR'), FACILITY_ID);
    await providerRegistry.connect(regulator).verifyProvider(DOCTOR_ID);

    return base;
  }

  it('anchors v1 record from an active provider wallet', async () => {
    const { recordRegistry, doctorWallet1 } = await loadFixture(setupActiveActorsFixture);

    await expect(
      recordRegistry
        .connect(doctorWallet1)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    )
      .to.emit(recordRegistry, 'RecordAnchored')
      .withArgs(RECORD_ID, PATIENT_ID, 1, HASH_V1, DOCTOR_ID, doctorWallet1.address);

    expect(await recordRegistry.latestVersion(RECORD_ID)).to.equal(1n);
    expect(await recordRegistry.verifyRecord(RECORD_ID, 1, HASH_V1)).to.equal(true);
    expect(await recordRegistry.verifyRecord(RECORD_ID, 1, HASH_V2)).to.equal(false);
    expect(await recordRegistry.verifyRecord(RECORD_ID, 2, HASH_V1)).to.equal(false);
  });

  it('anchors v1 and v2 records via relayer and verifies full hash-chained history', async () => {
    const { recordRegistry, relayer } = await loadFixture(setupActiveActorsFixture);

    await recordRegistry
      .connect(relayer)
      .anchorRecord(
        RECORD_ID,
        PATIENT_ID,
        RECORD_TYPE,
        HASH_V1,
        ethers.ZeroHash,
        1,
        STORAGE_REF,
        DOCTOR_ID,
      );

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V2,
          HASH_V1,
          2,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    )
      .to.emit(recordRegistry, 'RecordAnchored')
      .withArgs(RECORD_ID, PATIENT_ID, 2, HASH_V2, DOCTOR_ID, relayer.address);

    const history = await recordRegistry.getHistory(RECORD_ID);
    expect(history).to.have.lengthOf(2);
    expect(history[0]?.contentHash).to.equal(HASH_V1);
    expect(history[1]?.prevHash).to.equal(HASH_V1);
    expect(history[1]?.contentHash).to.equal(HASH_V2);

    const latest = await recordRegistry.getLatestRecord(RECORD_ID);
    expect(latest.version).to.equal(2n);
    expect(latest.contentHash).to.equal(HASH_V2);
  });

  it('allows anchoring from a second linked wallet of the active provider', async () => {
    const { identityRegistry, recordRegistry, relayer, doctorWallet2, chainId } =
      await loadFixture(setupActiveActorsFixture);

    const idAddr = await identityRegistry.getAddress();
    const nonce = await identityRegistry.nonces(DOCTOR_ID);
    const deadline = (await time.latest()) + 3600;
    const sig = await signLinkWallet(doctorWallet2, idAddr, chainId, {
      identityId: DOCTOR_ID,
      wallet: doctorWallet2.address,
      nonce,
      deadline,
    });
    await identityRegistry
      .connect(relayer)
      .linkWalletByRelayer(DOCTOR_ID, doctorWallet2.address, deadline, sig);

    await expect(
      recordRegistry
        .connect(doctorWallet2)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    )
      .to.emit(recordRegistry, 'RecordAnchored')
      .withArgs(RECORD_ID, PATIENT_ID, 1, HASH_V1, DOCTOR_ID, doctorWallet2.address);
  });

  it('rejects anchoring from an unauthorized caller', async () => {
    const { recordRegistry, stranger } = await loadFixture(setupActiveActorsFixture);

    await expect(
      recordRegistry
        .connect(stranger)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'UnauthorizedCaller');
  });

  it('rejects anchoring by a suspended or unregistered provider', async () => {
    const { recordRegistry, providerRegistry, regulator, relayer } =
      await loadFixture(setupActiveActorsFixture);

    await providerRegistry.connect(regulator).suspendProvider(DOCTOR_ID, idOf('SUSPENDED'));

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'InactiveProvider');

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          idOf('UNKNOWN_DOC'),
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'InactiveProvider');
  });

  it('rejects anchoring for an unregistered or inactive patient', async () => {
    const { recordRegistry, identityRegistry, admin, relayer } =
      await loadFixture(setupActiveActorsFixture);

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          idOf('UNKNOWN_PATIENT'),
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'InactivePatient');

    await identityRegistry.connect(admin).setIdentityActive(PATIENT_ID, false);
    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'InactivePatient');
  });

  it('enforces strict sequential version numbers', async () => {
    const { recordRegistry, relayer } = await loadFixture(setupActiveActorsFixture);

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          2,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'InvalidVersion');

    await recordRegistry
      .connect(relayer)
      .anchorRecord(
        RECORD_ID,
        PATIENT_ID,
        RECORD_TYPE,
        HASH_V1,
        ethers.ZeroHash,
        1,
        STORAGE_REF,
        DOCTOR_ID,
      );

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V2,
          HASH_V1,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'InvalidVersion');
  });

  it('enforces prevHash matching zero for v1 and latest contentHash for v2', async () => {
    const { recordRegistry, relayer } = await loadFixture(setupActiveActorsFixture);

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          HASH_V1,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'InvalidPrevHash');

    await recordRegistry
      .connect(relayer)
      .anchorRecord(
        RECORD_ID,
        PATIENT_ID,
        RECORD_TYPE,
        HASH_V1,
        ethers.ZeroHash,
        1,
        STORAGE_REF,
        DOCTOR_ID,
      );

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V2,
          ethers.ZeroHash,
          2,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'InvalidPrevHash');
  });

  it('rejects zero IDs, zero contentHash, and getLatestRecord for missing record', async () => {
    const { recordRegistry, relayer } = await loadFixture(setupActiveActorsFixture);

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          ethers.ZeroHash,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'ZeroId');

    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          ethers.ZeroHash,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'ZeroContentHash');

    await expect(recordRegistry.getLatestRecord(RECORD_ID)).to.be.revertedWithCustomError(
      recordRegistry,
      'RecordNotFound',
    );
  });

  it('blocks anchoring when RecordRegistry is paused', async () => {
    const { recordRegistry, admin, relayer } = await loadFixture(setupActiveActorsFixture);

    await recordRegistry.connect(admin).pause();
    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.be.revertedWithCustomError(recordRegistry, 'EnforcedPause');

    await recordRegistry.connect(admin).unpause();
    await expect(
      recordRegistry
        .connect(relayer)
        .anchorRecord(
          RECORD_ID,
          PATIENT_ID,
          RECORD_TYPE,
          HASH_V1,
          ethers.ZeroHash,
          1,
          STORAGE_REF,
          DOCTOR_ID,
        ),
    ).to.emit(recordRegistry, 'RecordAnchored');
  });
});

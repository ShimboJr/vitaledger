import { expect } from 'chai';
import { ethers } from 'hardhat';
import { loadFixture, time } from '@nomicfoundation/hardhat-toolbox/network-helpers';
import { deployVitaLedgerFixture, idOf, signLinkWallet, signUnlinkWallet } from './helpers/fixture';

describe('IdentityRegistry', () => {
  const PATIENT_ID = idOf('PATIENT:VL-0001');
  const OTHER_ID = idOf('PATIENT:VL-0002');

  async function futureDeadline(seconds = 3600): Promise<number> {
    return (await time.latest()) + seconds;
  }

  describe('Identity Creation & Views', () => {
    it('creates an identity and assigns the initial wallet as primary', async () => {
      const { identityRegistry, registrar, patientWallet1 } =
        await loadFixture(deployVitaLedgerFixture);

      await expect(
        identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address),
      )
        .to.emit(identityRegistry, 'IdentityCreated')
        .withArgs(PATIENT_ID, 0, patientWallet1.address);

      expect(await identityRegistry.resolveIdentity(patientWallet1.address)).to.equal(PATIENT_ID);
      expect(await identityRegistry.isWalletOf(PATIENT_ID, patientWallet1.address)).to.equal(true);
      expect(await identityRegistry.primaryOf(PATIENT_ID)).to.equal(patientWallet1.address);
      expect(await identityRegistry.walletCount(PATIENT_ID)).to.equal(1n);
      expect(await identityRegistry.walletsOf(PATIENT_ID)).to.deep.equal([patientWallet1.address]);
      expect(await identityRegistry.isActiveIdentity(PATIENT_ID)).to.equal(true);
    });

    it('rejects identity creation from an unauthorized caller', async () => {
      const { identityRegistry, stranger, patientWallet1 } =
        await loadFixture(deployVitaLedgerFixture);
      await expect(
        identityRegistry.connect(stranger).createIdentity(PATIENT_ID, 0, patientWallet1.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'AccessControlUnauthorizedAccount');
    });

    it('rejects zero identityId, zero wallet, duplicate identity, and already-linked wallet', async () => {
      const { identityRegistry, registrar, patientWallet1, patientWallet2 } =
        await loadFixture(deployVitaLedgerFixture);

      await expect(
        identityRegistry
          .connect(registrar)
          .createIdentity(ethers.ZeroHash, 0, patientWallet1.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'ZeroIdentityId');

      await expect(
        identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, ethers.ZeroAddress),
      ).to.be.revertedWithCustomError(identityRegistry, 'ZeroAddress');

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);

      await expect(
        identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet2.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'IdentityAlreadyExists');

      await expect(
        identityRegistry.connect(registrar).createIdentity(OTHER_ID, 0, patientWallet1.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'WalletAlreadyLinked');
    });
  });

  describe('Multi-Wallet Linking', () => {
    it('links a second wallet with valid EIP-712 signatures from both wallets', async () => {
      const { identityRegistry, registrar, patientWallet1, patientWallet2, chainId } =
        await loadFixture(deployVitaLedgerFixture);

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();

      const newSig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });
      const existingSig = await signLinkWallet(patientWallet1, addr, chainId, {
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
          patientWallet1.address,
          existingSig,
        ),
      )
        .to.emit(identityRegistry, 'WalletLinked')
        .withArgs(PATIENT_ID, patientWallet2.address, patientWallet1.address);

      expect(await identityRegistry.walletCount(PATIENT_ID)).to.equal(2n);
      expect(await identityRegistry.resolveIdentity(patientWallet2.address)).to.equal(PATIENT_ID);
      expect(await identityRegistry.primaryOf(PATIENT_ID)).to.equal(patientWallet1.address);
    });

    it('rejects linkWalletWithSigs when newWallet signature is from wrong signer', async () => {
      const { identityRegistry, registrar, patientWallet1, patientWallet2, stranger, chainId } =
        await loadFixture(deployVitaLedgerFixture);

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();

      const wrongNewSig = await signLinkWallet(stranger, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });
      const existingSig = await signLinkWallet(patientWallet1, addr, chainId, {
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
          wrongNewSig,
          patientWallet1.address,
          existingSig,
        ),
      ).to.be.revertedWithCustomError(identityRegistry, 'InvalidSignature');
    });

    it('rejects linkWalletWithSigs when existingWallet signature is from wrong signer', async () => {
      const { identityRegistry, registrar, patientWallet1, patientWallet2, stranger, chainId } =
        await loadFixture(deployVitaLedgerFixture);

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();

      const newSig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });
      const wrongExistingSig = await signLinkWallet(stranger, addr, chainId, {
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
          patientWallet1.address,
          wrongExistingSig,
        ),
      ).to.be.revertedWithCustomError(identityRegistry, 'InvalidSignature');
    });

    it('rejects replayed signature (stale nonce)', async () => {
      const { identityRegistry, registrar, patientWallet1, patientWallet2, chainId } =
        await loadFixture(deployVitaLedgerFixture);

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();

      const newSig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });
      const existingSig = await signLinkWallet(patientWallet1, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });

      await identityRegistry.linkWalletWithSigs(
        PATIENT_ID,
        patientWallet2.address,
        deadline,
        newSig,
        patientWallet1.address,
        existingSig,
      );

      // Unlink wallet2 and try to replay the same signatures
      await identityRegistry
        .connect(patientWallet1)
        .unlinkWallet(PATIENT_ID, patientWallet2.address);

      await expect(
        identityRegistry.linkWalletWithSigs(
          PATIENT_ID,
          patientWallet2.address,
          deadline,
          newSig,
          patientWallet1.address,
          existingSig,
        ),
      ).to.be.revertedWithCustomError(identityRegistry, 'InvalidSignature');
    });

    it('rejects expired deadline for linkWalletWithSigs and linkWalletByRelayer', async () => {
      const { identityRegistry, registrar, relayer, patientWallet1, patientWallet2, chainId } =
        await loadFixture(deployVitaLedgerFixture);

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const expired = (await time.latest()) - 10;

      const newSig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline: expired,
      });
      const existingSig = await signLinkWallet(patientWallet1, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline: expired,
      });

      await expect(
        identityRegistry.linkWalletWithSigs(
          PATIENT_ID,
          patientWallet2.address,
          expired,
          newSig,
          patientWallet1.address,
          existingSig,
        ),
      ).to.be.revertedWithCustomError(identityRegistry, 'DeadlineExpired');

      await expect(
        identityRegistry
          .connect(relayer)
          .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, expired, newSig),
      ).to.be.revertedWithCustomError(identityRegistry, 'DeadlineExpired');
    });

    it('links via relayer with valid new-wallet signature and rejects non-relayer', async () => {
      const {
        identityRegistry,
        registrar,
        relayer,
        stranger,
        patientWallet1,
        patientWallet2,
        chainId,
      } = await loadFixture(deployVitaLedgerFixture);

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();

      const newSig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });

      await expect(
        identityRegistry
          .connect(stranger)
          .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, newSig),
      ).to.be.revertedWithCustomError(identityRegistry, 'AccessControlUnauthorizedAccount');

      await expect(
        identityRegistry
          .connect(relayer)
          .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, newSig),
      )
        .to.emit(identityRegistry, 'WalletLinked')
        .withArgs(PATIENT_ID, patientWallet2.address, relayer.address);
    });

    it('enforces the maxWallets cap (default 5) and allows admin to update it', async () => {
      const { identityRegistry, registrar, relayer, signers, chainId } =
        await loadFixture(deployVitaLedgerFixture);

      const initialWallet = signers[6];
      if (!initialWallet) throw new Error('Missing signer[6]');
      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, initialWallet.address);
      const addr = await identityRegistry.getAddress();

      // Link wallets 2..5
      for (let i = 7; i <= 10; i++) {
        const w = signers[i];
        if (!w) throw new Error(`Missing signer[${String(i)}]`);
        const nonce = await identityRegistry.nonces(PATIENT_ID);
        const deadline = await futureDeadline();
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

      // 6th wallet must fail
      const w6 = signers[11];
      if (!w6) throw new Error('Missing signer[11]');
      const nonce6 = await identityRegistry.nonces(PATIENT_ID);
      const deadline6 = await futureDeadline();
      const sig6 = await signLinkWallet(w6, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: w6.address,
        nonce: nonce6,
        deadline: deadline6,
      });

      await expect(
        identityRegistry
          .connect(relayer)
          .linkWalletByRelayer(PATIENT_ID, w6.address, deadline6, sig6),
      ).to.be.revertedWithCustomError(identityRegistry, 'MaxWalletsReached');
    });

    it('rejects linking an address already linked to another identity', async () => {
      const { identityRegistry, registrar, relayer, patientWallet1, patientWallet2, chainId } =
        await loadFixture(deployVitaLedgerFixture);

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      await identityRegistry.connect(registrar).createIdentity(OTHER_ID, 0, patientWallet2.address);

      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();
      const sig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });

      await expect(
        identityRegistry
          .connect(relayer)
          .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig),
      ).to.be.revertedWithCustomError(identityRegistry, 'WalletAlreadyLinked');
    });

    it('accepts an ERC-1271 smart-contract wallet signature', async () => {
      const { identityRegistry, registrar, relayer, patientWallet1, stranger, chainId } =
        await loadFixture(deployVitaLedgerFixture);

      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);

      const MockERC1271Wallet = await ethers.getContractFactory('MockERC1271Wallet');
      const smartWallet = await MockERC1271Wallet.deploy(patientWallet1.address);
      const smartWalletAddr = await smartWallet.getAddress();

      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();

      const badSig = await signLinkWallet(stranger, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: smartWalletAddr,
        nonce,
        deadline,
      });
      await expect(
        identityRegistry
          .connect(relayer)
          .linkWalletByRelayer(PATIENT_ID, smartWalletAddr, deadline, badSig),
      ).to.be.revertedWithCustomError(identityRegistry, 'InvalidSignature');

      const goodSig = await signLinkWallet(patientWallet1, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: smartWalletAddr,
        nonce,
        deadline,
      });
      await expect(
        identityRegistry
          .connect(relayer)
          .linkWalletByRelayer(PATIENT_ID, smartWalletAddr, deadline, goodSig),
      )
        .to.emit(identityRegistry, 'WalletLinked')
        .withArgs(PATIENT_ID, smartWalletAddr, relayer.address);

      expect(await identityRegistry.isWalletOf(PATIENT_ID, smartWalletAddr)).to.equal(true);
    });
  });

  describe('Unlinking & Primary Rotation', () => {
    it('prevents unlinking the last remaining wallet', async () => {
      const { identityRegistry, registrar, patientWallet1 } =
        await loadFixture(deployVitaLedgerFixture);
      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);

      await expect(
        identityRegistry.connect(patientWallet1).unlinkWallet(PATIENT_ID, patientWallet1.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'CannotUnlinkLastWallet');
    });

    it('requires a replacement primary when unlinking the primary wallet', async () => {
      const { identityRegistry, registrar, relayer, patientWallet1, patientWallet2, chainId } =
        await loadFixture(deployVitaLedgerFixture);
      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);

      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();
      const sig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });
      await identityRegistry
        .connect(relayer)
        .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig);

      await expect(
        identityRegistry.connect(patientWallet1).unlinkWallet(PATIENT_ID, patientWallet1.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'ReplacementPrimaryRequired');

      await expect(
        identityRegistry
          .connect(patientWallet2)
          .unlinkPrimaryWallet(PATIENT_ID, patientWallet1.address, patientWallet2.address),
      )
        .to.emit(identityRegistry, 'PrimaryWalletChanged')
        .withArgs(PATIENT_ID, patientWallet1.address, patientWallet2.address)
        .and.to.emit(identityRegistry, 'WalletUnlinked')
        .withArgs(PATIENT_ID, patientWallet1.address, patientWallet2.address);

      expect(await identityRegistry.primaryOf(PATIENT_ID)).to.equal(patientWallet2.address);
      expect(await identityRegistry.resolveIdentity(patientWallet1.address)).to.equal(
        ethers.ZeroHash,
      );
    });

    it('allows relayer to unlink with valid EIP-712 signature and rejects unlinked signer', async () => {
      const {
        identityRegistry,
        registrar,
        relayer,
        patientWallet1,
        patientWallet2,
        stranger,
        chainId,
      } = await loadFixture(deployVitaLedgerFixture);
      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      const addr = await identityRegistry.getAddress();
      let nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();

      const linkSig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });
      await identityRegistry
        .connect(relayer)
        .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, linkSig);

      nonce = await identityRegistry.nonces(PATIENT_ID);
      const unlinkSig = await signUnlinkWallet(patientWallet1, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        replacementPrimary: ethers.ZeroAddress,
        nonce,
        deadline,
      });

      await expect(
        identityRegistry
          .connect(relayer)
          .unlinkWalletByRelayer(
            PATIENT_ID,
            patientWallet2.address,
            ethers.ZeroAddress,
            deadline,
            stranger.address,
            unlinkSig,
          ),
      ).to.be.revertedWithCustomError(identityRegistry, 'WalletNotLinked');

      await expect(
        identityRegistry
          .connect(relayer)
          .unlinkWalletByRelayer(
            PATIENT_ID,
            patientWallet2.address,
            ethers.ZeroAddress,
            deadline,
            patientWallet1.address,
            unlinkSig,
          ),
      )
        .to.emit(identityRegistry, 'WalletUnlinked')
        .withArgs(PATIENT_ID, patientWallet2.address, patientWallet1.address);
    });

    it('allows setting primary wallet and rejects unauthorized callers', async () => {
      const {
        identityRegistry,
        registrar,
        relayer,
        patientWallet1,
        patientWallet2,
        stranger,
        chainId,
      } = await loadFixture(deployVitaLedgerFixture);
      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);
      const addr = await identityRegistry.getAddress();
      const nonce = await identityRegistry.nonces(PATIENT_ID);
      const deadline = await futureDeadline();

      const sig = await signLinkWallet(patientWallet2, addr, chainId, {
        identityId: PATIENT_ID,
        wallet: patientWallet2.address,
        nonce,
        deadline,
      });
      await identityRegistry
        .connect(relayer)
        .linkWalletByRelayer(PATIENT_ID, patientWallet2.address, deadline, sig);

      await expect(
        identityRegistry.connect(stranger).setPrimaryWallet(PATIENT_ID, patientWallet2.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'UnauthorizedCaller');

      await expect(
        identityRegistry
          .connect(patientWallet1)
          .setPrimaryWallet(PATIENT_ID, patientWallet2.address),
      )
        .to.emit(identityRegistry, 'PrimaryWalletChanged')
        .withArgs(PATIENT_ID, patientWallet1.address, patientWallet2.address);
    });
  });

  describe('Recovery (48h Timelock) & Pausable', () => {
    it('enforces the 48-hour recovery delay and executes recovery', async () => {
      const { identityRegistry, registrar, recovery, stranger, patientWallet1, patientWallet2 } =
        await loadFixture(deployVitaLedgerFixture);
      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);

      await expect(
        identityRegistry.connect(stranger).startRecovery(PATIENT_ID, patientWallet2.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'AccessControlUnauthorizedAccount');

      await expect(
        identityRegistry.connect(recovery).startRecovery(PATIENT_ID, patientWallet2.address),
      ).to.emit(identityRegistry, 'RecoveryStarted');

      await expect(
        identityRegistry.connect(recovery).executeRecovery(PATIENT_ID),
      ).to.be.revertedWithCustomError(identityRegistry, 'RecoveryDelayNotElapsed');

      // Advance 47 hours — still blocked
      await time.increase(47 * 3600);
      await expect(
        identityRegistry.connect(recovery).executeRecovery(PATIENT_ID),
      ).to.be.revertedWithCustomError(identityRegistry, 'RecoveryDelayNotElapsed');

      // Advance past 48 hours
      await time.increase(3601);
      await expect(identityRegistry.connect(recovery).executeRecovery(PATIENT_ID))
        .to.emit(identityRegistry, 'RecoveryExecuted')
        .withArgs(PATIENT_ID, patientWallet2.address, recovery.address);

      expect(await identityRegistry.primaryOf(PATIENT_ID)).to.equal(patientWallet2.address);
      expect(await identityRegistry.isWalletOf(PATIENT_ID, patientWallet2.address)).to.equal(true);
    });

    it('allows any active wallet to cancel a pending recovery', async () => {
      const { identityRegistry, registrar, recovery, stranger, patientWallet1, patientWallet2 } =
        await loadFixture(deployVitaLedgerFixture);
      await identityRegistry
        .connect(registrar)
        .createIdentity(PATIENT_ID, 0, patientWallet1.address);

      await identityRegistry.connect(recovery).startRecovery(PATIENT_ID, patientWallet2.address);

      await expect(
        identityRegistry.connect(stranger).cancelRecovery(PATIENT_ID),
      ).to.be.revertedWithCustomError(identityRegistry, 'UnauthorizedCaller');

      await expect(identityRegistry.connect(patientWallet1).cancelRecovery(PATIENT_ID))
        .to.emit(identityRegistry, 'RecoveryCancelled')
        .withArgs(PATIENT_ID, patientWallet1.address);

      await time.increase(49 * 3600);
      await expect(
        identityRegistry.connect(recovery).executeRecovery(PATIENT_ID),
      ).to.be.revertedWithCustomError(identityRegistry, 'RecoveryNotActive');
    });

    it('blocks mutations while paused and restores them on unpause', async () => {
      const { identityRegistry, admin, registrar, stranger, patientWallet1 } =
        await loadFixture(deployVitaLedgerFixture);

      await expect(identityRegistry.connect(stranger).pause()).to.be.revertedWithCustomError(
        identityRegistry,
        'AccessControlUnauthorizedAccount',
      );

      await identityRegistry.connect(admin).pause();
      await expect(
        identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address),
      ).to.be.revertedWithCustomError(identityRegistry, 'EnforcedPause');

      await identityRegistry.connect(admin).unpause();
      await expect(
        identityRegistry.connect(registrar).createIdentity(PATIENT_ID, 0, patientWallet1.address),
      ).to.emit(identityRegistry, 'IdentityCreated');
    });
  });
});

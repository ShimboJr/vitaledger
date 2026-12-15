import { ethers } from 'ethers';
import { CONTRACT_ABIS, getDeployment, type ContractAddresses } from '@vitaledger/shared/contracts';
import { ChainJobStatus, type Prisma, WalletRecoveryStatus, WalletStatus } from '@prisma/client';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { prisma } from '../config/prisma.js';
import { getSocketServer } from './notification.service.js';
import { callContractTx } from '../utils/http.js';

export type ChainJobType =
  | 'IDENTITY_CREATE'
  | 'PATIENT_REGISTER'
  | 'PROVIDER_REGISTER'
  | 'PROVIDER_VERIFY'
  | 'PROVIDER_SUSPEND'
  | 'PROVIDER_REACTIVATE'
  | 'WALLET_LINK_BY_RELAYER'
  | 'WALLET_UNLINK_BY_RELAYER'
  | 'WALLET_SET_PRIMARY'
  | 'WALLET_START_RECOVERY'
  | 'WALLET_EXECUTE_RECOVERY'
  | 'RECORD_ANCHOR'
  | 'CONSENT_GRANT_WITH_SIG'
  | 'AUDIT_BATCH_ANCHOR';

export type ManagedContractName =
  | 'IdentityRegistry'
  | 'ProviderRegistry'
  | 'PatientRegistry'
  | 'RecordRegistry'
  | 'ConsentManager'
  | 'AccessAudit';

export interface ChainStatusSnapshot {
  connected: boolean;
  chainId: number;
  blockNumber: number | null;
  relayerAddress: string;
  relayerBalanceEth: string | null;
  lowBalanceWarning: boolean;
  addresses: ContractAddresses | null;
  error?: string;
}

const LOW_BALANCE_WEI = ethers.parseEther('0.05');
const LAST_RECONCILED_BLOCK_KEY = 'CHAIN_LAST_RECONCILED_BLOCK';

class ChainService {
  private defaultProvider: ethers.JsonRpcProvider | null = null;
  private defaultProviderUrl: string | null = null;
  private providerOverride: ethers.JsonRpcProvider | null = null;
  private addressesOverride: ContractAddresses | null = null;
  private relayerMutex: Promise<void> = Promise.resolve();
  private lastEventPollBlock = 0;

  private createStaticProvider(rpcUrl: string): ethers.JsonRpcProvider {
    const network = ethers.Network.from(env.CHAIN_ID);
    return new ethers.JsonRpcProvider(rpcUrl, network, {
      staticNetwork: network,
      batchMaxCount: 1,
    });
  }

  /** Allows tests to point ChainService at a specific local Hardhat node & contract addresses. */
  configure(options: { rpcUrl?: string; addresses?: ContractAddresses }): void {
    if (options.rpcUrl) {
      this.providerOverride?.destroy();
      this.providerOverride = this.createStaticProvider(options.rpcUrl);
    }
    if (options.addresses) {
      this.addressesOverride = options.addresses;
    }
  }

  resetOverrides(): void {
    this.providerOverride?.destroy();
    this.providerOverride = null;
    this.addressesOverride = null;
    this.lastEventPollBlock = 0;
  }

  getProvider(): ethers.JsonRpcProvider {
    if (this.providerOverride) return this.providerOverride;
    if (!this.defaultProvider || this.defaultProviderUrl !== env.RPC_URL) {
      this.defaultProvider?.destroy();
      this.defaultProvider = this.createStaticProvider(env.RPC_URL);
      this.defaultProviderUrl = env.RPC_URL;
    }
    return this.defaultProvider;
  }

  getRelayerWallet(): ethers.Wallet {
    return new ethers.Wallet(env.RELAYER_PRIVATE_KEY, this.getProvider());
  }

  getAddresses(): ContractAddresses | null {
    if (this.addressesOverride) return this.addressesOverride;
    const deployment = getDeployment(env.CHAIN_ID);
    return deployment?.contracts ?? null;
  }

  getContracts(signerOrProvider?: ethers.ContractRunner) {
    const addresses = this.getAddresses();
    if (!addresses) {
      return null;
    }
    const runner = signerOrProvider ?? this.getRelayerWallet();
    return {
      addresses,
      identityRegistry: new ethers.Contract(
        addresses.IdentityRegistry,
        CONTRACT_ABIS.IdentityRegistry,
        runner,
      ),
      providerRegistry: new ethers.Contract(
        addresses.ProviderRegistry,
        CONTRACT_ABIS.ProviderRegistry,
        runner,
      ),
      patientRegistry: new ethers.Contract(
        addresses.PatientRegistry,
        CONTRACT_ABIS.PatientRegistry,
        runner,
      ),
      recordRegistry: new ethers.Contract(
        addresses.RecordRegistry,
        CONTRACT_ABIS.RecordRegistry,
        runner,
      ),
      consentManager: new ethers.Contract(
        addresses.ConsentManager,
        CONTRACT_ABIS.ConsentManager,
        runner,
      ),
      accessAudit: new ethers.Contract(addresses.AccessAudit, CONTRACT_ABIS.AccessAudit, runner),
    };
  }

  /** Serializes relayer transactions to prevent nonce collisions. */
  async withRelayerLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.relayerMutex;
    let release!: () => void;
    this.relayerMutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async getStatus(): Promise<ChainStatusSnapshot> {
    const relayer = this.getRelayerWallet();
    const addresses = this.getAddresses();
    try {
      const provider = this.getProvider();
      const [network, blockNumber, balanceWei] = await Promise.all([
        provider.getNetwork(),
        provider.getBlockNumber(),
        provider.getBalance(relayer.address),
      ]);
      const lowBalanceWarning = balanceWei < LOW_BALANCE_WEI;
      if (lowBalanceWarning) {
        logger.warn(
          { relayer: relayer.address, balanceEth: ethers.formatEther(balanceWei) },
          'Relayer wallet balance is below 0.05 ETH threshold',
        );
      }
      return {
        connected: true,
        chainId: Number(network.chainId),
        blockNumber,
        relayerAddress: relayer.address,
        relayerBalanceEth: ethers.formatEther(balanceWei),
        lowBalanceWarning,
        addresses,
      };
    } catch (err: unknown) {
      return {
        connected: false,
        chainId: env.CHAIN_ID,
        blockNumber: null,
        relayerAddress: relayer.address,
        relayerBalanceEth: null,
        lowBalanceWarning: false,
        addresses,
        error: err instanceof Error ? err.message : 'RPC connection failed',
      };
    }
  }

  /** Funds a user/provider managed wallet with minimal gas from the relayer when direct msg.sender is required on-chain. */
  async ensureGasForManagedWallet(walletAddress: string): Promise<void> {
    const provider = this.getProvider();
    const balance = await provider.getBalance(walletAddress);
    const isLocalChain = env.CHAIN_ID === 31337;
    const minRequired = ethers.parseEther(isLocalChain ? '0.005' : '0.001');
    if (balance >= minRequired) return;

    await this.withRelayerLock(async () => {
      const relayer = this.getRelayerWallet();
      const tx = await relayer.sendTransaction({
        to: walletAddress,
        value: ethers.parseEther(isLocalChain ? '0.02' : '0.003'),
      });
      await tx.wait();
    });
  }

  async enqueueJob(type: ChainJobType, payload: Record<string, unknown>, idempotencyKey?: string) {
    if (idempotencyKey) {
      const existing = await prisma.chainJob.findUnique({ where: { idempotencyKey } });
      if (existing) return existing;
    }
    return prisma.chainJob.create({
      data: {
        type,
        idempotencyKey: idempotencyKey ?? null,
        payload: payload as Prisma.InputJsonValue,
        status: ChainJobStatus.PENDING,
        nextRunAt: new Date(),
      },
    });
  }

  /** Processes due ChainJob entries with exponential backoff and status tracking. */
  async processPendingJobs(
    limit = 10,
  ): Promise<{ processed: number; confirmed: number; failed: number }> {
    const now = new Date();
    const jobs = await prisma.chainJob.findMany({
      where: {
        status: { in: [ChainJobStatus.PENDING, ChainJobStatus.FAILED] },
        attempts: { lt: prisma.chainJob.fields.maxAttempts },
        txHash: null,
        nextRunAt: { lte: now },
      },
      orderBy: [{ nextRunAt: 'asc' }, { createdAt: 'asc' }],
      take: limit,
    });

    let confirmed = 0;
    let failed = 0;

    for (const job of jobs) {
      if (job.attempts >= job.maxAttempts || job.txHash) {
        continue;
      }

      // Atomically claim the job so overlapping cron/worker runs never double-submit the same job
      const claimed = await prisma.chainJob.updateMany({
        where: {
          id: job.id,
          status: { in: [ChainJobStatus.PENDING, ChainJobStatus.FAILED] },
          txHash: null,
        },
        data: { status: ChainJobStatus.SUBMITTED },
      });
      if (claimed.count === 0) {
        continue;
      }

      try {
        const receipt = await this.withRelayerLock(() =>
          this.executeJobOnChain(job.type as ChainJobType, job.payload as Record<string, unknown>),
        );

        await prisma.chainJob.update({
          where: { id: job.id },
          data: {
            status: ChainJobStatus.CONFIRMED,
            txHash: receipt.hash,
            blockNumber: receipt.blockNumber,
            error: null,
          },
        });
        await this.handleJobConfirmed(
          job.type as ChainJobType,
          job.payload as Record<string, unknown>,
          receipt,
        );
        confirmed += 1;
      } catch (err: unknown) {
        const nextAttempts = job.attempts + 1;
        const backoffMs = Math.min(2 ** nextAttempts * 5000, 300_000);
        const errorMessage = err instanceof Error ? err.message : 'Unknown chain error';

        await prisma.chainJob.updateMany({
          where: { id: job.id, txHash: null },
          data: {
            status: ChainJobStatus.FAILED,
            attempts: nextAttempts,
            error: errorMessage.slice(0, 1000),
            nextRunAt: new Date(Date.now() + backoffMs),
          },
        });
        failed += 1;
        logger.warn(
          { jobId: job.id, type: job.type, attempts: nextAttempts, errorMessage },
          'ChainJob execution failed',
        );
      }
    }

    return { processed: jobs.length, confirmed, failed };
  }

  /**
   * Ensures a patient's identity exists on the active chain's IdentityRegistry/PatientRegistry.
   * Self-heals seeded or pre-migration patients when contracts are freshly deployed to a new network (e.g. Sepolia).
   */
  private async ensurePatientOnChain(
    contracts: NonNullable<ReturnType<ChainService['getContracts']>>,
    patientIdentityId: string,
    preferredWallet?: string,
  ): Promise<void> {
    const isActive = (await contracts.identityRegistry.getFunction('isActiveIdentity')(
      patientIdentityId,
    )) as boolean;
    if (isActive) return;

    const dbWallet = await prisma.wallet.findFirst({
      where: { identityId: patientIdentityId, status: WalletStatus.ACTIVE },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
      select: { address: true },
    });
    const initialWallet = preferredWallet || dbWallet?.address;
    if (!initialWallet) return;

    const alreadyRegistered = (await contracts.patientRegistry.getFunction('isRegisteredPatient')(
      patientIdentityId,
    )) as boolean;
    if (!alreadyRegistered) {
      await callContractTx(contracts.patientRegistry, 'registerPatient', [
        patientIdentityId,
        initialWallet,
      ]);
      logger.info(
        { patientIdentityId, initialWallet },
        'Auto-registered existing patient identity on active chain',
      );
    }
  }

  /**
   * Ensures an active verified practitioner exists on the active chain's ProviderRegistry
   * before anchoring records signed by them.
   */
  private async ensureProviderOnChain(
    contracts: NonNullable<ReturnType<ChainService['getContracts']>>,
    providerIdentityId: string,
  ): Promise<void> {
    const isActive = (await contracts.providerRegistry.getFunction('isActiveProvider')(
      providerIdentityId,
    )) as boolean;
    if (isActive) return;

    const practitioner = await prisma.practitioner.findUnique({
      where: { identityId: providerIdentityId },
      include: {
        facility: { select: { identityId: true } },
        user: { select: { role: true } },
      },
    });
    if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') return;

    const licenceHash = ethers.keccak256(
      ethers.toUtf8Bytes(`${practitioner.regulator}:${practitioner.licenceNumber}`),
    );
    const roleType = ethers.keccak256(ethers.toUtf8Bytes(practitioner.user.role));
    try {
      await callContractTx(contracts.providerRegistry, 'registerProvider', [
        providerIdentityId,
        licenceHash,
        roleType,
        practitioner.facility.identityId,
      ]);
    } catch {
      // Provider may already exist in PENDING status; proceed to verifyProvider
    }
    await callContractTx(contracts.providerRegistry, 'verifyProvider', [providerIdentityId]);
    logger.info(
      { providerIdentityId },
      'Auto-registered and verified active practitioner on active chain',
    );
  }

  private async executeJobOnChain(
    type: ChainJobType,
    payload: Record<string, unknown>,
  ): Promise<ethers.TransactionReceipt> {
    const contracts = this.getContracts();
    if (!contracts) {
      throw new Error(`No contract deployment found for chainId ${String(env.CHAIN_ID)}`);
    }

    switch (type) {
      case 'IDENTITY_CREATE':
        return callContractTx(contracts.identityRegistry, 'createIdentity', [
          payload.identityId,
          payload.kind,
          payload.initialWallet,
        ]);
      case 'PATIENT_REGISTER':
        return callContractTx(contracts.patientRegistry, 'registerPatient', [
          payload.identityId,
          payload.initialWallet,
        ]);
      case 'PROVIDER_REGISTER':
        return callContractTx(contracts.providerRegistry, 'registerProvider', [
          payload.identityId,
          payload.licenceHash,
          payload.roleType,
          payload.facilityIdentityId,
        ]);
      case 'PROVIDER_VERIFY':
        return callContractTx(contracts.providerRegistry, 'verifyProvider', [payload.identityId]);
      case 'PROVIDER_SUSPEND':
        return callContractTx(contracts.providerRegistry, 'suspendProvider', [
          payload.identityId,
          payload.reasonHash ?? ethers.keccak256(ethers.toUtf8Bytes('ADMIN_SUSPENDED')),
        ]);
      case 'PROVIDER_REACTIVATE':
        return callContractTx(contracts.providerRegistry, 'reactivateProvider', [
          payload.identityId,
        ]);
      case 'WALLET_LINK_BY_RELAYER':
        await this.ensurePatientOnChain(contracts, String(payload.identityId));
        return callContractTx(contracts.identityRegistry, 'linkWalletByRelayer', [
          payload.identityId,
          payload.newWallet,
          payload.deadline,
          payload.signature,
        ]);
      case 'WALLET_UNLINK_BY_RELAYER':
        await this.ensurePatientOnChain(
          contracts,
          String(payload.identityId),
          typeof payload.signerWallet === 'string' ? payload.signerWallet : undefined,
        );
        return callContractTx(contracts.identityRegistry, 'unlinkWalletByRelayer', [
          payload.identityId,
          payload.wallet,
          payload.replacementPrimary ?? ethers.ZeroAddress,
          payload.deadline,
          payload.signerWallet,
          payload.signature,
        ]);
      case 'WALLET_SET_PRIMARY':
        await this.ensurePatientOnChain(contracts, String(payload.identityId));
        return callContractTx(contracts.identityRegistry, 'setPrimaryWallet', [
          payload.identityId,
          payload.wallet,
        ]);
      case 'WALLET_START_RECOVERY':
        await this.ensurePatientOnChain(contracts, String(payload.identityId));
        return callContractTx(contracts.identityRegistry, 'startRecovery', [
          payload.identityId,
          payload.newWallet,
        ]);
      case 'WALLET_EXECUTE_RECOVERY':
        return callContractTx(contracts.identityRegistry, 'executeRecovery', [payload.identityId]);
      case 'RECORD_ANCHOR':
        await this.ensurePatientOnChain(contracts, String(payload.patientIdentityId));
        await this.ensureProviderOnChain(contracts, String(payload.authorIdentityId));
        return callContractTx(contracts.recordRegistry, 'anchorRecord', [
          payload.recordId,
          payload.patientIdentityId,
          payload.recordType,
          payload.contentHash,
          payload.prevHash,
          payload.version,
          payload.storageRefHash,
          payload.authorIdentityId,
        ]);
      case 'CONSENT_GRANT_WITH_SIG':
        await this.ensurePatientOnChain(
          contracts,
          String(payload.patientIdentityId),
          typeof payload.signerWallet === 'string' ? payload.signerWallet : undefined,
        );
        return callContractTx(contracts.consentManager, 'grantConsentWithSig', [
          payload.patientIdentityId,
          payload.granteeIdentityId,
          payload.scopeMask,
          payload.expiresAt,
          payload.purposeHash,
          payload.deadline,
          payload.signerWallet,
          payload.signature,
        ]);
      case 'AUDIT_BATCH_ANCHOR':
        return callContractTx(contracts.accessAudit, 'anchorAuditBatch', [
          payload.merkleRoot,
          payload.fromSeq,
          payload.toSeq,
          payload.count,
        ]);
      default: {
        const exhaustive: never = type;
        throw new Error(`Unsupported ChainJobType: ${String(exhaustive)}`);
      }
    }
  }

  private async handleJobConfirmed(
    type: ChainJobType,
    payload: Record<string, unknown>,
    receipt: ethers.TransactionReceipt,
  ): Promise<void> {
    if (type === 'RECORD_ANCHOR' && typeof payload.clinicalRecordDbId === 'string') {
      const existingRecord = await prisma.clinicalRecord.findUnique({
        where: { id: payload.clinicalRecordDbId },
        select: { signerAddress: true },
      });
      await prisma.clinicalRecord.update({
        where: { id: payload.clinicalRecordDbId },
        data: {
          anchorStatus: 'ANCHORED',
          txHash: receipt.hash,
          signerAddress: existingRecord?.signerAddress ?? this.getRelayerWallet().address,
        },
      });
    } else if (
      type === 'CONSENT_GRANT_WITH_SIG' &&
      typeof payload.patientIdentityId === 'string' &&
      typeof payload.granteeIdentityId === 'string'
    ) {
      await prisma.consentCache.updateMany({
        where: {
          patientIdentityId: payload.patientIdentityId,
          granteeIdentityId: payload.granteeIdentityId,
        },
        data: { txHash: receipt.hash },
      });
    } else if (type === 'AUDIT_BATCH_ANCHOR' && typeof payload.auditBatchId === 'string') {
      await prisma.auditBatch.update({
        where: { id: payload.auditBatchId },
        data: {
          status: 'ANCHORED',
          txHash: receipt.hash,
          anchoredAt: new Date(),
        },
      });
    } else if (
      (type === 'PATIENT_REGISTER' ||
        type === 'IDENTITY_CREATE' ||
        type === 'WALLET_LINK_BY_RELAYER') &&
      typeof payload.walletId === 'string'
    ) {
      await prisma.wallet.update({
        where: { id: payload.walletId },
        data: {
          status: WalletStatus.ACTIVE,
          linkTxHash: receipt.hash,
          linkedAt: new Date(),
          verifiedAt: new Date(),
        },
      });
    } else if (type === 'WALLET_START_RECOVERY' && typeof payload.recoveryRequestId === 'string') {
      await prisma.walletRecoveryRequest.update({
        where: { id: payload.recoveryRequestId },
        data: { txHash: receipt.hash },
      });
    } else if (
      type === 'WALLET_EXECUTE_RECOVERY' &&
      typeof payload.recoveryRequestId === 'string'
    ) {
      await prisma.walletRecoveryRequest.update({
        where: { id: payload.recoveryRequestId },
        data: {
          status: WalletRecoveryStatus.EXECUTED,
          executedAt: new Date(),
          txHash: receipt.hash,
        },
      });
    }

    getSocketServer()?.emit('chain:event', {
      type,
      txHash: receipt.hash,
      blockNumber: receipt.blockNumber,
      timestamp: new Date().toISOString(),
    });
  }

  /** Polls and reconciles on-chain events into DB caches from `fromBlock` to `latestBlock`. */
  async reconcileEvents(
    fromBlockOverride?: number,
  ): Promise<{ eventsProcessed: number; toBlock: number }> {
    const contracts = this.getContracts(this.getProvider());
    if (!contracts) {
      return { eventsProcessed: 0, toBlock: 0 };
    }

    const latestBlock = await this.getProvider().getBlockNumber();
    const isLocalChain = env.CHAIN_ID === 31337;
    const publicWindow = 9; // 10 blocks inclusive — compatible with Alchemy Free & Infura eth_getLogs limits

    let fromBlock = fromBlockOverride;
    if (fromBlock === undefined) {
      if (this.lastEventPollBlock > 0) {
        fromBlock = this.lastEventPollBlock + 1;
      } else {
        const stored = await prisma.setting.findUnique({
          where: { key: LAST_RECONCILED_BLOCK_KEY },
        });
        const storedObj =
          stored && typeof stored.value === 'object' && stored.value !== null
            ? (stored.value as { blockNumber?: number; chainId?: number })
            : null;
        const storedMatchesChain =
          storedObj &&
          typeof storedObj.blockNumber === 'number' &&
          (storedObj.chainId === undefined ? isLocalChain : storedObj.chainId === env.CHAIN_ID);

        if (storedMatchesChain && storedObj.blockNumber !== undefined) {
          fromBlock = Math.max(0, storedObj.blockNumber + 1);
        } else if (isLocalChain) {
          fromBlock = 0;
        } else {
          const deployedBlock = getDeployment(env.CHAIN_ID)?.deployedBlock;
          fromBlock = Math.max(0, deployedBlock ?? latestBlock - publicWindow, latestBlock - publicWindow);
        }
      }
    }

    if (!isLocalChain && fromBlockOverride === undefined && latestBlock - fromBlock > 50) {
      fromBlock = Math.max(0, latestBlock - publicWindow);
    }

    if (fromBlock > latestBlock) {
      return { eventsProcessed: 0, toBlock: latestBlock };
    }

    const toBlock =
      !isLocalChain && fromBlockOverride === undefined
        ? Math.min(latestBlock, fromBlock + publicWindow)
        : latestBlock;

    let eventsProcessed = 0;

    // 1. ConsentGranted
    const grantedLogs = await contracts.consentManager.queryFilter(
      'ConsentGranted',
      fromBlock,
      toBlock,
    );
    for (const ev of grantedLogs) {
      if (!('args' in ev)) continue;
      const [patientIdentityId, granteeIdentityId, scopeMask, expiresAt, purposeHash, signer] =
        ev.args as unknown as [string, string, bigint, bigint, string, string];
      const patient = await prisma.patient.findUnique({ where: { identityId: patientIdentityId } });
      if (!patient) continue;
      const practitioner = await prisma.practitioner.findUnique({
        where: { identityId: granteeIdentityId },
      });
      const facility = await prisma.facility.findUnique({
        where: { identityId: granteeIdentityId },
      });
      await prisma.consentCache.upsert({
        where: {
          patientIdentityId_granteeIdentityId: {
            patientIdentityId,
            granteeIdentityId,
          },
        },
        update: {
          scopeMask: Number(scopeMask),
          expiresAt: new Date(Number(expiresAt) * 1000),
          purposeHash,
          revokedAt: null,
          txHash: ev.transactionHash,
          grantedBySigner: signer,
        },
        create: {
          patientId: patient.id,
          patientIdentityId,
          granteeIdentityId,
          granteeType: facility ? 'FACILITY' : 'PRACTITIONER',
          facilityId: facility?.id ?? null,
          practitionerId: practitioner?.id ?? null,
          scopeMask: Number(scopeMask),
          purposeHash,
          expiresAt: new Date(Number(expiresAt) * 1000),
          txHash: ev.transactionHash,
          grantedBySigner: signer,
        },
      });
      eventsProcessed += 1;
    }

    // 2. ConsentRevoked
    const revokedLogs = await contracts.consentManager.queryFilter(
      'ConsentRevoked',
      fromBlock,
      toBlock,
    );
    for (const ev of revokedLogs) {
      if (!('args' in ev)) continue;
      const [patientIdentityId, granteeIdentityId] = ev.args as unknown as [string, string];
      await prisma.consentCache.updateMany({
        where: { patientIdentityId, granteeIdentityId },
        data: { revokedAt: new Date(), txHash: ev.transactionHash },
      });
      eventsProcessed += 1;
    }

    // 3. RecordAnchored
    const anchoredLogs = await contracts.recordRegistry.queryFilter(
      'RecordAnchored',
      fromBlock,
      toBlock,
    );
    for (const ev of anchoredLogs) {
      if (!('args' in ev)) continue;
      const [recordId, , version, contentHash, authorIdentityId, signer] = ev.args as unknown as [
        string,
        string,
        bigint,
        string,
        string,
        string,
      ];
      await prisma.clinicalRecord.updateMany({
        where: { chainRecordId: recordId, version: Number(version), contentHash },
        data: {
          anchorStatus: 'ANCHORED',
          txHash: ev.transactionHash,
          anchoredByIdentityId: authorIdentityId,
          signerAddress: signer,
        },
      });
      eventsProcessed += 1;
    }

    // 4. WalletLinked & WalletUnlinked & PrimaryWalletChanged
    const walletLinkedLogs = await contracts.identityRegistry.queryFilter(
      'WalletLinked',
      fromBlock,
      toBlock,
    );
    for (const ev of walletLinkedLogs) {
      if (!('args' in ev)) continue;
      const [identityId, walletAddr] = ev.args as unknown as [string, string];
      await prisma.wallet.updateMany({
        where: {
          identityId,
          addressLower: walletAddr.toLowerCase(),
          status: { not: WalletStatus.REVOKED },
        },
        data: { status: WalletStatus.ACTIVE, linkTxHash: ev.transactionHash, linkedAt: new Date() },
      });
      eventsProcessed += 1;
    }

    const primaryChangedLogs = await contracts.identityRegistry.queryFilter(
      'PrimaryWalletChanged',
      fromBlock,
      toBlock,
    );
    for (const ev of primaryChangedLogs) {
      if (!('args' in ev)) continue;
      const [identityId, oldPrimary, newPrimary] = ev.args as unknown as [string, string, string];
      await prisma.$transaction([
        prisma.wallet.updateMany({
          where: { identityId, addressLower: oldPrimary.toLowerCase() },
          data: { isPrimary: false },
        }),
        prisma.wallet.updateMany({
          where: {
            identityId,
            addressLower: newPrimary.toLowerCase(),
            status: WalletStatus.ACTIVE,
          },
          data: { isPrimary: true },
        }),
      ]);
      eventsProcessed += 1;
    }

    const walletUnlinkedLogs = await contracts.identityRegistry.queryFilter(
      'WalletUnlinked',
      fromBlock,
      toBlock,
    );
    for (const ev of walletUnlinkedLogs) {
      if (!('args' in ev)) continue;
      const [identityId, walletAddr] = ev.args as unknown as [string, string];
      await prisma.wallet.updateMany({
        where: {
          identityId,
          addressLower: walletAddr.toLowerCase(),
          status: { not: WalletStatus.REVOKED },
        },
        data: { status: WalletStatus.REVOKED, isPrimary: false, revokedAt: new Date() },
      });
      eventsProcessed += 1;
    }

    this.lastEventPollBlock = toBlock;
    await prisma.setting.upsert({
      where: { key: LAST_RECONCILED_BLOCK_KEY },
      update: { value: { chainId: env.CHAIN_ID, blockNumber: toBlock } },
      create: {
        key: LAST_RECONCILED_BLOCK_KEY,
        value: { chainId: env.CHAIN_ID, blockNumber: toBlock },
        description: 'Last block number reconciled by ChainService event listener',
      },
    });

    return { eventsProcessed, toBlock };
  }

  private getManagedContractByName(
    contracts: NonNullable<ReturnType<ChainService['getContracts']>>,
    name: ManagedContractName,
  ): ethers.Contract {
    switch (name) {
      case 'IdentityRegistry':
        return contracts.identityRegistry;
      case 'ProviderRegistry':
        return contracts.providerRegistry;
      case 'PatientRegistry':
        return contracts.patientRegistry;
      case 'RecordRegistry':
        return contracts.recordRegistry;
      case 'ConsentManager':
        return contracts.consentManager;
      case 'AccessAudit':
        return contracts.accessAudit;
    }
  }

  async setContractPaused(
    contractName: ManagedContractName,
    paused: boolean,
  ): Promise<{ contractName: ManagedContractName; paused: boolean; txHash: string }> {
    const contracts = this.getContracts();
    if (!contracts) {
      throw new Error(`No contract deployment found for chainId ${String(env.CHAIN_ID)}`);
    }
    const target = this.getManagedContractByName(contracts, contractName);
    const receipt = await this.withRelayerLock(() =>
      callContractTx(target, paused ? 'pause' : 'unpause', []),
    );
    return { contractName, paused, txHash: receipt.hash };
  }

  async getContractPauseStates(): Promise<
    Array<{ name: ManagedContractName; address: string; paused: boolean }>
  > {
    const contracts = this.getContracts(this.getProvider());
    if (!contracts) return [];
    const names: ManagedContractName[] = [
      'IdentityRegistry',
      'ProviderRegistry',
      'PatientRegistry',
      'RecordRegistry',
      'ConsentManager',
      'AccessAudit',
    ];
    return Promise.all(
      names.map(async (name) => {
        const contract = this.getManagedContractByName(contracts, name);
        const paused = (await contract.getFunction('paused')()) as boolean;
        return { name, address: contracts.addresses[name], paused };
      }),
    );
  }
}

export const chainService = new ChainService();

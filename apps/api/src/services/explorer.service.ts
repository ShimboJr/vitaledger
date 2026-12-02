import { ethers } from 'ethers';
import { CONTRACT_ABIS } from '@vitaledger/shared/contracts';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { BadRequestError, NotFoundError, ServiceUnavailableError } from '../errors/AppError.js';
import { chainService } from './chain.service.js';

function createInterfaces() {
  return {
    IdentityRegistry: new ethers.Interface(CONTRACT_ABIS.IdentityRegistry),
    ProviderRegistry: new ethers.Interface(CONTRACT_ABIS.ProviderRegistry),
    PatientRegistry: new ethers.Interface(CONTRACT_ABIS.PatientRegistry),
    RecordRegistry: new ethers.Interface(CONTRACT_ABIS.RecordRegistry),
    ConsentManager: new ethers.Interface(CONTRACT_ABIS.ConsentManager),
    AccessAudit: new ethers.Interface(CONTRACT_ABIS.AccessAudit),
  };
}

function serializeArg(val: unknown): unknown {
  if (typeof val === 'bigint') return val.toString();
  if (Array.isArray(val)) return val.map(serializeArg);
  return val;
}

function decodeLog(
  log: ethers.Log,
  interfaces: ReturnType<typeof createInterfaces>,
): { contract: string; event: string; args: Record<string, unknown> } | null {
  for (const [contractName, iface] of Object.entries(interfaces)) {
    try {
      const parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
      if (!parsed) continue;
      const args: Record<string, unknown> = {};
      parsed.fragment.inputs.forEach((inp, idx) => {
        args[inp.name || String(idx)] = serializeArg(parsed.args[idx]);
      });
      return { contract: contractName, event: parsed.name, args };
    } catch {
      // Not emitted by this ABI
    }
  }
  return null;
}

export async function getRecentBlocks(limit = 10) {
  const provider = chainService.getProvider();
  try {
    const latest = await provider.getBlockNumber();
    const count = Math.min(Math.max(limit, 1), 25);
    const blocks = [];
    for (let b = latest; b >= Math.max(0, latest - count + 1); b--) {
      const block = await provider.getBlock(b);
      if (!block) continue;
      blocks.push({
        number: block.number,
        hash: block.hash,
        parentHash: block.parentHash,
        timestamp: new Date(block.timestamp * 1000).toISOString(),
        txCount: block.transactions.length,
        gasUsed: block.gasUsed.toString(),
      });
    }
    return { latestBlock: latest, blocks };
  } catch {
    throw new ServiceUnavailableError('Blockchain RPC unreachable');
  }
}

export async function getTransactionDetails(txHash: string) {
  const provider = chainService.getProvider();
  const [tx, receipt] = await Promise.all([
    provider.getTransaction(txHash),
    provider.getTransactionReceipt(txHash),
  ]);
  if (!tx) throw new NotFoundError('Transaction not found on chain');

  const interfaces = createInterfaces();
  const decodedEvents = (receipt?.logs ?? [])
    .map((log) => decodeLog(log, interfaces))
    .filter((e): e is NonNullable<typeof e> => e !== null);

  return {
    hash: tx.hash,
    blockNumber: tx.blockNumber,
    from: tx.from,
    to: tx.to,
    nonce: tx.nonce,
    status: receipt ? (receipt.status === 1 ? 'CONFIRMED' : 'REVERTED') : 'PENDING',
    gasUsed: receipt?.gasUsed.toString() ?? null,
    decodedEvents,
  };
}

export async function getRecentDecodedEvents(fromBlockParam?: number, limit = 50) {
  const provider = chainService.getProvider();
  const addresses = chainService.getAddresses();
  if (!addresses) return { events: [], latestBlock: 0 };

  const latestBlock = await provider.getBlockNumber();
  const defaultLookback = env.CHAIN_ID === 31337 ? 500 : 100;
  let fromBlock = fromBlockParam ?? Math.max(0, latestBlock - defaultLookback);
  const addressList = Object.values(addresses);
  let rawLogs: ethers.Log[];
  try {
    rawLogs = await provider.getLogs({
      address: addressList,
      fromBlock,
      toBlock: latestBlock,
    });
  } catch {
    // Public free-tier RPCs (e.g. Alchemy Free) cap eth_getLogs to 10 blocks inclusive
    fromBlock = Math.max(0, latestBlock - 9);
    rawLogs = await provider.getLogs({
      address: addressList,
      fromBlock,
      toBlock: latestBlock,
    });
  }

  const interfaces = createInterfaces();
  const events = rawLogs
    .slice(-Math.min(limit, 200))
    .reverse()
    .map((log) => {
      const decoded = decodeLog(log, interfaces);
      return {
        blockNumber: log.blockNumber,
        transactionHash: log.transactionHash,
        address: log.address,
        contract: decoded?.contract ?? 'Unknown',
        event: decoded?.event ?? 'Unknown',
        args: decoded?.args ?? {},
      };
    });

  return { latestBlock, fromBlock, events };
}

export async function listAnchoredRecordsMetadata(limit = 50) {
  return prisma.clinicalRecord.findMany({
    where: { anchorStatus: 'ANCHORED' },
    select: {
      id: true,
      chainRecordId: true,
      recordType: true,
      version: true,
      prevHash: true,
      contentHash: true,
      txHash: true,
      anchorStatus: true,
      anchoredByIdentityId: true,
      signerAddress: true,
      status: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 200),
  });
}

export async function listAuditBatches(limit = 50) {
  return prisma.auditBatch.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 200),
  });
}

/**
 * Identity lookup returning linked wallets (DB + on-chain) and on-chain wallet link/unlink/primary events.
 */
export async function lookupIdentityOnChain(identityId: string) {
  const dbWallets = await prisma.wallet.findMany({
    where: { identityId },
    select: {
      id: true,
      address: true,
      type: true,
      status: true,
      isPrimary: true,
      label: true,
      chainId: true,
      linkTxHash: true,
      linkedAt: true,
      revokedAt: true,
    },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
  });

  let onChain: {
    exists: boolean;
    primaryWallet: string | null;
    activeWallets: string[];
    events: Array<{ event: string; blockNumber: number; txHash: string; args: Record<string, unknown> }>;
  } = {
    exists: false,
    primaryWallet: null,
    activeWallets: [],
    events: [],
  };

  const contracts = chainService.getContracts(chainService.getProvider());
  if (contracts) {
    try {
      const activeWallets = (await contracts.identityRegistry.getFunction('walletsOf')(
        identityId,
      )) as string[];
      const primaryWallet = (await contracts.identityRegistry.getFunction('primaryOf')(
        identityId,
      )) as string;
      const latestBlock = await chainService.getProvider().getBlockNumber();
      const fromBlock = Math.max(0, latestBlock - (env.CHAIN_ID === 31337 ? 5000 : 100));
      const interfaces = createInterfaces();

      const eventNames = [
        'IdentityCreated',
        'WalletLinked',
        'WalletUnlinked',
        'PrimaryWalletChanged',
        'RecoveryStarted',
        'RecoveryExecuted',
      ];

      const collected: Array<{
        event: string;
        blockNumber: number;
        txHash: string;
        args: Record<string, unknown>;
      }> = [];

      for (const evName of eventNames) {
        const filter = contracts.identityRegistry.filters[evName]?.(identityId);
        if (!filter) continue;
        let logs: Array<ethers.EventLog | ethers.Log> = [];
        try {
          logs = await contracts.identityRegistry.queryFilter(filter, fromBlock, latestBlock);
        } catch {
          try {
            logs = await contracts.identityRegistry.queryFilter(
              filter,
              Math.max(0, latestBlock - 9),
              latestBlock,
            );
          } catch {
            logs = [];
          }
        }
        for (const l of logs) {
          const decoded = decodeLog(l, interfaces);
          collected.push({
            event: decoded?.event ?? evName,
            blockNumber: l.blockNumber,
            txHash: l.transactionHash,
            args: decoded?.args ?? {},
          });
        }
      }

      onChain = {
        exists: primaryWallet !== ethers.ZeroAddress || activeWallets.length > 0,
        primaryWallet: primaryWallet === ethers.ZeroAddress ? null : primaryWallet,
        activeWallets,
        events: collected.sort((a, b) => a.blockNumber - b.blockNumber),
      };
    } catch {
      // RPC unavailable
    }
  }

  return {
    identityId,
    dbWallets,
    onChain,
  };
}

export async function getExplorerOverview() {
  const provider = chainService.getProvider();
  const addresses = chainService.getAddresses();
  const interfaces = createInterfaces();

  let blockNumber: number | null = null;
  let gasPriceGwei: string | null = null;
  let connected = false;

  try {
    const [bn, feeData] = await Promise.all([
      provider.getBlockNumber(),
      provider.getFeeData(),
    ]);
    blockNumber = bn;
    gasPriceGwei = feeData.gasPrice
      ? Number(ethers.formatUnits(feeData.gasPrice, 'gwei')).toFixed(2)
      : '0.00';
    connected = true;
  } catch {
    connected = false;
  }

  const contracts = (
    Object.entries(interfaces) as Array<[keyof typeof CONTRACT_ABIS, ethers.Interface]>
  ).map(([name, iface]) => {
    const functions: string[] = [];
    const events: string[] = [];
    iface.forEachFunction((fn) => {
      functions.push(fn.format('minimal'));
    });
    iface.forEachEvent((ev) => {
      events.push(ev.format('minimal'));
    });
    return {
      name,
      address: addresses ? addresses[name] : null,
      functions,
      events,
    };
  });

  return {
    network: {
      chainId: env.CHAIN_ID,
      connected,
      blockNumber,
      gasPriceGwei,
    },
    contracts,
  };
}

/**
 * Anchored-record search by contentHash, chainRecordId, record ID, or txHash.
 * Strictly NEVER returns patient identity or clinical plaintext.
 */
export async function searchAnchoredRecords(query: string) {
  const q = query.trim();
  if (!q) {
    return listAnchoredRecordsMetadata(50);
  }
  return prisma.clinicalRecord.findMany({
    where: {
      OR: [
        { contentHash: { contains: q, mode: 'insensitive' } },
        { chainRecordId: { contains: q, mode: 'insensitive' } },
        { txHash: { contains: q, mode: 'insensitive' } },
        { id: q },
      ],
    },
    select: {
      id: true,
      chainRecordId: true,
      recordType: true,
      version: true,
      prevHash: true,
      contentHash: true,
      txHash: true,
      anchorStatus: true,
      anchoredByIdentityId: true,
      signerAddress: true,
      status: true,
      createdAt: true,
    },
    orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
    take: 50,
  });
}

/**
 * Identity lookup by either bytes32 identityId OR 0x EVM wallet address.
 * Returns identity kind (PATIENT / PRACTITIONER / FACILITY), linked wallets, and wallet/recovery events.
 * Zero personal data is ever returned.
 */
export async function lookupIdentityByQuery(query: string) {
  const q = query.trim();
  let resolvedIdentityId = q;

  if (/^0x[a-fA-F0-9]{40}$/.test(q)) {
    const wallet = await prisma.wallet.findFirst({
      where: { addressLower: q.toLowerCase() },
      orderBy: { createdAt: 'desc' },
      select: { identityId: true },
    });
    if (!wallet || !wallet.identityId) {
      throw new NotFoundError('No identity linked to this wallet address');
    }
    resolvedIdentityId = wallet.identityId;
  } else if (!/^0x[a-fA-F0-9]{64}$/.test(q)) {
    throw new BadRequestError('Enter a valid bytes32 identityId (66 chars) or 0x wallet address (42 chars)');
  }

  const [base, patient, practitioner, facility, dbWalletLogs] = await Promise.all([
    lookupIdentityOnChain(resolvedIdentityId),
    prisma.patient.findUnique({ where: { identityId: resolvedIdentityId }, select: { id: true } }),
    prisma.practitioner.findUnique({
      where: { identityId: resolvedIdentityId },
      select: { id: true, regulator: true, verifiedStatus: true },
    }),
    prisma.facility.findUnique({
      where: { identityId: resolvedIdentityId },
      select: { id: true, code: true, status: true },
    }),
    prisma.accessLog.findMany({
      where: {
        actorIdentityId: resolvedIdentityId,
        action: {
          in: [
            'WALLET_MANAGED_CREATED',
            'WALLET_EXTERNAL_LINKED',
            'WALLET_UNLINKED',
            'WALLET_PRIMARY_CHANGED',
            'WALLET_RECOVERY_REQUESTED',
            'WALLET_RECOVERY_APPROVED',
            'WALLET_RECOVERY_CANCELLED',
          ],
        },
      },
      select: { seq: true, action: true, signerAddress: true, outcome: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 40,
    }),
  ]);

  const kind: 'PATIENT' | 'PRACTITIONER' | 'FACILITY' | 'UNKNOWN' = patient
    ? 'PATIENT'
    : practitioner
      ? 'PRACTITIONER'
      : facility
        ? 'FACILITY'
        : 'UNKNOWN';

  return {
    ...base,
    kind,
    auditWalletEvents: dbWalletLogs,
  };
}

/**
 * 14-day daily chart series for Explorer: tx/day, anchors/day, consents granted vs revoked, wallets linked/day.
 */
export async function getExplorerCharts() {
  const days = 14;
  const now = new Date();
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));

  const [jobs, records, consents, wallets] = await Promise.all([
    prisma.chainJob.findMany({
      where: { createdAt: { gte: since } },
      select: { createdAt: true, status: true },
    }),
    prisma.clinicalRecord.findMany({
      where: { createdAt: { gte: since }, anchorStatus: 'ANCHORED' },
      select: { createdAt: true },
    }),
    prisma.consentCache.findMany({
      where: {
        OR: [{ createdAt: { gte: since } }, { revokedAt: { gte: since } }],
      },
      select: { createdAt: true, revokedAt: true },
    }),
    prisma.wallet.findMany({
      where: { createdAt: { gte: since } },
      select: { createdAt: true },
    }),
  ]);

  const buckets = new Map<
    string,
    { date: string; transactions: number; anchors: number; consentsGranted: number; consentsRevoked: number; walletsLinked: number }
  >();

  for (let i = 0; i < days; i++) {
    const d = new Date(since.getTime() + i * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    buckets.set(key, {
      date: key,
      transactions: 0,
      anchors: 0,
      consentsGranted: 0,
      consentsRevoked: 0,
      walletsLinked: 0,
    });
  }

  for (const j of jobs) {
    const b = buckets.get(j.createdAt.toISOString().slice(0, 10));
    if (b) b.transactions += 1;
  }
  for (const r of records) {
    const b = buckets.get(r.createdAt.toISOString().slice(0, 10));
    if (b) b.anchors += 1;
  }
  for (const c of consents) {
    const g = buckets.get(c.createdAt.toISOString().slice(0, 10));
    if (g) g.consentsGranted += 1;
    if (c.revokedAt) {
      const rv = buckets.get(c.revokedAt.toISOString().slice(0, 10));
      if (rv) rv.consentsRevoked += 1;
    }
  }
  for (const w of wallets) {
    const b = buckets.get(w.createdAt.toISOString().slice(0, 10));
    if (b) b.walletsLinked += 1;
  }

  return { series: Array.from(buckets.values()) };
}


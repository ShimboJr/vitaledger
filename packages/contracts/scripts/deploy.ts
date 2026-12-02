import { ethers, network, artifacts } from 'hardhat';
import * as fs from 'fs';
import * as path from 'path';

interface ContractAddresses {
  IdentityRegistry: string;
  ProviderRegistry: string;
  PatientRegistry: string;
  RecordRegistry: string;
  ConsentManager: string;
  AccessAudit: string;
}

interface NetworkDeployment {
  chainId: number;
  networkName: string;
  deployedAt: string;
  deployedBlock?: number;
  deployer: string;
  contracts: ContractAddresses;
}

async function main(): Promise<void> {
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  if (!deployer) {
    throw new Error(
      'No deployer signer available. Set DEPLOYER_PRIVATE_KEY in packages/contracts/.env for testnet deployments.',
    );
  }

  const relayerAddress = process.env.RELAYER_ADDRESS || signers[1]?.address || deployer.address;
  const registrarAddress = process.env.REGISTRAR_ADDRESS || deployer.address;
  const auditorAddress = process.env.AUDITOR_ADDRESS || signers[2]?.address || deployer.address;
  const recoveryAddress = process.env.RECOVERY_ADDRESS || deployer.address;
  const regulatorAddress = process.env.REGULATOR_ADDRESS || deployer.address;

  const net = await ethers.provider.getNetwork();
  const chainId = Number(net.chainId);
  const startBlock = await ethers.provider.getBlockNumber();
  const startBalance = await ethers.provider.getBalance(deployer.address);

  if (chainId !== 31337 && startBalance === 0n) {
    throw new Error(
      `Deployer wallet ${deployer.address} has 0 ETH on ${network.name} (chainId=${String(chainId)}). Fund it with testnet ETH from a faucet before deploying.`,
    );
  }

  console.log(`Deploying VitaLedger contracts to ${network.name} (chainId=${String(chainId)})...`);
  console.log(`Start blk: ${String(startBlock)}`);
  console.log(`Deployer:  ${deployer.address} (balance: ${ethers.formatEther(startBalance)} ETH)`);
  console.log(`Relayer:   ${relayerAddress}`);
  console.log(`Registrar: ${registrarAddress}`);
  console.log(`Auditor:   ${auditorAddress}`);
  console.log(`Recovery:  ${recoveryAddress}`);
  console.log(`Regulator: ${regulatorAddress}`);

  // 1. IdentityRegistry
  const IdentityRegistry = await ethers.getContractFactory('IdentityRegistry');
  const identityRegistry = await IdentityRegistry.deploy(deployer.address);
  await identityRegistry.waitForDeployment();
  const identityRegistryAddress = await identityRegistry.getAddress();
  console.log(`IdentityRegistry deployed: ${identityRegistryAddress}`);

  // 2. ProviderRegistry
  const ProviderRegistry = await ethers.getContractFactory('ProviderRegistry');
  const providerRegistry = await ProviderRegistry.deploy(deployer.address);
  await providerRegistry.waitForDeployment();
  const providerRegistryAddress = await providerRegistry.getAddress();
  console.log(`ProviderRegistry deployed: ${providerRegistryAddress}`);

  // 3. PatientRegistry
  const PatientRegistry = await ethers.getContractFactory('PatientRegistry');
  const patientRegistry = await PatientRegistry.deploy(deployer.address, identityRegistryAddress);
  await patientRegistry.waitForDeployment();
  const patientRegistryAddress = await patientRegistry.getAddress();
  console.log(`PatientRegistry deployed:  ${patientRegistryAddress}`);

  // 4. RecordRegistry
  const RecordRegistry = await ethers.getContractFactory('RecordRegistry');
  const recordRegistry = await RecordRegistry.deploy(
    deployer.address,
    identityRegistryAddress,
    providerRegistryAddress,
  );
  await recordRegistry.waitForDeployment();
  const recordRegistryAddress = await recordRegistry.getAddress();
  console.log(`RecordRegistry deployed:   ${recordRegistryAddress}`);

  // 5. ConsentManager
  const ConsentManager = await ethers.getContractFactory('ConsentManager');
  const consentManager = await ConsentManager.deploy(
    deployer.address,
    identityRegistryAddress,
    patientRegistryAddress,
    providerRegistryAddress,
  );
  await consentManager.waitForDeployment();
  const consentManagerAddress = await consentManager.getAddress();
  console.log(`ConsentManager deployed:   ${consentManagerAddress}`);

  // 6. AccessAudit
  const AccessAudit = await ethers.getContractFactory('AccessAudit');
  const accessAudit = await AccessAudit.deploy(deployer.address);
  await accessAudit.waitForDeployment();
  const accessAuditAddress = await accessAudit.getAddress();
  console.log(`AccessAudit deployed:      ${accessAuditAddress}`);

  // Grant cross-contract & operational roles
  const REGISTRAR_ROLE = await identityRegistry.REGISTRAR_ROLE();
  const RELAYER_ROLE = await identityRegistry.RELAYER_ROLE();
  const RECOVERY_ROLE = await identityRegistry.RECOVERY_ROLE();
  const REGULATOR_ROLE = await providerRegistry.REGULATOR_ROLE();
  const AUDITOR_ROLE = await accessAudit.AUDITOR_ROLE();

  await (await identityRegistry.grantRole(REGISTRAR_ROLE, patientRegistryAddress)).wait();
  await (await identityRegistry.grantRole(REGISTRAR_ROLE, registrarAddress)).wait();
  await (await identityRegistry.grantRole(RELAYER_ROLE, relayerAddress)).wait();
  await (await identityRegistry.grantRole(RECOVERY_ROLE, recoveryAddress)).wait();

  await (await providerRegistry.grantRole(REGULATOR_ROLE, regulatorAddress)).wait();
  await (await patientRegistry.grantRole(REGISTRAR_ROLE, registrarAddress)).wait();
  await (await patientRegistry.grantRole(REGISTRAR_ROLE, relayerAddress)).wait();
  await (await recordRegistry.grantRole(RELAYER_ROLE, relayerAddress)).wait();
  await (await consentManager.grantRole(RELAYER_ROLE, relayerAddress)).wait();
  await (await accessAudit.grantRole(AUDITOR_ROLE, auditorAddress)).wait();
  await (await accessAudit.grantRole(RELAYER_ROLE, relayerAddress)).wait();

  console.log('Roles granted successfully.');

  // Export addresses & ABIs to packages/shared/src/contracts/
  const sharedContractsDir = path.resolve(__dirname, '../../shared/src/contracts');
  fs.mkdirSync(sharedContractsDir, { recursive: true });

  const deploymentsJsonPath = path.join(sharedContractsDir, 'deployments.json');
  let existingDeployments: Record<string, NetworkDeployment> = {};
  if (fs.existsSync(deploymentsJsonPath)) {
    existingDeployments = JSON.parse(fs.readFileSync(deploymentsJsonPath, 'utf8')) as Record<
      string,
      NetworkDeployment
    >;
  }

  const deploymentEntry: NetworkDeployment = {
    chainId,
    networkName: network.name,
    deployedAt: new Date().toISOString(),
    deployedBlock: startBlock,
    deployer: deployer.address,
    contracts: {
      IdentityRegistry: identityRegistryAddress,
      ProviderRegistry: providerRegistryAddress,
      PatientRegistry: patientRegistryAddress,
      RecordRegistry: recordRegistryAddress,
      ConsentManager: consentManagerAddress,
      AccessAudit: accessAuditAddress,
    },
  };

  existingDeployments[String(chainId)] = deploymentEntry;
  fs.writeFileSync(deploymentsJsonPath, `${JSON.stringify(existingDeployments, null, 2)}\n`);

  const contractNames: (keyof ContractAddresses)[] = [
    'IdentityRegistry',
    'ProviderRegistry',
    'PatientRegistry',
    'RecordRegistry',
    'ConsentManager',
    'AccessAudit',
  ];

  const abisMap: Record<string, readonly unknown[]> = {};
  for (const name of contractNames) {
    const artifact = await artifacts.readArtifact(name);
    abisMap[name] = artifact.abi;
  }

  const abisTs = `// Auto-generated by packages/contracts/scripts/deploy.ts. Do not edit manually.
export const CONTRACT_ABIS = ${JSON.stringify(abisMap, null, 2)} as const;
`;
  fs.writeFileSync(path.join(sharedContractsDir, 'abis.ts'), abisTs);

  const indexTs = `// Auto-generated by packages/contracts/scripts/deploy.ts. Do not edit manually.
import deploymentsJson from './deployments.json' with { type: 'json' };
import { CONTRACT_ABIS } from './abis.js';

export interface ContractAddresses {
  IdentityRegistry: string;
  ProviderRegistry: string;
  PatientRegistry: string;
  RecordRegistry: string;
  ConsentManager: string;
  AccessAudit: string;
}

export interface NetworkDeployment {
  chainId: number;
  networkName: string;
  deployedAt: string;
  deployedBlock?: number;
  deployer: string;
  contracts: ContractAddresses;
}

export type DeploymentsMap = Record<string, NetworkDeployment>;

export const DEPLOYMENTS: DeploymentsMap = deploymentsJson;
export { CONTRACT_ABIS };

export function getDeployment(chainId: number | string): NetworkDeployment | undefined {
  return DEPLOYMENTS[String(chainId)];
}
`;
  fs.writeFileSync(path.join(sharedContractsDir, 'index.ts'), indexTs);

  const endBalance = await ethers.provider.getBalance(deployer.address);
  console.log(
    `Updated contract addresses and ABIs in ${sharedContractsDir} (remaining balance: ${ethers.formatEther(endBalance)} ETH, spent: ${ethers.formatEther(startBalance - endBalance)} ETH)`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

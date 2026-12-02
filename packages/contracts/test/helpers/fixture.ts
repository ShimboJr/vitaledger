import { ethers } from 'hardhat';
import type { HardhatEthersSigner } from '@nomicfoundation/hardhat-ethers/signers';

export const DOMAIN_NAME = 'VitaLedger';
export const DOMAIN_VERSION = '1';

export const LINK_WALLET_TYPES = {
  LinkWallet: [
    { name: 'identityId', type: 'bytes32' },
    { name: 'wallet', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

export const UNLINK_WALLET_TYPES = {
  UnlinkWallet: [
    { name: 'identityId', type: 'bytes32' },
    { name: 'wallet', type: 'address' },
    { name: 'replacementPrimary', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

export const GRANT_CONSENT_TYPES = {
  GrantConsent: [
    { name: 'patientIdentityId', type: 'bytes32' },
    { name: 'granteeIdentityId', type: 'bytes32' },
    { name: 'scopeMask', type: 'uint256' },
    { name: 'expiresAt', type: 'uint256' },
    { name: 'purposeHash', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

export async function deployVitaLedgerFixture() {
  const signers = await ethers.getSigners();
  const [
    admin,
    relayer,
    registrar,
    regulator,
    auditor,
    recovery,
    patientWallet1,
    patientWallet2,
    patientWallet3,
    doctorWallet1,
    doctorWallet2,
    facilityWallet1,
    delegateWallet1,
    stranger,
  ] = signers as [
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
    HardhatEthersSigner,
  ];

  const IdentityRegistry = await ethers.getContractFactory('IdentityRegistry');
  const identityRegistry = await IdentityRegistry.deploy(admin.address);

  const ProviderRegistry = await ethers.getContractFactory('ProviderRegistry');
  const providerRegistry = await ProviderRegistry.deploy(admin.address);

  const PatientRegistry = await ethers.getContractFactory('PatientRegistry');
  const patientRegistry = await PatientRegistry.deploy(
    admin.address,
    await identityRegistry.getAddress(),
  );

  const RecordRegistry = await ethers.getContractFactory('RecordRegistry');
  const recordRegistry = await RecordRegistry.deploy(
    admin.address,
    await identityRegistry.getAddress(),
    await providerRegistry.getAddress(),
  );

  const ConsentManager = await ethers.getContractFactory('ConsentManager');
  const consentManager = await ConsentManager.deploy(
    admin.address,
    await identityRegistry.getAddress(),
    await patientRegistry.getAddress(),
    await providerRegistry.getAddress(),
  );

  const AccessAudit = await ethers.getContractFactory('AccessAudit');
  const accessAudit = await AccessAudit.deploy(admin.address);

  // Grant roles
  const REGISTRAR_ROLE = await identityRegistry.REGISTRAR_ROLE();
  const RELAYER_ROLE = await identityRegistry.RELAYER_ROLE();
  const RECOVERY_ROLE = await identityRegistry.RECOVERY_ROLE();
  const REGULATOR_ROLE = await providerRegistry.REGULATOR_ROLE();
  const AUDITOR_ROLE = await accessAudit.AUDITOR_ROLE();

  await identityRegistry.grantRole(REGISTRAR_ROLE, await patientRegistry.getAddress());
  await identityRegistry.grantRole(REGISTRAR_ROLE, registrar.address);
  await identityRegistry.grantRole(RELAYER_ROLE, relayer.address);
  await identityRegistry.grantRole(RECOVERY_ROLE, recovery.address);

  await providerRegistry.grantRole(REGULATOR_ROLE, regulator.address);
  await patientRegistry.grantRole(REGISTRAR_ROLE, registrar.address);
  await recordRegistry.grantRole(RELAYER_ROLE, relayer.address);
  await consentManager.grantRole(RELAYER_ROLE, relayer.address);
  await accessAudit.grantRole(AUDITOR_ROLE, auditor.address);
  await accessAudit.grantRole(RELAYER_ROLE, relayer.address);

  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  return {
    signers,
    admin,
    relayer,
    registrar,
    regulator,
    auditor,
    recovery,
    patientWallet1,
    patientWallet2,
    patientWallet3,
    doctorWallet1,
    doctorWallet2,
    facilityWallet1,
    delegateWallet1,
    stranger,
    chainId,
    identityRegistry,
    providerRegistry,
    patientRegistry,
    recordRegistry,
    consentManager,
    accessAudit,
  };
}

export function idOf(label: string): string {
  return ethers.keccak256(ethers.toUtf8Bytes(label));
}

export function signLinkWallet(
  signer: HardhatEthersSigner,
  verifyingContract: string,
  chainId: number,
  params: {
    identityId: string;
    wallet: string;
    nonce: bigint;
    deadline: bigint | number;
  },
): Promise<string> {
  return signer.signTypedData(
    {
      name: DOMAIN_NAME,
      version: DOMAIN_VERSION,
      chainId,
      verifyingContract,
    },
    LINK_WALLET_TYPES,
    params,
  );
}

export function signUnlinkWallet(
  signer: HardhatEthersSigner,
  verifyingContract: string,
  chainId: number,
  params: {
    identityId: string;
    wallet: string;
    replacementPrimary: string;
    nonce: bigint;
    deadline: bigint | number;
  },
): Promise<string> {
  return signer.signTypedData(
    {
      name: DOMAIN_NAME,
      version: DOMAIN_VERSION,
      chainId,
      verifyingContract,
    },
    UNLINK_WALLET_TYPES,
    params,
  );
}

export function signGrantConsent(
  signer: HardhatEthersSigner,
  verifyingContract: string,
  chainId: number,
  params: {
    patientIdentityId: string;
    granteeIdentityId: string;
    scopeMask: bigint | number;
    expiresAt: bigint | number;
    purposeHash: string;
    nonce: bigint;
    deadline: bigint | number;
  },
): Promise<string> {
  return signer.signTypedData(
    {
      name: DOMAIN_NAME,
      version: DOMAIN_VERSION,
      chainId,
      verifyingContract,
    },
    GRANT_CONSENT_TYPES,
    params,
  );
}

export const VITALEDGER_EIP712_DOMAIN_NAME = 'VitaLedger';
export const VITALEDGER_EIP712_DOMAIN_VERSION = '1';

export interface Eip712Domain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: string;
}

export function buildEip712Domain(chainId: number, verifyingContract: string): Eip712Domain {
  return {
    name: VITALEDGER_EIP712_DOMAIN_NAME,
    version: VITALEDGER_EIP712_DOMAIN_VERSION,
    chainId,
    verifyingContract,
  };
}

export const LINK_WALLET_TYPES = {
  LinkWallet: [
    { name: 'identityId', type: 'bytes32' },
    { name: 'wallet', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export interface LinkWalletMessage {
  identityId: string;
  wallet: string;
  nonce: bigint | number | string;
  deadline: bigint | number | string;
}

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
} as const;

export interface GrantConsentMessage {
  patientIdentityId: string;
  granteeIdentityId: string;
  scopeMask: bigint | number | string;
  expiresAt: bigint | number | string;
  purposeHash: string;
  nonce: bigint | number | string;
  deadline: bigint | number | string;
}

export interface SiweChallengeParams {
  domain: string;
  address: string;
  statement: string;
  uri: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

/** Formats an EIP-4361 (SIWE) style message for proof-of-control wallet linking. */
export function buildWalletLinkSiweMessage(params: SiweChallengeParams): string {
  return [
    `${params.domain} wants you to sign in with your Ethereum account:`,
    params.address,
    '',
    params.statement,
    '',
    `URI: ${params.uri}`,
    'Version: 1',
    `Chain ID: ${String(params.chainId)}`,
    `Nonce: ${params.nonce}`,
    `Issued At: ${params.issuedAt}`,
    `Expiration Time: ${params.expirationTime}`,
  ].join('\n');
}

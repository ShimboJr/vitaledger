import type { TypedDataDomain, TypedDataField } from 'ethers';

export type WalletSignerType = 'SYSTEM_MANAGED' | 'EXTERNAL';

export type SignerErrorCode =
  | 'FEATURE_DISABLED'
  | 'PROVIDER_MISSING'
  | 'WRONG_NETWORK'
  | 'USER_REJECTED'
  | 'WALLET_LOCKED'
  | 'SIGNING_FAILED';

export class SignerError extends Error {
  readonly code: SignerErrorCode;
  readonly expectedChainId?: number;
  readonly actualChainId?: number;

  constructor(
    code: SignerErrorCode,
    message: string,
    extra?: { expectedChainId?: number; actualChainId?: number },
  ) {
    super(message);
    this.name = 'SignerError';
    this.code = code;
    this.expectedChainId = extra?.expectedChainId;
    this.actualChainId = extra?.actualChainId;
  }
}

/**
 * Multi-wallet signer interface. Consent wizard and wallet-link flows depend ONLY on this contract,
 * allowing external wallets (MetaMask / EIP-1193) to be enabled via feature flag without refactor.
 */
export interface WalletSigner {
  readonly id: string;
  readonly address: string;
  readonly type: WalletSignerType;
  readonly label: string;
  readonly isPrimary: boolean;
  signTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>,
  ): Promise<string>;
  signMessage(message: string): Promise<string>;
}

/** Minimal EIP-1193 Ethereum provider interface (window.ethereum or mock in tests). */
export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}


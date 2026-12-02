import type { TypedDataDomain, TypedDataField } from 'ethers';
import { SignerError, type WalletSigner } from './types';

export interface ManagedSignerConfig {
  id: string;
  address: string;
  label?: string | null;
  isPrimary?: boolean;
  /** Callback invoked when server-side managed signing requires a fresh MFA step-up. */
  ensureRecentMfa: () => Promise<boolean>;
}

/**
 * Default signer backed by the server's envelope-encrypted managed wallet.
 * The client NEVER receives or touches the private key; calling signTypedData/signMessage
 * triggers MFA re-authentication and signals the API to sign via its ManagedSigner.
 */
export class ManagedSigner implements WalletSigner {
  readonly id: string;
  readonly address: string;
  readonly type = 'SYSTEM_MANAGED' as const;
  readonly label: string;
  readonly isPrimary: boolean;
  private readonly ensureRecentMfa: () => Promise<boolean>;

  constructor(config: ManagedSignerConfig) {
    this.id = config.id;
    this.address = config.address;
    this.label = config.label ?? 'VitaLedger Managed Wallet';
    this.isPrimary = config.isPrimary ?? true;
    this.ensureRecentMfa = config.ensureRecentMfa;
  }

  async signTypedData(
    _domain: TypedDataDomain,
    _types: Record<string, TypedDataField[]>,
    _value: Record<string, unknown>,
  ): Promise<string> {
    const ok = await this.ensureRecentMfa();
    if (!ok) {
      throw new SignerError('USER_REJECTED', 'MFA verification was cancelled');
    }
    return 'MANAGED_SERVER_SIGNED';
  }

  async signMessage(_message: string): Promise<string> {
    const ok = await this.ensureRecentMfa();
    if (!ok) {
      throw new SignerError('USER_REJECTED', 'MFA verification was cancelled');
    }
    return 'MANAGED_SERVER_SIGNED';
  }
}


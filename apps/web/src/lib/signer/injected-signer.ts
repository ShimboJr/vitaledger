import { BrowserProvider, ethers, type TypedDataDomain, type TypedDataField } from 'ethers';
import { getWebEnv } from '@/config/env';
import { SignerError, type Eip1193Provider, type WalletSigner } from './types';

function isUserRejection(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: unknown; info?: { error?: { code?: unknown } }; message?: string };
  if (rec.code === 4001 || rec.code === 'ACTION_REJECTED' || rec.info?.error?.code === 4001) {
    return true;
  }
  return typeof rec.message === 'string' && rec.message.toLowerCase().includes('user rejected');
}

function parseHexChainId(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'bigint') return Number(raw);
  if (typeof raw === 'string') {
    return raw.startsWith('0x') ? Number.parseInt(raw, 16) : Number.parseInt(raw, 10);
  }
  return 0;
}

/**
 * EIP-1193 signer wrapping window.ethereum (MetaMask and compatible browser wallets).
 * Fully implemented and tested, but strictly unreachable unless VITE_FEATURE_EXTERNAL_WALLETS=true.
 */
export class InjectedSigner implements WalletSigner {
  readonly id: string;
  readonly address: string;
  readonly type = 'EXTERNAL' as const;
  readonly label: string;
  readonly isPrimary: boolean;
  private readonly ethereum: Eip1193Provider;
  private readonly expectedChainId: number;

  private constructor(params: {
    ethereum: Eip1193Provider;
    address: string;
    expectedChainId: number;
    label?: string;
    isPrimary?: boolean;
  }) {
    this.ethereum = params.ethereum;
    this.address = ethers.getAddress(params.address);
    this.id = `external:${this.address.toLowerCase()}`;
    this.label = params.label ?? 'Browser Wallet (EIP-1193)';
    this.isPrimary = params.isPrimary ?? false;
    this.expectedChainId = params.expectedChainId;
  }

  static getWindowProvider(): Eip1193Provider | null {
    if (typeof window === 'undefined') return null;
    const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
    return eth ?? null;
  }

  /** Connects to an injected EIP-1193 provider, verifying feature flag, unlocked state & chain ID. */
  static async connect(options?: {
    provider?: Eip1193Provider | null;
    expectedChainId?: number;
    autoSwitchChain?: boolean;
    label?: string;
  }): Promise<InjectedSigner> {
    const cfg = getWebEnv();
    if (!cfg.featureExternalWallets) {
      throw new SignerError(
        'FEATURE_DISABLED',
        'External wallets are disabled in this deployment',
      );
    }

    const ethereum = options?.provider !== undefined ? options.provider : InjectedSigner.getWindowProvider();
    if (!ethereum) {
      throw new SignerError(
        'PROVIDER_MISSING',
        'No EIP-1193 browser wallet detected. Install MetaMask or a compatible wallet.',
      );
    }

    const expectedChainId = options?.expectedChainId ?? cfg.chainId;

    let accounts: unknown;
    try {
      accounts = await ethereum.request({ method: 'eth_requestAccounts' });
    } catch (err: unknown) {
      if (isUserRejection(err)) {
        throw new SignerError('USER_REJECTED', 'Wallet connection request was rejected');
      }
      throw new SignerError('WALLET_LOCKED', 'Unable to unlock wallet. Please unlock your wallet extension.');
    }

    if (!Array.isArray(accounts) || accounts.length === 0 || typeof accounts[0] !== 'string') {
      throw new SignerError(
        'WALLET_LOCKED',
        'Wallet is locked or has no unlocked accounts. Unlock your wallet and try again.',
      );
    }

    const rawChain = await ethereum.request({ method: 'eth_chainId' });
    const actualChainId = parseHexChainId(rawChain);
    if (actualChainId !== expectedChainId) {
      if (options?.autoSwitchChain) {
        await InjectedSigner.switchChain(ethereum, expectedChainId);
      } else {
        throw new SignerError(
          'WRONG_NETWORK',
          `Connected to chain ${String(actualChainId)}, expected chain ${String(expectedChainId)}`,
          { expectedChainId, actualChainId },
        );
      }
    }

    return new InjectedSigner({
      ethereum,
      address: accounts[0],
      expectedChainId,
      label: options?.label,
    });
  }

  static async switchChain(ethereum: Eip1193Provider, targetChainId: number): Promise<void> {
    const hexChainId = `0x${targetChainId.toString(16)}`;
    try {
      await ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: hexChainId }],
      });
    } catch (err: unknown) {
      if (isUserRejection(err)) {
        throw new SignerError('USER_REJECTED', 'Network switch request was rejected');
      }
      throw new SignerError(
        'WRONG_NETWORK',
        `Please switch your wallet to chain ${String(targetChainId)} (${hexChainId})`,
        { expectedChainId: targetChainId },
      );
    }
  }

  private async assertRightNetwork(): Promise<void> {
    const rawChain = await this.ethereum.request({ method: 'eth_chainId' });
    const actualChainId = parseHexChainId(rawChain);
    if (actualChainId !== this.expectedChainId) {
      throw new SignerError(
        'WRONG_NETWORK',
        `Wrong network (${String(actualChainId)}). Please switch to chain ${String(this.expectedChainId)}.`,
        { expectedChainId: this.expectedChainId, actualChainId },
      );
    }
  }

  async signMessage(message: string): Promise<string> {
    await this.assertRightNetwork();
    try {
      const browserProvider = new BrowserProvider(this.ethereum);
      const signer = await browserProvider.getSigner(this.address);
      return await signer.signMessage(message);
    } catch (err: unknown) {
      if (isUserRejection(err)) {
        throw new SignerError('USER_REJECTED', 'Signature request was rejected in your wallet');
      }
      if (err instanceof SignerError) throw err;
      throw new SignerError(
        'SIGNING_FAILED',
        err instanceof Error ? err.message : 'Failed to sign message with external wallet',
      );
    }
  }

  async signTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>,
  ): Promise<string> {
    await this.assertRightNetwork();
    try {
      const browserProvider = new BrowserProvider(this.ethereum);
      const signer = await browserProvider.getSigner(this.address);
      return await signer.signTypedData(domain, types, value);
    } catch (err: unknown) {
      if (isUserRejection(err)) {
        throw new SignerError('USER_REJECTED', 'EIP-712 signature was rejected in your wallet');
      }
      if (err instanceof SignerError) throw err;
      throw new SignerError(
        'SIGNING_FAILED',
        err instanceof Error ? err.message : 'Failed to sign typed data with external wallet',
      );
    }
  }
}


import { act, renderHook } from '@testing-library/react';
import { ethers } from 'ethers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setWebEnvForTests } from '@/config/env';
import { ManagedSigner, SignerError, useSigner, type Eip1193Provider } from '@/lib/signer';
import { InjectedSigner } from '../injected-signer';

// Deterministic Hardhat test private key #0 (publicly known synthetic test key, never used on mainnet)
const TEST_PRIVATE_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

function createRpcError(code: number, message: string): Error & { code: number } {
  return Object.assign(new Error(message), { code });
}

function createMockEip1193Provider(options?: {
  chainId?: number;
  locked?: boolean;
  rejectConnect?: boolean;
  rejectSign?: boolean;
  wallet?: ethers.Wallet;
}) {
  const wallet = options?.wallet ?? new ethers.Wallet(TEST_PRIVATE_KEY);
  let currentChainId = options?.chainId ?? 31337;

  const provider: Eip1193Provider = {
    async request({ method, params }) {
      switch (method) {
        case 'eth_requestAccounts':
          if (options?.rejectConnect) {
            throw createRpcError(4001, 'User rejected the request.');
          }
          if (options?.locked) {
            return [];
          }
          return [wallet.address];

        case 'eth_accounts':
          return options?.locked ? [] : [wallet.address];

        case 'eth_chainId':
          return `0x${currentChainId.toString(16)}`;

        case 'wallet_switchEthereumChain': {
          const arr = params as Array<{ chainId: string }>;
          currentChainId = Number.parseInt(arr[0]?.chainId ?? '0x7a69', 16);
          return null;
        }

        case 'personal_sign': {
          if (options?.rejectSign) {
            throw createRpcError(4001, 'User rejected message signature');
          }
          const arr = params as [string, string];
          const msgBytes = ethers.isHexString(arr[0]) ? ethers.getBytes(arr[0]) : arr[0];
          return wallet.signMessage(msgBytes);
        }

        case 'eth_signTypedData_v4': {
          if (options?.rejectSign) {
            throw createRpcError(4001, 'User rejected typed data signature');
          }
          const arr = params as [string, string];
          const parsed = JSON.parse(arr[1]) as {
            domain: ethers.TypedDataDomain;
            types: Record<string, ethers.TypedDataField[]>;
            message: Record<string, unknown>;
          };
          const cleanTypes = { ...parsed.types };
          delete cleanTypes.EIP712Domain;
          return wallet.signTypedData(parsed.domain, cleanTypes, parsed.message);
        }

        default:
          return null;
      }
    },
  };

  return { provider, wallet, getChainId: () => currentChainId };
}

describe('WalletSigner abstraction (ManagedSigner, InjectedSigner, useSigner)', () => {
  afterEach(() => {
    setWebEnvForTests({});
  });

  it('blocks InjectedSigner when VITE_FEATURE_EXTERNAL_WALLETS is false (default)', async () => {
    setWebEnvForTests({ featureExternalWallets: false, chainId: 31337 });
    const mock = createMockEip1193Provider();

    await expect(InjectedSigner.connect({ provider: mock.provider })).rejects.toMatchObject({
      code: 'FEATURE_DISABLED',
    });

    const { result } = renderHook(() =>
      useSigner({
        wallets: [
          {
            id: 'w1',
            address: mock.wallet.address,
            type: 'SYSTEM_MANAGED',
            status: 'ACTIVE',
            isPrimary: true,
          },
        ],
        ensureRecentMfa: vi.fn().mockResolvedValue(true),
        providerOverride: mock.provider,
      }),
    );

    expect(result.current.externalWalletsEnabled).toBe(false);
    expect(result.current.signers).toHaveLength(1);
    expect(result.current.activeSigner?.type).toBe('SYSTEM_MANAGED');

    await act(async () => {
      const connected = await result.current.connectExternalWallet();
      expect(connected).toBeNull();
    });
    expect(result.current.error?.code).toBe('FEATURE_DISABLED');
  });

  it('connects InjectedSigner with mock EIP-1193 provider and signs personal & EIP-712 data', async () => {
    setWebEnvForTests({ featureExternalWallets: true, chainId: 31337 });
    const mock = createMockEip1193Provider({ chainId: 31337 });

    const signer = await InjectedSigner.connect({ provider: mock.provider, expectedChainId: 31337 });
    expect(signer.address).toBe(ethers.getAddress(mock.wallet.address));
    expect(signer.type).toBe('EXTERNAL');

    const msg = 'VitaLedger SIWE verification nonce=12345';
    const sig = await signer.signMessage(msg);
    expect(ethers.verifyMessage(msg, sig)).toBe(signer.address);

    const domain = {
      name: 'VitaLedgerConsent',
      version: '1',
      chainId: 31337,
      verifyingContract: '0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9',
    };
    const types = {
      GrantConsent: [
        { name: 'patientIdentityId', type: 'bytes32' },
        { name: 'scopeMask', type: 'uint256' },
      ],
    };
    const value = {
      patientIdentityId: ethers.keccak256(ethers.toUtf8Bytes('patient-1')),
      scopeMask: 15,
    };

    const typedSig = await signer.signTypedData(domain, types, value);
    expect(ethers.verifyTypedData(domain, types, value, typedSig)).toBe(signer.address);
  });

  it('handles wrong network, chain switching, rejected signatures, and locked wallets gracefully', async () => {
    setWebEnvForTests({ featureExternalWallets: true, chainId: 31337 });

    // Wrong network without autoSwitch throws WRONG_NETWORK
    const wrongNet = createMockEip1193Provider({ chainId: 1 });
    await expect(
      InjectedSigner.connect({ provider: wrongNet.provider, expectedChainId: 31337 }),
    ).rejects.toMatchObject({ code: 'WRONG_NETWORK', expectedChainId: 31337, actualChainId: 1 });

    // With autoSwitchChain = true, switches via wallet_switchEthereumChain
    const switched = await InjectedSigner.connect({
      provider: wrongNet.provider,
      expectedChainId: 31337,
      autoSwitchChain: true,
    });
    expect(wrongNet.getChainId()).toBe(31337);
    expect(switched.address).toBe(wrongNet.wallet.address);

    // Locked wallet throws WALLET_LOCKED
    const locked = createMockEip1193Provider({ locked: true });
    await expect(InjectedSigner.connect({ provider: locked.provider })).rejects.toMatchObject({
      code: 'WALLET_LOCKED',
    });

    // User rejected signature throws USER_REJECTED
    const rejectedSign = createMockEip1193Provider({ rejectSign: true });
    const rejSigner = await InjectedSigner.connect({ provider: rejectedSign.provider });
    await expect(rejSigner.signMessage('hello')).rejects.toBeInstanceOf(SignerError);
    await expect(rejSigner.signMessage('hello')).rejects.toMatchObject({ code: 'USER_REJECTED' });
  });

  it('ManagedSigner requires MFA re-auth before server-side signing', async () => {
    const mfaOk = vi.fn().mockResolvedValue(true);
    const managed = new ManagedSigner({
      id: 'w-managed',
      address: new ethers.Wallet(TEST_PRIVATE_KEY).address,
      ensureRecentMfa: mfaOk,
    });
    expect(await managed.signMessage('consent')).toBe('MANAGED_SERVER_SIGNED');
    expect(mfaOk).toHaveBeenCalledTimes(1);

    const managedCancelled = new ManagedSigner({
      id: 'w-managed-2',
      address: new ethers.Wallet(TEST_PRIVATE_KEY).address,
      ensureRecentMfa: vi.fn().mockResolvedValue(false),
    });
    await expect(managedCancelled.signMessage('consent')).rejects.toMatchObject({
      code: 'USER_REJECTED',
    });
  });
});

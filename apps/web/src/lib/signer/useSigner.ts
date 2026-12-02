import * as React from 'react';
import { getWebEnv } from '@/config/env';
import { ManagedSigner } from './managed-signer';
import { SignerError, type Eip1193Provider, type WalletSigner } from './types';

export interface WalletSummary {
  id: string;
  address: string;
  type: 'SYSTEM_MANAGED' | 'EXTERNAL' | 'WALLETCONNECT';
  status: 'PENDING' | 'ACTIVE' | 'REVOKED';
  isPrimary: boolean;
  label?: string | null;
}

export interface UseSignerOptions {
  wallets: WalletSummary[];
  ensureRecentMfa: () => Promise<boolean>;
  providerOverride?: Eip1193Provider | null;
}

export function useSigner({ wallets, ensureRecentMfa, providerOverride }: UseSignerOptions) {
  const { featureExternalWallets, chainId } = getWebEnv();
  const [injectedSigner, setInjectedSigner] = React.useState<WalletSigner | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<SignerError | null>(null);
  const [connecting, setConnecting] = React.useState(false);

  const managedSigners = React.useMemo<WalletSigner[]>(() => {
    return wallets
      .filter((w) => w.status === 'ACTIVE' && w.type === 'SYSTEM_MANAGED')
      .map(
        (w) =>
          new ManagedSigner({
            id: w.id,
            address: w.address,
            label: w.label,
            isPrimary: w.isPrimary,
            ensureRecentMfa,
          }),
      );
  }, [wallets, ensureRecentMfa]);

  const signers = React.useMemo<WalletSigner[]>(() => {
    if (featureExternalWallets && injectedSigner) {
      return [...managedSigners, injectedSigner];
    }
    return managedSigners;
  }, [featureExternalWallets, injectedSigner, managedSigners]);

  const activeSigner = React.useMemo<WalletSigner | null>(() => {
    if (selectedId) {
      const found = signers.find((s) => s.id === selectedId);
      if (found) return found;
    }
    return signers.find((s) => s.isPrimary) ?? signers[0] ?? null;
  }, [selectedId, signers]);

  const connectExternalWallet = React.useCallback(
    async (autoSwitchChain = false): Promise<WalletSigner | null> => {
      setError(null);
      if (!featureExternalWallets) {
        const err = new SignerError(
          'FEATURE_DISABLED',
          'External wallets are disabled in this environment',
        );
        setError(err);
        return null;
      }
      setConnecting(true);
      try {
        // Dynamically load InjectedSigner + ethers BrowserProvider ONLY when flag is ON
        const { InjectedSigner } = await import('./injected-signer');
        const signer = await InjectedSigner.connect({
          provider: providerOverride,
          expectedChainId: chainId,
          autoSwitchChain,
        });
        setInjectedSigner(signer);
        setSelectedId(signer.id);
        return signer;
      } catch (err: unknown) {
        const signerErr =
          err instanceof SignerError
            ? err
            : new SignerError('SIGNING_FAILED', 'Failed to connect external wallet');
        setError(signerErr);
        return null;
      } finally {
        setConnecting(false);
      }
    },
    [featureExternalWallets, providerOverride, chainId],
  );

  const switchToExpectedNetwork = React.useCallback(async (): Promise<boolean> => {
    setError(null);
    if (!featureExternalWallets) {
      setError(
        new SignerError('FEATURE_DISABLED', 'External wallets are disabled in this environment'),
      );
      return false;
    }
    const { InjectedSigner } = await import('./injected-signer');
    const provider = providerOverride ?? InjectedSigner.getWindowProvider();
    if (!provider) {
      setError(new SignerError('PROVIDER_MISSING', 'No browser wallet detected'));
      return false;
    }
    try {
      await InjectedSigner.switchChain(provider, chainId);
      return true;
    } catch (err: unknown) {
      if (err instanceof SignerError) setError(err);
      return false;
    }
  }, [featureExternalWallets, providerOverride, chainId]);

  return {
    externalWalletsEnabled: featureExternalWallets,
    signers,
    activeSigner,
    selectedSignerId: activeSigner?.id ?? null,
    selectSigner: setSelectedId,
    connectExternalWallet,
    switchToExpectedNetwork,
    connecting,
    error,
    clearError: () => {
      setError(null);
    },
  };
}

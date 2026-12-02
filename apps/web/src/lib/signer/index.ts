export * from './types';
export * from './managed-signer';
export * from './useSigner';

/**
 * Dynamically imports InjectedSigner (and its ethers BrowserProvider dependency)
 * ONLY when VITE_FEATURE_EXTERNAL_WALLETS=true and an external wallet action is triggered.
 */
export async function loadInjectedSigner() {
  const mod = await import('./injected-signer');
  return mod.InjectedSigner;
}

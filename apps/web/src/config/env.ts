import { z } from 'zod';

const envSchema = z.object({
  VITE_API_URL: z.string().default('http://localhost:4000/api/v1'),
  VITE_API_ORIGIN: z.string().optional(),
  VITE_FEATURE_EXTERNAL_WALLETS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  VITE_MAX_WALLETS_PER_IDENTITY: z.coerce.number().int().min(1).max(20).default(5),
  VITE_CHAIN_ID: z.coerce.number().int().positive().default(31337),
  VITE_RPC_URL: z.string().default('http://127.0.0.1:8545'),
});

const raw = {
  VITE_API_URL: import.meta.env.VITE_API_URL as string | undefined,
  VITE_API_ORIGIN: import.meta.env.VITE_API_ORIGIN as string | undefined,
  VITE_FEATURE_EXTERNAL_WALLETS: import.meta.env.VITE_FEATURE_EXTERNAL_WALLETS as
    | 'true'
    | 'false'
    | undefined,
  VITE_MAX_WALLETS_PER_IDENTITY: import.meta.env.VITE_MAX_WALLETS_PER_IDENTITY as
    | string
    | undefined,
  VITE_CHAIN_ID: import.meta.env.VITE_CHAIN_ID as string | undefined,
  VITE_RPC_URL: import.meta.env.VITE_RPC_URL as string | undefined,
};

const parsed = envSchema.parse(raw);

function deriveOrigin(apiUrl: string, explicitOrigin?: string): string {
  if (explicitOrigin) return explicitOrigin.replace(/\/+$/, '');
  try {
    return new URL(apiUrl).origin;
  } catch {
    return 'http://localhost:4000';
  }
}

export interface WebEnv {
  apiUrl: string;
  apiOrigin: string;
  featureExternalWallets: boolean;
  maxWalletsPerIdentity: number;
  chainId: number;
  rpcUrl: string;
}

let overrides: Partial<WebEnv> = {};

export function setWebEnvForTests(next: Partial<WebEnv>): void {
  overrides = next;
}

export function getWebEnv(): WebEnv {
  const apiUrl = (overrides.apiUrl ?? parsed.VITE_API_URL).replace(/\/+$/, '');
  return {
    apiUrl,
    apiOrigin: overrides.apiOrigin ?? deriveOrigin(apiUrl, parsed.VITE_API_ORIGIN),
    featureExternalWallets:
      overrides.featureExternalWallets ?? parsed.VITE_FEATURE_EXTERNAL_WALLETS,
    maxWalletsPerIdentity: overrides.maxWalletsPerIdentity ?? parsed.VITE_MAX_WALLETS_PER_IDENTITY,
    chainId: overrides.chainId ?? parsed.VITE_CHAIN_ID,
    rpcUrl: overrides.rpcUrl ?? parsed.VITE_RPC_URL,
  };
}

export const webEnv = getWebEnv();


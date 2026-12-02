import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiEnvPath = path.resolve(__dirname, '../../.env');

if (fs.existsSync(apiEnvPath)) {
  dotenv.config({ path: apiEnvPath });
}
dotenv.config();

const booleanString = z.union([z.boolean(), z.string()]).transform((val) => {
  if (typeof val === 'boolean') return val;
  return val.toLowerCase() === 'true';
});

const hex32Schema = z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/, 'Must be a 32-byte hex string');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.string().optional(),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DIRECT_URL: z.string().min(1, 'DIRECT_URL is required'),

  APP_ORIGIN: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:4000')
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),

  JWT_ACCESS_SECRET: z.string().min(16).default('vitaledger-dev-access-secret-key-01'),
  JWT_REFRESH_SECRET: z.string().min(16).default('vitaledger-dev-refresh-secret-key-02'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  COOKIE_SECURE: booleanString.optional(),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).optional(),

  FEATURE_EXTERNAL_WALLETS: booleanString.default(false),
  MAX_WALLETS_PER_IDENTITY: z.coerce.number().int().min(1).max(20).default(5),
  MFA_TEST_MODE: booleanString.default(false),

  IDENTITY_PEPPER: z.string().min(16, 'IDENTITY_PEPPER must be at least 16 chars'),
  KEK_MASTER_KEY: hex32Schema,
  KEK_VERSION: z.coerce.number().int().positive().default(1),
  KEK_KEYS_JSON: z.string().optional(),

  STORAGE_DRIVER: z.enum(['local', 'supabase']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('./storage'),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().default('vitaledger-records'),

  BREVO_API_KEY: z.string().optional(),
  BREVO_SENDER_EMAIL: z.string().optional(),
  BREVO_SENDER_NAME: z.string().default('VitaLedger'),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default('noreply@vitaledger.local'),

  RPC_URL: z.string().url().default('http://127.0.0.1:8545'),
  CHAIN_ID: z.coerce.number().int().positive().default(31337),
  RELAYER_PRIVATE_KEY: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/, 'RELAYER_PRIVATE_KEY must be a 32-byte 0x hex key'),

  AUDIT_BATCH_CRON: z.string().default('*/5 * * * *'),
  RECONCILE_CRON: z.string().default('*/2 * * * *'),
  RECOVERY_CRON: z.string().default('*/5 * * * *'),
});

export type AppEnv = z.infer<typeof envSchema> & {
  kekMap: Map<number, Buffer>;
  cookieSecure: boolean;
  cookieSameSite: 'lax' | 'strict' | 'none';
};

function parseKekMap(
  masterHex: string,
  activeVersion: number,
  jsonRaw?: string,
): Map<number, Buffer> {
  const map = new Map<number, Buffer>();
  const normalize = (hex: string): Buffer => {
    const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
    if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
      throw new Error('KEK key must be 32 bytes (64 hex chars)');
    }
    return Buffer.from(clean, 'hex');
  };

  if (jsonRaw && jsonRaw.trim().length > 0) {
    const parsed = z.record(z.string(), hex32Schema).parse(JSON.parse(jsonRaw));
    for (const [ver, keyHex] of Object.entries(parsed)) {
      const v = Number(ver);
      if (!Number.isInteger(v) || v <= 0) {
        throw new Error(`Invalid KEK version in KEK_KEYS_JSON: ${ver}`);
      }
      map.set(v, normalize(keyHex));
    }
  }
  map.set(activeVersion, normalize(masterHex));
  return map;
}

export function loadEnv(overrides?: Record<string, string | undefined>): AppEnv {
  const raw = overrides ? { ...process.env, ...overrides } : process.env;
  const parsed = envSchema.parse(raw);

  if (parsed.NODE_ENV === 'production') {
    if (
      parsed.JWT_ACCESS_SECRET.includes('vitaledger-dev') ||
      parsed.JWT_REFRESH_SECRET.includes('vitaledger-dev')
    ) {
      throw new Error('Production requires explicit JWT_ACCESS_SECRET and JWT_REFRESH_SECRET');
    }
  }

  const cookieSecure = parsed.COOKIE_SECURE ?? parsed.NODE_ENV === 'production';
  const cookieSameSite = parsed.COOKIE_SAME_SITE ?? (cookieSecure ? 'none' : 'lax');

  return {
    ...parsed,
    kekMap: parseKekMap(parsed.KEK_MASTER_KEY, parsed.KEK_VERSION, parsed.KEK_KEYS_JSON),
    cookieSecure: cookieSameSite === 'none' ? true : cookieSecure,
    cookieSameSite,
  };
}

export let env: AppEnv = loadEnv();

export function setEnvForTests(overrides: Record<string, string | undefined>): AppEnv {
  env = loadEnv(overrides);
  return env;
}

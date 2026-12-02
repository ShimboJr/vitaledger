import { z } from 'zod';

export const WalletType = {
  SYSTEM_MANAGED: 'SYSTEM_MANAGED',
  EXTERNAL: 'EXTERNAL',
  WALLETCONNECT: 'WALLETCONNECT',
} as const;

export type WalletType = (typeof WalletType)[keyof typeof WalletType];

export const WalletTypeSchema = z.enum(['SYSTEM_MANAGED', 'EXTERNAL', 'WALLETCONNECT']);

export const WalletStatus = {
  PENDING: 'PENDING',
  ACTIVE: 'ACTIVE',
  REVOKED: 'REVOKED',
} as const;

export type WalletStatus = (typeof WalletStatus)[keyof typeof WalletStatus];

export const WalletStatusSchema = z.enum(['PENDING', 'ACTIVE', 'REVOKED']);

export const WalletRecoveryStatus = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  CANCELLED: 'CANCELLED',
  EXECUTED: 'EXECUTED',
  REJECTED: 'REJECTED',
} as const;

export type WalletRecoveryStatus = (typeof WalletRecoveryStatus)[keyof typeof WalletRecoveryStatus];

export const WalletRecoveryStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'CANCELLED',
  'EXECUTED',
  'REJECTED',
]);

export const IdentityKind = {
  PATIENT: 0,
  PRACTITIONER: 1,
  FACILITY: 2,
} as const;

export type IdentityKind = (typeof IdentityKind)[keyof typeof IdentityKind];

export const DEFAULT_MAX_WALLETS_PER_IDENTITY = 5;
export const RECOVERY_DELAY_SECONDS = 48 * 60 * 60;

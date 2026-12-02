import type { Request } from 'express';
import type { ethers } from 'ethers';
import { UnauthorizedError } from '../errors/AppError.js';

export function getAuth(req: Request): NonNullable<Request['auth']> {
  if (!req.auth) {
    throw new UnauthorizedError();
  }
  return req.auth;
}

export function getParam(req: Request, key: string): string {
  const val = req.params[key];
  if (Array.isArray(val)) return val[0] ?? '';
  return val ?? '';
}

export function getOptionalParam(req: Request, key: string): string | undefined {
  const val = req.params[key];
  if (Array.isArray(val)) return val[0];
  return val;
}

export interface CallableContract {
  getFunction(key: string): unknown;
}

export async function callContractTx(
  contract: CallableContract,
  method: string,
  args: readonly unknown[],
): Promise<ethers.TransactionReceipt> {
  const fn = contract.getFunction(method) as (
    ...params: unknown[]
  ) => Promise<ethers.TransactionResponse>;
  const tx = await fn(...args);
  const receipt = await tx.wait();
  if (!receipt) {
    throw new Error(`Transaction for ${method} mined without receipt`);
  }
  return receipt;
}

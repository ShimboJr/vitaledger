import { keccak256, toUtf8Bytes } from 'ethers';

function canonicaliseValue(value: unknown): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('canonicalise does not support NaN or Infinity');
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicaliseValue(item)));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const prop = record[key];
      if (prop !== undefined) {
        sorted[key] = canonicaliseValue(prop);
      }
    }
    return sorted;
  }
  throw new Error(`Unsupported type in canonicalise: ${typeof value}`);
}

/**
 * Produces deterministic, key-sorted JSON suitable for cross-platform hashing.
 * Safe for browser and Node.js environments.
 */
export function canonicalise(value: unknown): string {
  return JSON.stringify(canonicaliseValue(value));
}

/**
 * Computes `keccak256(canonicalJSON(record) + salt)` for integrity verification.
 * Safe for browser and Node.js environments.
 */
export function hashRecord(record: unknown, salt: string): string {
  if (!salt) {
    throw new Error('Salt is required for hashRecord');
  }
  const payload = `${canonicalise(record)}${salt}`;
  return keccak256(toUtf8Bytes(payload));
}

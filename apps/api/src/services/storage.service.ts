import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { BadRequestError, NotFoundError, ServiceUnavailableError } from '../errors/AppError.js';
import {
  decryptAesGcm,
  encryptAesGcm,
  getActivePatientDek,
  sha256Hex,
  unwrapKey,
  zeroBuffer,
} from './crypto.service.js';

export interface StorageAdapter {
  putEncrypted(
    key: string,
    ciphertextBuffer: Buffer,
  ): Promise<{ storageKey: string; sizeBytes: number }>;
  getEncrypted(key: string): Promise<Buffer>;
  deleteEncrypted(key: string): Promise<void>;
}

function sanitizeStorageKey(key: string): string {
  const cleaned = key.replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    throw new BadRequestError('Invalid storage key');
  }
  return cleaned;
}

export class LocalEncryptedDiskAdapter implements StorageAdapter {
  private readonly baseDir: string;

  constructor(baseDir = env.LOCAL_STORAGE_DIR) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafePath(key: string): string {
    const safeKey = sanitizeStorageKey(key);
    const fullPath = path.resolve(this.baseDir, safeKey);
    if (!fullPath.startsWith(this.baseDir + path.sep) && fullPath !== this.baseDir) {
      throw new BadRequestError('Invalid storage path traversal attempt');
    }
    return fullPath;
  }

  async putEncrypted(
    key: string,
    ciphertextBuffer: Buffer,
  ): Promise<{ storageKey: string; sizeBytes: number }> {
    const targetPath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, ciphertextBuffer);
    return { storageKey: sanitizeStorageKey(key), sizeBytes: ciphertextBuffer.length };
  }

  async getEncrypted(key: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(key);
    try {
      return await fs.readFile(targetPath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundError('Encrypted file not found in storage');
      }
      throw err;
    }
  }

  async deleteEncrypted(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await fs.rm(targetPath, { force: true });
  }
}

export class SupabaseStorageAdapter implements StorageAdapter {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly bucket: string;

  constructor(options?: { url?: string; serviceKey?: string; bucket?: string }) {
    const url = options?.url ?? env.SUPABASE_URL;
    const serviceKey = options?.serviceKey ?? env.SUPABASE_SERVICE_ROLE_KEY;
    const bucket = options?.bucket ?? env.SUPABASE_STORAGE_BUCKET;
    if (!url || !serviceKey) {
      throw new ServiceUnavailableError(
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for Supabase storage driver',
      );
    }
    this.baseUrl = url.replace(/\/+$/, '');
    this.serviceKey = serviceKey;
    this.bucket = bucket;
  }

  private objectUrl(key: string): string {
    const safeKey = sanitizeStorageKey(key);
    return `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${safeKey}`;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceKey}`,
      apikey: this.serviceKey,
      ...extra,
    };
  }

  async putEncrypted(
    key: string,
    ciphertextBuffer: Buffer,
  ): Promise<{ storageKey: string; sizeBytes: number }> {
    const res = await fetch(this.objectUrl(key), {
      method: 'POST',
      headers: this.headers({
        'Content-Type': 'application/octet-stream',
        'x-upsert': 'true',
      }),
      body: new Uint8Array(ciphertextBuffer),
    });
    if (!res.ok) {
      throw new ServiceUnavailableError(`Supabase Storage upload failed (${String(res.status)})`);
    }
    return { storageKey: sanitizeStorageKey(key), sizeBytes: ciphertextBuffer.length };
  }

  async getEncrypted(key: string): Promise<Buffer> {
    const res = await fetch(this.objectUrl(key), {
      method: 'GET',
      headers: this.headers(),
    });
    if (res.status === 404) {
      throw new NotFoundError('Encrypted file not found in Supabase storage');
    }
    if (!res.ok) {
      throw new ServiceUnavailableError(`Supabase Storage download failed (${String(res.status)})`);
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  async deleteEncrypted(key: string): Promise<void> {
    const res = await fetch(this.objectUrl(key), {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok && res.status !== 404) {
      throw new ServiceUnavailableError(`Supabase Storage delete failed (${String(res.status)})`);
    }
  }
}

export function createStorageAdapter(): StorageAdapter {
  if (env.STORAGE_DRIVER === 'supabase') {
    return new SupabaseStorageAdapter();
  }
  return new LocalEncryptedDiskAdapter();
}

export async function encryptAndStoreFile(
  patientId: string,
  storageKey: string,
  plaintext: Buffer,
  adapter: StorageAdapter = createStorageAdapter(),
): Promise<{
  storageKey: string;
  sizeBytes: number;
  contentHash: string;
  iv: string;
  authTag: string;
  dekId: string;
}> {
  const dekEntry = await getActivePatientDek(patientId);
  const dek = unwrapKey(dekEntry);
  try {
    const contentHash = `0x${sha256Hex(plaintext)}`;
    const encrypted = encryptAesGcm(plaintext, dek);
    const cipherBytes = Buffer.from(encrypted.ciphertext, 'base64');
    const stored = await adapter.putEncrypted(storageKey, cipherBytes);
    return {
      storageKey: stored.storageKey,
      sizeBytes: stored.sizeBytes,
      contentHash,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      dekId: dekEntry.id,
    };
  } finally {
    zeroBuffer(dek);
  }
}

export async function fetchAndDecryptFile(
  doc: { storageKey: string; iv: string; authTag: string; dekId: string },
  dekEntry: { wrappedKey: string; iv: string; authTag: string; kekVersion: number; status: string },
  adapter: StorageAdapter = createStorageAdapter(),
): Promise<Buffer> {
  const dek = unwrapKey(dekEntry);
  try {
    const cipherBytes = await adapter.getEncrypted(doc.storageKey);
    return decryptAesGcm(cipherBytes.toString('base64'), doc.iv, doc.authTag, dek);
  } finally {
    zeroBuffer(dek);
  }
}

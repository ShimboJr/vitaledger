import crypto from 'node:crypto';
import {
  deriveFacilityIdentityId,
  derivePatientIdentityId,
  derivePractitionerIdentityId,
  hashRecord,
} from '@vitaledger/shared';
import type { KeyVaultEntry } from '@prisma/client';
import { KeyVaultStatus, KeyVaultType } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { ForbiddenError, NotFoundError } from '../errors/AppError.js';

const AES_ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;

export interface EncryptedBlob {
  ciphertext: string;
  iv: string;
  authTag: string;
}

export interface WrappedKeyPayload {
  wrappedKey: string;
  iv: string;
  authTag: string;
  kekVersion: number;
}

export function zeroBuffer(buf: Buffer | null | undefined): void {
  if (buf && Buffer.isBuffer(buf)) {
    buf.fill(0);
  }
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function getKek(version: number): Buffer {
  const key = env.kekMap.get(version);
  if (!key) {
    throw new Error(`KEK version ${String(version)} is not configured`);
  }
  return key;
}

export function encryptAesGcm(plaintext: Buffer, key: Buffer): EncryptedBlob {
  if (key.length !== KEY_BYTES) {
    throw new Error(`Expected ${String(KEY_BYTES)}-byte AES-256 key`);
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(AES_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptAesGcm(
  ciphertextB64: string,
  ivB64: string,
  authTagB64: string,
  key: Buffer,
): Buffer {
  if (key.length !== KEY_BYTES) {
    throw new Error(`Expected ${String(KEY_BYTES)}-byte AES-256 key`);
  }
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(authTagB64, 'base64');
  const ciphertext = Buffer.from(ciphertextB64, 'base64');

  const decipher = crypto.createDecipheriv(AES_ALGO, key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function wrapKey(rawKey: Buffer, kekVersion = env.KEK_VERSION): WrappedKeyPayload {
  const kek = getKek(kekVersion);
  const encrypted = encryptAesGcm(rawKey, kek);
  return {
    wrappedKey: encrypted.ciphertext,
    iv: encrypted.iv,
    authTag: encrypted.authTag,
    kekVersion,
  };
}

export function unwrapKey(entry: {
  wrappedKey: string;
  iv: string;
  authTag: string;
  kekVersion: number;
  status?: string;
}): Buffer {
  if (entry.status === KeyVaultStatus.SHREDDED) {
    throw new ForbiddenError('Data encryption key has been crypto-shredded', 'KEY_SHREDDED');
  }
  const kek = getKek(entry.kekVersion);
  return decryptAesGcm(entry.wrappedKey, entry.iv, entry.authTag, kek);
}

export function encryptSecret(secret: string | Buffer): WrappedKeyPayload {
  const buf = typeof secret === 'string' ? Buffer.from(secret, 'utf8') : Buffer.from(secret);
  try {
    return wrapKey(buf, env.KEK_VERSION);
  } finally {
    zeroBuffer(buf);
  }
}

export function decryptSecretBuffer(entry: {
  wrappedKey: string;
  iv: string;
  authTag: string;
  kekVersion: number;
  status?: string;
}): Buffer {
  return unwrapKey(entry);
}

export function decryptSecretString(entry: {
  wrappedKey: string;
  iv: string;
  authTag: string;
  kekVersion: number;
  status?: string;
}): string {
  const buf = unwrapKey(entry);
  try {
    return buf.toString('utf8');
  } finally {
    zeroBuffer(buf);
  }
}

export async function createPatientDek(patientId?: string): Promise<KeyVaultEntry> {
  const dek = crypto.randomBytes(KEY_BYTES);
  try {
    const wrapped = wrapKey(dek, env.KEK_VERSION);
    return await prisma.keyVaultEntry.create({
      data: {
        type: KeyVaultType.DEK,
        patientId: patientId ?? null,
        wrappedKey: wrapped.wrappedKey,
        iv: wrapped.iv,
        authTag: wrapped.authTag,
        kekVersion: wrapped.kekVersion,
        status: KeyVaultStatus.ACTIVE,
      },
    });
  } finally {
    zeroBuffer(dek);
  }
}

export async function getActivePatientDek(patientId: string): Promise<KeyVaultEntry> {
  const entry = await prisma.keyVaultEntry.findFirst({
    where: {
      patientId,
      type: KeyVaultType.DEK,
      status: KeyVaultStatus.ACTIVE,
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!entry) {
    throw new ForbiddenError(
      'No active encryption key available for patient (missing or crypto-shredded)',
      'DEK_UNAVAILABLE',
    );
  }
  return entry;
}

export async function rotateKeyVaultEntry(
  entryId: string,
  targetKekVersion = env.KEK_VERSION,
): Promise<KeyVaultEntry> {
  const existing = await prisma.keyVaultEntry.findUnique({ where: { id: entryId } });
  if (!existing) {
    throw new NotFoundError('KeyVaultEntry not found');
  }
  const raw = unwrapKey(existing);
  try {
    const rewrapped = wrapKey(raw, targetKekVersion);
    return await prisma.keyVaultEntry.update({
      where: { id: entryId },
      data: {
        wrappedKey: rewrapped.wrappedKey,
        iv: rewrapped.iv,
        authTag: rewrapped.authTag,
        kekVersion: rewrapped.kekVersion,
      },
    });
  } finally {
    zeroBuffer(raw);
  }
}

export async function encryptRecord(
  patientId: string,
  payload: Record<string, unknown>,
  dekEntryOverride?: KeyVaultEntry,
): Promise<{
  ciphertext: string;
  iv: string;
  authTag: string;
  dekId: string;
  contentHash: string;
  salt: string;
}> {
  const dekEntry = dekEntryOverride ?? (await getActivePatientDek(patientId));
  const dek = unwrapKey(dekEntry);
  try {
    const salt = crypto.randomBytes(16).toString('hex');
    const contentHash = hashRecord(payload, salt);
    const envelope = Buffer.from(JSON.stringify({ payload, salt }), 'utf8');
    const encrypted = encryptAesGcm(envelope, dek);
    zeroBuffer(envelope);
    return {
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      dekId: dekEntry.id,
      contentHash,
      salt,
    };
  } finally {
    zeroBuffer(dek);
  }
}

export async function decryptRecord(record: {
  ciphertext: string;
  iv: string;
  authTag: string;
  dekId: string;
}): Promise<{ payload: Record<string, unknown>; salt: string }> {
  const dekEntry = await prisma.keyVaultEntry.findUnique({ where: { id: record.dekId } });
  if (!dekEntry) {
    throw new NotFoundError('Record DEK entry not found');
  }
  const dek = unwrapKey(dekEntry);
  try {
    const plaintextBuf = decryptAesGcm(record.ciphertext, record.iv, record.authTag, dek);
    try {
      const parsed = JSON.parse(plaintextBuf.toString('utf8')) as {
        payload: Record<string, unknown>;
        salt: string;
      };
      return parsed;
    } finally {
      zeroBuffer(plaintextBuf);
    }
  } finally {
    zeroBuffer(dek);
  }
}

export function encryptPiiBundle(
  dekEntry: KeyVaultEntry,
  pii: {
    firstName: string;
    lastName: string;
    phone?: string;
    email?: string;
    address?: string;
    nextOfKin?: unknown;
  },
): {
  firstNameEnc: string;
  lastNameEnc: string;
  phoneEnc: string | null;
  emailEnc: string | null;
  addressEnc: string | null;
  nextOfKinEnc: string | null;
  piiIv: string;
  piiAuthTag: string;
  piiDekId: string;
} {
  const dek = unwrapKey(dekEntry);
  try {
    const bundle = Buffer.from(JSON.stringify(pii), 'utf8');
    const encrypted = encryptAesGcm(bundle, dek);
    zeroBuffer(bundle);
    // Individual encrypted columns store encrypted/opaque markers while full JSON bundle is authenticated
    const encField = (val?: string): string | null => {
      if (!val) return null;
      const b = encryptAesGcm(Buffer.from(val, 'utf8'), dek);
      return JSON.stringify(b);
    };
    return {
      firstNameEnc: encrypted.ciphertext,
      lastNameEnc: encField(pii.lastName) ?? '',
      phoneEnc: encField(pii.phone),
      emailEnc: encField(pii.email),
      addressEnc: encField(pii.address),
      nextOfKinEnc: pii.nextOfKin ? encField(JSON.stringify(pii.nextOfKin)) : null,
      piiIv: encrypted.iv,
      piiAuthTag: encrypted.authTag,
      piiDekId: dekEntry.id,
    };
  } finally {
    zeroBuffer(dek);
  }
}

export async function decryptPiiBundle(patient: {
  firstNameEnc: string;
  piiIv: string;
  piiAuthTag: string;
  piiDekId: string;
}): Promise<{
  firstName: string;
  lastName: string;
  phone?: string;
  email?: string;
  address?: string;
  nextOfKin?: unknown;
} | null> {
  const dekEntry = await prisma.keyVaultEntry.findUnique({ where: { id: patient.piiDekId } });
  if (!dekEntry || dekEntry.status === KeyVaultStatus.SHREDDED) {
    return null;
  }
  const dek = unwrapKey(dekEntry);
  try {
    const buf = decryptAesGcm(patient.firstNameEnc, patient.piiIv, patient.piiAuthTag, dek);
    try {
      return JSON.parse(buf.toString('utf8')) as {
        firstName: string;
        lastName: string;
        phone?: string;
        email?: string;
        address?: string;
        nextOfKin?: unknown;
      };
    } finally {
      zeroBuffer(buf);
    }
  } finally {
    zeroBuffer(dek);
  }
}

export async function cryptoShredPatient(patientId: string, reason: string): Promise<number> {
  const now = new Date();
  const [updated] = await prisma.$transaction([
    prisma.keyVaultEntry.updateMany({
      where: { patientId, type: KeyVaultType.DEK, status: KeyVaultStatus.ACTIVE },
      data: {
        status: KeyVaultStatus.SHREDDED,
        wrappedKey: '[SHREDDED]',
        iv: '',
        authTag: '',
        shreddedAt: now,
        shredReason: reason,
      },
    }),
    prisma.patient.update({
      where: { id: patientId },
      data: { status: 'SHREDDED' },
    }),
    prisma.clinicalRecord.updateMany({
      where: { patientId },
      data: { status: 'SHREDDED' },
    }),
  ]);
  return updated.count;
}

export function derivePatientId(healthId: string): string {
  return derivePatientIdentityId(healthId, env.IDENTITY_PEPPER);
}

export function derivePractitionerId(practitionerId: string): string {
  return derivePractitionerIdentityId(practitionerId, env.IDENTITY_PEPPER);
}

export function deriveFacilityId(facilityId: string): string {
  return deriveFacilityIdentityId(facilityId, env.IDENTITY_PEPPER);
}

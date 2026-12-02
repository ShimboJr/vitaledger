import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { setEnvForTests } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import {
  createPatientDek,
  cryptoShredPatient,
  decryptAesGcm,
  decryptRecord,
  decryptSecretString,
  deriveFacilityId,
  derivePatientId,
  derivePractitionerId,
  encryptAesGcm,
  encryptRecord,
  encryptSecret,
  rotateKeyVaultEntry,
  unwrapKey,
  wrapKey,
} from '../src/services/crypto.service.js';
import {
  LocalEncryptedDiskAdapter,
  SupabaseStorageAdapter,
  encryptAndStoreFile,
  fetchAndDecryptFile,
} from '../src/services/storage.service.js';
import { generateHealthId, validateHealthId } from '../src/services/patient.service.js';

describe('Crypto, StorageAdapter & Health ID Services', () => {
  const createdEntryIds: string[] = [];
  const tempDir = path.join(os.tmpdir(), `vitaledger-storage-test-${String(Date.now())}`);

  afterAll(async () => {
    if (createdEntryIds.length > 0) {
      await prisma.keyVaultEntry.deleteMany({ where: { id: { in: createdEntryIds } } });
    }
    await fs.rm(tempDir, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  it('generates and validates Luhn check-digit Health IDs', () => {
    const id = generateHealthId();
    expect(id).toMatch(/^VL-\d{8}-\d$/);
    expect(validateHealthId(id)).toBe(true);

    // Flip last check digit
    const lastDigit = Number(id.slice(-1));
    const tampered = `${id.slice(0, -1)}${String((lastDigit + 1) % 10)}`;
    expect(validateHealthId(tampered)).toBe(false);
    expect(validateHealthId('INVALID-ID')).toBe(false);
  });

  it('round-trips AES-256-GCM encryption and detects ciphertext tampering', () => {
    const key = Buffer.alloc(32, 0xab);
    const plain = Buffer.from('Sensitive clinical payload', 'utf8');
    const enc = encryptAesGcm(plain, key);
    const dec = decryptAesGcm(enc.ciphertext, enc.iv, enc.authTag, key);
    expect(dec.toString('utf8')).toBe('Sensitive clinical payload');

    // Tamper ciphertext byte
    const badBytes = Buffer.from(enc.ciphertext, 'base64');
    badBytes[0] = (badBytes[0] ?? 0) ^ 0xff;
    expect(() => decryptAesGcm(badBytes.toString('base64'), enc.iv, enc.authTag, key)).toThrow();
  });

  it('supports envelope KEK rotation without re-encrypting clinical payloads', async () => {
    const kekV1 = '11'.repeat(32);
    const kekV2 = '22'.repeat(32);
    setEnvForTests({
      KEK_VERSION: '1',
      KEK_MASTER_KEY: kekV1,
      KEK_KEYS_JSON: JSON.stringify({ '1': kekV1, '2': kekV2 }),
    });

    const dekEntry = await createPatientDek();
    createdEntryIds.push(dekEntry.id);
    expect(dekEntry.kekVersion).toBe(1);

    const enc = await encryptRecord('unused', { diagnosis: 'Malaria', bp: '120/80' }, dekEntry);
    const rotated = await rotateKeyVaultEntry(dekEntry.id, 2);
    expect(rotated.kekVersion).toBe(2);

    const dec = await decryptRecord({
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      authTag: enc.authTag,
      dekId: dekEntry.id,
    });
    expect(dec.payload).toEqual({ diagnosis: 'Malaria', bp: '120/80' });

    // Restore original env
    setEnvForTests({});
  });

  it('encrypts/decrypts secrets and derives deterministic pseudonymous identityIds', () => {
    const wrapped = encryptSecret('0xdeadbeef');
    expect(decryptSecretString(wrapped)).toBe('0xdeadbeef');

    const raw = Buffer.alloc(32, 0x55);
    const wrappedKey = wrapKey(raw);
    expect(unwrapKey(wrappedKey).equals(raw)).toBe(true);

    const pId = derivePatientId('VL-12345678-9');
    const docId = derivePractitionerId('prac-01');
    const facId = deriveFacilityId('fac-01');
    expect(pId).toMatch(/^0x[0-9a-f]{64}$/);
    expect(new Set([pId, docId, facId]).size).toBe(3);
  });

  it('stores and retrieves encrypted files via LocalEncryptedDiskAdapter and blocks path traversal', async () => {
    const adapter = new LocalEncryptedDiskAdapter(tempDir);
    const rawData = Buffer.from('PDF-binary-lab-report-content');
    await adapter.putEncrypted('reports/lab-1.enc', rawData);
    const fetched = await adapter.getEncrypted('reports/lab-1.enc');
    expect(fetched.equals(rawData)).toBe(true);

    await expect(adapter.putEncrypted('../escape.enc', rawData)).rejects.toThrow();
    await adapter.deleteEncrypted('reports/lab-1.enc');
    await expect(adapter.getEncrypted('reports/lab-1.enc')).rejects.toThrow();

    // Test encryptAndStoreFile + fetchAndDecryptFile using patient DEK
    const dekEntry = await createPatientDek();
    createdEntryIds.push(dekEntry.id);

    // Create a temporary patient row to test cryptoShredPatient too
    const tempPatient = await prisma.patient.create({
      data: {
        healthId: generateHealthId(),
        identityId: derivePatientId(`shred-${String(Date.now())}`),
        firstNameEnc: 'enc',
        lastNameEnc: 'enc',
        piiIv: 'iv',
        piiAuthTag: 'tag',
        piiDekId: dekEntry.id,
        dob: new Date('1995-05-05T00:00:00.000Z'),
        sex: 'FEMALE',
      },
    });
    await prisma.keyVaultEntry.update({
      where: { id: dekEntry.id },
      data: { patientId: tempPatient.id },
    });

    const stored = await encryptAndStoreFile(
      tempPatient.id,
      `patients/${tempPatient.id}/scan.bin`,
      rawData,
      adapter,
    );
    const decryptedFile = await fetchAndDecryptFile(stored, dekEntry, adapter);
    expect(decryptedFile.equals(rawData)).toBe(true);

    // Crypto-shred patient DEK -> decryption now fails permanently
    const shreddedCount = await cryptoShredPatient(tempPatient.id, 'GDPR erasure test');
    expect(shreddedCount).toBe(1);
    const shreddedDek = await prisma.keyVaultEntry.findUniqueOrThrow({
      where: { id: dekEntry.id },
    });
    await expect(fetchAndDecryptFile(stored, shreddedDek, adapter)).rejects.toThrow(
      /crypto-shredded/i,
    );

    await prisma.patient.delete({ where: { id: tempPatient.id } });
  });

  it('exercises SupabaseStorageAdapter upload, download, and delete via mocked fetch', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const adapter = new SupabaseStorageAdapter({
      url: 'https://example.supabase.co',
      serviceKey: 'test-service-key',
      bucket: 'records',
    });

    const putRes = await adapter.putEncrypted('k1.enc', Buffer.from([1, 2, 3, 4]));
    expect(putRes.sizeBytes).toBe(4);
    const getRes = await adapter.getEncrypted('k1.enc');
    expect(Array.from(getRes)).toEqual([1, 2, 3, 4]);
    await adapter.deleteEncrypted('k1.enc');

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    fetchSpy.mockRestore();
  });
});

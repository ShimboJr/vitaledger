import crypto from 'node:crypto';
import { ConsentScope, type Role } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../errors/AppError.js';
import * as recordService from './record.service.js';
import { encryptAndStoreFile, fetchAndDecryptFile } from './storage.service.js';

export const ALLOWED_DOCUMENT_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg']);
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB

/** Verifies magic bytes match the declared MIME type (PDF, PNG, or JPEG). */
export function verifyMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  if (mimeType === 'application/pdf') {
    return (
      buffer[0] === 0x25 && // %
      buffer[1] === 0x50 && // P
      buffer[2] === 0x44 && // D
      buffer[3] === 0x46 // F
    );
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  return false;
}

export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? 'document';
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : 'document.bin';
}

export async function uploadEncryptedDocument(params: {
  patientId: string;
  facilityId: string;
  uploadedByUserId: string;
  uploadedByRole: Role;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
  modality?: 'XRAY' | 'CT' | 'MRI' | 'ULTRASOUND' | 'ECG' | 'ECHO' | 'MAMMOGRAPHY' | 'OTHER';
  bodySite?: string;
  findings?: string;
  impression?: string;
  encounterId?: string;
}) {
  if (!ALLOWED_DOCUMENT_MIMES.has(params.mimeType)) {
    throw new BadRequestError(
      `Unsupported file type ${params.mimeType}; allowed types: PDF, PNG, JPEG`,
      'UNSUPPORTED_MIME_TYPE',
    );
  }
  if (params.buffer.length === 0 || params.buffer.length > MAX_DOCUMENT_BYTES) {
    throw new BadRequestError(
      `File size must be between 1 byte and ${String(MAX_DOCUMENT_BYTES)} bytes`,
      'INVALID_FILE_SIZE',
    );
  }
  if (!verifyMagicBytes(params.buffer, params.mimeType)) {
    throw new BadRequestError(
      'File binary signature (magic bytes) does not match declared MIME type',
      'INVALID_FILE_SIGNATURE',
    );
  }

  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');

  const safeName = sanitizeFileName(params.originalName);
  const storageKey = `patients/${patient.id}/${crypto.randomUUID()}-${safeName}.enc`;

  const stored = await encryptAndStoreFile(patient.id, storageKey, params.buffer);

  // Anchor ImagingReport / document reference through RecordService
  const record = await recordService.createClinicalRecord({
    authorUserId: params.uploadedByUserId,
    authorRole: params.uploadedByRole,
    facilityId: params.facilityId,
    patientId: patient.id,
    encounterId: params.encounterId,
    recordType: 'ImagingReport',
    scope: ConsentScope.IMAGING,
    storageRefHash: stored.contentHash,
    payload: {
      resourceType: 'ImagingReport',
      modality: params.modality ?? 'OTHER',
      bodySite: params.bodySite ?? 'Unspecified',
      findings: params.findings ?? `Encrypted document uploaded: ${safeName}`,
      impression: params.impression ?? 'Attached clinical imaging / document',
      documentContentHash: stored.contentHash,
      performedAt: new Date().toISOString(),
    },
  });

  const document = await prisma.document.create({
    data: {
      patientId: patient.id,
      facilityId: params.facilityId,
      recordId: record.id,
      uploadedById: params.uploadedByUserId,
      fileName: safeName,
      mimeType: params.mimeType,
      sizeBytes: params.buffer.length,
      storageKey: stored.storageKey,
      contentHash: stored.contentHash,
      iv: stored.iv,
      authTag: stored.authTag,
      dekId: stored.dekId,
    },
  });

  return { document, record };
}

export async function downloadDecryptedDocument(documentId: string) {
  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    include: { dek: true },
  });
  if (!doc) throw new NotFoundError('Document not found');

  const plaintext = await fetchAndDecryptFile(doc, doc.dek);
  return {
    document: {
      id: doc.id,
      patientId: doc.patientId,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      contentHash: doc.contentHash,
      recordId: doc.recordId,
    },
    buffer: plaintext,
  };
}


import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import multer from 'multer';
import { ConsentScope, Role } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../errors/AppError.js';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import {
  blockNonClinicalAdminRoles,
  requireConsent,
  requirePermission,
  requireRole,
} from '../middleware/rbac.js';
import * as documentService from '../services/document.service.js';
import { encryptAndStoreFile } from '../services/storage.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const documentRouter = createAsyncRouter();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: documentService.MAX_DOCUMENT_BYTES },
});

documentRouter.get(
  '/mine',
  requireAuth,
  requireRole(Role.PATIENT),
  async (req: Request, res: Response) => {
    const patient = await prisma.patient.findUnique({ where: { userId: getAuth(req).userId } });
    if (!patient) {
      res.status(200).json({ items: [] });
      return;
    }
    const items = await prisma.document.findMany({
      where: { patientId: patient.id },
      select: {
        id: true,
        patientId: true,
        facilityId: true,
        recordId: true,
        uploadedById: true,
        fileName: true,
        mimeType: true,
        sizeBytes: true,
        contentHash: true,
        createdAt: true,
        uploadedBy: { select: { role: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.status(200).json({
      items: items.map((d) => ({
        ...d,
        patientSupplied: d.uploadedBy.role === Role.PATIENT,
      })),
    });
  },
);

documentRouter.post(
  '/patient-upload',
  requireAuth,
  requireRole(Role.PATIENT),
  upload.single('file'),
  auditMiddleware('PATIENT_DOCUMENT_UPLOAD', { scope: ConsentScope.IMAGING }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!req.file) throw new BadRequestError('Multipart file field "file" is required');
    if (!documentService.ALLOWED_DOCUMENT_MIMES.has(req.file.mimetype)) {
      throw new BadRequestError('Unsupported file type; allowed: PDF, PNG, JPEG');
    }
    if (!documentService.verifyMagicBytes(req.file.buffer, req.file.mimetype)) {
      throw new BadRequestError('File signature does not match declared MIME type');
    }

    const patient = await prisma.patient.findUnique({ where: { userId: auth.userId } });
    if (!patient) throw new NotFoundError('Patient profile not found');

    // Attach to patient's facility or first active facility so Document FK is satisfied
    const targetFacilityId =
      patient.facilityId ??
      (await prisma.facility.findFirst({ where: { status: 'ACTIVE' }, select: { id: true } }))?.id;
    if (!targetFacilityId) {
      throw new BadRequestError('No active facility available to store document metadata');
    }

    const safeName = documentService.sanitizeFileName(req.file.originalname);
    const storageKey = `patients/${patient.id}/patient-supplied-${crypto.randomUUID()}-${safeName}.enc`;
    const stored = await encryptAndStoreFile(patient.id, storageKey, req.file.buffer);

    const document = await prisma.document.create({
      data: {
        patientId: patient.id,
        facilityId: targetFacilityId,
        uploadedById: auth.userId,
        fileName: safeName,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.buffer.length,
        storageKey: stored.storageKey,
        contentHash: stored.contentHash,
        iv: stored.iv,
        authTag: stored.authTag,
        dekId: stored.dekId,
      },
    });

    res.status(201).json({ document: { ...document, patientSupplied: true } });
  },
);

documentRouter.post(
  '/upload',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('document:upload'),
  upload.single('file'),
  auditMiddleware('DOCUMENT_UPLOAD', {
    scope: ConsentScope.IMAGING,
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    if (!req.file) throw new BadRequestError('Multipart file field "file" is required');

    const body = req.body as {
      patientId?: string;
      modality?: 'XRAY' | 'CT' | 'MRI' | 'ULTRASOUND' | 'ECG' | 'ECHO' | 'MAMMOGRAPHY' | 'OTHER';
      bodySite?: string;
      findings?: string;
      impression?: string;
      encounterId?: string;
    };
    if (!body.patientId) throw new BadRequestError('patientId is required');

    const result = await documentService.uploadEncryptedDocument({
      patientId: body.patientId,
      facilityId: auth.facilityId,
      uploadedByUserId: auth.userId,
      uploadedByRole: auth.role,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      buffer: req.file.buffer,
      modality: body.modality,
      bodySite: body.bodySite,
      findings: body.findings,
      impression: body.impression,
      encounterId: body.encounterId,
    });

    res.status(201).json(result);
  },
);

async function resolveDocumentPatientId(req: Request): Promise<string> {
  const doc = await prisma.document.findUnique({
    where: { id: getParam(req, 'documentId') },
    select: { patientId: true },
  });
  if (!doc) throw new NotFoundError('Document not found');
  return doc.patientId;
}

documentRouter.get(
  '/:documentId/download',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireConsent(ConsentScope.IMAGING, resolveDocumentPatientId),
  auditMiddleware('DOCUMENT_DOWNLOAD', { scope: ConsentScope.IMAGING }),
  async (req: Request, res: Response) => {
    const { document, buffer } = await documentService.downloadDecryptedDocument(
      getParam(req, 'documentId'),
    );
    res.setHeader('Content-Type', document.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${document.fileName}"`);
    res.setHeader('X-Content-Hash', document.contentHash);
    res.status(200).send(buffer);
  },
);

documentRouter.get(
  '/:documentId/preview',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireConsent(ConsentScope.IMAGING, resolveDocumentPatientId),
  auditMiddleware('DOCUMENT_PREVIEW', { scope: ConsentScope.IMAGING }),
  async (req: Request, res: Response) => {
    const { document, buffer } = await documentService.downloadDecryptedDocument(
      getParam(req, 'documentId'),
    );
    res.setHeader('Content-Type', document.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${document.fileName}"`);
    res.setHeader('X-Content-Hash', document.contentHash);
    res.status(200).send(buffer);
  },
);


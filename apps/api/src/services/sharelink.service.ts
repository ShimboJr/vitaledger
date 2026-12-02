import crypto from 'node:crypto';
import { hasScope } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { recordAccessLog } from '../middleware/audit.js';
import { decryptRecord, sha256Hex } from './crypto.service.js';
import { dispatchNotification } from './notification.service.js';

export async function createShareLink(params: {
  actorUserId: string;
  scopes: number;
  recordIds?: string[];
  expiresAt: Date;
  maxViews?: number;
}) {
  const patient = await prisma.patient.findUnique({ where: { userId: params.actorUserId } });
  if (!patient) throw new NotFoundError('Patient profile not found');
  if (params.expiresAt <= new Date()) {
    throw new BadRequestError('Share link expiry must be in the future');
  }
  const maxViews = Math.min(Math.max(params.maxViews ?? 5, 1), 100);

  const rawToken = `shl_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = sha256Hex(rawToken);

  const link = await prisma.shareLink.create({
    data: {
      patientId: patient.id,
      createdById: params.actorUserId,
      tokenHash,
      scopes: params.scopes,
      recordIds: params.recordIds ?? [],
      expiresAt: params.expiresAt,
      maxViews,
    },
  });

  return {
    shareLink: {
      id: link.id,
      scopes: link.scopes,
      recordIds: link.recordIds,
      expiresAt: link.expiresAt,
      maxViews: link.maxViews,
      views: link.views,
      createdAt: link.createdAt,
    },
    token: rawToken,
    sharePath: `/public/share/${rawToken}`,
  };
}

export async function listPatientShareLinks(actorUserId: string) {
  const patient = await prisma.patient.findUnique({ where: { userId: actorUserId } });
  if (!patient) throw new NotFoundError('Patient profile not found');
  return prisma.shareLink.findMany({
    where: { patientId: patient.id },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      scopes: true,
      recordIds: true,
      expiresAt: true,
      maxViews: true,
      views: true,
      revokedAt: true,
      createdAt: true,
    },
  });
}

export async function revokeShareLink(actorUserId: string, shareLinkId: string) {
  const link = await prisma.shareLink.findUnique({ where: { id: shareLinkId } });
  if (!link) throw new NotFoundError('Share link not found');
  if (link.createdById !== actorUserId) {
    throw new ForbiddenError('Only the link creator may revoke this share link');
  }
  return prisma.shareLink.update({
    where: { id: link.id },
    data: { revokedAt: new Date() },
  });
}

/**
 * Public read via share token: validates expiry, revocation, and maxViews; atomically increments views;
 * decrypts ONLY scoped records; logs every view to AccessLog and notifies the patient.
 */
export async function viewShareLinkByToken(params: {
  token: string;
  ip?: string | null;
  ua?: string | null;
}) {
  const tokenHash = sha256Hex(params.token);
  const link = await prisma.shareLink.findUnique({
    where: { tokenHash },
    include: { patient: true },
  });
  if (!link) throw new NotFoundError('Share link not found');
  if (link.revokedAt) {
    throw new ForbiddenError('Share link has been revoked', 'SHARE_LINK_REVOKED');
  }
  if (link.expiresAt <= new Date()) {
    throw new ForbiddenError('Share link has expired', 'SHARE_LINK_EXPIRED');
  }
  if (link.views >= link.maxViews) {
    throw new ForbiddenError('Share link has reached maximum allowed views', 'SHARE_LINK_EXHAUSTED');
  }

  const updatedLink = await prisma.shareLink.update({
    where: { id: link.id },
    data: { views: { increment: 1 } },
  });

  const records = await prisma.clinicalRecord.findMany({
    where: {
      patientId: link.patientId,
      status: 'ACTIVE',
      ...(link.recordIds.length > 0 ? { id: { in: link.recordIds } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const scoped = records.filter((r) => hasScope(link.scopes, r.scope));
  const decryptedItems = await Promise.all(
    scoped.map(async (r) => {
      const dec = await decryptRecord(r);
      return {
        id: r.id,
        recordType: r.recordType,
        scope: r.scope,
        version: r.version,
        contentHash: r.contentHash,
        anchorStatus: r.anchorStatus,
        createdAt: r.createdAt,
        payload: dec.payload,
      };
    }),
  );

  await recordAccessLog({
    actorId: null,
    patientId: link.patientId,
    action: 'SHARE_LINK_VIEWED',
    scope: link.scopes,
    outcome: 'ALLOWED',
    ip: params.ip ?? null,
    ua: params.ua ?? null,
    details: {
      shareLinkId: link.id,
      viewsUsed: updatedLink.views,
      maxViews: link.maxViews,
      recordsReturned: decryptedItems.length,
    },
  });

  if (link.patient.userId) {
    await dispatchNotification({
      userId: link.patient.userId,
      template: 'ACCESS_ALERT',
      vars: { action: 'SHARE_LINK_VIEWED', actorLabel: 'External Share Link Viewer' },
      channels: ['IN_APP'],
      data: { shareLinkId: link.id, viewsUsed: updatedLink.views },
    });
  }

  return {
    healthId: link.patient.healthId,
    scopes: link.scopes,
    viewsRemaining: Math.max(0, link.maxViews - updatedLink.views),
    expiresAt: link.expiresAt,
    records: decryptedItems,
  };
}


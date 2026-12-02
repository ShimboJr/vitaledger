import { ErasureRequestStatus, ErasureRequestType, RecordStatus } from '@prisma/client';
import { Role } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { cryptoShredPatient } from './crypto.service.js';
import { dispatchNotification } from './notification.service.js';

export async function createErasureRequest(params: {
  actorUserId: string;
  patientId: string;
  type: ErasureRequestType;
  reason: string;
}) {
  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');
  if (patient.userId !== params.actorUserId) {
    throw new ForbiddenError('Only the patient may submit an erasure or restriction request');
  }

  return prisma.erasureRequest.create({
    data: {
      patientId: patient.id,
      requestedById: params.actorUserId,
      requestType: params.type,
      reason: params.reason.trim(),
      status: ErasureRequestStatus.PENDING,
    },
  });
}

/**
 * Returns erasure/restriction request metadata ONLY (never clinical content).
 */
export async function listErasureRequests(params: {
  actorUserId: string;
  actorRole: Role;
  facilityId?: string | null;
  status?: ErasureRequestStatus;
}) {
  if (params.actorRole === Role.PATIENT) {
    return prisma.erasureRequest.findMany({
      where: {
        requestedById: params.actorUserId,
        ...(params.status ? { status: params.status } : {}),
      },
      include: {
        patient: {
          select: { id: true, healthId: true, identityId: true, status: true, facilityId: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  return prisma.erasureRequest.findMany({
    where: {
      ...(params.status ? { status: params.status } : {}),
      ...(params.actorRole === Role.FACILITY_ADMIN && params.facilityId
        ? { patient: { facilityId: params.facilityId } }
        : {}),
    },
    include: {
      patient: {
        select: { id: true, healthId: true, identityId: true, status: true, facilityId: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function reviewErasureRequest(params: {
  requestId: string;
  reviewerUserId: string;
  reviewerRole: Role;
  reviewerFacilityId?: string | null;
  decision: 'APPROVE' | 'REJECT';
  legalRetentionNote?: string;
}) {
  const reqRow = await prisma.erasureRequest.findUnique({
    where: { id: params.requestId },
    include: {
      patient: {
        select: { id: true, userId: true, facilityId: true, status: true },
      },
    },
  });
  if (!reqRow) throw new NotFoundError('Erasure request not found');
  if (reqRow.status !== ErasureRequestStatus.PENDING) {
    throw new BadRequestError('Erasure request has already been reviewed');
  }
  if (
    params.reviewerRole === Role.FACILITY_ADMIN &&
    reqRow.patient.facilityId &&
    params.reviewerFacilityId &&
    reqRow.patient.facilityId !== params.reviewerFacilityId
  ) {
    throw new ForbiddenError('Cannot review erasure requests for patients outside your facility');
  }

  let shreddedKeyCount = 0;
  let finalStatus: ErasureRequestStatus;

  if (params.decision === 'REJECT') {
    finalStatus = ErasureRequestStatus.REJECTED;
  } else if (reqRow.requestType === ErasureRequestType.CRYPTO_SHRED) {
    shreddedKeyCount = await cryptoShredPatient(
      reqRow.patientId,
      `Approved erasure request ${reqRow.id}: ${reqRow.reason}`,
    );
    finalStatus = ErasureRequestStatus.APPROVED;
  } else {
    await prisma.$transaction([
      prisma.patient.update({
        where: { id: reqRow.patientId },
        data: { status: 'RESTRICTED' },
      }),
      prisma.clinicalRecord.updateMany({
        where: { patientId: reqRow.patientId, status: { not: RecordStatus.SHREDDED } },
        data: { status: RecordStatus.RESTRICTED },
      }),
    ]);
    finalStatus = ErasureRequestStatus.APPROVED;
  }

  const updated = await prisma.erasureRequest.update({
    where: { id: reqRow.id },
    data: {
      status: finalStatus,
      reviewedById: params.reviewerUserId,
      reviewedAt: new Date(),
      legalRetentionNote: params.legalRetentionNote?.trim() ?? null,
    },
  });

  if (reqRow.patient.userId) {
    await dispatchNotification({
      userId: reqRow.patient.userId,
      template: 'ERASURE_DECISION',
      vars: {
        requestType: reqRow.requestType,
        decision: finalStatus,
      },
      channels: ['IN_APP', 'EMAIL'],
      data: { erasureRequestId: updated.id, status: finalStatus },
    });
  }

  return { request: updated, shreddedKeyCount };
}

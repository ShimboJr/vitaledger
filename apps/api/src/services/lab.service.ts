import { LabOrderStatus, QueuePriority } from '@prisma/client';
import { ConsentScope, type Role } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { decryptRecord } from './crypto.service.js';
import { dispatchNotification } from './notification.service.js';
import * as recordService from './record.service.js';

export async function createLabOrder(params: {
  orderedByUserId: string;
  facilityId: string;
  patientId: string;
  encounterId?: string;
  testCode: string;
  priority?: QueuePriority;
  specimenType?: string;
}) {
  const practitioner = await prisma.practitioner.findUnique({
    where: { userId: params.orderedByUserId },
  });
  if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active verified practitioner required to place lab orders');
  }

  const loinc = await prisma.loincTest.findUnique({ where: { code: params.testCode } });
  if (!loinc) {
    throw new NotFoundError(`LOINC test code ${params.testCode} not found`);
  }

  const patient = await prisma.patient.findUnique({ where: { id: params.patientId } });
  if (!patient) throw new NotFoundError('Patient not found');

  return prisma.labOrder.create({
    data: {
      patientId: patient.id,
      facilityId: params.facilityId,
      orderedById: practitioner.id,
      encounterId: params.encounterId ?? null,
      testCode: loinc.code,
      testName: loinc.name,
      specimenType: params.specimenType ?? loinc.specimenType,
      priority: params.priority ?? QueuePriority.NORMAL,
      status: LabOrderStatus.ORDERED,
    },
  });
}

export async function updateSpecimenStatus(params: {
  orderId: string;
  facilityId: string;
  action: 'COLLECT' | 'RECEIVE';
  specimenId?: string;
}) {
  const order = await prisma.labOrder.findUnique({ where: { id: params.orderId } });
  if (!order || order.facilityId !== params.facilityId) {
    throw new NotFoundError('Lab order not found in this facility');
  }

  if (params.action === 'COLLECT') {
    return prisma.labOrder.update({
      where: { id: order.id },
      data: {
        status: LabOrderStatus.SAMPLE_COLLECTED,
        specimenId: params.specimenId ?? `SPEC-${order.id.slice(0, 8).toUpperCase()}`,
        collectedAt: new Date(),
      },
    });
  }

  return prisma.labOrder.update({
    where: { id: order.id },
    data: {
      status: LabOrderStatus.IN_PROGRESS,
      receivedAt: new Date(),
    },
  });
}

export async function enterLabResult(params: {
  orderId: string;
  scientistUserId: string;
  scientistRole: Role;
  facilityId: string;
  valueQuantity?: number;
  valueString?: string;
  conclusion?: string;
}) {
  const scientist = await prisma.practitioner.findUnique({
    where: { userId: params.scientistUserId },
  });
  if (!scientist || scientist.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active verified lab scientist required');
  }

  const order = await prisma.labOrder.findUnique({ where: { id: params.orderId } });
  if (!order || order.facilityId !== params.facilityId) {
    throw new NotFoundError('Lab order not found in this facility');
  }
  if (order.status === LabOrderStatus.COMPLETED || order.status === LabOrderStatus.CANCELLED) {
    throw new BadRequestError(`Cannot enter result for lab order in status ${order.status}`);
  }

  const loinc = await prisma.loincTest.findUnique({ where: { code: order.testCode } });

  let abnormalFlag = false;
  let criticalFlag = false;
  let referenceRange = loinc?.refText ?? undefined;

  if (loinc && loinc.refLow !== null && loinc.refHigh !== null) {
    referenceRange = `${String(loinc.refLow)} - ${String(loinc.refHigh)} ${loinc.unit}`;
  }

  if (params.valueQuantity !== undefined && loinc) {
    if (
      (loinc.refLow !== null && params.valueQuantity < loinc.refLow) ||
      (loinc.refHigh !== null && params.valueQuantity > loinc.refHigh)
    ) {
      abnormalFlag = true;
    }
    if (
      (loinc.criticalLow !== null && params.valueQuantity <= loinc.criticalLow) ||
      (loinc.criticalHigh !== null && params.valueQuantity >= loinc.criticalHigh)
    ) {
      criticalFlag = true;
      abnormalFlag = true;
    }
  }

  // Store encrypted preliminary DiagnosticReport via RecordService (anchored upon publish)
  const record = await recordService.createClinicalRecord({
    authorUserId: params.scientistUserId,
    authorRole: params.scientistRole,
    facilityId: params.facilityId,
    patientId: order.patientId,
    encounterId: order.encounterId ?? undefined,
    recordType: 'DiagnosticReport',
    scope: ConsentScope.LAB,
    skipAnchor: true,
    payload: {
      resourceType: 'DiagnosticReport',
      labOrderId: order.id,
      loincCode: order.testCode,
      testName: order.testName,
      specimenType: order.specimenType ?? loinc?.specimenType ?? 'Specimen',
      specimenId: order.specimenId ?? undefined,
      valueQuantity: params.valueQuantity,
      valueString: params.valueString,
      unit: loinc?.unit,
      referenceRange,
      abnormalFlag,
      criticalFlag,
      conclusion: params.conclusion,
      performedById: scientist.id,
      status: 'PRELIMINARY',
    },
  });

  const updatedOrder = await prisma.labOrder.update({
    where: { id: order.id },
    data: {
      performedById: scientist.id,
      resultRecordId: record.id,
      abnormalFlag,
      criticalFlag,
      status: LabOrderStatus.IN_PROGRESS,
    },
  });

  return { order: updatedOrder, preliminaryRecord: record, abnormalFlag, criticalFlag };
}

/**
 * Dual-verification step: enforces that a SECOND lab scientist (distinct from performedById)
 * verifies the preliminary lab result before publication.
 */
export async function verifyLabResult(params: {
  orderId: string;
  verifierUserId: string;
  facilityId: string;
}) {
  const verifier = await prisma.practitioner.findUnique({
    where: { userId: params.verifierUserId },
  });
  if (!verifier || verifier.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active verified lab scientist required to verify results');
  }

  const order = await prisma.labOrder.findUnique({ where: { id: params.orderId } });
  if (!order || order.facilityId !== params.facilityId) {
    throw new NotFoundError('Lab order not found in this facility');
  }
  if (!order.resultRecordId || !order.performedById) {
    throw new BadRequestError('Lab result must be entered before verification');
  }
  if (order.performedById === verifier.id) {
    throw new ForbiddenError(
      'Dual verification requires a second lab scientist distinct from the scientist who entered the result',
      'DUAL_VERIFICATION_REQUIRED',
    );
  }

  return prisma.labOrder.update({
    where: { id: order.id },
    data: {
      verifiedById: verifier.id,
      verifiedAt: new Date(),
    },
  });
}

/**
 * Publishes a dual-verified lab result: writes the final DiagnosticReport through RecordService
 * (anchored on-chain), notifies ordering doctor + patient, and fires critical-value alerts.
 */
export async function publishLabResult(params: {
  orderId: string;
  publisherUserId: string;
  publisherRole: Role;
  facilityId: string;
}) {
  const order = await prisma.labOrder.findUnique({
    where: { id: params.orderId },
    include: {
      orderedBy: true,
      patient: true,
    },
  });
  if (!order || order.facilityId !== params.facilityId) {
    throw new NotFoundError('Lab order not found in this facility');
  }
  if (!order.verifiedById || !order.verifiedAt || !order.resultRecordId) {
    throw new BadRequestError('Lab result must be verified by a second scientist before publishing');
  }
  if (order.publishedAt) {
    throw new BadRequestError('Lab result has already been published');
  }

  const prelim = await prisma.clinicalRecord.findUnique({ where: { id: order.resultRecordId } });
  if (!prelim) throw new NotFoundError('Preliminary lab result record not found');
  const dec = await decryptRecord(prelim);

  // Anchor final DiagnosticReport on-chain via RecordService
  const finalRecord = await recordService.createClinicalRecord({
    authorUserId: params.publisherUserId,
    authorRole: params.publisherRole,
    facilityId: params.facilityId,
    patientId: order.patientId,
    encounterId: order.encounterId ?? undefined,
    recordType: 'DiagnosticReport',
    scope: ConsentScope.LAB,
    payload: {
      ...dec.payload,
      verifiedById: order.verifiedById,
      status: 'FINAL',
    },
  });

  const publishedOrder = await prisma.labOrder.update({
    where: { id: order.id },
    data: {
      status: LabOrderStatus.COMPLETED,
      resultRecordId: finalRecord.id,
      publishedAt: new Date(),
      completedAt: new Date(),
    },
  });

  // Notify ordering doctor + patient
  await dispatchNotification({
    userId: order.orderedBy.userId,
    template: 'RESULT_READY',
    vars: { testName: order.testName },
    channels: ['IN_APP', 'EMAIL'],
    data: { labOrderId: order.id, recordId: finalRecord.id },
  });

  if (order.patient.userId) {
    await dispatchNotification({
      userId: order.patient.userId,
      template: 'RESULT_READY',
      vars: { testName: order.testName },
      channels: ['IN_APP', 'EMAIL'],
      data: { labOrderId: order.id, recordId: finalRecord.id },
    });
  }

  // Critical-value alert to ordering doctor
  if (order.criticalFlag) {
    await dispatchNotification({
      userId: order.orderedBy.userId,
      template: 'CRITICAL_LAB_VALUE',
      vars: { testName: order.testName, orderId: order.id },
      channels: ['IN_APP', 'EMAIL', 'SMS'],
      data: { labOrderId: order.id, recordId: finalRecord.id, criticalFlag: true },
    });
  }

  return { order: publishedOrder, publishedRecord: finalRecord };
}

export async function listFacilityLabOrders(facilityId: string, status?: LabOrderStatus) {
  return prisma.labOrder.findMany({
    where: {
      facilityId,
      ...(status ? { status } : {}),
    },
    include: {
      patient: { select: { id: true, healthId: true } },
    },
    orderBy: [{ priority: 'desc' }, { orderedAt: 'desc' }],
    take: 100,
  });
}

export async function amendLabResult(params: {
  orderId: string;
  scientistUserId: string;
  scientistRole: Role;
  facilityId: string;
  amendReason: string;
  valueQuantity?: number;
  valueString?: string;
  conclusion?: string;
}) {
  const order = await prisma.labOrder.findUnique({ where: { id: params.orderId } });
  if (!order || order.facilityId !== params.facilityId) {
    throw new NotFoundError('Lab order not found in this facility');
  }
  if (!order.resultRecordId) {
    throw new BadRequestError('Lab order does not have a published result to amend');
  }

  const prev = await prisma.clinicalRecord.findUnique({ where: { id: order.resultRecordId } });
  if (!prev) throw new NotFoundError('Existing diagnostic report not found');
  const dec = await decryptRecord(prev);

  const loinc = await prisma.loincTest.findUnique({ where: { code: order.testCode } });
  let abnormalFlag = Boolean(dec.payload['abnormalFlag']);
  let criticalFlag = Boolean(dec.payload['criticalFlag']);
  if (params.valueQuantity !== undefined && loinc) {
    abnormalFlag =
      (loinc.refLow !== null && params.valueQuantity < loinc.refLow) ||
      (loinc.refHigh !== null && params.valueQuantity > loinc.refHigh);
    criticalFlag =
      (loinc.criticalLow !== null && params.valueQuantity <= loinc.criticalLow) ||
      (loinc.criticalHigh !== null && params.valueQuantity >= loinc.criticalHigh);
    if (criticalFlag) abnormalFlag = true;
  }

  const amendedRecord = await recordService.amendClinicalRecord({
    recordId: prev.id,
    authorUserId: params.scientistUserId,
    authorRole: params.scientistRole,
    facilityId: params.facilityId,
    amendReason: params.amendReason,
    payload: {
      ...dec.payload,
      ...(params.valueQuantity !== undefined ? { valueQuantity: params.valueQuantity } : {}),
      ...(params.valueString !== undefined ? { valueString: params.valueString } : {}),
      ...(params.conclusion !== undefined ? { conclusion: params.conclusion } : {}),
      abnormalFlag,
      criticalFlag,
      status: 'AMENDED',
    },
  });

  const updatedOrder = await prisma.labOrder.update({
    where: { id: order.id },
    data: {
      resultRecordId: amendedRecord.id,
      abnormalFlag,
      criticalFlag,
    },
  });

  return { order: updatedOrder, amendedRecord };
}

export async function getLabTurnaroundStats(facilityId: string) {
  const orders = await prisma.labOrder.findMany({
    where: { facilityId },
    select: {
      status: true,
      orderedAt: true,
      collectedAt: true,
      publishedAt: true,
      criticalFlag: true,
      abnormalFlag: true,
      verifiedById: true,
      resultRecordId: true,
    },
    take: 500,
    orderBy: { orderedAt: 'desc' },
  });

  const completedWithTimes = orders.filter((o) => o.publishedAt);
  const totalMinutes = completedWithTimes.reduce((acc, o) => {
    const start = (o.collectedAt ?? o.orderedAt).getTime();
    const end = (o.publishedAt ?? o.orderedAt).getTime();
    return acc + Math.max(0, (end - start) / 60_000);
  }, 0);

  return {
    totalOrders: orders.length,
    orderedCount: orders.filter((o) => o.status === LabOrderStatus.ORDERED).length,
    inProgressCount: orders.filter(
      (o) =>
        o.status === LabOrderStatus.SAMPLE_COLLECTED || o.status === LabOrderStatus.IN_PROGRESS,
    ).length,
    awaitingVerificationCount: orders.filter(
      (o) => o.resultRecordId && !o.verifiedById && o.status !== LabOrderStatus.COMPLETED,
    ).length,
    completedCount: completedWithTimes.length,
    criticalCount: orders.filter((o) => o.criticalFlag).length,
    abnormalCount: orders.filter((o) => o.abnormalFlag).length,
    avgTurnaroundMinutes:
      completedWithTimes.length > 0 ? Math.round(totalMinutes / completedWithTimes.length) : 0,
  };
}


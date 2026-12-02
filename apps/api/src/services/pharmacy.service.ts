import { DispenseStatus, type Prisma } from '@prisma/client';
import {
  ConsentScope,
  MedicationRequestPayloadSchema,
  Role,
  type MedicationRequestPayload,
} from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../errors/AppError.js';
import { recordAccessLog } from '../middleware/audit.js';
import { decryptRecord } from './crypto.service.js';
import { dispatchNotification } from './notification.service.js';
import * as recordService from './record.service.js';

export interface MedicationSafetyWarning {
  type: 'ALLERGY_CONFLICT' | 'DRUG_INTERACTION';
  severity: 'MILD' | 'MODERATE' | 'SEVERE' | 'CONTRAINDICATED';
  code: string;
  message: string;
}

export async function searchDrugs(query: string, limit = 30) {
  const q = query.trim();
  return prisma.drugCatalog.findMany({
    where: q
      ? {
          OR: [
            { code: { contains: q, mode: 'insensitive' } },
            { genericName: { contains: q, mode: 'insensitive' } },
            { brandName: { contains: q, mode: 'insensitive' } },
            { atcClass: { contains: q, mode: 'insensitive' } },
          ],
        }
      : undefined,
    orderBy: { genericName: 'asc' },
    take: Math.min(Math.max(limit, 1), 100),
  });
}

/**
 * Checks a proposed drug prescription against the patient's active allergies and
 * active medications for contraindications and drug-drug interactions.
 */
export async function checkMedicationSafety(
  patientId: string,
  drugCode: string,
): Promise<{
  drug: { code: string; genericName: string; brandName: string; atcClass: string };
  warnings: MedicationSafetyWarning[];
}> {
  const drug = await prisma.drugCatalog.findUnique({ where: { code: drugCode } });
  if (!drug) {
    throw new NotFoundError(`Drug code ${drugCode} not found in catalog`);
  }

  const warnings: MedicationSafetyWarning[] = [];

  // 1. Check active AllergyIntolerance records
  const allergyRecords = await prisma.clinicalRecord.findMany({
    where: { patientId, recordType: 'AllergyIntolerance', status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const lowerKeywords = [
    drug.genericName.toLowerCase(),
    drug.brandName.toLowerCase(),
    ...drug.contraindicatedAllergies.map((a) => a.toLowerCase()),
  ];

  for (const rec of allergyRecords) {
    try {
      const dec = await decryptRecord(rec);
      const substance =
        typeof dec.payload.substance === 'string' ? dec.payload.substance.toLowerCase() : '';
      const status =
        typeof dec.payload.clinicalStatus === 'string' ? dec.payload.clinicalStatus : 'ACTIVE';
      if (!substance || status !== 'ACTIVE') continue;

      const matched = lowerKeywords.some(
        (kw) => kw.length >= 3 && (substance.includes(kw) || kw.includes(substance)),
      );
      if (matched) {
        warnings.push({
          type: 'ALLERGY_CONFLICT',
          severity: 'CONTRAINDICATED',
          code: drug.code,
          message: `Patient has an active allergy to "${String(dec.payload.substance)}" which conflicts with ${drug.genericName} (${drug.code}).`,
        });
      }
    } catch {
      // Skip shredded/unreadable
    }
  }

  // 2. Check active MedicationRequest records against DrugInteraction table
  const medRecords = await prisma.clinicalRecord.findMany({
    where: { patientId, recordType: 'MedicationRequest', status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const activeDrugCodes = new Set<string>();
  for (const rec of medRecords) {
    try {
      const dec = await decryptRecord(rec);
      const st = typeof dec.payload.status === 'string' ? dec.payload.status : 'ACTIVE';
      if (st === 'ACTIVE' && typeof dec.payload.drugCode === 'string') {
        activeDrugCodes.add(dec.payload.drugCode);
      }
    } catch {
      // Skip shredded
    }
  }

  if (activeDrugCodes.size > 0) {
    const activeList = Array.from(activeDrugCodes);
    const interactions = await prisma.drugInteraction.findMany({
      where: {
        OR: [
          { drugACode: drug.code, drugBCode: { in: activeList } },
          { drugBCode: drug.code, drugACode: { in: activeList } },
        ],
      },
    });
    for (const inter of interactions) {
      const otherCode = inter.drugACode === drug.code ? inter.drugBCode : inter.drugACode;
      warnings.push({
        type: 'DRUG_INTERACTION',
        severity: inter.severity,
        code: otherCode,
        message: `Interaction between ${drug.code} and active medication ${otherCode} (${inter.severity}): ${inter.description}`,
      });
    }
  }

  return {
    drug: {
      code: drug.code,
      genericName: drug.genericName,
      brandName: drug.brandName,
      atcClass: drug.atcClass,
    },
    warnings,
  };
}

export async function createPrescription(params: {
  authorUserId: string;
  authorRole: Role;
  facilityId: string;
  patientId: string;
  encounterId?: string;
  drugStockId?: string;
  payload: MedicationRequestPayload;
  ip?: string | null;
  ua?: string | null;
}) {
  const validated = MedicationRequestPayloadSchema.parse(params.payload);

  const practitioner = await prisma.practitioner.findUnique({
    where: { userId: params.authorUserId },
  });
  if (!practitioner || practitioner.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active verified practitioner required to prescribe');
  }

  const safety = await checkMedicationSafety(params.patientId, validated.drugCode);
  if (safety.warnings.length > 0) {
    if (!validated.overrideReason || validated.overrideReason.trim().length < 5) {
      throw new ConflictError(
        'Medication safety warnings detected; an explicit overrideReason (min 5 chars) is required to proceed',
        'CLINICAL_SAFETY_WARNING',
        { warnings: safety.warnings },
      );
    }

    await recordAccessLog({
      actorId: params.authorUserId,
      actorIdentityId: practitioner.identityId,
      patientId: params.patientId,
      action: 'PRESCRIPTION_SAFETY_OVERRIDE',
      scope: ConsentScope.MEDICATIONS,
      outcome: 'ALLOWED',
      ip: params.ip ?? null,
      ua: params.ua ?? null,
      details: {
        drugCode: validated.drugCode,
        overrideReason: validated.overrideReason,
        warnings: safety.warnings,
      },
    });
  }

  // Anchor encrypted MedicationRequest via RecordService
  const record = await recordService.createClinicalRecord({
    authorUserId: params.authorUserId,
    authorRole: params.authorRole,
    facilityId: params.facilityId,
    patientId: params.patientId,
    encounterId: params.encounterId,
    recordType: 'MedicationRequest',
    scope: ConsentScope.MEDICATIONS,
    payload: {
      ...validated,
      warningsAcknowledged: safety.warnings.map((w) => w.message),
    },
  });

  // Resolve matching stock batch in the facility (if any exists) to create a PENDING dispense order
  let stock = params.drugStockId
    ? await prisma.drugStock.findFirst({
        where: { id: params.drugStockId, facilityId: params.facilityId },
      })
    : await prisma.drugStock.findFirst({
        where: {
          facilityId: params.facilityId,
          sku: validated.drugCode,
          expiryDate: { gt: new Date() },
        },
        orderBy: { expiryDate: 'asc' },
      });

  if (!stock) {
    // Auto-create placeholder stock entry with 0 quantity if none exists yet so dispense queue works seamlessly
    stock = await prisma.drugStock.create({
      data: {
        facilityId: params.facilityId,
        sku: safety.drug.code,
        drugName: safety.drug.brandName,
        genericName: safety.drug.genericName,
        batchNumber: `UNASSIGNED-${safety.drug.code}`,
        quantity: 0,
        unit: 'units',
        reorderLevel: 10,
        expiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      },
    });
  }

  const dispense = await prisma.dispense.create({
    data: {
      facilityId: params.facilityId,
      patientId: params.patientId,
      drugStockId: stock.id,
      prescribedById: practitioner.id,
      prescriptionRecordId: record.id,
      quantity: validated.quantity,
      status: DispenseStatus.PENDING,
      overrideReason: validated.overrideReason ?? null,
      warnings: safety.warnings as unknown as Prisma.InputJsonValue,
    },
  });

  return { record, dispense, warnings: safety.warnings };
}

export async function processDispense(params: {
  dispenseId: string;
  pharmacistUserId: string;
  facilityId: string;
  decision: 'DISPENSED' | 'PARTIAL' | 'REJECTED';
  dispensedQuantity?: number;
  drugStockId?: string;
  notes?: string;
}) {
  const pharmacist = await prisma.practitioner.findUnique({
    where: { userId: params.pharmacistUserId },
  });
  if (!pharmacist || pharmacist.verifiedStatus !== 'ACTIVE') {
    throw new ForbiddenError('Active verified pharmacist required');
  }

  const dispense = await prisma.dispense.findUnique({
    where: { id: params.dispenseId },
    include: { drugStock: true },
  });
  if (!dispense || dispense.facilityId !== params.facilityId) {
    throw new NotFoundError('Dispense order not found in this facility');
  }
  if (dispense.status !== DispenseStatus.PENDING) {
    throw new BadRequestError(`Dispense order is already in status ${dispense.status}`);
  }

  if (params.decision === 'REJECTED') {
    const rejected = await prisma.dispense.update({
      where: { id: dispense.id },
      data: {
        status: DispenseStatus.REJECTED,
        dispensedById: pharmacist.id,
        overrideReason: params.notes ?? dispense.overrideReason,
      },
    });
    return { dispense: rejected, lowStockAlertTriggered: false };
  }

  const qtyToDispense =
    params.decision === 'PARTIAL'
      ? (params.dispensedQuantity ?? Math.max(1, Math.floor(dispense.quantity / 2)))
      : dispense.quantity;

  if (qtyToDispense <= 0 || qtyToDispense > dispense.quantity) {
    throw new BadRequestError('Invalid dispense quantity');
  }

  const stock = params.drugStockId
    ? await prisma.drugStock.findFirst({
        where: { id: params.drugStockId, facilityId: params.facilityId },
      })
    : dispense.drugStock;

  if (!stock) {
    throw new NotFoundError('Drug stock batch not found');
  }
  if (stock.expiryDate <= new Date()) {
    throw new BadRequestError(`Stock batch ${stock.batchNumber} has expired and cannot be dispensed`);
  }
  if (stock.quantity < qtyToDispense) {
    throw new ConflictError(
      `Insufficient stock in batch ${stock.batchNumber}: available ${String(stock.quantity)}, requested ${String(qtyToDispense)}`,
      'INSUFFICIENT_STOCK',
    );
  }

  const [updatedStock, updatedDispense] = await prisma.$transaction([
    prisma.drugStock.update({
      where: { id: stock.id },
      data: { quantity: { decrement: qtyToDispense } },
    }),
    prisma.dispense.update({
      where: { id: dispense.id },
      data: {
        drugStockId: stock.id,
        dispensedById: pharmacist.id,
        quantity: qtyToDispense,
        status: params.decision === 'PARTIAL' ? DispenseStatus.PARTIAL : DispenseStatus.DISPENSED,
        dispensedAt: new Date(),
      },
    }),
  ]);

  let lowStockAlertTriggered = false;
  if (updatedStock.quantity <= updatedStock.reorderLevel) {
    lowStockAlertTriggered = true;
    const recipients = await prisma.user.findMany({
      where: {
        facilityId: params.facilityId,
        role: { in: [Role.PHARMACIST, Role.FACILITY_ADMIN] },
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    await Promise.all(
      recipients.map((u) =>
        dispatchNotification({
          userId: u.id,
          template: 'LOW_STOCK_ALERT',
          vars: {
            drugName: updatedStock.drugName,
            batchNumber: updatedStock.batchNumber,
            quantity: updatedStock.quantity,
          },
          channels: ['IN_APP'],
          data: { drugStockId: updatedStock.id, sku: updatedStock.sku, quantity: updatedStock.quantity },
        }),
      ),
    );
  }

  return { dispense: updatedDispense, stock: updatedStock, lowStockAlertTriggered };
}

export async function listFacilityStock(facilityId: string, lowStockOnly = false) {
  const items = await prisma.drugStock.findMany({
    where: { facilityId },
    orderBy: [{ drugName: 'asc' }, { expiryDate: 'asc' }],
  });
  if (lowStockOnly) {
    return items.filter((s) => s.quantity <= s.reorderLevel);
  }
  return items;
}

export async function upsertDrugStock(params: {
  facilityId: string;
  sku: string;
  drugName: string;
  genericName: string;
  batchNumber: string;
  quantity: number;
  unit: string;
  reorderLevel?: number;
  expiryDate: Date;
}) {
  return prisma.drugStock.upsert({
    where: {
      facilityId_sku_batchNumber: {
        facilityId: params.facilityId,
        sku: params.sku,
        batchNumber: params.batchNumber,
      },
    },
    update: {
      quantity: params.quantity,
      reorderLevel: params.reorderLevel ?? 10,
      expiryDate: params.expiryDate,
    },
    create: {
      facilityId: params.facilityId,
      sku: params.sku,
      drugName: params.drugName,
      genericName: params.genericName,
      batchNumber: params.batchNumber,
      quantity: params.quantity,
      unit: params.unit,
      reorderLevel: params.reorderLevel ?? 10,
      expiryDate: params.expiryDate,
    },
  });
}

export async function listFacilityDispenses(facilityId: string, status?: DispenseStatus) {
  return prisma.dispense.findMany({
    where: {
      facilityId,
      ...(status ? { status } : {}),
    },
    include: {
      drugStock: true,
      patient: { select: { id: true, healthId: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
}


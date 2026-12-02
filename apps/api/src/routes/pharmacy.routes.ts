import type { Request, Response } from 'express';
import { z } from 'zod';
import { DispenseStatus } from '@prisma/client';
import { ConsentScope, MedicationRequestPayloadSchema, Role } from '@vitaledger/shared';
import { BadRequestError } from '../errors/AppError.js';
import { auditMiddleware } from '../middleware/audit.js';
import { requireAuth } from '../middleware/auth.js';
import {
  blockNonClinicalAdminRoles,
  requireConsent,
  requirePermission,
  requireRole,
} from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import * as pharmacyService from '../services/pharmacy.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const pharmacyRouter = createAsyncRouter();

pharmacyRouter.get('/drugs', requireAuth, async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const limit = req.query.limit ? Number(req.query.limit) : 30;
  const items = await pharmacyService.searchDrugs(q, limit);
  res.status(200).json({ items });
});

const safetyCheckSchema = z.object({
  patientId: z.string().uuid(),
  drugCode: z.string().min(2).max(40),
});

pharmacyRouter.post(
  '/safety-check',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('clinical:read'),
  validateBody(safetyCheckSchema),
  requireConsent(ConsentScope.MEDICATIONS, (req) =>
    Promise.resolve((req.body as { patientId: string }).patientId),
  ),
  async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof safetyCheckSchema>;
    const result = await pharmacyService.checkMedicationSafety(body.patientId, body.drugCode);
    res.status(200).json(result);
  },
);

const createPrescriptionSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid().optional(),
  drugStockId: z.string().uuid().optional(),
  prescription: MedicationRequestPayloadSchema,
});

pharmacyRouter.post(
  '/prescriptions',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireRole(Role.DOCTOR),
  requirePermission('clinical:write'),
  auditMiddleware('PRESCRIPTION_CREATE', {
    scope: ConsentScope.MEDICATIONS,
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  validateBody(createPrescriptionSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Practitioner must belong to a facility');
    const body = req.body as z.infer<typeof createPrescriptionSchema>;
    const result = await pharmacyService.createPrescription({
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      patientId: body.patientId,
      encounterId: body.encounterId,
      drugStockId: body.drugStockId,
      payload: body.prescription,
      ip: req.ip ?? null,
      ua: req.header('user-agent') ?? null,
    });
    res.status(201).json(result);
  },
);

pharmacyRouter.get(
  '/dispenses',
  requireAuth,
  blockNonClinicalAdminRoles,
  requirePermission('pharmacy:dispense'),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status =
      statusParam && statusParam in DispenseStatus ? (statusParam as DispenseStatus) : undefined;
    const items = await pharmacyService.listFacilityDispenses(auth.facilityId, status);
    res.status(200).json({ items });
  },
);

const processDispenseSchema = z.object({
  decision: z.enum(['DISPENSED', 'PARTIAL', 'REJECTED']),
  dispensedQuantity: z.number().int().positive().optional(),
  drugStockId: z.string().uuid().optional(),
  notes: z.string().max(400).optional(),
});

pharmacyRouter.post(
  '/dispenses/:dispenseId/process',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireRole(Role.PHARMACIST),
  requirePermission('pharmacy:dispense'),
  auditMiddleware('PHARMACY_DISPENSE', { scope: ConsentScope.MEDICATIONS }),
  validateBody(processDispenseSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as z.infer<typeof processDispenseSchema>;
    const result = await pharmacyService.processDispense({
      dispenseId: getParam(req, 'dispenseId'),
      pharmacistUserId: auth.userId,
      facilityId: auth.facilityId,
      decision: body.decision,
      dispensedQuantity: body.dispensedQuantity,
      drugStockId: body.drugStockId,
      notes: body.notes,
    });
    res.status(200).json(result);
  },
);

pharmacyRouter.get(
  '/stock',
  requireAuth,
  requireRole(Role.PHARMACIST, Role.FACILITY_ADMIN, Role.DOCTOR),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const lowStockOnly = req.query.lowStockOnly === 'true';
    const items = await pharmacyService.listFacilityStock(auth.facilityId, lowStockOnly);
    res.status(200).json({ items });
  },
);

const upsertStockSchema = z.object({
  sku: z.string().min(2).max(40),
  drugName: z.string().min(2).max(160),
  genericName: z.string().min(2).max(160),
  batchNumber: z.string().min(2).max(60),
  quantity: z.number().int().min(0),
  unit: z.string().min(1).max(40),
  reorderLevel: z.number().int().min(0).optional(),
  expiryDate: z.string().datetime(),
});

pharmacyRouter.post(
  '/stock',
  requireAuth,
  requirePermission('pharmacy:stock'),
  auditMiddleware('PHARMACY_STOCK_UPSERT'),
  validateBody(upsertStockSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as z.infer<typeof upsertStockSchema>;
    const stock = await pharmacyService.upsertDrugStock({
      facilityId: auth.facilityId,
      sku: body.sku,
      drugName: body.drugName,
      genericName: body.genericName,
      batchNumber: body.batchNumber,
      quantity: body.quantity,
      unit: body.unit,
      reorderLevel: body.reorderLevel,
      expiryDate: new Date(body.expiryDate),
    });
    res.status(201).json({ stock });
  },
);


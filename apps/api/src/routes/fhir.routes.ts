import type { Request, Response } from 'express';
import { z } from 'zod';
import { ConsentScope, Role } from '@vitaledger/shared';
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
import * as interopService from '../services/interop.service.js';
import { createAsyncRouter } from '../utils/asyncRouter.js';
import { getAuth, getParam } from '../utils/http.js';

export const fhirRouter = createAsyncRouter();
export const interopRouter = createAsyncRouter();

function resolveQueryPatientId(req: Request): Promise<string> {
  const pid = typeof req.query.patient === 'string' ? req.query.patient.trim() : '';
  if (!pid) {
    return Promise.reject(new BadRequestError('Query parameter "patient" (UUID) is required'));
  }
  return Promise.resolve(pid);
}

// ============================================================================
// Consent-Gated FHIR R4 Read Endpoints (/fhir/*)
// ============================================================================

fhirRouter.get(
  '/Patient/:patientId',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireConsent(ConsentScope.DEMOGRAPHICS, (req) => Promise.resolve(getParam(req, 'patientId'))),
  auditMiddleware('FHIR_READ_PATIENT', { scope: ConsentScope.DEMOGRAPHICS }),
  async (req: Request, res: Response) => {
    const resource = await interopService.toFhirPatient(getParam(req, 'patientId'));
    res.setHeader('Content-Type', 'application/fhir+json');
    res.status(200).json(resource);
  },
);

const FHIR_RESOURCE_SCOPES: Array<{
  path: string;
  fhirType:
    | 'Observation'
    | 'Condition'
    | 'AllergyIntolerance'
    | 'MedicationRequest'
    | 'Encounter'
    | 'Immunization'
    | 'DiagnosticReport';
  scope: number;
}> = [
  { path: '/Observation', fhirType: 'Observation', scope: ConsentScope.LAB },
  { path: '/Condition', fhirType: 'Condition', scope: ConsentScope.DIAGNOSES },
  { path: '/AllergyIntolerance', fhirType: 'AllergyIntolerance', scope: ConsentScope.ALLERGIES },
  { path: '/MedicationRequest', fhirType: 'MedicationRequest', scope: ConsentScope.MEDICATIONS },
  { path: '/Encounter', fhirType: 'Encounter', scope: ConsentScope.NOTES },
  { path: '/Immunization', fhirType: 'Immunization', scope: ConsentScope.IMMUNIZATIONS },
  { path: '/DiagnosticReport', fhirType: 'DiagnosticReport', scope: ConsentScope.LAB },
];

for (const cfg of FHIR_RESOURCE_SCOPES) {
  fhirRouter.get(
    cfg.path,
    requireAuth,
    blockNonClinicalAdminRoles,
    requireConsent(cfg.scope, resolveQueryPatientId),
    auditMiddleware(`FHIR_READ_${cfg.fhirType.toUpperCase()}`, { scope: cfg.scope }),
    async (req: Request, res: Response) => {
      const patientId = await resolveQueryPatientId(req);
      const bundle = await interopService.searchFhirResourcesForPatient({
        patientId,
        fhirType: cfg.fhirType,
      });
      res.setHeader('Content-Type', 'application/fhir+json');
      res.status(200).json(bundle);
    },
  );
}

// ============================================================================
// Patient Export (FHIR Bundle & PDF) + Facility Onboarding FHIR Import (/api/v1/interop)
// ============================================================================

interopRouter.get(
  '/export/fhir/:patientId',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireConsent(ConsentScope.DEMOGRAPHICS, (req) => Promise.resolve(getParam(req, 'patientId'))),
  auditMiddleware('INTEROP_EXPORT_FHIR', { scope: ConsentScope.DEMOGRAPHICS }),
  async (req: Request, res: Response) => {
    const bundle = await interopService.exportPatientFhirBundle(getParam(req, 'patientId'));
    res.setHeader('Content-Type', 'application/fhir+json');
    res.status(200).json(bundle);
  },
);

interopRouter.get(
  '/export/pdf/:patientId',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireConsent(ConsentScope.DEMOGRAPHICS, (req) => Promise.resolve(getParam(req, 'patientId'))),
  auditMiddleware('INTEROP_EXPORT_PDF', { scope: ConsentScope.DEMOGRAPHICS }),
  async (req: Request, res: Response) => {
    const patientId = getParam(req, 'patientId');
    const pdfBuffer = await interopService.exportPatientPdfBuffer(patientId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="vitaledger-${patientId}.pdf"`);
    res.status(200).send(pdfBuffer);
  },
);

const importBundleSchema = z.object({
  patientId: z.string().uuid(),
  bundle: z.object({
    resourceType: z.literal('Bundle'),
    entry: z.array(z.object({ resource: z.record(z.unknown()).optional() })),
  }),
});

interopRouter.post(
  '/import/fhir',
  requireAuth,
  blockNonClinicalAdminRoles,
  requireRole(Role.DOCTOR, Role.NURSE),
  requirePermission('clinical:write'),
  auditMiddleware('INTEROP_IMPORT_FHIR', {
    resolvePatientId: (req) => (req.body as { patientId?: string } | undefined)?.patientId,
  }),
  validateBody(importBundleSchema),
  async (req: Request, res: Response) => {
    const auth = getAuth(req);
    if (!auth.facilityId) throw new BadRequestError('Facility context required');
    const body = req.body as z.infer<typeof importBundleSchema>;
    const result = await interopService.importFhirBundle({
      patientId: body.patientId,
      authorUserId: auth.userId,
      authorRole: auth.role,
      facilityId: auth.facilityId,
      bundle: body.bundle,
    });
    res.status(201).json(result);
  },
);


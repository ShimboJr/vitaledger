import { z } from 'zod';
import { ConsentScope } from '../constants/scopes.js';

export const CLINICAL_RECORD_TYPES = [
  'Encounter',
  'VitalSigns',
  'AllergyIntolerance',
  'Condition',
  'MedicationRequest',
  'Observation',
  'DiagnosticReport',
  'ImagingReport',
  'Immunization',
  'Referral',
  'DischargeSummary',
  'MedicalCertificate',
] as const;

export type ClinicalRecordType = (typeof CLINICAL_RECORD_TYPES)[number];

export const CLINICAL_RECORD_TYPE_TO_SCOPE: Record<ClinicalRecordType, number> = {
  Encounter: ConsentScope.NOTES,
  VitalSigns: ConsentScope.VITALS,
  AllergyIntolerance: ConsentScope.ALLERGIES,
  Condition: ConsentScope.DIAGNOSES,
  MedicationRequest: ConsentScope.MEDICATIONS,
  Observation: ConsentScope.LAB,
  DiagnosticReport: ConsentScope.LAB,
  ImagingReport: ConsentScope.IMAGING,
  Immunization: ConsentScope.IMMUNIZATIONS,
  Referral: ConsentScope.NOTES,
  DischargeSummary: ConsentScope.NOTES,
  MedicalCertificate: ConsentScope.NOTES,
};

/** Computes BMI rounded to 1 decimal place from weight (kg) and height (cm). */
export function computeBmi(weightKg: number, heightCm: number): number {
  const heightM = heightCm / 100;
  if (heightM <= 0) return 0;
  return Math.round((weightKg / (heightM * heightM)) * 10) / 10;
}

// 1. Encounter (SOAP)
export const EncounterPayloadSchema = z.object({
  resourceType: z.literal('Encounter').default('Encounter'),
  encounterClass: z.enum(['OUTPATIENT', 'INPATIENT', 'EMERGENCY', 'TELEHEALTH']).default('OUTPATIENT'),
  chiefComplaint: z.string().min(2).max(500),
  subjective: z.string().min(2).max(5000),
  objective: z.string().min(1).max(5000).optional(),
  assessment: z.string().min(1).max(5000).optional(),
  plan: z.string().min(1).max(5000).optional(),
  diagnosisCodes: z.array(z.string().min(2).max(16)).max(20).optional(),
  attachedVitalsIds: z.array(z.string().uuid()).optional(),
  attachedConditionIds: z.array(z.string().uuid()).optional(),
  attachedPrescriptionIds: z.array(z.string().uuid()).optional(),
  attachedLabOrderIds: z.array(z.string().uuid()).optional(),
  followUpDate: z.string().datetime().optional(),
});
export type EncounterPayload = z.infer<typeof EncounterPayloadSchema>;

// 2. VitalSigns (auto-BMI + physiological bounds)
export const VitalSignsPayloadSchema = z
  .object({
    resourceType: z.literal('VitalSigns').default('VitalSigns'),
    temperatureC: z.number().min(30).max(45).optional(),
    systolicBpMmHg: z.number().int().min(40).max(300).optional(),
    diastolicBpMmHg: z.number().int().min(20).max(200).optional(),
    heartRateBpm: z.number().int().min(20).max(260).optional(),
    respiratoryRateRpm: z.number().int().min(4).max(80).optional(),
    spo2Percent: z.number().min(40).max(100).optional(),
    weightKg: z.number().min(0.3).max(400).optional(),
    heightCm: z.number().min(20).max(270).optional(),
    bmi: z.number().min(5).max(120).optional(),
    bloodGlucoseMgDl: z.number().min(15).max(1200).optional(),
    painScore: z.number().int().min(0).max(10).optional(),
    notes: z.string().max(1000).optional(),
    recordedAt: z.string().datetime().optional(),
  })
  .refine(
    (v) =>
      v.systolicBpMmHg === undefined ||
      v.diastolicBpMmHg === undefined ||
      v.systolicBpMmHg > v.diastolicBpMmHg,
    { message: 'Systolic BP must be greater than diastolic BP', path: ['systolicBpMmHg'] },
  )
  .transform((v) => ({
    ...v,
    bmi:
      v.weightKg !== undefined && v.heightCm !== undefined
        ? computeBmi(v.weightKg, v.heightCm)
        : v.bmi,
  }));
export type VitalSignsPayload = z.infer<typeof VitalSignsPayloadSchema>;

// 3. AllergyIntolerance
export const AllergyIntolerancePayloadSchema = z.object({
  resourceType: z.literal('AllergyIntolerance').default('AllergyIntolerance'),
  substance: z.string().min(2).max(160),
  category: z.enum(['MEDICATION', 'FOOD', 'ENVIRONMENT', 'BIOLOGIC']).default('MEDICATION'),
  criticality: z.enum(['LOW', 'HIGH', 'UNABLE_TO_ASSESS']).default('HIGH'),
  clinicalStatus: z.enum(['ACTIVE', 'INACTIVE', 'RESOLVED']).default('ACTIVE'),
  reaction: z.string().min(2).max(300),
  severity: z.enum(['MILD', 'MODERATE', 'SEVERE']).default('MODERATE'),
  onsetDate: z.string().datetime().optional(),
  notes: z.string().max(1000).optional(),
});
export type AllergyIntolerancePayload = z.infer<typeof AllergyIntolerancePayloadSchema>;

// 4. Condition (ICD-10)
export const ConditionPayloadSchema = z.object({
  resourceType: z.literal('Condition').default('Condition'),
  icd10Code: z.string().min(2).max(16),
  diagnosisCode: z.string().min(2).max(16).optional(),
  display: z.string().min(2).max(240),
  clinicalStatus: z.enum(['ACTIVE', 'RECURRENCE', 'REMISSION', 'RESOLVED']).default('ACTIVE'),
  verificationStatus: z.enum(['PROVISIONAL', 'DIFFERENTIAL', 'CONFIRMED', 'REFUTED']).default('CONFIRMED'),
  severity: z.enum(['MILD', 'MODERATE', 'SEVERE']).optional(),
  onsetDate: z.string().datetime().optional(),
  isSensitive: z.boolean().default(false),
  notes: z.string().max(2000).optional(),
});
export type ConditionPayload = z.infer<typeof ConditionPayloadSchema>;

// 5. MedicationRequest
export const MedicationRequestPayloadSchema = z.object({
  resourceType: z.literal('MedicationRequest').default('MedicationRequest'),
  drugCode: z.string().min(2).max(40),
  drugName: z.string().min(2).max(180),
  dose: z.string().min(1).max(80),
  frequency: z.string().min(1).max(80),
  route: z.enum(['ORAL', 'IV', 'IM', 'SC', 'TOPICAL', 'INHALED', 'SUBLINGUAL', 'RECTAL', 'OTHER']).default('ORAL'),
  durationDays: z.number().int().min(1).max(365),
  quantity: z.number().int().min(1).max(1000),
  instructions: z.string().max(500).optional(),
  status: z.enum(['ACTIVE', 'COMPLETED', 'STOPPED', 'CANCELLED']).default('ACTIVE'),
  overrideReason: z.string().min(5).max(500).optional(),
  warningsAcknowledged: z.array(z.string()).optional(),
});
export type MedicationRequestPayload = z.infer<typeof MedicationRequestPayloadSchema>;

// 6. Observation / DiagnosticReport (LOINC)
export const ObservationPayloadSchema = z.object({
  resourceType: z.literal('Observation').default('Observation'),
  loincCode: z.string().min(2).max(20),
  testName: z.string().min(2).max(200),
  valueQuantity: z.number().optional(),
  valueString: z.string().max(500).optional(),
  unit: z.string().max(40).optional(),
  referenceRange: z.string().max(120).optional(),
  interpretation: z.enum(['NORMAL', 'LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH', 'ABNORMAL']).default('NORMAL'),
  status: z.enum(['PRELIMINARY', 'FINAL', 'AMENDED']).default('FINAL'),
  effectiveDateTime: z.string().datetime().optional(),
  notes: z.string().max(1000).optional(),
});
export type ObservationPayload = z.infer<typeof ObservationPayloadSchema>;

export const DiagnosticReportPayloadSchema = z.object({
  resourceType: z.literal('DiagnosticReport').default('DiagnosticReport'),
  labOrderId: z.string().uuid().optional(),
  loincCode: z.string().min(2).max(20),
  testName: z.string().min(2).max(200),
  specimenType: z.string().min(2).max(100),
  specimenId: z.string().max(80).optional(),
  valueQuantity: z.number().optional(),
  valueString: z.string().max(1000).optional(),
  unit: z.string().max(40).optional(),
  referenceRange: z.string().max(120).optional(),
  abnormalFlag: z.boolean().default(false),
  criticalFlag: z.boolean().default(false),
  conclusion: z.string().max(2000).optional(),
  performedById: z.string().uuid().optional(),
  verifiedById: z.string().uuid().optional(),
  status: z.enum(['PRELIMINARY', 'VERIFIED', 'FINAL', 'AMENDED']).default('PRELIMINARY'),
});
export type DiagnosticReportPayload = z.infer<typeof DiagnosticReportPayloadSchema>;

// 7. ImagingReport
export const ImagingReportPayloadSchema = z.object({
  resourceType: z.literal('ImagingReport').default('ImagingReport'),
  modality: z.enum(['XRAY', 'CT', 'MRI', 'ULTRASOUND', 'ECG', 'ECHO', 'MAMMOGRAPHY', 'OTHER']),
  bodySite: z.string().min(2).max(160),
  findings: z.string().min(2).max(5000),
  impression: z.string().min(2).max(2000),
  documentId: z.string().uuid().optional(),
  documentContentHash: z.string().max(80).optional(),
  performedAt: z.string().datetime().optional(),
});
export type ImagingReportPayload = z.infer<typeof ImagingReportPayloadSchema>;

// 8. Immunization
export const ImmunizationPayloadSchema = z.object({
  resourceType: z.literal('Immunization').default('Immunization'),
  vaccineCode: z.string().min(2).max(40),
  vaccineName: z.string().min(2).max(180),
  doseNumber: z.number().int().min(0).max(10),
  lotNumber: z.string().min(2).max(60),
  manufacturer: z.string().max(120).optional(),
  site: z.string().max(80).optional(),
  route: z.string().max(60).optional(),
  administeredAt: z.string().datetime(),
  nextDueDate: z.string().datetime().optional(),
  notes: z.string().max(1000).optional(),
});
export type ImmunizationPayload = z.infer<typeof ImmunizationPayloadSchema>;

// 9. Referral
export const ReferralPayloadSchema = z.object({
  resourceType: z.literal('Referral').default('Referral'),
  referredToFacility: z.string().min(2).max(200),
  referredToSpecialty: z.string().min(2).max(120),
  urgency: z.enum(['ROUTINE', 'URGENT', 'EMERGENCY']).default('ROUTINE'),
  reason: z.string().min(5).max(2000),
  clinicalSummary: z.string().min(5).max(5000),
  diagnosisCodes: z.array(z.string().min(2).max(16)).optional(),
});
export type ReferralPayload = z.infer<typeof ReferralPayloadSchema>;

// 10. DischargeSummary
export const DischargeSummaryPayloadSchema = z.object({
  resourceType: z.literal('DischargeSummary').default('DischargeSummary'),
  admissionDate: z.string().datetime(),
  dischargeDate: z.string().datetime(),
  admissionDiagnosis: z.string().min(2).max(500),
  dischargeDiagnosis: z.string().min(2).max(500),
  diagnosisCodes: z.array(z.string().min(2).max(16)).optional(),
  hospitalCourse: z.string().min(5).max(8000),
  dischargeCondition: z.enum(['IMPROVED', 'STABLE', 'RECOVERED', 'TRANSFERRED', 'AMA', 'DECEASED']),
  dischargeMedications: z.array(z.string()).default([]),
  followUpInstructions: z.string().min(2).max(3000),
});
export type DischargeSummaryPayload = z.infer<typeof DischargeSummaryPayloadSchema>;

// 11. MedicalCertificate
export const MedicalCertificatePayloadSchema = z.object({
  resourceType: z.literal('MedicalCertificate').default('MedicalCertificate'),
  certificateType: z.enum(['SICK_LEAVE', 'FITNESS', 'MEDICAL_EXCUSE', 'IMMUNIZATION_PROOF']),
  validFrom: z.string().datetime(),
  validUntil: z.string().datetime(),
  daysOff: z.number().int().min(0).max(365).optional(),
  recommendation: z.string().min(5).max(2000),
  fitForDuty: z.boolean().optional(),
  verificationCode: z.string().min(6).max(64).optional(),
});
export type MedicalCertificatePayload = z.infer<typeof MedicalCertificatePayloadSchema>;

export const CLINICAL_PAYLOAD_SCHEMAS: Record<ClinicalRecordType, z.ZodTypeAny> = {
  Encounter: EncounterPayloadSchema,
  VitalSigns: VitalSignsPayloadSchema,
  AllergyIntolerance: AllergyIntolerancePayloadSchema,
  Condition: ConditionPayloadSchema,
  MedicationRequest: MedicationRequestPayloadSchema,
  Observation: ObservationPayloadSchema,
  DiagnosticReport: DiagnosticReportPayloadSchema,
  ImagingReport: ImagingReportPayloadSchema,
  Immunization: ImmunizationPayloadSchema,
  Referral: ReferralPayloadSchema,
  DischargeSummary: DischargeSummaryPayloadSchema,
  MedicalCertificate: MedicalCertificatePayloadSchema,
};

export function validateClinicalPayload(
  recordType: string,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const schema = (CLINICAL_PAYLOAD_SCHEMAS as Record<string, z.ZodTypeAny | undefined>)[recordType];
  if (!schema) {
    return payload;
  }
  return schema.parse(payload) as Record<string, unknown>;
}

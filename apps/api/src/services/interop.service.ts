import PDFDocument from 'pdfkit';
import { ConsentScope, type Role } from '@vitaledger/shared';
import { prisma } from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../errors/AppError.js';
import { decryptPiiBundle, decryptRecord } from './crypto.service.js';
import * as recordService from './record.service.js';

export interface FhirResource {
  resourceType: string;
  id: string;
  meta?: {
    versionId?: string;
    lastUpdated?: string;
    profile?: string[];
  };
  [key: string]: unknown;
}

export async function toFhirPatient(patientId: string): Promise<FhirResource> {
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) throw new NotFoundError('Patient not found');
  const pii = await decryptPiiBundle(patient);

  return {
    resourceType: 'Patient',
    id: patient.id,
    meta: {
      versionId: String(patient.demographicsVersion),
      lastUpdated: patient.updatedAt.toISOString(),
    },
    identifier: [
      { system: 'urn:vitaledger:health-id', value: patient.healthId },
      { system: 'urn:vitaledger:identity-id', value: patient.identityId },
    ],
    active: patient.status === 'ACTIVE',
    name: pii
      ? [{ use: 'official', family: pii.lastName, given: [pii.firstName] }]
      : [],
    telecom: pii
      ? [
          ...(pii.phone ? [{ system: 'phone', value: pii.phone }] : []),
          ...(pii.email ? [{ system: 'email', value: pii.email }] : []),
        ]
      : [],
    gender: patient.sex.toLowerCase(),
    birthDate: patient.dob.toISOString().slice(0, 10),
    extension: [
      ...(patient.bloodGroup
        ? [{ url: 'urn:vitaledger:blood-group', valueString: patient.bloodGroup }]
        : []),
      ...(patient.genotype
        ? [{ url: 'urn:vitaledger:genotype', valueString: patient.genotype }]
        : []),
    ],
  };
}

function mapRecordToFhirResource(
  record: {
    id: string;
    patientId: string;
    recordType: string;
    version: number;
    contentHash: string;
    createdAt: Date;
    encounterStatus: string | null;
  },
  payload: Record<string, unknown>,
): FhirResource {
  const subject = { reference: `Patient/${record.patientId}` };
  const meta = {
    versionId: String(record.version),
    lastUpdated: record.createdAt.toISOString(),
    tag: [{ system: 'urn:vitaledger:content-hash', code: record.contentHash }],
  };

  switch (record.recordType) {
    case 'VitalSigns':
    case 'Observation':
      return {
        resourceType: 'Observation',
        id: record.id,
        meta,
        status: 'final',
        category: [
          {
            coding: [
              {
                system: 'http://terminology.hl7.org/CodeSystem/observation-category',
                code: record.recordType === 'VitalSigns' ? 'vital-signs' : 'laboratory',
              },
            ],
          },
        ],
        code: {
          coding: [
            {
              system: 'http://loinc.org',
              code: typeof payload.loincCode === 'string' ? payload.loincCode : '85353-1',
              display:
                typeof payload.testName === 'string' ? payload.testName : 'Vital signs panel',
            },
          ],
        },
        subject,
        effectiveDateTime:
          typeof payload.effectiveDateTime === 'string'
            ? payload.effectiveDateTime
            : record.createdAt.toISOString(),
        valueQuantity:
          typeof payload.valueQuantity === 'number'
            ? {
                value: payload.valueQuantity,
                unit: typeof payload.unit === 'string' ? payload.unit : undefined,
              }
            : undefined,
        valueString: typeof payload.valueString === 'string' ? payload.valueString : undefined,
        component:
          record.recordType === 'VitalSigns'
            ? Object.entries(payload)
                .filter(([k, v]) => typeof v === 'number' && k !== 'resourceType')
                .map(([k, v]) => ({ code: { text: k }, valueQuantity: { value: v } }))
            : undefined,
      };

    case 'Condition':
      return {
        resourceType: 'Condition',
        id: record.id,
        meta,
        clinicalStatus: {
          coding: [
            {
              code:
                typeof payload.clinicalStatus === 'string'
                  ? payload.clinicalStatus.toLowerCase()
                  : 'active',
            },
          ],
        },
        verificationStatus: {
          coding: [
            {
              code:
                typeof payload.verificationStatus === 'string'
                  ? payload.verificationStatus.toLowerCase()
                  : 'confirmed',
            },
          ],
        },
        code: {
          coding: [
            {
              system: 'http://hl7.org/fhir/sid/icd-10',
              code:
                typeof payload.icd10Code === 'string'
                  ? payload.icd10Code
                  : typeof payload.diagnosisCode === 'string'
                    ? payload.diagnosisCode
                    : 'R69',
              display: typeof payload.display === 'string' ? payload.display : 'Condition',
            },
          ],
        },
        subject,
        recordedDate: record.createdAt.toISOString(),
      };

    case 'AllergyIntolerance':
      return {
        resourceType: 'AllergyIntolerance',
        id: record.id,
        meta,
        clinicalStatus: {
          coding: [
            {
              code:
                typeof payload.clinicalStatus === 'string'
                  ? payload.clinicalStatus.toLowerCase()
                  : 'active',
            },
          ],
        },
        criticality:
          typeof payload.criticality === 'string' ? payload.criticality.toLowerCase() : 'high',
        code: { text: typeof payload.substance === 'string' ? payload.substance : 'Unknown' },
        patient: subject,
        reaction: [
          {
            manifestation: [
              { text: typeof payload.reaction === 'string' ? payload.reaction : 'Reaction' },
            ],
            severity:
              typeof payload.severity === 'string' ? payload.severity.toLowerCase() : 'moderate',
          },
        ],
      };

    case 'MedicationRequest':
      return {
        resourceType: 'MedicationRequest',
        id: record.id,
        meta,
        status: typeof payload.status === 'string' ? payload.status.toLowerCase() : 'active',
        intent: 'order',
        medicationCodeableConcept: {
          coding: [
            {
              system: 'urn:vitaledger:drug-catalog',
              code: typeof payload.drugCode === 'string' ? payload.drugCode : 'UNKNOWN',
              display: typeof payload.drugName === 'string' ? payload.drugName : 'Medication',
            },
          ],
        },
        subject,
        authoredOn: record.createdAt.toISOString(),
        dosageInstruction: [
          {
            text: `${typeof payload.dose === 'string' ? payload.dose : ''} ${typeof payload.frequency === 'string' ? payload.frequency : ''} (${typeof payload.route === 'string' ? payload.route : 'ORAL'}) for ${typeof payload.durationDays === 'number' ? String(payload.durationDays) : ''} days`.trim(),
          },
        ],
      };

    case 'Encounter':
      return {
        resourceType: 'Encounter',
        id: record.id,
        meta,
        status: record.encounterStatus === 'SIGNED' ? 'finished' : 'in-progress',
        class: {
          code: typeof payload.encounterClass === 'string' ? payload.encounterClass : 'OUTPATIENT',
        },
        subject,
        reasonCode: [
          { text: typeof payload.chiefComplaint === 'string' ? payload.chiefComplaint : 'Visit' },
        ],
        period: { start: record.createdAt.toISOString() },
        note: [
          ...(typeof payload.subjective === 'string' ? [{ text: `S: ${payload.subjective}` }] : []),
          ...(typeof payload.objective === 'string' ? [{ text: `O: ${payload.objective}` }] : []),
          ...(typeof payload.assessment === 'string' ? [{ text: `A: ${payload.assessment}` }] : []),
          ...(typeof payload.plan === 'string' ? [{ text: `P: ${payload.plan}` }] : []),
        ],
      };

    case 'Immunization':
      return {
        resourceType: 'Immunization',
        id: record.id,
        meta,
        status: 'completed',
        vaccineCode: {
          coding: [
            {
              system: 'urn:vitaledger:ng-npi',
              code: typeof payload.vaccineCode === 'string' ? payload.vaccineCode : 'VAX',
              display: typeof payload.vaccineName === 'string' ? payload.vaccineName : 'Vaccine',
            },
          ],
        },
        patient: subject,
        occurrenceDateTime:
          typeof payload.administeredAt === 'string'
            ? payload.administeredAt
            : record.createdAt.toISOString(),
        lotNumber: typeof payload.lotNumber === 'string' ? payload.lotNumber : undefined,
      };

    case 'DiagnosticReport':
    default:
      return {
        resourceType: 'DiagnosticReport',
        id: record.id,
        meta,
        status: typeof payload.status === 'string' ? payload.status.toLowerCase() : 'final',
        code: {
          coding: [
            {
              system: 'http://loinc.org',
              code: typeof payload.loincCode === 'string' ? payload.loincCode : '11502-2',
              display: typeof payload.testName === 'string' ? payload.testName : record.recordType,
            },
          ],
        },
        subject,
        issued: record.createdAt.toISOString(),
        conclusion:
          typeof payload.conclusion === 'string'
            ? payload.conclusion
            : typeof payload.valueString === 'string'
              ? payload.valueString
              : undefined,
      };
  }
}

export async function searchFhirResourcesForPatient(params: {
  patientId: string;
  fhirType:
    | 'Observation'
    | 'Condition'
    | 'AllergyIntolerance'
    | 'MedicationRequest'
    | 'Encounter'
    | 'Immunization'
    | 'DiagnosticReport';
}) {
  const recordTypes =
    params.fhirType === 'Observation' ? ['Observation', 'VitalSigns'] : [params.fhirType];

  const rows = await prisma.clinicalRecord.findMany({
    where: {
      patientId: params.patientId,
      recordType: { in: recordTypes },
      status: 'ACTIVE',
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  const entries = await Promise.all(
    rows.map(async (r) => {
      const dec = await decryptRecord(r);
      return {
        fullUrl: `urn:uuid:${r.id}`,
        resource: mapRecordToFhirResource(r, dec.payload),
      };
    }),
  );

  return {
    resourceType: 'Bundle',
    type: 'searchset',
    total: entries.length,
    timestamp: new Date().toISOString(),
    entry: entries,
  };
}

/** Exports the entire patient record set as a valid FHIR R4 Collection Bundle. */
export async function exportPatientFhirBundle(patientId: string) {
  const fhirPatient = await toFhirPatient(patientId);
  const rows = await prisma.clinicalRecord.findMany({
    where: { patientId, status: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
    take: 500,
  });

  const recordEntries = await Promise.all(
    rows.map(async (r) => {
      const dec = await decryptRecord(r);
      return {
        fullUrl: `urn:uuid:${r.id}`,
        resource: mapRecordToFhirResource(r, dec.payload),
      };
    }),
  );

  return {
    resourceType: 'Bundle',
    type: 'collection',
    timestamp: new Date().toISOString(),
    total: recordEntries.length + 1,
    entry: [{ fullUrl: `urn:uuid:${patientId}`, resource: fhirPatient }, ...recordEntries],
  };
}

/** Exports a human-readable PDF health summary for the patient using pdfkit. */
export async function exportPatientPdfBuffer(patientId: string): Promise<Buffer> {
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) throw new NotFoundError('Patient not found');
  const pii = await decryptPiiBundle(patient);
  const rows = await prisma.clinicalRecord.findMany({
    where: { patientId, status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  const decodedRows = await Promise.all(
    rows.map(async (r) => {
      const dec = await decryptRecord(r);
      return { record: r, payload: dec.payload };
    }),
  );

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);

    doc.fontSize(20).text('VitaLedger Patient Health Summary', { align: 'left' });
    doc.moveDown(0.5);
    doc.fontSize(10).text(`Generated: ${new Date().toISOString()}`);
    doc.text(`Health ID: ${patient.healthId}`);
    if (pii) {
      doc.text(`Patient Name: ${pii.firstName} ${pii.lastName}`);
      if (pii.phone) doc.text(`Phone: ${pii.phone}`);
    }
    doc.text(
      `DOB: ${patient.dob.toISOString().slice(0, 10)} | Sex: ${patient.sex} | Blood Group: ${patient.bloodGroup ?? 'N/A'} | Genotype: ${patient.genotype ?? 'N/A'}`,
    );
    doc.moveDown();

    doc.fontSize(14).text(`Clinical Records (${String(decodedRows.length)})`);
    doc.moveDown(0.5);

    for (const item of decodedRows) {
      doc
        .fontSize(11)
        .text(
          `${item.record.recordType} (v${String(item.record.version)}) — ${item.record.createdAt.toISOString().slice(0, 10)} [${item.record.anchorStatus}]`,
        );
      doc.fontSize(9).text(`Hash: ${item.record.contentHash}`);
      doc.fontSize(9).text(JSON.stringify(item.payload).slice(0, 400));
      doc.moveDown(0.5);
    }

    doc.end();
  });
}

/**
 * Facility onboarding FHIR R4 Bundle import: parses each supported FHIR resource and writes it
 * through RecordService (encrypt, hash, anchor).
 */
export async function importFhirBundle(params: {
  patientId: string;
  authorUserId: string;
  authorRole: Role;
  facilityId: string;
  bundle: {
    resourceType: string;
    entry?: Array<{ resource?: Record<string, unknown> }>;
  };
}) {
  if (params.bundle.resourceType !== 'Bundle' || !Array.isArray(params.bundle.entry)) {
    throw new BadRequestError('Valid FHIR R4 Bundle with entry array is required');
  }

  const imported: Array<{ resourceType: string; recordId: string; contentHash: string }> = [];
  const skipped: Array<{ resourceType: string; reason: string }> = [];

  for (const item of params.bundle.entry) {
    const res = item.resource;
    if (!res || typeof res.resourceType !== 'string') continue;

    try {
      if (res.resourceType === 'Condition') {
        const coding = (
          res.code as { coding?: Array<{ code?: string; display?: string }> } | undefined
        )?.coding?.[0];
        const rec = await recordService.createClinicalRecord({
          authorUserId: params.authorUserId,
          authorRole: params.authorRole,
          facilityId: params.facilityId,
          patientId: params.patientId,
          recordType: 'Condition',
          scope: ConsentScope.DIAGNOSES,
          payload: {
            resourceType: 'Condition',
            icd10Code: coding?.code ?? 'R69',
            display: coding?.display ?? 'Imported condition',
            clinicalStatus: 'ACTIVE',
            verificationStatus: 'CONFIRMED',
            isSensitive: false,
          },
        });
        imported.push({ resourceType: 'Condition', recordId: rec.id, contentHash: rec.contentHash });
      } else if (res.resourceType === 'AllergyIntolerance') {
        const substance = (res.code as { text?: string } | undefined)?.text ?? 'Unspecified allergy';
        const rec = await recordService.createClinicalRecord({
          authorUserId: params.authorUserId,
          authorRole: params.authorRole,
          facilityId: params.facilityId,
          patientId: params.patientId,
          recordType: 'AllergyIntolerance',
          scope: ConsentScope.ALLERGIES,
          payload: {
            resourceType: 'AllergyIntolerance',
            substance,
            category: 'MEDICATION',
            criticality: 'HIGH',
            clinicalStatus: 'ACTIVE',
            reaction: 'Imported allergy',
            severity: 'MODERATE',
          },
        });
        imported.push({
          resourceType: 'AllergyIntolerance',
          recordId: rec.id,
          contentHash: rec.contentHash,
        });
      } else if (res.resourceType === 'Observation') {
        const coding = (
          res.code as { coding?: Array<{ code?: string; display?: string }> } | undefined
        )?.coding?.[0];
        const vq = res.valueQuantity as { value?: number; unit?: string } | undefined;
        const rec = await recordService.createClinicalRecord({
          authorUserId: params.authorUserId,
          authorRole: params.authorRole,
          facilityId: params.facilityId,
          patientId: params.patientId,
          recordType: 'Observation',
          scope: ConsentScope.LAB,
          payload: {
            resourceType: 'Observation',
            loincCode: coding?.code ?? '718-7',
            testName: coding?.display ?? 'Imported Observation',
            valueQuantity: typeof vq?.value === 'number' ? vq.value : undefined,
            valueString: typeof res.valueString === 'string' ? res.valueString : undefined,
            unit: vq?.unit,
            interpretation: 'NORMAL',
            status: 'FINAL',
          },
        });
        imported.push({
          resourceType: 'Observation',
          recordId: rec.id,
          contentHash: rec.contentHash,
        });
      } else if (res.resourceType === 'Immunization') {
        const coding = (
          res.vaccineCode as { coding?: Array<{ code?: string; display?: string }> } | undefined
        )?.coding?.[0];
        const rec = await recordService.createClinicalRecord({
          authorUserId: params.authorUserId,
          authorRole: params.authorRole,
          facilityId: params.facilityId,
          patientId: params.patientId,
          recordType: 'Immunization',
          scope: ConsentScope.IMMUNIZATIONS,
          payload: {
            resourceType: 'Immunization',
            vaccineCode: coding?.code ?? 'BCG',
            vaccineName: coding?.display ?? 'Imported Vaccine',
            doseNumber: 1,
            lotNumber: typeof res.lotNumber === 'string' ? res.lotNumber : 'IMPORTED',
            administeredAt:
              typeof res.occurrenceDateTime === 'string'
                ? res.occurrenceDateTime
                : new Date().toISOString(),
          },
        });
        imported.push({
          resourceType: 'Immunization',
          recordId: rec.id,
          contentHash: rec.contentHash,
        });
      } else if (res.resourceType === 'MedicationRequest') {
        const coding = (
          res.medicationCodeableConcept as
            | { coding?: Array<{ code?: string; display?: string }> }
            | undefined
        )?.coding?.[0];
        const rec = await recordService.createClinicalRecord({
          authorUserId: params.authorUserId,
          authorRole: params.authorRole,
          facilityId: params.facilityId,
          patientId: params.patientId,
          recordType: 'MedicationRequest',
          scope: ConsentScope.MEDICATIONS,
          payload: {
            resourceType: 'MedicationRequest',
            drugCode: coding?.code ?? 'ANL-PCM',
            drugName: coding?.display ?? 'Imported Medication',
            dose: 'As directed',
            frequency: 'As directed',
            route: 'ORAL',
            durationDays: 7,
            quantity: 14,
            status: 'ACTIVE',
          },
        });
        imported.push({
          resourceType: 'MedicationRequest',
          recordId: rec.id,
          contentHash: rec.contentHash,
        });
      } else {
        skipped.push({ resourceType: res.resourceType, reason: 'Resource type skipped on import' });
      }
    } catch (err: unknown) {
      skipped.push({
        resourceType: res.resourceType,
        reason: err instanceof Error ? err.message : 'Validation failed',
      });
    }
  }

  return { importedCount: imported.length, skippedCount: skipped.length, imported, skipped };
}


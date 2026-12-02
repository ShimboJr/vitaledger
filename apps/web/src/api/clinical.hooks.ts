import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from './client';
import type { ClinicalRecordDetail, PatientProfileData } from './patient.hooks';

export interface PatientSearchHit {
  id: string;
  healthId: string;
  identityId: string;
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  dob?: string;
  sex?: string;
  bloodGroup?: string | null;
  genotype?: string | null;
  consentGranted: boolean;
  consentRequired?: boolean;
}

export interface PatientAccessStatus {
  hasAccess: boolean;
  mode: 'CONSENT' | 'BREAK_GLASS' | 'SELF' | 'NONE';
  consentId: string | null;
  scopeMask: number;
  expiresAt: string | null;
  justification: string | null;
}

export interface SentConsentRequestItem {
  id: string;
  patientId: string;
  scopeMask: number;
  purpose: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  expiresAt: string;
  createdAt: string;
  patient?: { id: string; healthId: string };
}

export interface FacilityQueueEntry {
  id: string;
  facilityId: string;
  departmentId: string | null;
  patientId: string;
  appointmentId: string | null;
  priority: 'EMERGENCY' | 'URGENT' | 'NORMAL';
  status: 'WAITING' | 'CALLED' | 'IN_CONSULTATION' | 'COMPLETED' | 'LEFT';
  checkedInAt: string;
  calledAt: string | null;
  completedAt: string | null;
  patient?: { id: string; healthId: string };
}

export interface LabOrderItem {
  id: string;
  patientId: string;
  facilityId: string;
  orderedById: string;
  performedById: string | null;
  verifiedById: string | null;
  encounterId: string | null;
  testCode: string;
  testName: string;
  specimenType: string;
  specimenId: string | null;
  priority: 'EMERGENCY' | 'URGENT' | 'NORMAL';
  status: 'ORDERED' | 'SAMPLE_COLLECTED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  resultRecordId: string | null;
  abnormalFlag: boolean;
  criticalFlag: boolean;
  orderedAt: string;
  collectedAt: string | null;
  receivedAt: string | null;
  verifiedAt: string | null;
  publishedAt: string | null;
  completedAt: string | null;
  patient?: { id: string; healthId: string };
}

export interface LabTurnaroundStats {
  totalOrders: number;
  orderedCount: number;
  inProgressCount: number;
  awaitingVerificationCount: number;
  completedCount: number;
  criticalCount: number;
  abnormalCount: number;
  avgTurnaroundMinutes: number;
}

export interface DrugCatalogItem {
  id: string;
  code: string;
  brandName: string;
  genericName: string;
  atcClass: string;
  strength: string;
  dosageForm: string;
  route: string;
}

export interface MedicationSafetyResult {
  drug: DrugCatalogItem;
  warnings: Array<{
    type: 'ALLERGY' | 'INTERACTION';
    severity: string;
    message: string;
    relatedCode?: string;
  }>;
}

export interface DrugStockItem {
  id: string;
  facilityId: string;
  sku: string;
  drugName: string;
  genericName: string;
  batchNumber: string;
  quantity: number;
  unit: string;
  reorderLevel: number;
  expiryDate: string;
}

export interface DispenseQueueItem {
  id: string;
  facilityId: string;
  patientId: string;
  drugStockId: string;
  prescribedById: string;
  dispensedById: string | null;
  prescriptionRecordId: string | null;
  quantity: number;
  dispensedQuantity: number | null;
  status: 'PENDING' | 'DISPENSED' | 'PARTIAL' | 'REJECTED';
  overrideReason: string | null;
  warnings: Array<{ type: string; severity: string; message: string }> | null;
  notes: string | null;
  dispensedAt: string | null;
  createdAt: string;
  drugStock?: DrugStockItem;
  patient?: { id: string; healthId: string };
}

export interface Icd10Item {
  code: string;
  description: string;
  category: string;
  isSensitive: boolean;
}

export interface LoincItem {
  code: string;
  name: string;
  specimenType: string;
  unit: string;
  refLow: number | null;
  refHigh: number | null;
  refText: string | null;
  criticalLow: number | null;
  criticalHigh: number | null;
}

export interface IssuedCertificateItem {
  id: string;
  patientId: string;
  facilityId: string;
  type: string;
  verificationCode: string;
  recordHash: string;
  txHash: string | null;
  issuedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  patient?: { id: string; healthId: string };
  facility?: { id: string; name: string; code: string };
}

export interface ReferralRecordItem {
  id: string;
  patientId: string;
  facilityId: string;
  version: number;
  contentHash: string;
  txHash: string | null;
  anchorStatus: 'PENDING' | 'SUBMITTED' | 'ANCHORED' | 'FAILED';
  createdAt: string;
  patient?: { id: string; healthId: string };
}

// ============================================================================
// Search, Access & Queue
// ============================================================================

export function usePatientSearch(query: string) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: ['patients', 'search', trimmed],
    enabled: trimmed.length >= 2,
    queryFn: async () => {
      const res = await apiClient.get<{ items: PatientSearchHit[] }>('/patients/search', {
        params: { q: trimmed },
      });
      return res.data.items;
    },
  });
}

export function usePatientProfile(patientId: string | undefined) {
  return useQuery({
    queryKey: ['patients', 'profile', patientId],
    enabled: Boolean(patientId),
    queryFn: async () => {
      const res = await apiClient.get<{ patient: PatientProfileData }>(
        `/patients/${patientId ?? ''}`,
      );
      return res.data.patient;
    },
    retry: false,
  });
}

export function usePatientAccessStatus(patientId: string | undefined) {
  return useQuery({
    queryKey: ['consents', 'access-status', patientId],
    enabled: Boolean(patientId),
    queryFn: async () => {
      const res = await apiClient.get<PatientAccessStatus>(
        `/consents/access-status/${patientId ?? ''}`,
      );
      return res.data;
    },
  });
}

export function useSentConsentRequests() {
  return useQuery({
    queryKey: ['consents', 'requests', 'sent'],
    queryFn: async () => {
      const res = await apiClient.get<{ requests: SentConsentRequestItem[] }>(
        '/consents/requests/sent',
      );
      return res.data.requests;
    },
  });
}

export function useFacilityQueue() {
  return useQuery({
    queryKey: ['queue', 'facility'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: FacilityQueueEntry[] }>('/queue');
      return res.data.items;
    },
    refetchInterval: 20_000,
  });
}

export function useRequestConsentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      patientId: string;
      scopeMask: number;
      purpose: string;
      expiresAt: string;
    }) => {
      const res = await apiClient.post('/consents/requests', payload);
      return res.data as unknown;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['consents'] });
    },
  });
}

export function useInvokeBreakGlassMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      patientId: string;
      reasonCategory:
        | 'UNCONSCIOUS_PATIENT'
        | 'LIFE_THREATENING_EMERGENCY'
        | 'CRITICAL_ALLERGY_CHECK'
        | 'MASS_CASUALTY';
      justification: string;
    }) => {
      const res = await apiClient.post('/break-glass', payload);
      return res.data as unknown;
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['consents', 'access-status', vars.patientId] });
      void qc.invalidateQueries({ queryKey: ['patients', 'search'] });
    },
  });
}

// ============================================================================
// Lookups (ICD-10, LOINC, Drugs)
// ============================================================================

export function useIcd10Search(q: string) {
  return useQuery({
    queryKey: ['lookups', 'icd10', q],
    queryFn: async () => {
      const res = await apiClient.get<{ items: Icd10Item[] }>('/lookups/icd10', {
        params: q.trim() ? { q: q.trim(), limit: 25 } : { limit: 25 },
      });
      return res.data.items;
    },
  });
}

export function useLoincSearch(q: string) {
  return useQuery({
    queryKey: ['lookups', 'loinc', q],
    queryFn: async () => {
      const res = await apiClient.get<{ items: LoincItem[] }>('/lookups/loinc', {
        params: q.trim() ? { q: q.trim(), limit: 30 } : { limit: 30 },
      });
      return res.data.items;
    },
  });
}

export function useDrugSearch(q: string) {
  return useQuery({
    queryKey: ['pharmacy', 'drugs', q],
    queryFn: async () => {
      const res = await apiClient.get<{ items: DrugCatalogItem[] }>('/pharmacy/drugs', {
        params: q.trim() ? { q: q.trim(), limit: 30 } : { limit: 30 },
      });
      return res.data.items;
    },
  });
}

// ============================================================================
// Lab, Pharmacy, Certificates & Referrals
// ============================================================================

export function useFacilityLabOrders(status?: string) {
  return useQuery({
    queryKey: ['lab', 'orders', status ?? 'ALL'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: LabOrderItem[] }>('/lab/orders', {
        params: status && status !== 'ALL' ? { status } : {},
      });
      return res.data.items;
    },
    refetchInterval: 20_000,
  });
}

export function useLabTurnaround() {
  return useQuery({
    queryKey: ['lab', 'turnaround'],
    queryFn: async () => {
      const res = await apiClient.get<LabTurnaroundStats>('/lab/turnaround');
      return res.data;
    },
  });
}

export function useFacilityDispenses(status?: string) {
  return useQuery({
    queryKey: ['pharmacy', 'dispenses', status ?? 'ALL'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: DispenseQueueItem[] }>('/pharmacy/dispenses', {
        params: status && status !== 'ALL' ? { status } : {},
      });
      return res.data.items;
    },
    refetchInterval: 20_000,
  });
}

export function useFacilityStock(lowStockOnly = false) {
  return useQuery({
    queryKey: ['pharmacy', 'stock', lowStockOnly],
    queryFn: async () => {
      const res = await apiClient.get<{ items: DrugStockItem[] }>('/pharmacy/stock', {
        params: lowStockOnly ? { lowStockOnly: 'true' } : {},
      });
      return res.data.items;
    },
  });
}

export function useIssuedCertificates() {
  return useQuery({
    queryKey: ['certificates', 'issued'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: IssuedCertificateItem[] }>('/certificates');
      return res.data.items;
    },
  });
}

export function useFacilityReferrals() {
  return useQuery({
    queryKey: ['records', 'referrals'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: ReferralRecordItem[] }>('/records/referrals');
      return res.data.items;
    },
  });
}

export function useCreateClinicalRecordMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      patientId: string;
      recordType: string;
      encounterId?: string;
      payload: Record<string, unknown>;
      signerWalletId?: string;
    }) => {
      const res = await apiClient.post<{ record: ClinicalRecordDetail }>('/records', payload);
      return res.data.record;
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['records', 'patient', vars.patientId] });
      void qc.invalidateQueries({ queryKey: ['records', 'referrals'] });
    },
  });
}


import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Role } from '@vitaledger/shared';
import type { TypedDataDomain, TypedDataField } from 'ethers';
import { useAuthStore } from '@/stores/auth.store';
import { apiClient } from './client';

export interface PatientProfileData {
  id: string;
  userId: string | null;
  healthId: string;
  identityId: string;
  facilityId: string | null;
  dob: string;
  sex: string;
  bloodGroup: string | null;
  genotype: string | null;
  insurance?: { provider?: string; policyNumber?: string; plan?: string } | null;
  demographicsVersion: number;
  emergencyProfile?: {
    enabled: boolean;
    includeBloodGroup: boolean;
    includeGenotype: boolean;
    includeAllergies: boolean;
    includeChronicConditions: boolean;
    emergencyContact?: { name: string; relationship: string; phone: string } | null;
  } | null;
  emergencyQrToken?: string | null;
  status: string;
  pii: {
    firstName: string;
    lastName: string;
    phone?: string;
    email?: string;
    address?: string;
    nextOfKin?: { name: string; relationship: string; phone: string };
  } | null;
  shredded: boolean;
  delegates: Array<{
    id: string;
    delegateIdentityId: string;
    delegateName: string | null;
    relationship: string;
    scopeMask: number;
    expiresAt: string;
    revokedAt: string | null;
    txHash: string | null;
    createdAt: string;
  }>;
  createdAt: string;
}

export interface ClinicalRecordListItem {
  id: string;
  chainRecordId: string;
  patientId: string;
  facilityId: string;
  authorId: string;
  authorIdentityId: string | null;
  recordType: string;
  scope: number;
  version: number;
  prevHash: string;
  contentHash: string;
  txHash: string | null;
  anchorStatus: 'PENDING' | 'SUBMITTED' | 'ANCHORED' | 'FAILED';
  encounterStatus: string | null;
  signedAt: string | null;
  amendReason: string | null;
  anchoredByIdentityId: string | null;
  signerAddress: string | null;
  status: string;
  createdAt: string;
}

export interface ClinicalRecordDetail extends ClinicalRecordListItem {
  payload: Record<string, unknown>;
}

export interface ConsentItem {
  id: string;
  patientId: string;
  patientIdentityId: string;
  granteeIdentityId: string;
  granteeType: string;
  facilityId: string | null;
  practitionerId: string | null;
  scopeMask: number;
  purposeHash: string;
  expiresAt: string;
  revokedAt: string | null;
  txHash: string | null;
  grantedBySigner: string | null;
  createdAt: string;
  facility?: { id: string; name: string; code: string } | null;
  practitioner?: {
    id: string;
    specialty: string;
    user?: { firstName: string; lastName: string; role: string };
  } | null;
}

export interface ConsentRequestItem {
  id: string;
  patientId: string;
  requesterIdentityId: string;
  requesterUserId: string;
  facilityId: string | null;
  scopeMask: number;
  purpose: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  expiresAt: string;
  respondedAt: string | null;
  createdAt: string;
  requester?: { firstName: string; lastName: string; role: string; email: string };
  facility?: { id: string; name: string; code: string } | null;
}

export interface AccessLogItem {
  seq: number;
  actorId: string | null;
  actorIdentityId: string | null;
  patientId: string | null;
  recordId: string | null;
  action: string;
  scope: number | null;
  outcome: string;
  ip: string | null;
  ua: string | null;
  signerAddress: string | null;
  merkleBatchId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
  actor?: { firstName: string; lastName: string; role: string; email: string } | null;
}

export interface DirectoryData {
  facilities: Array<{
    id: string;
    name: string;
    code: string;
    type: string;
    state: string;
    identityId: string;
    departments: Array<{ id: string; name: string; code: string }>;
  }>;
  practitioners: Array<{
    id: string;
    identityId: string;
    name: string;
    role: string;
    regulator: string;
    specialty: string;
    facilityId: string;
    facilityName: string;
    departmentId: string | null;
    departmentName: string | null;
  }>;
}

export interface AppointmentItem {
  id: string;
  patientId: string;
  practitionerId: string;
  facilityId: string;
  departmentId: string | null;
  scheduledAt: string;
  durationMinutes: number;
  reason: string | null;
  status: string;
  reminderSentAt: string | null;
}

export interface PatientDocumentItem {
  id: string;
  patientId: string;
  facilityId: string;
  recordId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  createdAt: string;
  patientSupplied: boolean;
}

export interface ShareLinkItem {
  id: string;
  scopes: number;
  recordIds: string[];
  expiresAt: string;
  maxViews: number;
  views: number;
  revokedAt: string | null;
  createdAt: string;
}

export interface WalletActivityItem {
  seq: number;
  action: string;
  outcome: string;
  signerAddress: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface WalletRecoveryItem {
  id: string;
  identityId: string;
  newAddress: string;
  status: string;
  executeAfter: string;
  txHash: string | null;
  createdAt: string;
}

export interface ImmunizationScheduleItem {
  id: string;
  vaccineCode: string;
  vaccineName: string;
  doseNumber: number;
  targetAgeLabel: string;
  targetAgeWeeks: number;
  route: string;
  site: string;
  notes: string | null;
}

// ============================================================================
// Patient Profile & Records
// ============================================================================

export function usePatientMe() {
  return useQuery({
    queryKey: ['patient', 'me'],
    queryFn: async () => {
      const res = await apiClient.get<{ patient: PatientProfileData }>('/patients/me');
      return res.data.patient;
    },
  });
}

export function usePatientRecords(patientId: string | undefined) {
  return useQuery({
    queryKey: ['records', 'patient', patientId],
    enabled: Boolean(patientId),
    queryFn: async () => {
      const res = await apiClient.get<{ items: ClinicalRecordListItem[]; chainWarning?: string }>(
        `/records/patient/${patientId ?? ''}`,
      );
      return res.data;
    },
  });
}

export function useClinicalRecord(recordId: string | undefined) {
  return useQuery({
    queryKey: ['records', 'detail', recordId],
    enabled: Boolean(recordId),
    queryFn: async () => {
      const res = await apiClient.get<{ record: ClinicalRecordDetail }>(`/records/${recordId ?? ''}`);
      return res.data.record;
    },
  });
}

export function useClinicalRecordHistory(recordId: string | undefined) {
  return useQuery({
    queryKey: ['records', 'history', recordId],
    enabled: Boolean(recordId),
    queryFn: async () => {
      const res = await apiClient.get<{ history: ClinicalRecordDetail[] }>(
        `/records/${recordId ?? ''}/history`,
      );
      return res.data.history;
    },
  });
}

export function useVerifyRecordMutation() {
  return useMutation({
    mutationFn: async (recordId: string) => {
      const res = await apiClient.get<{
        recordId: string;
        chainRecordId: string;
        version: number;
        status: 'VERIFIED' | 'TAMPERED' | 'PENDING' | 'NOT_ANCHORED';
        storedHash: string;
        recomputedHash: string | null;
        onChainMatch: boolean | null;
        txHash: string | null;
        details?: string;
      }>(`/records/${recordId}/verify`);
      return res.data;
    },
  });
}

// ============================================================================
// Consents & Directory
// ============================================================================

export function useMyConsents() {
  return useQuery({
    queryKey: ['consents', 'mine'],
    queryFn: async () => {
      const res = await apiClient.get<{ consents: ConsentItem[] }>('/consents/mine');
      return res.data.consents;
    },
  });
}

export function useMyConsentRequests() {
  return useQuery({
    queryKey: ['consents', 'requests', 'mine'],
    queryFn: async () => {
      const res = await apiClient.get<{ requests: ConsentRequestItem[] }>('/consents/requests/mine');
      return res.data.requests;
    },
  });
}

export function useDirectory(q = '', facilityId?: string) {
  return useQuery({
    queryKey: ['lookups', 'directory', q, facilityId ?? ''],
    queryFn: async () => {
      const res = await apiClient.get<DirectoryData>('/lookups/directory', {
        params: { ...(q ? { q } : {}), ...(facilityId ? { facilityId } : {}) },
      });
      return res.data;
    },
  });
}

export function usePrepareConsentEip712Mutation() {
  return useMutation({
    mutationFn: async (payload: {
      granteeIdentityId: string;
      scopeMask: number;
      expiryPreset?: '24h' | '7d' | '30d' | '90d' | 'custom';
      expiresAt?: number;
      purpose: string;
    }) => {
      const res = await apiClient.post<{
        domain: TypedDataDomain;
        types: Record<string, TypedDataField[]>;
        message: Record<string, unknown>;
        deadline: number;
        expiresAt: number;
      }>('/consents/prepare-eip712', payload);
      return res.data;
    },
  });
}

export function useGrantConsentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      granteeIdentityId: string;
      scopeMask: number;
      expiryPreset?: '24h' | '7d' | '30d' | '90d' | 'custom';
      expiresAt?: number;
      purpose: string;
      signingMode: 'MANAGED' | 'EXTERNAL';
      signature?: string;
      signerAddress?: string;
      deadline?: number;
    }) => {
      const res = await apiClient.post<{ consent: ConsentItem }>('/consents', payload);
      return res.data.consent;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['consents'] });
    },
  });
}

export function useRevokeConsentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (consentId: string) => {
      const res = await apiClient.post<{ consent: ConsentItem }>(`/consents/${consentId}/revoke`);
      return res.data.consent;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['consents'] });
    },
  });
}

export function useRespondConsentRequestMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { requestId: string; decision: 'APPROVE' | 'DENY' }) => {
      const res = await apiClient.post(`/consents/requests/${payload.requestId}/respond`, {
        decision: payload.decision,
      });
      return res.data as unknown;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['consents'] });
    },
  });
}

// ============================================================================
// Access Log & Merkle Proofs
// ============================================================================

export function useMyAccessLogs() {
  return useQuery({
    queryKey: ['audit', 'my-access'],
    queryFn: async () => {
      const res = await apiClient.get<{ logs: AccessLogItem[] }>('/audit/my-access');
      return res.data.logs;
    },
  });
}

export function useMerkleProofMutation() {
  return useMutation({
    mutationFn: async (seq: number) => {
      const res = await apiClient.get<{
        seq: number;
        merkleRoot: string;
        proof: string[];
        verified: boolean;
        txHash: string | null;
      }>(`/audit/logs/${String(seq)}/proof`);
      return res.data;
    },
  });
}

// ============================================================================
// Appointments, Immunizations, Documents, Share Links, Family, Emergency, Privacy, Security
// ============================================================================

export function useMyAppointments() {
  return useQuery({
    queryKey: ['appointments', 'mine'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: AppointmentItem[] }>('/appointments');
      return res.data.items;
    },
  });
}

export function usePractitionerSlots(practitionerId: string, date: string) {
  return useQuery({
    queryKey: ['appointments', 'slots', practitionerId, date],
    enabled: Boolean(practitionerId && date),
    queryFn: async () => {
      const res = await apiClient.get<{
        slots: Array<{ start: string; end: string; available: boolean }>;
      }>('/appointments/slots', { params: { practitionerId, date } });
      return res.data.slots;
    },
  });
}

export function useImmunizationSchedule() {
  return useQuery({
    queryKey: ['lookups', 'immunizations'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: ImmunizationScheduleItem[] }>('/lookups/immunizations');
      return res.data.items;
    },
  });
}

export function useMyDocuments() {
  return useQuery({
    queryKey: ['documents', 'mine'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: PatientDocumentItem[] }>('/documents/mine');
      return res.data.items;
    },
  });
}

export function useMyShareLinks() {
  return useQuery({
    queryKey: ['share-links', 'mine'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: ShareLinkItem[] }>('/share-links');
      return res.data.items;
    },
  });
}

export function useDelegatedToMe() {
  const role = useAuthStore((s) => s.user?.role);
  return useQuery({
    queryKey: ['patients', 'delegated-to-me'],
    enabled: role === Role.PATIENT,
    queryFn: async () => {
      const res = await apiClient.get<{
        items: Array<{
          delegateId: string;
          patientId: string;
          healthId: string;
          identityId: string;
          label: string;
          relationship: string;
          scopeMask: number;
          expiresAt: string;
        }>;
      }>('/patients/delegated-to-me');
      return res.data.items;
    },
  });
}

export function useMyErasureRequests() {
  return useQuery({
    queryKey: ['erasure-requests', 'mine'],
    queryFn: async () => {
      const res = await apiClient.get<{
        items: Array<{
          id: string;
          requestType: 'CRYPTO_SHRED' | 'RESTRICT';
          reason: string;
          status: string;
          legalRetentionNote: string | null;
          createdAt: string;
        }>;
      }>('/erasure-requests');
      return res.data.items;
    },
  });
}

export function useWalletActivity() {
  return useQuery({
    queryKey: ['wallets', 'activity'],
    queryFn: async () => {
      const res = await apiClient.get<{ activity: WalletActivityItem[] }>('/wallets/activity');
      return res.data.activity;
    },
  });
}

export function useMyWalletRecoveries() {
  return useQuery({
    queryKey: ['wallets', 'recoveries', 'mine'],
    queryFn: async () => {
      const res = await apiClient.get<{ recoveries: WalletRecoveryItem[] }>('/wallets/recovery/mine');
      return res.data.recoveries;
    },
  });
}

export function useSessions() {
  return useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: async () => {
      const res = await apiClient.get<{
        sessions: Array<{
          id: string;
          device: string | null;
          ip: string | null;
          ua: string | null;
          createdAt: string;
          expiresAt: string;
          revokedAt: string | null;
        }>;
      }>('/auth/sessions');
      return res.data.sessions;
    },
  });
}

export function useLoginHistory() {
  return useQuery({
    queryKey: ['auth', 'login-history'],
    queryFn: async () => {
      const res = await apiClient.get<{
        history: Array<{
          id: string;
          ip: string | null;
          ua: string | null;
          success: boolean;
          reason: string | null;
          mfaMethod: string | null;
          createdAt: string;
        }>;
      }>('/auth/login-history');
      return res.data.history;
    },
  });
}

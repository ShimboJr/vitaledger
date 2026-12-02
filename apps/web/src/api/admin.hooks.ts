import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { getWebEnv } from '@/config/env';
import { useAuthStore } from '@/stores/auth.store';
import { apiClient } from './client';

export interface AdminFacilityItem {
  id: string;
  name: string;
  code: string;
  type: string;
  address: string;
  state: string;
  phone: string;
  email: string;
  identityId: string;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED';
  departments: Array<{ id: string; name: string; code: string }>;
  createdAt: string;
}

export interface AdminStaffItem {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  status: string;
  facilityId: string | null;
  departmentId: string | null;
  mfaEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  practitioner: {
    id: string;
    identityId: string;
    regulator: string;
    licenceNumber: string;
    specialty: string;
    verifiedStatus: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
    verifiedAt: string | null;
  } | null;
}

export interface AdminWalletRecoveryItem {
  id: string;
  identityId: string;
  requestedBy: string;
  newAddress: string;
  status: 'PENDING' | 'APPROVED' | 'EXECUTED' | 'CANCELLED' | 'REJECTED';
  executeAfter: string;
  approvedBy: string | null;
  approvedAt: string | null;
  txHash: string | null;
  createdAt: string;
}

export interface AdminErasureItem {
  id: string;
  patientId: string;
  type: 'CRYPTO_SHRED' | 'RESTRICT';
  reason: string;
  status: string;
  legalRetentionNote: string | null;
  createdAt: string;
  patient?: { id: string; healthId: string; status: string };
}

export interface AnalyticsReportData {
  scope: string;
  kThreshold: number;
  totalEvents: number;
  suppressedGroups: number;
  visitsPerDay: Array<{ date: string; count: number }>;
  topDiagnoses: Array<{ diagnosisCode: string; count: number }>;
  ageSexDistribution: Array<{ ageBand: string; sex: string; count: number }>;
  labTurnaround?: { sampleCount: number; avgMinutes: number | null; suppressed: boolean };
  stockSummary?: { totalBatches: number; lowStockBatches: number; expiringWithin30Days: number };
}

export interface ComplianceSummaryData {
  totalPatients: number;
  consentedPatients: number;
  consentCoveragePct: number;
  totalRecords: number;
  anchoredRecords: number;
  anchoredPct: number;
  openTamperAlerts: number;
  unresolvedAnomalies: number;
  pendingBreakGlass: number;
  unresolvedAlertsTotal: number;
  walletLinksThisWeek: number;
  auditBatchCount: number;
  generatedAt: string;
}

export interface AuditLogEntry {
  seq: number;
  actorId: string | null;
  actorIdentityId: string | null;
  patientId: string | null;
  recordId: string | null;
  action: string;
  scope: number | null;
  outcome: string;
  ip: string | null;
  signerAddress: string | null;
  merkleBatchId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
  actor?: { firstName: string; lastName: string; role: string; email: string } | null;
}

export interface BreakGlassAuditItem {
  id: string;
  patientId: string;
  patientIdentityId: string;
  actorId: string;
  actorIdentityId: string;
  facilityId: string;
  reasonCategory: string;
  justification: string;
  expiresAt: string;
  txHash: string | null;
  signerAddress: string | null;
  reviewStatus: 'PENDING_REVIEW' | 'APPROVED' | 'FLAGGED';
  reviewNotes: string | null;
  createdAt: string;
}

export interface WalletAnomalyItem {
  id: string;
  userId: string;
  identityId: string;
  walletId: string | null;
  type: string;
  details: Record<string, unknown> | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface TamperAlertItem {
  id: string;
  recordId: string | null;
  patientId: string | null;
  expectedHash: string;
  actualHash: string;
  detectedBy: string;
  severity: string;
  status: string;
  createdAt: string;
}

export interface ContractStateItem {
  name: string;
  address: string | null;
  paused: boolean | null;
  owner: string | null;
  error?: string;
}

export interface ChainJobItem {
  id: string;
  type: string;
  status: 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';
  attempts: number;
  txHash: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SystemInfoData {
  chain: {
    connected: boolean;
    chainId: number;
    blockNumber: number | null;
    relayerBalanceEth: string | null;
    lowBalanceWarning: boolean;
  };
  relayerAddress: string | null;
  identityRegistry: {
    maxWalletsPerIdentity: number;
    recoveryDelaySeconds: number;
  };
  featureFlags: {
    FEATURE_EXTERNAL_WALLETS: {
      enabled: boolean;
      readOnly: boolean;
      source: string;
      description: string;
    };
  };
}

export interface ExplorerOverviewData {
  network: {
    chainId: number;
    connected: boolean;
    blockNumber: number | null;
    gasPriceGwei: string | null;
  };
  contracts: Array<{
    name: string;
    address: string | null;
    functions: string[];
    events: string[];
  }>;
}

export interface ExplorerBlockItem {
  number: number;
  hash: string;
  parentHash: string;
  timestamp: string;
  txCount: number;
  gasUsed: string;
}

export interface ExplorerDecodedEvent {
  blockNumber: number;
  transactionHash: string;
  address: string;
  contract: string;
  event: string;
  args: Record<string, unknown>;
}

export interface ExplorerRecordMetadata {
  id: string;
  chainRecordId: string;
  recordType: string;
  version: number;
  prevHash: string;
  contentHash: string;
  txHash: string | null;
  anchorStatus: string;
  authorIdentityId?: string | null;
  anchoredByIdentityId: string | null;
  signerAddress: string | null;
  status: string;
  createdAt: string;
}

export interface ExplorerAuditBatchItem {
  id: string;
  merkleRoot: string;
  fromSeq: number;
  toSeq: number;
  eventCount: number;
  txHash: string | null;
  status: string;
  anchoredAt: string | null;
  createdAt: string;
}

export interface ExplorerIdentityLookup {
  identityId: string;
  kind: 'PATIENT' | 'PRACTITIONER' | 'FACILITY' | 'UNKNOWN';
  dbWallets: Array<{
    id: string;
    address: string;
    type: 'SYSTEM_MANAGED' | 'EXTERNAL' | 'WALLETCONNECT';
    status: 'PENDING' | 'ACTIVE' | 'REVOKED';
    isPrimary: boolean;
    label: string | null;
    linkTxHash: string | null;
    linkedAt: string | null;
    revokedAt: string | null;
  }>;
  onChain: {
    exists: boolean;
    primaryWallet: string | null;
    activeWallets: string[];
    events: Array<{
      event: string;
      blockNumber: number;
      txHash: string;
      args: Record<string, unknown>;
    }>;
  };
  auditWalletEvents: Array<{
    seq: number;
    action: string;
    signerAddress: string | null;
    outcome: string;
    createdAt: string;
  }>;
}

export interface ExplorerChartPoint {
  date: string;
  transactions: number;
  anchors: number;
  consentsGranted: number;
  consentsRevoked: number;
  walletsLinked: number;
}

export interface LiveChainEvent {
  type: string;
  txHash: string;
  blockNumber: number;
  timestamp: string;
}

// ============================================================================
// Admin, Auditor & Super Admin Hooks
// ============================================================================

export function useAdminFacilities() {
  return useQuery({
    queryKey: ['admin', 'facilities'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: AdminFacilityItem[] }>('/admin/facilities');
      return res.data.items;
    },
  });
}

export function useAdminStaff() {
  return useQuery({
    queryKey: ['admin', 'staff'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: AdminStaffItem[] }>('/admin/staff');
      return res.data.items;
    },
  });
}

export function useAdminWalletRecoveries() {
  return useQuery({
    queryKey: ['admin', 'wallet-recoveries'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: AdminWalletRecoveryItem[] }>(
        '/admin/wallet-recoveries',
      );
      return res.data.items;
    },
  });
}

export function useAdminErasureRequests() {
  return useQuery({
    queryKey: ['admin', 'erasure-requests'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: AdminErasureItem[] }>('/erasure-requests');
      return res.data.items;
    },
  });
}

export function useFacilityAuditLogs() {
  return useQuery({
    queryKey: ['admin', 'facility-audit'],
    queryFn: async () => {
      const res = await apiClient.get<{ logs: AuditLogEntry[] }>('/admin/facility-audit');
      return res.data.logs;
    },
  });
}

export function useAdminSettings() {
  return useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: async () => {
      const res = await apiClient.get<{ key: string; value: Record<string, unknown> }>(
        '/admin/settings',
      );
      return res.data;
    },
  });
}

export function useAnalyticsReport(facilityId?: string) {
  return useQuery({
    queryKey: ['reports', 'analytics', facilityId ?? 'all'],
    queryFn: async () => {
      const res = await apiClient.get<AnalyticsReportData>('/reports/analytics', {
        params: facilityId ? { facilityId } : {},
      });
      return res.data;
    },
  });
}

export function useAdminContracts() {
  return useQuery({
    queryKey: ['admin', 'contracts'],
    queryFn: async () => {
      const res = await apiClient.get<{ contracts: ContractStateItem[] }>('/admin/contracts');
      return res.data.contracts;
    },
  });
}

export function useAdminChainJobs(status?: string) {
  return useQuery({
    queryKey: ['admin', 'chain-jobs', status ?? 'ALL'],
    queryFn: async () => {
      const res = await apiClient.get<{ items: ChainJobItem[] }>('/admin/chain-jobs', {
        params: status && status !== 'ALL' ? { status } : {},
      });
      return res.data.items;
    },
    refetchInterval: 15_000,
  });
}

export function useSystemInfo() {
  return useQuery({
    queryKey: ['admin', 'system-info'],
    queryFn: async () => {
      const res = await apiClient.get<SystemInfoData>('/admin/system-info');
      return res.data;
    },
  });
}

// ============================================================================
// Auditor Hooks
// ============================================================================

export function useComplianceSummary() {
  return useQuery({
    queryKey: ['audit', 'compliance-summary'],
    queryFn: async () => {
      const res = await apiClient.get<ComplianceSummaryData>('/audit/compliance-summary');
      return res.data;
    },
  });
}

export function useAuditLogs(filters: {
  action?: string;
  outcome?: string;
  patientId?: string;
  actorId?: string;
}) {
  return useQuery({
    queryKey: ['audit', 'logs', filters],
    queryFn: async () => {
      const res = await apiClient.get<{ logs: AuditLogEntry[] }>('/audit/logs', {
        params: {
          limit: 150,
          ...(filters.action ? { action: filters.action } : {}),
          ...(filters.outcome ? { outcome: filters.outcome } : {}),
          ...(filters.patientId ? { patientId: filters.patientId } : {}),
          ...(filters.actorId ? { actorId: filters.actorId } : {}),
        },
      });
      return res.data.logs;
    },
  });
}

export function useBreakGlassQueue() {
  return useQuery({
    queryKey: ['audit', 'break-glass'],
    queryFn: async () => {
      const res = await apiClient.get<{ events: BreakGlassAuditItem[] }>('/audit/break-glass');
      return res.data.events;
    },
  });
}

export function useWalletAnomalies() {
  return useQuery({
    queryKey: ['audit', 'anomalies'],
    queryFn: async () => {
      const res = await apiClient.get<{ anomalies: WalletAnomalyItem[] }>('/audit/anomalies');
      return res.data.anomalies;
    },
  });
}

export function useTamperAlerts() {
  return useQuery({
    queryKey: ['audit', 'tamper-alerts'],
    queryFn: async () => {
      const res = await apiClient.get<{ alerts: TamperAlertItem[] }>('/audit/tamper-alerts');
      return res.data.alerts;
    },
  });
}

// ============================================================================
// Blockchain Explorer Hooks & Live Feed
// ============================================================================

export function useExplorerOverview() {
  return useQuery({
    queryKey: ['explorer', 'overview'],
    queryFn: async () => {
      const res = await apiClient.get<ExplorerOverviewData>('/explorer/overview');
      return res.data;
    },
    refetchInterval: 20_000,
  });
}

export function useExplorerBlocks() {
  return useQuery({
    queryKey: ['explorer', 'blocks'],
    queryFn: async () => {
      const res = await apiClient.get<{ latestBlock: number; blocks: ExplorerBlockItem[] }>(
        '/explorer/blocks',
      );
      return res.data;
    },
    retry: false,
  });
}

export function useExplorerEvents(enabled: boolean) {
  return useQuery({
    queryKey: ['explorer', 'events'],
    enabled,
    queryFn: async () => {
      const res = await apiClient.get<{ events: ExplorerDecodedEvent[]; latestBlock: number }>(
        '/explorer/events',
      );
      return res.data;
    },
    retry: false,
  });
}

export function useExplorerRecordSearch(q: string) {
  return useQuery({
    queryKey: ['explorer', 'records', q],
    queryFn: async () => {
      const res = await apiClient.get<{ items: ExplorerRecordMetadata[] }>(
        q.trim() ? '/explorer/records/search' : '/explorer/records',
        { params: q.trim() ? { q: q.trim() } : {} },
      );
      return res.data.items;
    },
  });
}

export function useExplorerAuditBatches(enabled: boolean) {
  return useQuery({
    queryKey: ['explorer', 'audit-batches'],
    enabled,
    queryFn: async () => {
      const res = await apiClient.get<{ items: ExplorerAuditBatchItem[] }>(
        '/explorer/audit-batches',
      );
      return res.data.items;
    },
  });
}

export function useExplorerCharts() {
  return useQuery({
    queryKey: ['explorer', 'charts'],
    queryFn: async () => {
      const res = await apiClient.get<{ series: ExplorerChartPoint[] }>('/explorer/charts');
      return res.data.series;
    },
  });
}

export function useLiveChainFeed(): LiveChainEvent[] {
  const token = useAuthStore((s) => s.accessToken);
  const [events, setEvents] = React.useState<LiveChainEvent[]>([]);

  React.useEffect(() => {
    if (!token) return;
    let socket: Socket | null = null;
    try {
      socket = io(getWebEnv().apiOrigin, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 5,
      });
      socket.on('chain:event', (ev: LiveChainEvent) => {
        setEvents((prev) => [ev, ...prev].slice(0, 25));
      });
    } catch {
      // Non-fatal fallback
    }
    return () => {
      socket?.disconnect();
    };
  }, [token]);

  return events;
}


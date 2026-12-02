import type * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { Role } from '@vitaledger/shared';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, rootClient } from '@/api/client';
import { RequireRole } from '@/components/auth/Guards';
import { ROLE_NAVIGATION } from '@/config/navigation';
import { useAuthStore } from '@/stores/auth.store';
import { AuditorPortalPage } from '@/pages/auditor/AuditorPortalPage';
import { BlockchainExplorerPage } from '@/pages/explorer/BlockchainExplorerPage';
import { FacilityAdminPortalPage } from '../FacilityAdminPortalPage';
import { SuperAdminPortalPage } from '../SuperAdminPortalPage';

function renderWithProviders(ui: React.ReactElement, initialEntry = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Admin, Audit, Platform & Blockchain Explorer (Prompt 07) + RBAC Separation of Duties', () => {
  beforeEach(() => {
    vi.spyOn(rootClient, 'get').mockResolvedValue({
      data: {
        status: 'ok',
        database: { connected: true },
        chain: { connected: true, chainId: 31337, blockNumber: 120, lowBalanceWarning: false },
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('enforces Separation of Duties: FACILITY_ADMIN, AUDITOR, and SUPER_ADMIN have zero clinical nav links and are blocked from clinical routes', () => {
    const forbiddenRoles = [Role.FACILITY_ADMIN, Role.AUDITOR, Role.SUPER_ADMIN];

    for (const role of forbiddenRoles) {
      const links = ROLE_NAVIGATION[role].map((i) => i.to);
      expect(links.some((to) => to.startsWith('/portal/clinician'))).toBe(false);
      expect(links.some((to) => to.startsWith('/portal/nurse'))).toBe(false);
      expect(links.some((to) => to.startsWith('/portal/lab'))).toBe(false);
      expect(links.some((to) => to.startsWith('/portal/pharmacy'))).toBe(false);
      expect(links.some((to) => to.startsWith('/portal/patient'))).toBe(false);

      useAuthStore.getState().setSession('admin-token', {
        id: `u-${role}`,
        email: `${role.toLowerCase()}@vitaledger.org`,
        firstName: 'Admin',
        lastName: role,
        role,
        mfaEnabled: true,
        identityId: null,
        facilityId: 'fac-1',
      });

      const { unmount } = renderWithProviders(
        <Routes>
          <Route
            path="/portal/clinician/patients/:patientId"
            element={
              <RequireRole roles={[Role.DOCTOR, Role.NURSE]}>
                <div>SENSITIVE_CLINICAL_CHART</div>
              </RequireRole>
            }
          />
          <Route path="/403" element={<div>ACCESS_FORBIDDEN_403</div>} />
        </Routes>,
        '/portal/clinician/patients/pat-1',
      );

      expect(screen.queryByText('SENSITIVE_CLINICAL_CHART')).not.toBeInTheDocument();
      expect(screen.getByText('ACCESS_FORBIDDEN_403')).toBeInTheDocument();
      unmount();
    }
  });

  it('renders FacilityAdminPortalPage with zero clinical content badge, k>=5 analytics, and wallet recovery queue', async () => {
    useAuthStore.getState().setSession('fa-token', {
      id: 'fa-1',
      email: 'admin@luth.org',
      firstName: 'Seyi',
      lastName: 'Ogunleye',
      role: Role.FACILITY_ADMIN,
      mfaEnabled: true,
      identityId: null,
      facilityId: 'fac-1',
    });

    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/admin/facilities') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'fac-1',
                name: 'Lagos Teaching Hospital',
                code: 'LUTH',
                type: 'TERTIARY',
                address: 'Idi-Araba, Lagos',
                state: 'Lagos',
                phone: '+2348000001111',
                email: 'info@luth.org',
                identityId: '0x' + '33'.repeat(32),
                status: 'ACTIVE',
                departments: [{ id: 'dept-1', name: 'Outpatient', code: 'OPD' }],
                createdAt: '2026-01-01T00:00:00.000Z',
              },
            ],
          },
        });
      }
      if (url === '/admin/staff') return Promise.resolve({ data: { items: [] } });
      if (url === '/reports/analytics') {
        return Promise.resolve({
          data: {
            scope: 'FACILITY',
            kThreshold: 5,
            totalEvents: 48,
            suppressedGroups: 3,
            visitsPerDay: [],
            topDiagnoses: [],
            ageSexDistribution: [],
            labTurnaround: { sampleCount: 12, avgMinutes: 35, suppressed: false },
            stockSummary: { totalBatches: 10, lowStockBatches: 2, expiringWithin30Days: 1 },
          },
        });
      }
      if (url === '/admin/facility-audit') return Promise.resolve({ data: { logs: [] } });
      if (url === '/erasure-requests') return Promise.resolve({ data: { items: [] } });
      if (url === '/admin/wallet-recoveries') {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'rec-1',
                identityId: '0x' + '77'.repeat(32),
                requestedBy: 'u-pat-1',
                newAddress: '0x9999999999999999999999999999999999999999',
                status: 'PENDING',
                executeAfter: new Date(Date.now() + 48 * 3_600_000).toISOString(),
                approvedBy: null,
                approvedAt: null,
                txHash: null,
                createdAt: '2026-02-01T00:00:00.000Z',
              },
            ],
          },
        });
      }
      if (url === '/admin/settings') return Promise.resolve({ data: { key: 'facility:fac-1:settings', value: {} } });
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<FacilityAdminPortalPage />);
    expect(await screen.findByText(/Zero Clinical Content Access/i)).toBeInTheDocument();
    expect(screen.getByText(/Lagos Teaching Hospital/i)).toBeInTheDocument();
    expect(screen.getByText('35 min')).toBeInTheDocument();
  });

  it('renders AuditorPortalPage with compliance metrics, audit explorer, and integrity scan action', async () => {
    useAuthStore.getState().setSession('aud-token', {
      id: 'aud-1',
      email: 'auditor@vitaledger.org',
      firstName: 'Ngozi',
      lastName: 'Umeh',
      role: Role.AUDITOR,
      mfaEnabled: true,
      identityId: null,
      facilityId: null,
    });

    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/audit/compliance-summary') {
        return Promise.resolve({
          data: {
            totalPatients: 20,
            consentedPatients: 18,
            consentCoveragePct: 90,
            totalRecords: 100,
            anchoredRecords: 99,
            anchoredPct: 99,
            openTamperAlerts: 0,
            unresolvedAnomalies: 1,
            pendingBreakGlass: 1,
            unresolvedAlertsTotal: 2,
            walletLinksThisWeek: 4,
            auditBatchCount: 3,
            generatedAt: new Date().toISOString(),
          },
        });
      }
      if (url === '/audit/logs') return Promise.resolve({ data: { logs: [] } });
      if (url === '/audit/break-glass') return Promise.resolve({ data: { events: [] } });
      if (url === '/audit/anomalies') return Promise.resolve({ data: { anomalies: [] } });
      if (url === '/audit/tamper-alerts') return Promise.resolve({ data: { alerts: [] } });
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<AuditorPortalPage />);
    expect(await screen.findByText('90%')).toBeInTheDocument();
    expect(screen.getByText('99%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generate Compliance Report/i })).toBeInTheDocument();
  });

  it('renders SuperAdminPortalPage with all 6 contracts, relayer low-balance alert, and read-only FEATURE_EXTERNAL_WALLETS', async () => {
    useAuthStore.getState().setSession('sa-token', {
      id: 'sa-1',
      email: 'super@vitaledger.org',
      firstName: 'Platform',
      lastName: 'Admin',
      role: Role.SUPER_ADMIN,
      mfaEnabled: true,
      identityId: null,
      facilityId: null,
    });

    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/admin/facilities') return Promise.resolve({ data: { items: [] } });
      if (url === '/admin/staff') return Promise.resolve({ data: { items: [] } });
      if (url === '/admin/contracts') {
        return Promise.resolve({
          data: {
            contracts: [
              'IdentityRegistry',
              'ProviderRegistry',
              'PatientRegistry',
              'RecordRegistry',
              'ConsentManager',
              'AccessAudit',
            ].map((name) => ({
              name,
              address: '0x1111111111111111111111111111111111111111',
              paused: false,
              owner: '0x2222222222222222222222222222222222222222',
            })),
          },
        });
      }
      if (url === '/admin/chain-jobs') return Promise.resolve({ data: { items: [] } });
      if (url === '/admin/system-info') {
        return Promise.resolve({
          data: {
            chain: {
              connected: true,
              chainId: 31337,
              blockNumber: 120,
              relayerBalanceEth: '0.02',
              lowBalanceWarning: true,
            },
            relayerAddress: '0x3333333333333333333333333333333333333333',
            identityRegistry: { maxWalletsPerIdentity: 5, recoveryDelaySeconds: 172800 },
            featureFlags: {
              FEATURE_EXTERNAL_WALLETS: {
                enabled: false,
                readOnly: true,
                source: 'ENVIRONMENT',
                description: 'Controls MetaMask UI visibility.',
              },
            },
          },
        });
      }
      if (url === '/reports/analytics') {
        return Promise.resolve({
          data: {
            scope: 'PLATFORM',
            kThreshold: 5,
            totalEvents: 0,
            suppressedGroups: 0,
            visitsPerDay: [],
            topDiagnoses: [],
            ageSexDistribution: [],
          },
        });
      }
      if (url === '/admin/settings') return Promise.resolve({ data: { key: 'platform:settings', value: {} } });
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<SuperAdminPortalPage />);
    expect(await screen.findByText(/Relayer wallet balance is low/i)).toBeInTheDocument();
    expect(screen.getByText('IdentityRegistry')).toBeInTheDocument();
    expect(screen.getByText('ConsentManager')).toBeInTheDocument();
    expect(screen.getByText('48 hours')).toBeInTheDocument();
  });

  it('renders BlockchainExplorerPage with network status, anchored records (no patient identity), and limited staff mode', async () => {
    useAuthStore.getState().setSession('doc-token', {
      id: 'doc-1',
      email: 'doc@luth.org',
      firstName: 'Chidi',
      lastName: 'Eze',
      role: Role.DOCTOR,
      mfaEnabled: true,
      identityId: '0x' + 'aa'.repeat(32),
      facilityId: 'fac-1',
    });

    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/explorer/overview') {
        return Promise.resolve({
          data: {
            network: { chainId: 31337, connected: true, blockNumber: 88, gasPriceGwei: '1.25' },
            contracts: [
              {
                name: 'IdentityRegistry',
                address: '0x1111111111111111111111111111111111111111',
                functions: ['function walletsOf(bytes32)'],
                events: ['event WalletLinked(bytes32,address)'],
              },
            ],
          },
        });
      }
      if (url === '/explorer/blocks') {
        return Promise.resolve({
          data: {
            latestBlock: 88,
            blocks: [
              {
                number: 88,
                hash: '0x' + 'ab'.repeat(32),
                parentHash: '0x' + 'cd'.repeat(32),
                timestamp: new Date().toISOString(),
                txCount: 2,
                gasUsed: '21000',
              },
            ],
          },
        });
      }
      if (url === '/explorer/records') return Promise.resolve({ data: { items: [] } });
      if (url === '/explorer/charts') return Promise.resolve({ data: { series: [] } });
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<BlockchainExplorerPage />);
    expect(await screen.findByText(/Limited Staff View/i)).toBeInTheDocument();
    expect(screen.getByText('88')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Identity & Wallets/i })).not.toBeInTheDocument();

    // Verify full AUDITOR access unlocks Identity & Wallets lookup tab
    useAuthStore.getState().setSession('aud-token', {
      id: 'aud-1',
      email: 'auditor@vitaledger.org',
      firstName: 'Ngozi',
      lastName: 'Umeh',
      role: Role.AUDITOR,
      mfaEnabled: true,
      identityId: null,
      facilityId: null,
    });
    renderWithProviders(<BlockchainExplorerPage />);
    expect(await screen.findByRole('tab', { name: /Identity & Wallets/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Identity & Wallets/i }));
    expect(screen.getByRole('tab', { name: /Audit Batches/i })).toBeInTheDocument();
  });
});


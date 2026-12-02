import type * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConsentScope, Role } from '@vitaledger/shared';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/api/client';
import { setWebEnvForTests } from '@/config/env';
import { useAuthStore, useMfaModalStore } from '@/stores/auth.store';
import { PatientAccessLogPage } from '../PatientAccessLogPage';
import { PatientConsentPage } from '../PatientConsentPage';
import { PatientDashboardPage } from '../PatientDashboardPage';
import { PatientEmergencyCardPage } from '../PatientEmergencyCardPage';
import { PatientPrivacyPage } from '../PatientPrivacyPage';
import { PatientRecordDetailPage } from '../PatientRecordDetailPage';
import { PatientWalletsPage } from '../PatientWalletsPage';

const MOCK_PATIENT = {
  id: 'pat-1',
  userId: 'user-1',
  healthId: 'VL-NG-2026-0001',
  identityId: '0x' + '11'.repeat(32),
  facilityId: 'fac-1',
  dob: '1992-05-14T00:00:00.000Z',
  sex: 'FEMALE',
  bloodGroup: 'O+',
  genotype: 'AA',
  insurance: { provider: 'NHIA', policyNumber: 'NH-88421' },
  demographicsVersion: 1,
  emergencyProfile: {
    enabled: true,
    includeBloodGroup: true,
    includeGenotype: true,
    includeAllergies: true,
    includeChronicConditions: true,
    emergencyContact: { name: 'Tunde Adeyemi', relationship: 'Brother', phone: '+2348011112222' },
  },
  status: 'ACTIVE',
  pii: {
    firstName: 'Adaeze',
    lastName: 'Okafor',
    phone: '+2348022223333',
    email: 'adaeze@example.com',
  },
  shredded: false,
  delegates: [],
  createdAt: '2026-01-01T00:00:00.000Z',
};

const MOCK_WALLET_1 = {
  id: 'wal-1',
  address: '0x1234567890123456789012345678901234567890',
  type: 'SYSTEM_MANAGED' as const,
  status: 'ACTIVE' as const,
  isPrimary: true,
  label: 'VitaLedger Managed Wallet',
  linkTxHash: '0x' + 'aa'.repeat(32),
  linkedAt: '2026-01-01T00:00:00.000Z',
  lastUsedAt: '2026-02-01T00:00:00.000Z',
};

function renderWithProviders(ui: React.ReactElement, initialEntry = '/') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Patient Portal (Prompt 05)', () => {
  beforeEach(() => {
    setWebEnvForTests({ featureExternalWallets: false, chainId: 31337 });
    useAuthStore.getState().setSession('test-token', {
      id: 'user-1',
      email: 'adaeze@example.com',
      firstName: 'Adaeze',
      lastName: 'Okafor',
      role: Role.PATIENT,
      mfaEnabled: true,
      identityId: MOCK_PATIENT.identityId,
      facilityId: 'fac-1',
    });
    vi.spyOn(useMfaModalStore.getState(), 'requestReauth').mockResolvedValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setWebEnvForTests({ featureExternalWallets: false });
  });

  it('renders PatientDashboardPage with health summary, security checklist, and pending consent request', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/patients/me') return Promise.resolve({ data: { patient: MOCK_PATIENT } });
      if (url.startsWith('/records/patient/')) {
        return Promise.resolve({
          data: {
            items: [
              {
                id: 'rec-1',
                chainRecordId: '0x' + '22'.repeat(32),
                patientId: 'pat-1',
                facilityId: 'fac-1',
                authorId: 'doc-1',
                authorIdentityId: '0x' + '33'.repeat(32),
                recordType: 'AllergyIntolerance',
                scope: ConsentScope.ALLERGIES,
                version: 1,
                prevHash: '0x' + '00'.repeat(32),
                contentHash: '0x' + '44'.repeat(32),
                txHash: '0x' + '55'.repeat(32),
                anchorStatus: 'ANCHORED',
                encounterStatus: null,
                signedAt: null,
                amendReason: null,
                anchoredByIdentityId: null,
                signerAddress: MOCK_WALLET_1.address,
                status: 'ACTIVE',
                createdAt: '2026-02-01T10:00:00.000Z',
              },
            ],
          },
        });
      }
      if (url === '/consents/mine') return Promise.resolve({ data: { consents: [] } });
      if (url === '/consents/requests/mine') {
        return Promise.resolve({
          data: {
            requests: [
              {
                id: 'req-1',
                patientId: 'pat-1',
                requesterIdentityId: '0x' + '99'.repeat(32),
                requesterUserId: 'doc-1',
                facilityId: 'fac-1',
                scopeMask: ConsentScope.DEMOGRAPHICS | ConsentScope.LAB,
                purpose: 'Follow-up malaria blood smear review',
                status: 'PENDING',
                expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
                respondedAt: null,
                createdAt: '2026-02-02T09:00:00.000Z',
                requester: {
                  firstName: 'Chidi',
                  lastName: 'Eze',
                  role: 'DOCTOR',
                  email: 'chidi@luth.org',
                },
                facility: { id: 'fac-1', name: 'Lagos Teaching Hospital', code: 'LUTH' },
              },
            ],
          },
        });
      }
      if (url === '/audit/my-access') return Promise.resolve({ data: { logs: [] } });
      if (url === '/appointments') return Promise.resolve({ data: { items: [] } });
      if (url === '/wallets') return Promise.resolve({ data: { wallets: [MOCK_WALLET_1] } });
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<PatientDashboardPage />);

    expect(await screen.findByText(/Adaeze/i)).toBeInTheDocument();
    expect(screen.getByText(/O\+/)).toBeInTheDocument();
    expect(screen.getByText(/AA/)).toBeInTheDocument();
    expect(screen.getByText(/Follow-up malaria blood smear review/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve/i })).toBeInTheDocument();
  });

  it('renders PatientRecordDetailPage with version diffs and on-demand blockchain verification', async () => {
    const recV1 = {
      id: 'rec-v1',
      chainRecordId: '0x' + '22'.repeat(32),
      patientId: 'pat-1',
      facilityId: 'fac-1',
      authorId: 'doc-1',
      authorIdentityId: '0x' + '33'.repeat(32),
      recordType: 'MedicationRequest',
      scope: ConsentScope.MEDICATIONS,
      version: 1,
      prevHash: '0x' + '00'.repeat(32),
      contentHash: '0x' + '44'.repeat(32),
      txHash: '0x' + '55'.repeat(32),
      anchorStatus: 'ANCHORED' as const,
      encounterStatus: null,
      signedAt: null,
      amendReason: null,
      anchoredByIdentityId: null,
      signerAddress: MOCK_WALLET_1.address,
      status: 'ACTIVE',
      createdAt: '2026-02-01T10:00:00.000Z',
      payload: { medicationName: 'Amlodipine', dosage: '5mg' },
    };
    const recV2 = {
      ...recV1,
      id: 'rec-v2',
      version: 2,
      prevHash: recV1.contentHash,
      contentHash: '0x' + '66'.repeat(32),
      amendReason: 'Titrated dose after elevated BP reading',
      payload: { medicationName: 'Amlodipine', dosage: '10mg' },
    };

    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/records/rec-v2') return Promise.resolve({ data: { record: recV2 } });
      if (url === '/records/rec-v2/history') {
        return Promise.resolve({ data: { history: [recV1, recV2] } });
      }
      if (url === '/lookups/directory') {
        return Promise.resolve({
          data: {
            facilities: [
              {
                id: 'fac-1',
                name: 'Lagos Teaching Hospital',
                code: 'LUTH',
                type: 'TERTIARY',
                state: 'Lagos',
                identityId: '0x' + '77'.repeat(32),
                departments: [],
              },
            ],
            practitioners: [],
          },
        });
      }
      if (url === '/records/rec-v2/verify') {
        return Promise.resolve({
          data: {
            recordId: 'rec-v2',
            chainRecordId: recV2.chainRecordId,
            version: 2,
            status: 'VERIFIED',
            storedHash: recV2.contentHash,
            recomputedHash: recV2.contentHash,
            onChainMatch: true,
            txHash: recV2.txHash,
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(
      <Routes>
        <Route path="/portal/patient/records/:recordId" element={<PatientRecordDetailPage />} />
      </Routes>,
      '/portal/patient/records/rec-v2',
    );

    expect(await screen.findByText('Amlodipine')).toBeInTheDocument();
    expect(screen.getByText(/Titrated dose after elevated BP reading/i)).toBeInTheDocument();
    expect(screen.getByText('5mg')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Verify on blockchain/i }));
    expect(await screen.findByText(/Cryptographic Integrity/i)).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
  });

  it('hides Signing Wallet step in Consent Grant Wizard when flag is false and single wallet; shows it when flag is true', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/consents/mine') return Promise.resolve({ data: { consents: [] } });
      if (url === '/consents/requests/mine') return Promise.resolve({ data: { requests: [] } });
      if (url === '/wallets') return Promise.resolve({ data: { wallets: [MOCK_WALLET_1] } });
      if (url === '/lookups/directory') {
        return Promise.resolve({
          data: {
            facilities: [
              {
                id: 'fac-1',
                name: 'Lagos Teaching Hospital',
                code: 'LUTH',
                type: 'TERTIARY',
                state: 'Lagos',
                identityId: '0x' + '77'.repeat(32),
                departments: [],
              },
            ],
            practitioners: [],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    // Case 1: Flag OFF + 1 managed wallet
    const { unmount } = renderWithProviders(<PatientConsentPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Grant New Consent/i }));
    expect(screen.queryByText('Signing Wallet')).not.toBeInTheDocument();
    unmount();

    // Case 2: Flag ON
    setWebEnvForTests({ featureExternalWallets: true, chainId: 31337 });
    renderWithProviders(<PatientConsentPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Grant New Consent/i }));
    expect(screen.getByText('Signing Wallet')).toBeInTheDocument();
  });

  it('enforces feature flag, last-wallet unlink guard, and recovery cancel on PatientWalletsPage', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/wallets') return Promise.resolve({ data: { wallets: [MOCK_WALLET_1] } });
      if (url === '/wallets/activity') return Promise.resolve({ data: { activity: [] } });
      if (url === '/wallets/recovery/mine') {
        return Promise.resolve({
          data: {
            recoveries: [
              {
                id: 'recov-1',
                identityId: MOCK_PATIENT.identityId,
                newAddress: '0x9999999999999999999999999999999999999999',
                status: 'PENDING',
                executeAfter: new Date(Date.now() + 48 * 3600_000).toISOString(),
                txHash: null,
                createdAt: '2026-02-02T10:00:00.000Z',
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    // Flag OFF: no Link External Wallet button
    const { unmount } = renderWithProviders(<PatientWalletsPage />);
    expect(
      await screen.findByText(/Your VitaLedger wallet is created for you and used to sign consents/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Link External Wallet/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Unlink/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Cancel Recovery/i })).toBeInTheDocument();
    unmount();

    // Flag ON: Link External Wallet button appears
    setWebEnvForTests({ featureExternalWallets: true, chainId: 31337 });
    renderWithProviders(<PatientWalletsPage />);
    expect(await screen.findByRole('button', { name: /Link External Wallet/i })).toBeInTheDocument();
  });

  it('highlights BREAK_GLASS access entries and verifies Merkle proof on PatientAccessLogPage', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/audit/my-access') {
        return Promise.resolve({
          data: {
            logs: [
              {
                seq: 42,
                actorId: 'doc-2',
                actorIdentityId: '0x' + '88'.repeat(32),
                patientId: 'pat-1',
                recordId: null,
                action: 'BREAK_GLASS_ACCESS',
                scope: ConsentScope.ALLERGIES,
                outcome: 'SUCCESS',
                ip: '127.0.0.1',
                ua: 'Mozilla/5.0',
                signerAddress: null,
                merkleBatchId: 'batch-1',
                details: { accessMode: 'BREAK_GLASS' },
                createdAt: '2026-02-03T12:00:00.000Z',
                actor: {
                  firstName: 'Dr. Bola',
                  lastName: 'Sanni',
                  role: 'DOCTOR',
                  email: 'bola@luth.org',
                },
              },
            ],
          },
        });
      }
      if (url === '/audit/logs/42/proof') {
        return Promise.resolve({
          data: {
            seq: 42,
            merkleRoot: '0x' + 'ab'.repeat(32),
            proof: ['0x' + 'cd'.repeat(32)],
            verified: true,
            txHash: '0x' + 'ef'.repeat(32),
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<PatientAccessLogPage />);
    expect(await screen.findByText(/Emergency \(Break-Glass\) access/i)).toBeInTheDocument();

    const verifyButtons = screen.getAllByRole('button', { name: /Verify proof/i });
    const firstBtn = verifyButtons[0];
    if (!firstBtn) throw new Error('Expected verify button');
    fireEvent.click(firstBtn);

    await waitFor(() => {
      expect(screen.getAllByText(/Merkle proof verified/i).length).toBeGreaterThan(0);
    });
  });

  it('renders Emergency Card preview and Privacy & Data NDPR retention controls', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url) => {
      if (url === '/patients/me') return Promise.resolve({ data: { patient: MOCK_PATIENT } });
      if (url === '/audit/my-access') return Promise.resolve({ data: { logs: [] } });
      if (url === '/consents/mine') return Promise.resolve({ data: { consents: [] } });
      if (url === '/erasure-requests') return Promise.resolve({ data: { items: [] } });
      return Promise.resolve({ data: {} });
    });

    const { unmount } = renderWithProviders(<PatientEmergencyCardPage />);
    expect(await screen.findByText(/VITALEDGER EMERGENCY CARD/i)).toBeInTheDocument();
    expect(screen.getByText(/VL-NG-2026-0001/i)).toBeInTheDocument();
    unmount();

    renderWithProviders(<PatientPrivacyPage />);
    expect(await screen.findByText(/Download FHIR R4 JSON/i)).toBeInTheDocument();
    expect(screen.getByText(/Nigeria Data Protection Act/i)).toBeInTheDocument();
  });
});

import type * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Role } from '@vitaledger/shared';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/api/client';
import { setWebEnvForTests } from '@/config/env';
import { useAuthStore } from '@/stores/auth.store';
import { PatientConsentPage } from '../PatientConsentPage';
import { PatientWalletsPage } from '../PatientWalletsPage';

const MOCK_MANAGED_WALLET = {
  id: 'wal-managed-1',
  address: '0x1111111111111111111111111111111111111111',
  type: 'SYSTEM_MANAGED' as const,
  status: 'ACTIVE' as const,
  isPrimary: true,
  label: 'Primary Managed Wallet',
  chainId: 31337,
  linkTxHash: '0x' + 'aa'.repeat(32),
  linkedAt: '2026-01-01T00:00:00.000Z',
  lastUsedAt: '2026-02-01T00:00:00.000Z',
};

const MOCK_EXTERNAL_WALLET = {
  id: 'wal-ext-2',
  address: '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  type: 'EXTERNAL' as const,
  status: 'ACTIVE' as const,
  isPrimary: false,
  label: 'MetaMask External Wallet',
  chainId: 31337,
  linkTxHash: '0x' + 'bb'.repeat(32),
  linkedAt: '2026-01-15T00:00:00.000Z',
  lastUsedAt: '2026-02-02T00:00:00.000Z',
};

function renderPage(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('VITE_FEATURE_EXTERNAL_WALLETS Feature Flag Gate', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession('test-token', {
      id: 'user-1',
      email: 'patient01@demo.vitaledger.org',
      firstName: 'Adaeze',
      lastName: 'Okafor',
      role: Role.PATIENT,
      facilityId: 'fac-1',
      identityId: '0x' + '11'.repeat(32),
      mfaEnabled: true,
    });

    vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
      if (url === '/wallets') {
        return Promise.resolve({ data: { wallets: [MOCK_MANAGED_WALLET, MOCK_EXTERNAL_WALLET] } });
      }
      if (url === '/wallets/activity') {
        return Promise.resolve({ data: { activity: [] } });
      }
      if (url === '/wallets/recovery/mine') {
        return Promise.resolve({ data: { recoveries: [] } });
      }
      if (url === '/consents/mine') {
        return Promise.resolve({ data: { consents: [] } });
      }
      if (url === '/consents/requests/mine') {
        return Promise.resolve({ data: { requests: [] } });
      }
      if (url === '/patients/me') {
        return Promise.resolve({ data: { patient: { id: 'pat-1', delegates: [] } } });
      }
      return Promise.resolve({ data: {} });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setWebEnvForTests({ featureExternalWallets: false });
  });

  it('hides ALL external wallet linking UI when VITE_FEATURE_EXTERNAL_WALLETS=false', async () => {
    setWebEnvForTests({ featureExternalWallets: false, chainId: 31337 });
    renderPage(<PatientWalletsPage />);

    await waitFor(() => {
      expect(screen.getByText('Primary Managed Wallet')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /link external wallet/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/connect browser wallet/i)).not.toBeInTheDocument();
  });

  it('exposes external wallet linking UI when VITE_FEATURE_EXTERNAL_WALLETS=true', async () => {
    setWebEnvForTests({ featureExternalWallets: true, chainId: 31337 });
    renderPage(<PatientWalletsPage />);

    await waitFor(() => {
      expect(screen.getByText('Primary Managed Wallet')).toBeInTheDocument();
    });

    const linkBtn = screen.getByRole('button', { name: /link external wallet/i });
    expect(linkBtn).toBeInTheDocument();

    fireEvent.click(linkBtn);
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });

  it('hides Signing Wallet step on PatientConsentPage for managed-only user when flag is false, and shows it when true', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
      if (url === '/wallets') {
        return Promise.resolve({ data: { wallets: [MOCK_MANAGED_WALLET] } });
      }
      if (url === '/consents/mine') return Promise.resolve({ data: { consents: [] } });
      if (url === '/consents/requests/mine') return Promise.resolve({ data: { requests: [] } });
      if (url === '/patients/me') return Promise.resolve({ data: { patient: { id: 'pat-1', delegates: [] } } });
      return Promise.resolve({ data: {} });
    });

    setWebEnvForTests({ featureExternalWallets: false, chainId: 31337 });
    const { unmount } = renderPage(<PatientConsentPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /grant new consent/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /grant new consent/i }));

    // With flag OFF and managed-only wallet, no Signing Wallet choice step is exposed
    expect(screen.queryByText(/signing wallet/i)).not.toBeInTheDocument();
    unmount();

    // With flag ON, external wallet signing step is exposed
    setWebEnvForTests({ featureExternalWallets: true, chainId: 31337 });
    renderPage(<PatientConsentPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /grant new consent/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /grant new consent/i }));

    await waitFor(() => {
      expect(screen.getByText(/signing wallet/i)).toBeInTheDocument();
    });
  });
});


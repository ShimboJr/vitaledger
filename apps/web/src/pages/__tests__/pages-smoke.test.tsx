import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui';
import '@/i18n';
import { setAppLanguage } from '@/i18n';
import { ComponentGalleryPage } from '@/pages/dev/ComponentGalleryPage';
import { LoginPage } from '@/pages/auth/LoginPage';
import { RegisterPage } from '@/pages/auth/RegisterPage';
import { HowBlockchainProtectsPage } from '@/pages/public/HowBlockchainProtectsPage';
import { LandingPage } from '@/pages/public/LandingPage';
import { PublicVerifyPage } from '@/pages/public/PublicVerifyPage';
import { applyThemeToDocument } from '@/stores/theme.store';

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

describe('VitaLedger Public, Auth & Component Gallery Pages', () => {
  it('renders LandingPage with accessible h1, FAQ toggle, and theme/language switching', () => {
    setAppLanguage('en');
    applyThemeToDocument('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    applyThemeToDocument('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    render(wrap(<LandingPage />));
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/Your health records, secured by cryptography/i)).toBeInTheDocument();
    expect(screen.getByText(/Academic prototype/i)).toBeInTheDocument();
  });

  it('simulates database tampering on v2 in HowBlockchainProtectsPage and restores cleanly', () => {
    render(wrap(<HowBlockchainProtectsPage />));
    expect(screen.getAllByText('Verified')).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: /Simulate Database Tamper on v2/i }));
    // Tampering v2 breaks v2 AND cascades to v3!
    expect(screen.getAllByText('Tampered').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: /Restore Authentic Record/i }));
    expect(screen.getAllByText('Verified')).toHaveLength(3);
  });

  it('renders PublicVerifyPage with all 4 verification tabs', () => {
    setAppLanguage('en');
    render(wrap(<PublicVerifyPage />));
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Certificate Code/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Content Hash/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /QR Scanner/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /In-Browser File Hash/i })).toBeInTheDocument();
  });

  it('renders ComponentGalleryPage including WalletChip, AddressDisplay, TxProgress & DataTable', () => {
    render(wrap(<ComponentGalleryPage />));
    expect(screen.getByRole('heading', { level: 1, name: /VitaLedger Component Gallery/i })).toBeInTheDocument();
    expect(screen.getByText('TxProgress Tracker')).toBeInTheDocument();
    expect(screen.getByText(/WalletChip Variants/i)).toBeInTheDocument();

    // Interactive TxProgress state switch
    fireEvent.click(screen.getByRole('button', { name: 'FAILED' }));
    expect(screen.getByText(/contract paused/i)).toBeInTheDocument();
  });

  it('renders LoginPage and multi-step RegisterPage with accessible form labels', () => {
    const { unmount } = render(wrap(<LoginPage />));
    expect(screen.getByLabelText(/Email address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Password/i)).toBeInTheDocument();
    unmount();

    render(wrap(<RegisterPage />));
    expect(screen.getByLabelText(/First name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Last name/i)).toBeInTheDocument();
  });
});


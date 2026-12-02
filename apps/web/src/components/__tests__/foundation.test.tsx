import { fireEvent, render, screen } from '@testing-library/react';
import { ConsentScope } from '@vitaledger/shared';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import {
  AddressDisplay,
  ChainBadge,
  ScopePicker,
  TxProgress,
  WalletChip,
} from '@/components/blockchain';
import i18n, {
  formatHeight,
  formatTemperature,
  formatWeight,
  setAppLanguage,
} from '@/i18n';
import { computeFileSha256InBrowser } from '@/pages/public/PublicVerifyPage';

describe('VitaLedger Frontend Foundation Components & i18n', () => {
  it('renders ChainBadge integrity states, checksummed AddressDisplay, WalletChip, and TxProgress', () => {
    render(
      <MemoryRouter>
        <ChainBadge status="VERIFIED" />
        <ChainBadge status="PENDING" />
        <ChainBadge status="TAMPERED" />
        <ChainBadge status="NOT_ANCHORED" />
        <AddressDisplay address="0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" />
        <WalletChip
          address="0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266"
          type="SYSTEM_MANAGED"
          status="ACTIVE"
          isPrimary
        />
        <TxProgress status="CONFIRMED" label="Anchor Record" />
      </MemoryRouter>,
    );

    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByText('Pending anchor')).toBeInTheDocument();
    expect(screen.getByText('Tampered')).toBeInTheDocument();
    expect(screen.getByText('Not anchored')).toBeInTheDocument();
    expect(screen.getByText('Managed')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    // EIP-55 checksummed title
    expect(
      screen.getAllByTitle('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('toggles ScopePicker bitmask and flags SENSITIVE scope', () => {
    const onChange = vi.fn();
    render(<ScopePicker value={ConsentScope.DEMOGRAPHICS} onChange={onChange} />);

    expect(screen.getByText('SENSITIVE')).toBeInTheDocument();
    const labCheckbox = screen.getByLabelText('Lab Results');
    fireEvent.click(labCheckbox);
    expect(onChange).toHaveBeenCalledWith(ConsentScope.DEMOGRAPHICS | ConsentScope.LAB);
  });

  it('switches across all 4 languages (EN, FR, YO, HA) and formats metric/imperial units', () => {
    setAppLanguage('fr');
    expect(i18n.t('common.signIn')).toBe('Se connecter');
    setAppLanguage('yo');
    expect(i18n.t('common.signIn')).toBe('Wọlé');
    setAppLanguage('ha');
    expect(i18n.t('common.signIn')).toBe('Shiga');
    setAppLanguage('en');
    expect(i18n.t('common.signIn')).toBe('Sign in');

    expect(formatWeight(70, 'metric', 'en')).toBe('70 kg');
    expect(formatWeight(70, 'imperial', 'en')).toContain('lb');
    expect(formatHeight(175, 'metric', 'en')).toBe('175 cm');
    expect(formatHeight(175, 'imperial', 'en')).toContain('in');
    expect(formatTemperature(37, 'metric', 'en')).toBe('37 °C');
    expect(formatTemperature(37, 'imperial', 'en')).toContain('°F');
  });

  it('computes deterministic 0x-prefixed SHA-256 hash in-browser without uploading file', async () => {
    const data = new TextEncoder().encode('VitaLedger synthetic lab export');
    const mockFile = {
      name: 'lab.txt',
      size: data.byteLength,
      arrayBuffer: () => Promise.resolve(data.buffer),
    } as unknown as File;

    const hash = await computeFileSha256InBrowser(mockFile);
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
  });
});


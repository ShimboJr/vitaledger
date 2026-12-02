import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { ethers } from 'ethers';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/api/client';
import {
  AddressDisplay,
  ChainBadge,
  HashDisplay,
  WalletChip,
} from '@/components/blockchain';
import { ChainStatusIndicator } from '@/components/layout/controls';
import { DataTable, Dialog, DialogContent, Timeline } from '@/components/ui';
import i18n, { formatLocalDate, formatLocalTime, setAppLanguage } from '@/i18n';
import { toChecksumAddress } from '@/lib/eip55';

describe('Prompt 09 — UI Polish, Performance, Accessibility & i18n/RTL', () => {
  it('computes exact EIP-55 checksums without runtime ethers dependency', () => {
    const vectors = [
      '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
      '0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359',
      '0xdbf03b407c01e7cd3cbea99509d93f8dddc8c6fb',
      '0xd1220a0cf47c7b9be7a2e6ba89f429762e7b9adb',
      '0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc',
      '0x14dc79964da2c08b23698b3d3cc7ca32193d9955',
    ];
    for (const addr of vectors) {
      expect(toChecksumAddress(addr)).toBe(ethers.getAddress(addr));
    }
    expect(toChecksumAddress('not-an-address')).toBe('not-an-address');
  });

  it('exposes WCAG 2.2 AA screen-reader semantics and overflow protection on blockchain primitives', () => {
    render(
      <MemoryRouter>
        <div>
          <ChainBadge status="VERIFIED" />
          <ChainBadge status="TAMPERED" />
          <WalletChip
            address="0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc"
            type="EXTERNAL"
            status="ACTIVE"
            isPrimary
          />
          <HashDisplay hash={'0x' + 'ab'.repeat(32)} label="Hash" />
          <AddressDisplay address="0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc" />
        </div>
      </MemoryRouter>,
    );

    expect(screen.getAllByText(/Record integrity status:/i).length).toBe(2);
    expect(
      screen.getByRole('group', { name: /External primary wallet 0x9965/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy hash/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /copy wallet address/i }).length).toBe(2);
  });

  it('renders DialogContent as mobile bottom sheet (<640px) and centered modal (>=640px)', () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent title="Consent Confirmation" description="Review scopes before signing.">
          <p>Dialog body</p>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('bottom-0');
    expect(dialog.className).toContain('rounded-t-[16px]');
    expect(dialog.className).toContain('sm:top-1/2');
    expect(dialog.className).toContain('sm:rounded-card');
  });

  it('supports aria-sort and windowed virtualization on large DataTable & Timeline lists', () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({
      id: `row-${String(i + 1)}`,
      name: `Patient ${String(i + 1).padStart(3, '0')}`,
      score: i + 1,
    }));

    render(
      <div>
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          virtualize
          columns={[
            { key: 'name', header: 'Name', sortable: true, sortValue: (r) => r.name, render: (r) => r.name },
            { key: 'score', header: 'Score', sortable: true, sortValue: (r) => r.score, render: (r) => r.score },
          ]}
        />
        <Timeline
          items={Array.from({ length: 80 }, (_, i) => ({
            id: `tl-${String(i)}`,
            title: `Event ${String(i)}`,
            timestamp: '02 Dec 2026',
          }))}
        />
      </div>,
    );

    // Virtualized DataTable renders bounded slice instead of all 120 table rows
    const renderedTableRows = document.querySelectorAll('tbody tr');
    expect(renderedTableRows.length).toBeLessThan(40);

    // Sortable header exposes aria-sort state transitions
    const nameHeader = screen.getByRole('columnheader', { name: /name/i });
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(screen.getByRole('button', { name: /name/i }));
    expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(screen.getByRole('button', { name: /name/i }));
    expect(nameHeader).toHaveAttribute('aria-sort', 'descending');

    // Virtualized Timeline renders bounded slice instead of all 80 entries
    const renderedTimelineItems = document.querySelectorAll('ol li');
    expect(renderedTimelineItems.length).toBeLessThan(30);
  });

  it('announces chain status via aria-live polite region and formats localized dates/times across en/fr/yo/ha', () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        ready: true,
        db: 'ok',
        chain: { connected: true, chainId: 31337, blockNumber: 42 },
      },
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ChainStatusIndicator />
      </QueryClientProvider>,
    );

    const statusRegion = screen.getByRole('status');
    expect(statusRegion).toHaveAttribute('aria-live', 'polite');

    const sampleIso = '2026-12-01T14:30:00.000Z';
    for (const lang of ['en', 'fr', 'yo', 'ha'] as const) {
      setAppLanguage(lang);
      expect(i18n.language).toBe(lang);
      expect(formatLocalDate(sampleIso, lang, true)).not.toBe('—');
      expect(formatLocalTime(sampleIso, lang)).not.toBe('—');
    }
    setAppLanguage('en');
  });
});


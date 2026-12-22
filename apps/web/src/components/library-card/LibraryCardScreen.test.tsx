import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LibraryCardDto } from '@library/contracts';
import { ToastProvider } from '../ui/Toast';
import { QueryClientProvider } from '@tanstack/react-query';
import { testQueryClient } from '../../test/queryTestUtils';
import { LibraryCardScreen } from './LibraryCardScreen';
import { cardQrDataUrl } from './cardQr';
import { OfflineCards } from './OfflineCards';
import { clearSavedCards, savedCards } from './savedCards';
import { api } from '../../api/client';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: { organization: { organizationId: 'org-1' } },
    currentLibrary: { libraryId: 'lib-1' },
  }),
}));

const card = (cardNumber: string): LibraryCardDto => ({
  cardNumber,
  issuedAt: '2026-01-02T00:00:00.000Z',
  libraryId: 'lib-1',
  libraryName: 'Branch One',
  branding: { displayName: null, accent: null, logo: null },
  holderName: 'Ada Reader',
  role: 'READER',
  status: 'ACTIVE',
  memberSince: '2025-06-01T00:00:00.000Z',
});

const renderScreen = () =>
  render(
    <QueryClientProvider client={testQueryClient()}>
    <ToastProvider>
      <LibraryCardScreen />
    </ToastProvider>
    </QueryClientProvider>,
  );

describe('LibraryCardScreen', () => {
  beforeEach(() => {
    vi.spyOn(api.libraryCard, 'getMine').mockResolvedValue(card('7K3QD-X9M2A'));
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("shows the member's card with a scannable QR code", async () => {
    renderScreen();
    expect(await screen.findByText('7K3QD-X9M2A')).toBeTruthy();
    expect(screen.getByText('Ada Reader')).toBeTruthy();
    expect(screen.getByText('Branch One')).toBeTruthy();
    const qr = await screen.findByAltText('QR code for card number 7K3QD-X9M2A');
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(api.libraryCard.getMine).toHaveBeenCalledWith('org-1', 'lib-1');
  });

  it('also carries a Code 128 barcode of the card number, for handheld scanners', async () => {
    renderScreen();
    const barcode = await screen.findByRole('img', { name: 'Barcode 7K3QD-X9M2A' });
    expect(barcode.querySelectorAll('rect').length).toBeGreaterThan(20);
  });

  it('keeps the card on this device, to show when the server cannot be reached', async () => {
    renderScreen();
    await waitFor(() => expect(savedCards()['lib-1']?.qrSrc).toMatch(/^data:image/));
    cleanup();

    vi.spyOn(api.libraryCard, 'getMine').mockRejectedValue(new Error('No connection'));
    renderScreen();
    expect(screen.getByText('7K3QD-X9M2A')).toBeTruthy();
    cleanup();

    render(<OfflineCards />);
    expect(screen.getByAltText('QR code for card number 7K3QD-X9M2A')).toBeTruthy();
    cleanup();

    clearSavedCards();
    expect(render(<OfflineCards />).container.innerHTML).toBe('');
  });

  it('explains when the user has no card for this library', async () => {
    vi.spyOn(api.libraryCard, 'getMine').mockRejectedValue(
      new Error('You have no library card for this library (you are not a member of it).'),
    );
    renderScreen();
    expect(await screen.findByText('No card for this library')).toBeTruthy();
  });

  it('reissues a lost card only after confirmation', async () => {
    const reissue = vi.spyOn(api.libraryCard, 'reissueMine').mockResolvedValue(card('ABCDE-12345'));
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: /Lost your card/ }));
    expect(reissue).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Issue new card' }));
    await waitFor(() => expect(reissue).toHaveBeenCalledWith('org-1', 'lib-1'));
    expect(await screen.findByText('ABCDE-12345')).toBeTruthy();
  });
});

describe('cardQrDataUrl', () => {
  it('encodes the card number as an SVG QR code', async () => {
    const url = await cardQrDataUrl('7K3QD-X9M2A');
    const svg = decodeURIComponent(url.replace(/^data:image\/svg\+xml;charset=utf-8,/, ''));
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain('<path');
  });
});

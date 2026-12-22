import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import { ApiError } from '../../api/network';
import { withProviders } from '../../test/queryTestUtils';
import { KioskScreen } from './KioskScreen';

const reader = { firstName: 'Asha', loansOut: 1, loanLimit: 5, blocked: null };

describe('KioskScreen', () => {
  const scan = (label: string, text: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
    fireEvent.submit(screen.getByLabelText(label).closest('form')!);
  };
  const open = async () => {
    render(withProviders(<KioskScreen />));
    await screen.findByText('Borrow your books here');
  };
  beforeEach(() => {
    vi.spyOn(api.kiosk, 'session').mockResolvedValue({
      libraryName: 'Branch One',
      timezone: 'Asia/Kolkata',
      branding: { displayName: null, accent: null, logo: null },
    });
    vi.spyOn(api.kiosk, 'reader').mockResolvedValue(reader);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('borrows each scanned book, and carries on after one that fails', async () => {
    const checkout = vi
      .spyOn(api.kiosk, 'checkout')
      .mockRejectedValueOnce(new ApiError('That copy is on hold for another reader', 'http', 409))
      .mockResolvedValueOnce({ title: 'Dune', barcode: 'CP-2', dueAt: '2027-01-10T06:30:00Z' });
    await open();
    scan('Library card number', ' ABCDE-12345 ');
    await screen.findByText('Hello, Asha');
    scan('Book barcode', 'CP-1');
    expect((await screen.findByRole('alert')).textContent).toBe('That copy is on hold for another reader');
    scan('Book barcode', 'CP-2');
    expect((await screen.findByLabelText('Borrowed now')).textContent).toContain('Due 10 Jan 2027');
    expect(checkout).toHaveBeenLastCalledWith('ABCDE-12345', 'CP-2');
    expect(screen.getByText('2 of 5 books out')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "I'm done" }));
    fireEvent.click(await screen.findByRole('button', { name: 'Finish' }));
    expect(screen.getByLabelText('Library card number')).toBeTruthy();
  });

  it('says why a reader is blocked and takes no books', async () => {
    vi.spyOn(api.kiosk, 'reader').mockResolvedValue({ ...reader, blocked: 'There are fines to settle.' });
    await open();
    scan('Library card number', 'ABCDE-12345');
    expect(await screen.findByText('There are fines to settle.')).toBeTruthy();
    expect(screen.queryByLabelText('Book barcode')).toBeNull();
  });

  it('clears the reader away after a minute of no use, unless someone is still there', async () => {
    await open();
    scan('Library card number', 'ABCDE-12345');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await screen.findByText('Hello, Asha');
    await act(() => vi.advanceTimersByTimeAsync(50_000));
    fireEvent.pointerDown(screen.getByRole('button', { name: "I'm still here" }));
    await act(() => vi.advanceTimersByTimeAsync(50_000));
    expect(screen.getByText('Hello, Asha')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(screen.queryByText('Hello, Asha')).toBeNull();
    expect(screen.getByText('Borrow your books here')).toBeTruthy();
  });

  it('offers sign-in once kiosk mode has been ended elsewhere', async () => {
    vi.spyOn(api.kiosk, 'session').mockRejectedValue(new ApiError('Kiosk mode has ended on this device.', 'http', 401));
    render(withProviders(<KioskScreen />));
    await waitFor(() => expect(screen.getByText('Kiosk mode has ended')).toBeTruthy());
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LibraryCardLookupDto, LoanStatus } from '@library/contracts';
import { CardLookupPanel, CardScanForm } from './CardLookupPanel';
import { api } from '../../api/client';

const member: LibraryCardLookupDto = {
  cardNumber: '7K3QD-X9M2A',
  userId: 'user-a',
  holderName: 'Ada Reader',
  email: 'ada@example.test',
  role: 'READER',
  status: 'ACTIVE',
  memberSince: '2025-06-01T00:00:00.000Z',
  activeLoans: [
    {
      loanId: 'loan-1',
      bookTitle: 'Dune',
      barcode: 'CP-00121',
      dueAt: '2000-01-01T00:00:00.000Z',
      status: LoanStatus.ACTIVE,
      readerUserId: 'user-a',
    } as any,
  ],
  activeReservations: [],
  wallet: { balance: 250, currencyCode: 'INR' },
  plan: null,
  outstandingFines: 30,
};

describe('CardScanForm', () => {
  afterEach(cleanup);

  it('looks up on Enter, which is how USB barcode scanners finish a scan', () => {
    const onSubmit = vi.fn();
    render(<CardScanForm onSubmit={onSubmit} loading={false} />);
    const input = screen.getByLabelText('Library card number');
    fireEvent.change(input, { target: { value: '7k3qd x9m2a' } });
    fireEvent.submit(input.closest('form')!);
    expect(onSubmit).toHaveBeenCalledWith('7k3qd x9m2a');
  });

  it('inside another form, Enter looks up the card without submitting that form', () => {
    const onSubmit = vi.fn();
    const outerSubmit = vi.fn((e) => e.preventDefault());
    render(
      <form onSubmit={outerSubmit}>
        <CardScanForm insideForm onSubmit={onSubmit} loading={false} />
        <button type="submit">Complete checkout</button>
      </form>,
    );
    const input = screen.getByLabelText('Library card number');
    fireEvent.change(input, { target: { value: '7K3QD-X9M2A' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(outerSubmit).not.toHaveBeenCalled();
  });
});

describe('CardLookupPanel', () => {
  afterEach(cleanup);

  it("shows the scanned member's account and hands them to checkout", async () => {
    vi.spyOn(api.libraryCard, 'lookup').mockResolvedValue(member);
    const onCheckout = vi.fn();
    render(<CardLookupPanel orgId="org-1" libraryId="lib-1" onCheckoutForReader={onCheckout} onAssessFineForReader={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Library card number'), { target: { value: '7K3QD-X9M2A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));

    expect(await screen.findByText('Ada Reader')).toBeTruthy();
    expect(api.libraryCard.lookup).toHaveBeenCalledWith('org-1', 'lib-1', '7K3QD-X9M2A');
    expect(screen.getByText('Dune')).toBeTruthy();
    expect(screen.getByText(/Overdue since/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Check out to Ada/ }));
    expect(onCheckout).toHaveBeenCalledWith({ userId: 'user-a', name: 'Ada Reader', cardNumber: '7K3QD-X9M2A' });
  });

  it('shows why a lookup failed', async () => {
    vi.spyOn(api.libraryCard, 'lookup').mockRejectedValue(new Error('No member of this library has that card number.'));
    render(<CardLookupPanel orgId="org-1" libraryId="lib-1" onCheckoutForReader={vi.fn()} onAssessFineForReader={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Library card number'), { target: { value: '00000-00000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    expect((await screen.findByRole('alert')).textContent).toContain('No member of this library has that card number.');
  });
});

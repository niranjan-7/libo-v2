import React, { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../../api/client';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { FormField, TextInput } from '../../ui/Input';
import { useToast } from '../../ui/Toast';
import { CameraScanButton } from '../../scanner/CameraScanner';
import { CardScanForm, useCardLookup } from '../CardLookupPanel';
import { ConditionFields, useConditionRecord } from './ConditionFields';
import { useDeskIds, useRefreshDesk } from './queries';
import { useUndoToast } from './useUndoToast';
import { formatDate } from '../../../lib/dates';
import { offerReceipt } from '../../../lib/receipts';

/** What the checkout dialog opens with (e.g. from a card scan or a ready hold). */
export interface CheckoutPrefill {
  barcode?: string;
  readerId?: string;
  readerLabel?: string;
  reservationId?: string;
}

export const CheckoutDialog: React.FC<{ isOpen: boolean; prefill: CheckoutPrefill; onClose: () => void }> = ({
  isOpen,
  prefill,
  onClose,
}) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const showUndo = useUndoToast();
  const [barcode, setBarcode] = useState('');
  const [readerId, setReaderId] = useState('');
  const [readerLabel, setReaderLabel] = useState('');
  const [reservationId, setReservationId] = useState('');
  const { record, setRecord, reset, body, sendPhoto } = useConditionRecord();
  const resetRef = useRef(reset);
  resetRef.current = reset;

  useEffect(() => {
    if (!isOpen) return;
    setBarcode(prefill.barcode ?? '');
    setReaderId(prefill.readerId ?? '');
    setReaderLabel(prefill.readerLabel ?? '');
    setReservationId(prefill.reservationId ?? '');
    resetRef.current();
  }, [isOpen, prefill]);

  const checkout = useMutation({
    mutationFn: () =>
      api.circulation.checkout(orgId!, libraryId!, {
        barcode: barcode.trim(),
        readerUserId: readerId.trim(),
        reservationId: reservationId.trim() || undefined,
        ...body,
      }),
    onSuccess: async (loan) => {
      await sendPhoto(loan.copyId, loan.conditionEntryId);
      showUndo(
        `Book "${loan.bookTitle}" checked out! Due on ${formatDate(loan.dueAt)}`,
        'success',
        () => api.circulation.undoCheckout(orgId!, libraryId!, loan.loanId),
        `Checkout of "${loan.bookTitle}" undone.`,
      );
      onClose();
      refresh();
      offerReceipt({ title: 'Borrowed', group: `out-${loan.readerUserId}`, line: { text: loan.bookTitle, detail: `Due back ${formatDate(loan.dueAt)}` } });
    },
    onError: (err: Error) => showToast(err.message || 'Checkout failed', 'error'),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcode.trim() || !readerId.trim()) {
      showToast("Scan a copy barcode and the borrower's library card", 'error');
      return;
    }
    checkout.mutate();
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Walk-in Book Checkout"
      description="Atomically creates an active loan, sets copy status to LOANED, and fulfills linked reservations."
    >
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '16px' }}>
        <FormField label="Physical Copy Barcode" required hint="e.g. CP-00121">
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <TextInput
              placeholder="Scan or enter copy barcode..."
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              autoFocus
              style={{ flex: 1 }}
            />
            <CameraScanButton kind="copy" label="Scan the copy's barcode with the camera" onScanned={setBarcode} />
          </div>
        </FormField>

        <CheckoutBorrowerField
          orgId={orgId}
          libraryId={libraryId}
          readerLabel={readerId ? readerLabel || readerId : ''}
          onPick={(userId, label) => {
            setReaderId(userId);
            setReaderLabel(label);
          }}
        />

        <FormField label="Linked Reservation ID (Optional)" hint="Leave blank for walk-in checkout">
          <TextInput
            placeholder="Optional reservation UUID..."
            value={reservationId}
            onChange={(e) => setReservationId(e.target.value)}
          />
        </FormField>

        <details>
          <summary style={{ cursor: 'pointer', fontSize: '13px', fontWeight: 650 }}>Record its condition (optional)</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '12px' }}>
            <ConditionFields id="checkout" label="How does it look?" record={record} onChange={setRecord} />
          </div>
        </details>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
          <Button variant="secondary" onClick={onClose} type="button">
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={checkout.isPending}>
            {checkout.isPending ? 'Processing...' : 'Complete Checkout'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

/** Checkout dialog: who is borrowing. Scan their card, or keep the reader already chosen. */
export const CheckoutBorrowerField: React.FC<{
  orgId?: string;
  libraryId?: string;
  readerLabel: string;
  onPick: (userId: string, label: string) => void;
}> = ({ orgId, libraryId, readerLabel, onPick }) => {
  const { error, loading, lookup } = useCardLookup(orgId, libraryId);

  if (readerLabel) {
    return (
      <FormField label="Borrower" required>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            padding: '9px 12px',
            border: '1px solid var(--border)',
            borderRadius: '10px',
            background: 'var(--canvas)',
          }}
        >
          <strong style={{ fontSize: '13px' }}>{readerLabel}</strong>
          <Button type="button" size="sm" variant="ghost" onClick={() => onPick('', '')}>
            Change
          </Button>
        </div>
      </FormField>
    );
  }

  return (
    <FormField label="Borrower's library card" required hint="Scan the card's QR code or type its number">
      <CardScanForm
        insideForm
        label="Borrower's library card"
        loading={loading}
        onSubmit={async (cardNumber) => {
          const found = await lookup(cardNumber);
          if (found) onPick(found.userId, `${found.holderName} · card ${found.cardNumber}`);
        }}
      />
      {error && (
        <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '12px', marginTop: '6px' }}>
          {error}
        </div>
      )}
    </FormField>
  );
};

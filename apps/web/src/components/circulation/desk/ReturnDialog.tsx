import React, { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CopyCondition, LoanDto } from '@library/contracts';
import { api } from '../../../api/client';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { FormField, TextInput } from '../../ui/Input';
import { ConditionFields, useConditionRecord } from './ConditionFields';
import { useToast } from '../../ui/Toast';
import { CameraScanButton } from '../../scanner/CameraScanner';
import { useCirculationPolicy, useDeskIds, useRefreshDesk } from './queries';
import { useUndoToast } from './useUndoToast';
import { offerReceipt } from '../../../lib/receipts';

export const ReturnDialog: React.FC<{ isOpen: boolean; barcode: string; onClose: () => void }> = ({
  isOpen,
  barcode: initialBarcode,
  onClose,
}) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const showUndo = useUndoToast();
  const [barcode, setBarcode] = useState('');
  const { record, setRecord, reset, body, sendPhoto } = useConditionRecord();
  const [worse, setWorse] = useState<{ loan: LoanDto; fee: number } | null>(null);
  const currency = useCirculationPolicy().data?.currencyCode ?? 'INR';
  const resetRef = useRef(reset);
  resetRef.current = reset;
  const [replace, setReplace] = useState(false);
  const mayReplace = record.condition === CopyCondition.DAMAGED || record.condition === CopyCondition.MINOR_WEAR;

  useEffect(() => {
    if (!isOpen) return;
    setBarcode(initialBarcode);
    setReplace(false);
    setWorse(null);
    resetRef.current();
  }, [isOpen, initialBarcode]);

  const returnCopy = useMutation({
    mutationFn: () => api.circulation.returnCopy(orgId!, libraryId!, {
        barcode: barcode.trim(),
        ...body,
        ...(replace && mayReplace ? { requestReplacement: true } : {}),
      }),
    onSuccess: async (res) => {
      await sendPhoto(res.copyId, res.conditionEntryId);
      const message = res.nextReservation
        ? `Book returned! Copy assigned to waitlisted reservation #${res.nextReservation.reservationId.slice(0, 8)}. Ready to place on hold shelf.`
        : `Book returned successfully. Status: ${res.copyStatus}`;
      const variant = res.nextReservation ? 'info' : 'success';
      const loan = res.loan;
      if (loan) {
        showUndo(
          message,
          variant,
          () => api.circulation.undoReturn(orgId!, libraryId!, loan.loanId),
          `Return undone. "${loan.bookTitle}" is on loan again.`,
        );
      } else {
        showToast(message, variant); // it wasn't on loan, so there is nothing to undo
      }
      if (loan && res.damageFee) setWorse({ loan, fee: res.damageFee });
      else onClose();
      refresh();
      if (loan) offerReceipt({ title: 'Returned', group: `in-${loan.readerUserId}`, line: { text: loan.bookTitle, detail: loan.barcode } });
    },
    onError: (err: Error) => showToast(err.message || 'Return failed', 'error'),
  });
  const charge = useMutation({
    mutationFn: (loanId: string) => api.fines.chargeDamageFee(orgId!, libraryId!, loanId),
    onSuccess: (fine) => {
      showToast(`Damage fee of ${currency} ${fine.amount.toFixed(2)} charged.`, 'success');
      onClose();
      refresh();
    },
    onError: (err: Error) => showToast(err.message || "The fee couldn't be charged", 'error'),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcode.trim()) {
      showToast('Barcode is required', 'error');
      return;
    }
    returnCopy.mutate();
  };

  if (isOpen && worse) {
    return (
      <Dialog isOpen onClose={onClose} title="This copy came back worse" description={worse.loan.bookTitle}>
        <p style={{ margin: '12px 0 18px', fontSize: '14px' }}>
          The return is done. Charge the reader the damage fee of {currency} {worse.fee.toFixed(2)}?
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button onClick={onClose}>No charge</Button>
          <Button variant="primary" disabled={charge.isPending} onClick={() => charge.mutate(worse.loan.loanId)}>
            {charge.isPending ? 'Charging...' : `Charge ${currency} ${worse.fee.toFixed(2)}`}
          </Button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Physical Copy Return"
      description="Closes active loan, updates copy condition, and checks next reservation in FIFO queue."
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
            <CameraScanButton kind="copy" label="Scan the returned copy's barcode with the camera" onScanned={setBarcode} />
          </div>
        </FormField>
        <ConditionFields id="return" label="How does it look?" record={record} onChange={setRecord} />
        {mayReplace && (
          <label className="check-row">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
            Ask for this copy to be replaced
          </label>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
          <Button variant="secondary" onClick={onClose} type="button">
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={returnCopy.isPending}>
            {returnCopy.isPending ? 'Processing...' : 'Complete Return'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

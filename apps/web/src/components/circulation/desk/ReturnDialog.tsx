import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CopyCondition } from '@library/contracts';
import { api } from '../../../api/client';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { FormField, Select, TextInput } from '../../ui/Input';
import { useToast } from '../../ui/Toast';
import { CameraScanButton } from '../../scanner/CameraScanner';
import { useDeskIds, useRefreshDesk } from './queries';
import { useUndoToast } from './useUndoToast';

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
  const [condition, setCondition] = useState<CopyCondition>(CopyCondition.GOOD);
  const [replace, setReplace] = useState(false);
  const mayReplace = condition === CopyCondition.DAMAGED || condition === CopyCondition.MINOR_WEAR;

  useEffect(() => {
    if (!isOpen) return;
    setBarcode(initialBarcode);
    setReplace(false);
  }, [isOpen, initialBarcode]);

  const returnCopy = useMutation({
    mutationFn: () => api.circulation.returnCopy(orgId!, libraryId!, {
        barcode: barcode.trim(),
        condition,
        ...(replace && mayReplace ? { requestReplacement: true } : {}),
      }),
    onSuccess: (res) => {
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
      onClose();
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Return failed', 'error'),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcode.trim()) {
      showToast('Barcode is required', 'error');
      return;
    }
    returnCopy.mutate();
  };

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
        <FormField label="Inspected Copy Condition" required>
          <Select value={condition} onChange={(e) => setCondition(e.target.value as CopyCondition)}>
            <option value={CopyCondition.NEW}>NEW (Like new condition)</option>
            <option value={CopyCondition.GOOD}>GOOD (Standard wear)</option>
            <option value={CopyCondition.MINOR_WEAR}>MINOR WEAR (Acceptable)</option>
            <option value={CopyCondition.DAMAGED}>DAMAGED (Requires fee / repair)</option>
          </Select>
        </FormField>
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

import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { FineDto, FineType } from '@library/contracts';
import { api } from '../../../api/client';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { FormField, Select, TextInput } from '../../ui/Input';
import { useToast } from '../../ui/Toast';
import { useDeskIds, useRefreshDesk } from './queries';
import { useUndoToast } from './useUndoToast';
import { readerLabel } from './readerLabel';

const formStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '16px' };
const actionsStyle: React.CSSProperties = { display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' };

export const AssessFineDialog: React.FC<{
  isOpen: boolean;
  readerId: string;
  currency: string;
  onClose: () => void;
}> = ({ isOpen, readerId: initialReaderId, currency, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const [readerId, setReaderId] = useState('');
  const [fineType, setFineType] = useState<FineType>(FineType.DAMAGE_FEE);
  const [amount, setAmount] = useState('100');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setReaderId(initialReaderId);
    setNotes('');
  }, [isOpen, initialReaderId]);

  const assess = useMutation({
    mutationFn: (value: number) =>
      api.fines.createManualFine(orgId!, libraryId!, {
        readerUserId: readerId.trim(),
        fineType,
        amount: value,
        notes: notes.trim() || undefined,
      }),
    onSuccess: (_d, value) => {
      showToast(`Fine assessed successfully (${currency} ${value.toFixed(2)})`, 'success');
      onClose();
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Failed to assess fine', 'error'),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = parseFloat(amount);
    if (!readerId.trim() || isNaN(value) || value <= 0) {
      showToast('Reader ID and a positive amount are required', 'error');
      return;
    }
    assess.mutate(value);
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Assess Member Fine / Fee"
      description="Records an UNPAID fine liability on reader account. Can be settled from reader wallet."
    >
      <form onSubmit={submit} style={formStyle}>
        <FormField label="Reader User ID" required hint="Central reader UUID">
          <TextInput placeholder="Paste reader UUID..." value={readerId} onChange={(e) => setReaderId(e.target.value)} autoFocus />
        </FormField>
        <FormField label="Fine / Fee Category" required>
          <Select value={fineType} onChange={(e) => setFineType(e.target.value as FineType)}>
            <option value={FineType.DAMAGE_FEE}>Damage Fee (Cover, spine, or pages torn)</option>
            <option value={FineType.LOST_ITEM}>Lost Book Fee (Replacement cost charge)</option>
            <option value={FineType.MANUAL_CHARGE}>Manual Charge (Administrative / service fee)</option>
          </Select>
        </FormField>
        <FormField label={`Fee Amount (${currency})`} required>
          <TextInput type="number" step="1" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormField>
        <FormField label="Assessment Notes & Rationale">
          <TextInput placeholder="e.g. Spine damage noticed on return" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </FormField>
        <div style={actionsStyle}>
          <Button variant="secondary" onClick={onClose} type="button">
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={assess.isPending}>
            {assess.isPending ? 'Recording...' : 'Assess Fine'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

/** Waives one fine, or several for the same reason. */
export const WaiveFineDialog: React.FC<{ fines: FineDto[]; currency: string; onClose: () => void }> = ({
  fines,
  currency,
  onClose,
}) => {
  const [fine] = fines;
  const many = fines.length > 1;
  const total = fines.reduce((sum, f) => sum + f.outstandingAmount, 0);
  const readers = new Set(fines.map((f) => f.readerUserId)).size;
  const showUndo = useUndoToast();
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (fines.length > 0) setReason('');
  }, [fines]);

  const waive = useMutation({
    mutationFn: async () => {
      const fineIds = fines.map((f) => f.fineId);
      await api.fines.waiveFines(orgId!, libraryId!, { fineIds, reason: reason.trim() });
      return fineIds;
    },
    onSuccess: (fineIds) => {
      showUndo(
        fineIds.length === 1
          ? 'Fine waived and recorded in system audit logs'
          : `${fineIds.length} fines waived and recorded in system audit logs`,
        'success',
        () => api.fines.undoWaive(orgId!, libraryId!, fineIds),
        fineIds.length === 1 ? 'Waiver undone. The fine is owed again.' : 'Waivers undone. The fines are owed again.',
      );
      onClose();
      refresh();
    },
    onError: (err: Error) => showToast(err.message || 'Failed to waive fine', 'error'),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      showToast('A mandatory non-empty waiver reason is required', 'error');
      return;
    }
    waive.mutate();
  };

  return (
    <Dialog
      isOpen={!!fine}
      onClose={onClose}
      title={many ? `Waive ${fines.length} Fines` : 'Waive Fine Debt'}
      description="Waiving an assessed fine requires a non-empty audit rationale. Written to system audit logs."
    >
      <form onSubmit={submit} style={formStyle}>
        {fine && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '8px',
              background: 'var(--canvas-subtle)',
              border: '1px solid var(--border)',
              fontSize: '13px',
            }}
          >
            <div>
              <strong>{many ? 'Fines:' : 'Fine:'}</strong> {many ? fines.length : fine.fineType.replace(/_/g, ' ')}
            </div>
            <div>
              <strong>Outstanding Amount:</strong> {currency} {total.toFixed(2)}
            </div>
            <div>
              <strong>{readers > 1 ? 'Readers:' : 'Reader:'}</strong> {readers > 1 ? readers : readerLabel(fine)}
            </div>
          </div>
        )}
        <FormField label="Mandatory Waiver Reason" required hint="Must provide an audit reason for waiver">
          <TextInput
            placeholder="e.g. First-time goodwill waiver granted by branch manager"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoFocus
          />
        </FormField>
        <div style={actionsStyle}>
          <Button variant="secondary" onClick={onClose} type="button">
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={waive.isPending}>
            {waive.isPending ? 'Waiving...' : 'Confirm Waiver'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

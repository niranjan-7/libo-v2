import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CopyCondition, CopyStatus, UpdateCopiesRequest } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, TextInput } from '../ui/Input';
import { useToast } from '../ui/Toast';
import { useDeskIds, useRefreshDesk } from '../circulation/desk/queries';

type Change = 'LOST' | 'WITHDRAWN' | 'AVAILABLE' | 'condition' | 'shelf' | 'reference' | 'lend';

const CHANGES: { value: Change; label: string }[] = [
  { value: 'LOST', label: 'Mark as lost' },
  { value: 'WITHDRAWN', label: 'Withdraw from the collection' },
  { value: 'AVAILABLE', label: 'Put back in circulation' },
  { value: 'condition', label: 'Change condition' },
  { value: 'shelf', label: 'Move to a shelf' },
  { value: 'reference', label: 'Read in the library only' },
  { value: 'lend', label: 'Lend again' },
];
const CONDITIONS = [
  { value: CopyCondition.NEW, label: 'New' },
  { value: CopyCondition.GOOD, label: 'Good' },
  { value: CopyCondition.MINOR_WEAR, label: 'Minor wear' },
  { value: CopyCondition.DAMAGED, label: 'Damaged' },
];
const copyCount = (n: number) => `${n} ${n === 1 ? 'copy' : 'copies'}`;

/** One change for every selected copy. The server makes all of it or none of it. */
export const CopyBatchDialog: React.FC<{
  isOpen: boolean;
  copies: { copyId: string }[];
  onClose: () => void;
  onDone: () => void;
}> = ({ isOpen, copies, onClose, onDone }) => {
  const { orgId, libraryId } = useDeskIds();
  const refresh = useRefreshDesk();
  const { showToast } = useToast();
  const [change, setChange] = useState<Change>('LOST');
  const [condition, setCondition] = useState<CopyCondition>(CopyCondition.GOOD);
  const [shelfId, setShelfId] = useState('');
  const [reason, setReason] = useState('');

  const shelves = useQuery({
    queryKey: ['shelves', orgId, libraryId],
    queryFn: ({ signal }) => withSignal(signal, () => api.inventory.getShelves(orgId!, libraryId!)),
    enabled: isOpen && change === 'shelf' && !!orgId && !!libraryId,
  });

  const update = useMutation({
    mutationFn: (body: UpdateCopiesRequest) => api.inventory.updateCopies(orgId!, libraryId!, body),
    onSuccess: ({ updated, unchanged }) => {
      showToast(
        updated === 0
          ? 'Nothing to change: the copies already were like that.'
          : `${copyCount(updated)} updated${unchanged ? `, ${unchanged} already done` : ''}.`,
        updated === 0 ? 'info' : 'success',
      );
      onDone();
      void refresh();
    },
  });

  const { reset } = update;
  useEffect(() => {
    if (!isOpen) return;
    setReason('');
    reset();
  }, [isOpen, reset]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    update.mutate({
      copyIds: copies.map((c) => c.copyId),
      reason: reason.trim() || undefined,
      ...(change === 'condition'
        ? { condition }
        : change === 'shelf'
          ? { homeLocationId: shelfId }
          : change === 'reference' || change === 'lend'
            ? { referenceOnly: change === 'reference' }
            : { status: change as CopyStatus.LOST | CopyStatus.WITHDRAWN | CopyStatus.AVAILABLE }),
    });
  };

  return (
    <Dialog isOpen={isOpen} onClose={onClose} title={`Change ${copyCount(copies.length)}`}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <FormField label="What to change" htmlFor="batch-change">
          <Select
            id="batch-change"
            value={change}
            onChange={(e) => {
              setChange(e.target.value as Change);
              reset();
            }}
            options={CHANGES}
          />
        </FormField>
        {change === 'condition' && (
          <FormField label="New condition" htmlFor="batch-condition">
            <Select
              id="batch-condition"
              value={condition}
              onChange={(e) => setCondition(e.target.value as CopyCondition)}
              options={CONDITIONS}
            />
          </FormField>
        )}
        {change === 'shelf' && (
          <FormField
            label="New home shelf"
            htmlFor="batch-shelf"
            error={shelves.isError ? (shelves.error as Error).message : undefined}
          >
            <Select
              id="batch-shelf"
              value={shelfId}
              onChange={(e) => setShelfId(e.target.value)}
              options={[
                { value: '', label: shelves.isPending ? 'Loading shelves...' : 'Choose a shelf' },
                ...(shelves.data ?? []).map((s) => ({ value: s.locationId, label: `${s.code} · ${s.name}` })),
              ]}
            />
          </FormField>
        )}
        <FormField label="Reason (optional)" hint="Kept in the audit log" htmlFor="batch-reason">
          <TextInput id="batch-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </FormField>
        {update.isError && (
          <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
            {(update.error as Error).message}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button variant="secondary" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={update.isPending || (change === 'shelf' && !shelfId)}>
            {update.isPending ? 'Changing...' : `Change ${copyCount(copies.length)}`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

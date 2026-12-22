import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { BookCopyDto, CopyCondition, CopyHistoryEntryDto, CopyStatus, ReplacementReason } from '@library/contracts';
import { api } from '../../api/client';
import { formatDate } from '../../lib/dates';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, TextInput } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { useDeskIds } from '../circulation/desk/queries';
import { CONDITIONS, REASONS, useCopyCare, useCopyCareAction } from './queries';

const describe = (e: CopyHistoryEntryDto): string => {
  switch (e.kind) {
    case 'CONDITION':
      return e.oldCondition === e.newCondition
        ? `${CONDITIONS[e.newCondition!]}, unchanged`
        : `${CONDITIONS[e.oldCondition!]} to ${CONDITIONS[e.newCondition!].toLowerCase()}`;
    case 'REPAIRED':
      return 'Repaired';
    case 'DISMISSED':
      return 'Condition alert dismissed';
    case 'REPLACEMENT_REQUESTED':
      return 'Replacement requested';
    case 'REPLACEMENT_CANCELLED':
      return 'Replacement cancelled';
    default:
      return e.note ?? '';
  }
};

/** What has happened to one copy, and asking for it to be replaced. */
export const RequestReplacementDialog: React.FC<{ copy: BookCopyDto; onClose: () => void }> = ({ copy, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const [reason, setReason] = useState<ReplacementReason>(
    copy.status === CopyStatus.LOST ? 'LOST' : copy.condition === CopyCondition.DAMAGED ? 'DAMAGED' : 'WORN',
  );
  const [cost, setCost] = useState('');
  const [notes, setNotes] = useState('');
  const history = useCopyCare(['history', copy.copyId], (o, l) => api.copyCare.getHistory(o, l, copy.copyId));
  const { run } = useCopyCareAction();
  const request = useMutation({
    mutationFn: () =>
      run(
        (o, l) =>
          api.copyCare.requestReplacement(o, l, {
            copyId: copy.copyId,
            reason,
            notes: notes.trim() || undefined,
            estimatedCost: cost === '' ? undefined : Number(cost),
          }),
        'Replacement requested. Follow it in Copy Care.',
      ),
    onSuccess: onClose,
  });

  return (
    <Dialog isOpen onClose={onClose} title={copy.bookTitle} description={`Copy ${copy.barcode}`}>
      <SectionStatus query={history} loadingMessage="Loading history...">
        {(entries) =>
          entries.length === 0 ? (
            <p style={{ margin: '0 0 16px', fontSize: '13px', color: 'var(--muted)' }}>No condition changes recorded yet.</p>
          ) : (
            <ul aria-label="Copy history" className="care-history">
              {entries.map((e) => (
                <li key={e.entryId}>
                  <strong>{describe(e)}</strong>
                  <span className="care-note">
                    {[formatDate(e.createdAt), e.actorName, e.kind.startsWith('REPLACE') && !e.kind.includes('_') ? null : e.note]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {e.hasPhoto && (
                    <a className="care-photo" href={api.copyCare.photoUrl(orgId!, libraryId!, copy.copyId, e.entryId)} target="_blank" rel="noreferrer">
                      <img loading="lazy" src={api.copyCare.photoUrl(orgId!, libraryId!, copy.copyId, e.entryId)} alt={`Condition on ${formatDate(e.createdAt)}`} />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </SectionStatus>
      {copy.status !== CopyStatus.WITHDRAWN && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            request.mutate();
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <h3 style={{ margin: 0, fontSize: '15px' }}>Ask for a replacement</h3>
          <FormField label="Why" htmlFor="replace-reason">
            <Select
              id="replace-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as ReplacementReason)}
              options={Object.entries(REASONS).map(([value, label]) => ({ value, label }))}
            />
          </FormField>
          <FormField label="Estimated cost" hint="Leave empty to use the edition's replacement cost" htmlFor="replace-cost">
            <TextInput id="replace-cost" type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
          </FormField>
          <FormField label="Notes (optional)" htmlFor="replace-notes">
            <TextInput id="replace-notes" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
          </FormField>
          {request.isError && (
            <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
              {(request.error as Error).message}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <Button variant="secondary" type="button" onClick={onClose}>
              Close
            </Button>
            <Button variant="primary" type="submit" disabled={request.isPending}>
              {request.isPending ? 'Asking...' : 'Request replacement'}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
};

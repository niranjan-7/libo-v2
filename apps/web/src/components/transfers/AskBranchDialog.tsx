import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../api/client';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, TextInput } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';
import { useBranchAvailability, useRefreshTransfers, WhichBook } from './queries';

/** Asks another branch to send its copy here, on its own or for a hold. */
export const AskBranchDialog: React.FC<{
  of: WhichBook;
  title: string;
  reservationId?: string;
  onClose: () => void;
}> = ({ of, title, reservationId, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const refresh = useRefreshTransfers();
  const query = useBranchAvailability(of);
  const [chosen, setChosen] = useState(0);
  const [note, setNote] = useState('');
  const branch = query.data?.[chosen];
  const ask = useMutation({
    mutationFn: () =>
      api.transfers.request(orgId!, libraryId!, {
        editionId: branch!.editionId,
        fromLibraryId: branch!.libraryId,
        reservationId,
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      showToast(`Asked ${branch!.libraryName} to send it. Follow it under Branch Transfers.`, 'success');
      refresh();
      onClose();
    },
  });

  return (
    <Dialog isOpen onClose={onClose} title="Get it from another branch" description={title}>
      <SectionStatus query={query} loadingMessage="Checking the other branches...">
        {(options) =>
          options.length === 0 ? (
            <p style={{ margin: 0, fontSize: '14px' }}>No other branch has a copy to spare right now.</p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                ask.mutate();
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
            >
              <fieldset className="plain-fieldset" style={{ gap: '10px' }}>
                <legend style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>On the shelf at</legend>
                {options.map((o, i) => (
                  <label key={`${o.libraryId}-${o.editionId}`} className="check-row">
                    <input type="radio" name="branch" checked={chosen === i} onChange={() => setChosen(i)} />
                    <span>
                      {o.libraryName}{' '}
                      <span className="care-note">
                        {o.editionLabel}, {o.available} {o.available === 1 ? 'copy' : 'copies'}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <FormField label="Note for the branch" hint="Optional" htmlFor="ask-note">
                <TextInput id="ask-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
              </FormField>
              {ask.isError && (
                <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
                  {(ask.error as Error).message}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <Button type="button" variant="secondary" onClick={onClose}>
                  Go back
                </Button>
                <Button type="submit" variant="primary" disabled={!branch || ask.isPending}>
                  {ask.isPending ? 'Asking...' : 'Ask for a copy'}
                </Button>
              </div>
            </form>
          )
        }
      </SectionStatus>
    </Dialog>
  );
};

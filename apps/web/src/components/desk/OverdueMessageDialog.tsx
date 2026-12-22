import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { withSignal } from '../../api/client';
import { overdueMessageApi } from '../../api/engagement';
import { formatDateTime } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Textarea } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { useToast } from '../ui/Toast';

const FIRST = 'You have a book that should have been back by now. Please return it soon, so the next reader can enjoy it.';
const people = (n: number) => `${n} ${n === 1 ? 'reader' : 'readers'}`;

/** One message to everyone with an overdue book here: written, looked over with its count, then sent. */
export const OverdueMessageDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const key = ['overdueMessage', orgId, libraryId];
  const [message, setMessage] = useState(FIRST);
  const [checking, setChecking] = useState(false);
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => withSignal(signal, () => overdueMessageApi.preview(orgId!, libraryId!)), staleTime: 0 });
  const send = useMutation({
    mutationFn: () => overdueMessageApi.send(orgId!, libraryId!, message),
    onSuccess: (after) => {
      showToast(`Sent to ${people(after.recent[0].recipients)}.`, 'success');
      onClose();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  return (
    <Dialog isOpen onClose={onClose} title="Write to overdue readers">
      <SectionStatus query={query} loadingMessage="Counting...">
        {({ recipients, books, sentToday, recent }) => (
          <div className="stack-form">
            {sentToday ? (
              <p className="home-empty">A message has gone out today. The next one can be sent tomorrow.</p>
            ) : recipients === 0 ? (
              <p className="home-empty">Nobody has an overdue book right now.</p>
            ) : checking ? (
              <>
                <p style={{ margin: 0 }}>
                  This goes to <strong>{people(recipients)}</strong> with {books} overdue {books === 1 ? 'book' : 'books'}, in the app and by email. Each also sees which books are theirs. It can't be taken back.
                </p>
                <blockquote className="book-quote">{message}</blockquote>
              </>
            ) : (
              <FormField label="Message" required hint="The titles of their overdue books are added" htmlFor="overdue-message">
                <Textarea id="overdue-message" rows={5} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
              </FormField>
            )}
            {send.isError && (
              <p role="alert" className="form-problem">
                {(send.error as Error).message}
              </p>
            )}
            <div className="dialog-actions">
              <Button onClick={checking ? () => setChecking(false) : onClose}>{checking ? 'Change it' : 'Close'}</Button>
              {!sentToday && recipients > 0 && (
                <Button variant="primary" disabled={!message.trim() || send.isPending} onClick={() => (checking ? send.mutate() : setChecking(true))}>
                  {send.isPending ? 'Sending...' : checking ? `Send to ${people(recipients)}` : 'Look it over'}
                </Button>
              )}
            </div>
            {recent.length > 0 && !checking && (
              <div>
                <h3>Sent before</h3>
                <ul className="plain-list feed-list">
                  {recent.map((r) => (
                    <li key={r.sentAt}>
                      <div>
                        <small>
                          {formatDateTime(r.sentAt)}, {r.sentByName}, to {people(r.recipients)}
                        </small>
                        <p>{r.message}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </SectionStatus>
    </Dialog>
  );
};

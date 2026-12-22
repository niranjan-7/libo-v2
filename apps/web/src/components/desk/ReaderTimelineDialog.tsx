import React, { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { TimelineEntryDto, TimelineKind } from '@library/contracts';
import { BookCheck, BookOpen, Clock, Coins, LucideIcon, Receipt, StickyNote, X } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { formatDateTime } from '../../lib/dates';
import { circulationKey, useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Textarea } from '../ui/Input';
import { ErrorState, LoadingState } from '../ui/StateIndicators';

const KINDS: Record<TimelineKind, { label: string; icon: LucideIcon }> = {
  BORROWED: { label: 'Borrowed', icon: BookOpen },
  RETURNED: { label: 'Returned', icon: BookCheck },
  HOLD_PLACED: { label: 'Placed a hold', icon: Clock },
  HOLD_COLLECTED: { label: 'Collected a hold', icon: BookCheck },
  HOLD_CANCELLED: { label: 'Hold cancelled', icon: X },
  FINE: { label: 'Fine', icon: Receipt },
  PAYMENT: { label: 'Wallet', icon: Coins },
  NOTE: { label: 'Note', icon: StickyNote },
};

const words = (code: string) => code.replace(/_/g, ' ').toLowerCase();

const Entry: React.FC<{ entry: TimelineEntryDto; currency: string; onDelete: () => void; deleting: boolean }> = ({
  entry,
  currency,
  onDelete,
  deleting,
}) => {
  const { label, icon: Icon } = KINDS[entry.kind];
  const [sure, setSure] = useState(false);
  const isNote = entry.kind === 'NOTE';
  const money = entry.kind === 'FINE' || entry.kind === 'PAYMENT';
  return (
    <li className={isNote ? 'timeline-entry note' : 'timeline-entry'}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <div>
          <strong>{label}</strong> {isNote ? `by ${entry.detail ?? 'a former member of staff'}` : money ? words(entry.detail ?? '') : entry.text}
          {entry.amount !== null && ` ${entry.kind === 'PAYMENT' && entry.amount > 0 ? '+' : ''}${currency} ${entry.amount.toFixed(2)}`}
        </div>
        {(isNote || money) && entry.text && <p>{entry.text}</p>}
        <small>
          {formatDateTime(entry.at)}
          {!isNote && !money && entry.detail && ` · ${entry.detail}`}
        </small>
      </div>
      {entry.canDelete && (
        <Button size="sm" variant={sure ? 'danger' : 'ghost'} disabled={deleting} onClick={() => (sure ? onDelete() : setSure(true))} onBlur={() => setSure(false)}>
          {sure ? 'Delete for good?' : 'Delete'}
        </Button>
      )}
    </li>
  );
};

/** Everything that happened with one reader at this library, newest first, with staff notes. */
export const ReaderTimelineDialog: React.FC<{ readerId: string; onClose: () => void }> = ({ readerId, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const queryKey = [...circulationKey(orgId, libraryId), 'timeline', readerId];
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ signal, pageParam }) => withSignal(signal, () => api.desk.timeline(orgId!, libraryId!, readerId, pageParam)),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.reduce((n, p) => n + p.items.length, 0) : undefined),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const add = useMutation({
    mutationFn: () => api.desk.addNote(orgId!, libraryId!, readerId, note.trim()),
    onSuccess: () => {
      setNote('');
      return refresh();
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => api.desk.deleteNote(orgId!, libraryId!, id), onSuccess: refresh });
  const error = (add.error ?? remove.error) as Error | null;
  const pages = query.data?.pages;
  const items = pages?.flatMap((p) => p.items) ?? [];

  return (
    <Dialog isOpen onClose={onClose} size="lg" title={pages ? pages[0].readerName : 'Timeline'} description="Everything at this library, newest first.">
      <form
        className="timeline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (note.trim()) add.mutate();
        }}
      >
        <FormField
          label="Add a note for staff"
          htmlFor="timeline-note"
          hint="Only staff see it here, but it is part of the reader's own data if they ask to download it."
        >
          <Textarea id="timeline-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </FormField>
        <Button type="submit" size="sm" variant="primary" disabled={!note.trim() || add.isPending}>
          {add.isPending ? 'Saving...' : 'Save note'}
        </Button>
      </form>
      {error && (
        <p role="alert" style={{ color: 'var(--danger-text)', fontSize: '13px' }}>
          {error.message}
        </p>
      )}
      {!pages ? (
        query.isError ? (
          <ErrorState title="The timeline didn't load" message={(query.error as Error).message} onRetry={() => query.refetch()} />
        ) : (
          <LoadingState message="Loading the timeline..." />
        )
      ) : items.length === 0 ? (
        <p className="home-empty">Nothing has happened yet.</p>
      ) : (
        <ul className="timeline">
          {items.map((entry) => (
            <Entry
              key={`${entry.kind}-${entry.id}`}
              entry={entry}
              currency={pages[0].currencyCode}
              deleting={remove.isPending}
              onDelete={() => remove.mutate(entry.id)}
            />
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <Button size="sm" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
          {query.isFetchingNextPage ? 'Loading...' : 'Show older'}
        </Button>
      )}
    </Dialog>
  );
};

import React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BookNoteDto } from '@library/contracts';
import { withSignal } from '../../api/client';
import { notesApi } from '../../api/engagement';
import { useDeskIds } from '../circulation/desk/queries';
import { paths } from '../shell/navigation';
import { Button } from '../ui/Button';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';
import { NoteList } from './BookNotes';

/** Every quote and note the reader keeps, by book. */
export const NotesPanel: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const query = useQuery({
    queryKey: ['bookNotes', orgId, libraryId, 'all'],
    queryFn: ({ signal }) => withSignal(signal, () => notesApi.all(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const download = useMutation({
    mutationFn: (format: 'csv' | 'txt') => notesApi.download(orgId!, libraryId!, format),
    onSuccess: (name) => showToast(`Saved ${name}`, 'success'),
    onError: (err: Error) => showToast(err.message, 'error'),
  });
  return (
    <SectionStatus query={query} loadingMessage="Loading your notes...">
      {(notes) => {
        if (notes.length === 0) {
          return <EmptyState title="No quotes or notes yet" description="Open any book and choose “Add a quote or note”. Only you can see them." />;
        }
        const books = new Map<string, BookNoteDto[]>();
        for (const n of notes) books.set(n.bookId, [...(books.get(n.bookId) ?? []), n]);
        return (
          <div className="stack-form">
            <div className="row-actions">
              <Button size="sm" disabled={download.isPending} onClick={() => download.mutate('txt')}>
                Download as text
              </Button>
              <Button size="sm" disabled={download.isPending} onClick={() => download.mutate('csv')}>
                Download for a spreadsheet
              </Button>
            </div>
            {[...books.values()].map((list) => (
              <section key={list[0].bookId} className="card" aria-label={list[0].bookTitle}>
                <h2 className="list-heading">
                  <Link to={paths.book(libraryId!, list[0].bookId)}>{list[0].bookTitle}</Link>
                </h2>
                <NoteList notes={list} />
              </section>
            ))}
          </div>
        );
      }}
    </SectionStatus>
  );
};

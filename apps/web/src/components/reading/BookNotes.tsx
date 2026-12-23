import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookNoteDto, SaveBookNoteRequest } from '@library/contracts';
import { Quote } from 'lucide-react';
import { withSignal } from '../../api/client';
import { notesApi } from '../../api/engagement';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, Textarea, TextInput } from '../ui/Input';

const EMPTY: SaveBookNoteRequest = { kind: 'QUOTE', body: '', page: '' };

/** Add or change one quote or note. */
const NoteDialog: React.FC<{ note: BookNoteDto | null; bookId: string; onClose: () => void; onSaved: () => void }> = ({ note, bookId, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const [form, setForm] = useState<SaveBookNoteRequest>(note ? { kind: note.kind, body: note.body, page: note.page } : EMPTY);
  return (
    <ConfirmDialog
      title={note ? 'Change it' : 'Save a quote or note'}
      description="Only you can see it."
      confirmLabel="Save"
      onConfirm={async () => {
        await (note ? notesApi.update(orgId!, libraryId!, note.noteId, form) : notesApi.add(orgId!, libraryId!, bookId, form));
        onSaved();
      }}
      onClose={onClose}
    >
      <div className="row-actions" role="radiogroup" aria-label="Kind">
        {(['QUOTE', 'NOTE'] as const).map((kind) => (
          <label key={kind} className="check-row">
            <input type="radio" name="note-kind" checked={form.kind === kind} onChange={() => setForm({ ...form, kind })} />
            {kind === 'QUOTE' ? 'A quote from the book' : 'My own note'}
          </label>
        ))}
      </div>
      <FormField label={form.kind === 'QUOTE' ? 'Quote' : 'Note'} required htmlFor="note-body">
        <Textarea id="note-body" rows={4} required maxLength={5000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
      </FormField>
      <FormField label="Page" htmlFor="note-page">
        <TextInput id="note-page" maxLength={20} value={form.page} onChange={(e) => setForm({ ...form, page: e.target.value })} />
      </FormField>
    </ConfirmDialog>
  );
};

/** A list of quotes and notes, each of which can be changed or deleted. */
export const NoteList: React.FC<{ notes: BookNoteDto[] }> = ({ notes }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<BookNoteDto | null>(null);
  const [removing, setRemoving] = useState<BookNoteDto | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['bookNotes', orgId, libraryId] });
  return (
    <>
      <ul className="plain-list feed-list">
        {notes.map((n) => (
          <li key={n.noteId}>
            <div>
              {n.kind === 'QUOTE' ? <blockquote className="book-quote">{n.body}</blockquote> : <p>{n.body}</p>}
              {n.page && <small>Page {n.page}</small>}
            </div>
            <div className="row-actions">
              <Button size="sm" variant="ghost" aria-label={`Edit: ${n.body.slice(0, 40)}`} onClick={() => setEditing(n)}>
                Edit
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Delete: ${n.body.slice(0, 40)}`} onClick={() => setRemoving(n)}>
                Delete
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {editing && (
        <NoteDialog
          note={editing}
          bookId={editing.bookId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          danger
          title={`Delete this ${removing.kind === 'QUOTE' ? 'quote' : 'note'}?`}
          description="This can't be undone."
          confirmLabel="Delete"
          onConfirm={async () => {
            await notesApi.remove(orgId!, libraryId!, removing.noteId);
            setRemoving(null);
            void refresh();
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
};

/** On a book's page: what this reader kept from it. */
export const BookNotes: React.FC<{ bookId: string }> = ({ bookId }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const { data: notes } = useQuery({
    queryKey: ['bookNotes', orgId, libraryId, bookId],
    queryFn: ({ signal }) => withSignal(signal, () => notesApi.ofBook(orgId!, libraryId!, bookId)),
    enabled: !!orgId && !!libraryId,
  });
  if (!notes) return null; // an extra: the page works without it
  return (
    <Card style={{ padding: '14px 20px' }}>
      <div className="event-row">
        <Quote size={18} color="var(--accent-text)" aria-hidden="true" />
        <span style={{ flex: '1 1 220px' }}>
          Your quotes and notes
          <small style={{ display: 'block', color: 'var(--muted)' }}>{notes.length ? 'Only you can see them.' : 'Keep a line you liked, or a thought. Only you can see it.'}</small>
        </span>
        <Button size="sm" onClick={() => setAdding(true)}>
          Add a quote or note
        </Button>
      </div>
      {notes.length > 0 && <NoteList notes={notes} />}
      {adding && (
        <NoteDialog
          note={null}
          bookId={bookId}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            void queryClient.invalidateQueries({ queryKey: ['bookNotes', orgId, libraryId] });
          }}
        />
      )}
    </Card>
  );
};

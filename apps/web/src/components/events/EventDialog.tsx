import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Audience, EventKind, EventRepeat, LibraryEventDto, MAX_EVENT_SESSIONS, SaveEventRequest } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { eventsApi } from '../../api/community';
import { localDay } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, Textarea, TextInput } from '../ui/Input';
import { useToast } from '../ui/Toast';
import { AUDIENCE_OPTIONS, KIND_LABEL, toForm } from './eventText';

export const EventDialog: React.FC<{ event: LibraryEventDto | null; onClose: () => void; onSaved: () => void }> = ({ event, onClose, onSaved }) => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const today = localDay(new Date());
  const [form, setForm] = useState<SaveEventRequest>(() =>
    event
      ? toForm(event)
      : { kind: 'STORY_TIME', title: '', description: '', place: '', date: '', startTime: '', endTime: '', capacity: null, audience: null, bookId: null },
  );
  const [bookTitle, setBookTitle] = useState(event?.book?.title ?? '');
  const [repeat, setRepeat] = useState<EventRepeat | ''>('');
  const [sessions, setSessions] = useState('6');
  const [laterToo, setLaterToo] = useState(false);
  const set = (change: Partial<SaveEventRequest>) => setForm({ ...form, ...change });
  const save = useMutation({
    mutationFn: async () => {
      if (event) return eventsApi.update(orgId!, libraryId!, event.eventId, { ...form, laterToo });
      const made = await eventsApi.create(orgId!, libraryId!, { ...form, repeat: repeat || null, ...(repeat && { sessions: Number(sessions) }) });
      if (repeat) {
        const left = Number(sessions) - made.sessions;
        showToast(`${made.sessions} sessions planned.${left ? ` ${left} on days the library is closed ${left === 1 ? 'was' : 'were'} left out.` : ''}`, 'success');
      }
    },
    onSuccess: onSaved,
  });
  return (
    <Dialog isOpen onClose={onClose} title={event ? 'Edit event' : 'Add an event'}>
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="two-fields">
          <FormField label="Kind" htmlFor="event-kind">
            <Select
              id="event-kind"
              value={form.kind}
              onChange={(e) => set({ kind: e.target.value as EventKind })}
              options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label: value === 'OTHER' ? 'Something else' : label }))}
            />
          </FormField>
          <FormField label="For" htmlFor="event-audience">
            <Select
              id="event-audience"
              value={form.audience ?? ''}
              onChange={(e) => set({ audience: (e.target.value || null) as Audience | null })}
              options={AUDIENCE_OPTIONS}
            />
          </FormField>
        </div>
        <FormField label="Name" required htmlFor="event-title">
          <TextInput id="event-title" required maxLength={150} value={form.title} onChange={(e) => set({ title: e.target.value })} />
        </FormField>
        <FormField label="About" htmlFor="event-about">
          <Textarea id="event-about" rows={3} maxLength={4000} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </FormField>
        <div className="two-fields">
          <FormField label="Date" required htmlFor="event-date">
            <TextInput id="event-date" type="date" required min={today} value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </FormField>
          <FormField label="Starts" required htmlFor="event-start">
            <TextInput id="event-start" type="time" required value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </FormField>
          <FormField label="Ends" required htmlFor="event-end">
            <TextInput id="event-end" type="time" required value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />
          </FormField>
        </div>
        <div className="two-fields">
          <FormField label="Place" required htmlFor="event-place">
            <TextInput id="event-place" required maxLength={150} placeholder="Children's corner" value={form.place} onChange={(e) => set({ place: e.target.value })} />
          </FormField>
          <FormField label="Places" hint="Empty: room for everyone" htmlFor="event-capacity">
            <TextInput
              id="event-capacity"
              type="number"
              min={1}
              max={10000}
              value={form.capacity ?? ''}
              onChange={(e) => set({ capacity: e.target.value ? Number(e.target.value) : null })}
            />
          </FormField>
        </div>
        {!event && (
          <div className="two-fields">
            <FormField label="Repeats" htmlFor="event-repeat">
              <Select
                id="event-repeat"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value as EventRepeat | '')}
                options={[
                  { value: '', label: 'Once' },
                  { value: 'WEEKLY', label: 'Every week' },
                  { value: 'FORTNIGHTLY', label: 'Every two weeks' },
                  { value: 'MONTHLY', label: 'Every month, same weekday' },
                ]}
              />
            </FormField>
            {repeat && (
              <FormField label="Sessions in all" required htmlFor="event-sessions">
                <TextInput id="event-sessions" type="number" required min={2} max={MAX_EVENT_SESSIONS} value={sessions} onChange={(e) => setSessions(e.target.value)} />
              </FormField>
            )}
          </div>
        )}
        <BookField
          label={form.kind === 'BOOK_CLUB' ? 'Current book' : 'Book it is about'}
          title={form.bookId ? bookTitle : null}
          onChange={(book) => {
            setBookTitle(book?.title ?? '');
            set({ bookId: book?.bookId ?? null });
          }}
        />
        {event?.seriesId && (
          <label className="check-row">
            <input type="checkbox" checked={laterToo} onChange={(e) => setLaterToo(e.target.checked)} />
            Change all later sessions too (each keeps its own date)
          </label>
        )}
        {event && <p className="home-empty">If the time or place changes, everyone who signed up is told.</p>}
        {save.isError && (
          <p role="alert" className="form-problem">
            {(save.error as Error).message}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="button" onClick={onClose}>
            Go back
          </Button>
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {save.isPending ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

/** Finds a book of this library by title or author. Searches when asked, not on every key. */
const BookField: React.FC<{ label: string; title: string | null; onChange: (book: { bookId: string; title: string } | null) => void }> = ({ label, title, onChange }) => {
  const { orgId, libraryId } = useDeskIds();
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const { data, isFetching, isError } = useQuery({
    queryKey: ['catalog', orgId, libraryId, 'event-book', asked],
    queryFn: ({ signal }) => withSignal(signal, () => api.catalog.search(orgId!, libraryId!, { search: asked, limit: 5 })),
    enabled: !!asked,
  });
  if (title) {
    return (
      <p className="row-actions" style={{ alignItems: 'center', margin: 0 }}>
        <span>
          {label}: <strong>{title}</strong>
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
          Remove
        </Button>
      </p>
    );
  }
  return (
    <div>
      <FormField label={label} hint="If there is one. Readers can open it and place a hold." htmlFor="event-book">
        <div style={{ display: 'flex', gap: '8px' }}>
          <TextInput
            id="event-book"
            placeholder="Title or author"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              setAsked(text.trim());
            }}
          />
          <Button type="button" disabled={!text.trim() || isFetching} onClick={() => setAsked(text.trim())}>
            Find
          </Button>
        </div>
      </FormField>
      <div aria-live="polite" className="row-actions" style={{ marginTop: '8px' }}>
        {isError && <span className="form-problem">The search didn't work. Try again.</span>}
        {data?.items.length === 0 && <span className="home-empty">No book found.</span>}
        {data?.items.map((b) => (
          <Button
            key={b.bookId}
            type="button"
            size="sm"
            onClick={() => {
              setAsked('');
              onChange(b);
            }}
          >
            {b.title}
          </Button>
        ))}
      </div>
    </div>
  );
};

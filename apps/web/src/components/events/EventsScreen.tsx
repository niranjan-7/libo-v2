import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EventsDto, LibraryEventDto } from '@library/contracts';
import { Plus } from 'lucide-react';
import { eventsApi } from '../../api/community';
import { withSignal } from '../../api/client';
import { ConfirmDialog } from '../account/ConfirmDialog';
import { useDeskIds } from '../circulation/desk/queries';
import { paths } from '../shell/navigation';
import { Tip } from '../preferences/Tip';
import { useCan } from '../shell/useCan';
import { Button } from '../ui/Button';
import { PageHead } from '../ui/PageHead';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { Tabs } from '../ui/Tabs';
import { useToast } from '../ui/Toast';
import { AttendanceDialog } from './AttendanceDialog';
import { EventDialog } from './EventDialog';
import { ShiftsPanel } from './ShiftsPanel';
import { SignUpDialog } from './SignUpDialog';
import { AUDIENCE_LABEL, collapseSeries, KIND_LABEL, placesText, whenText } from './eventText';

type Showing = 'coming' | 'past' | 'shifts';
type Open =
  | { kind: 'edit'; event: LibraryEventDto | null }
  | { kind: 'signUp' | 'attendance' | 'cancel'; event: LibraryEventDto }
  | { kind: 'withdraw'; event: LibraryEventDto; userId: string; who: string };

/** What the library puts on: readers sign up (and wait for a place), staff plan it and check people in. */
export const EventsScreen: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const isStaff = useCan()();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab');
  const showing: Showing = tab === 'shifts' || (tab === 'past' && isStaff) ? tab : 'coming';
  const [open, setOpen] = useState<Open | null>(null);
  const [laterToo, setLaterToo] = useState(false);
  const key = ['events', orgId, libraryId];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const show = (next: Open | null) => {
    setLaterToo(false);
    setOpen(next);
  };
  const query = useQuery<EventsDto>({
    queryKey: [...key, showing],
    queryFn: ({ signal }) =>
      withSignal(signal, async () =>
        showing === 'past' ? { events: await eventsApi.past(orgId!, libraryId!), people: [] } : eventsApi.coming(orgId!, libraryId!),
      ),
    enabled: !!orgId && !!libraryId && showing !== 'shifts',
  });
  const signUp = useMutation({
    mutationFn: ({ event, userId, later }: { event: LibraryEventDto; userId: string; later: boolean }) =>
      eventsApi.signUp(orgId!, libraryId!, event.eventId, { userId, laterToo: later }),
    onSuccess: ({ going, waiting }) => {
      setOpen(null);
      const sessions = (n: number) => (n === 1 ? '' : ` for ${n} sessions`);
      if (going) showToast(`Signed up${sessions(going)}.${waiting ? ` On the waitlist${sessions(waiting)}.` : ''}`, 'success');
      else showToast(`On the waitlist${sessions(waiting)}. We'll tell you if a place comes free.`, 'info');
    },
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });

  const later = open && 'event' in open && open.event?.seriesId && (
    <label className="check-row">
      <input type="checkbox" checked={laterToo} onChange={(e) => setLaterToo(e.target.checked)} />
      And all later sessions
    </label>
  );

  return (
    <div>
      <PageHead
        title="Events"
        about={isStaff ? 'Plan events, see who is coming and check people in at the door.' : 'What is on at the library. Sign up to keep a place.'}
      >
        {isStaff && showing !== 'shifts' && (
          <Button variant="primary" iconLeft={<Plus size={14} />} onClick={() => show({ kind: 'edit', event: null })}>
            Add an event
          </Button>
        )}
      </PageHead>
      <Tabs
        tabs={[{ id: 'coming', label: 'Coming up' }, ...(isStaff ? [{ id: 'past', label: 'Past' }] : []), { id: 'shifts', label: 'Volunteering' }]}
        activeTab={showing}
        onChange={(id) => setParams(id === 'coming' ? {} : { tab: id }, { replace: true })}
      />
      {showing === 'shifts' ? <ShiftsPanel /> : (
      <SectionStatus query={query} loadingMessage="Loading events...">
        {({ events, people }) =>
          events.length === 0 ? (
            <><EmptyState
              title={showing === 'past' ? 'No events in the last 90 days' : 'Nothing planned yet'}
              description={showing === 'past' ? 'Past events and who came are listed here.' : 'New events appear here as soon as they are planned.'}
            />
<Tip>A full event has a waitlist: when a place comes free, whoever has waited longest gets it and is told.</Tip></>
          ) : (
            <EventList
              events={events}
              people={people}
              isStaff={isStaff}
              past={showing === 'past'}
              busy={signUp.isPending}
              onOpen={show}
              onSignUp={(event) =>
                people.length > 1 || event.seriesId ? show({ kind: 'signUp', event }) : signUp.mutate({ event, userId: people[0].userId, later: false })
              }
            />
          )
        }
      </SectionStatus>
      )}

      {open?.kind === 'edit' && (
        <EventDialog
          event={open.event}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            void refresh();
          }}
        />
      )}
      {open?.kind === 'signUp' && (
        <SignUpDialog
          event={open.event}
          people={query.data?.people ?? []}
          busy={signUp.isPending}
          onSignUp={(userId, later) => signUp.mutate({ event: open.event, userId, later })}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'attendance' && (
        <AttendanceDialog
          event={open.event}
          onClose={() => {
            setOpen(null);
            void refresh();
          }}
        />
      )}
      {open?.kind === 'withdraw' && (
        <ConfirmDialog
          title={`Give up ${open.who} place?`}
          description={`"${open.event.title}", ${whenText(open.event)}. The place goes to whoever is next.`}
          confirmLabel="Give up the place"
          onConfirm={async () => {
            await eventsApi.withdraw(orgId!, libraryId!, open.event.eventId, open.userId, laterToo);
            setOpen(null);
            void refresh();
          }}
          onClose={() => setOpen(null)}
        >
          {later}
        </ConfirmDialog>
      )}
      {open?.kind === 'cancel' && (
        <ConfirmDialog
          danger
          title="Cancel this event?"
          description={`"${open.event.title}", ${whenText(open.event)}. Everyone who signed up is told. This can't be undone.`}
          confirmLabel="Cancel the event"
          onConfirm={async () => {
            await eventsApi.cancel(orgId!, libraryId!, open.event.eventId, laterToo);
            setOpen(null);
            void refresh();
          }}
          onClose={() => setOpen(null)}
        >
          {later}
        </ConfirmDialog>
      )}
    </div>
  );
};

const EventList: React.FC<{
  events: LibraryEventDto[];
  people: EventsDto['people'];
  isStaff: boolean;
  past: boolean;
  busy: boolean;
  onOpen: (open: Open) => void;
  onSignUp: (event: LibraryEventDto) => void;
}> = ({ events, people, isStaff, past, busy, onOpen, onSignUp }) => {
  const { libraryId } = useDeskIds();
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const rows = past ? events.map((event) => ({ event, hidden: 0 })) : collapseSeries(events, opened);
  return (
    <ul className="card plain-list">
      {rows.map(({ event: e, hidden }) => {
        const started = new Date(e.startsAt).getTime() <= Date.now();
        const full = e.capacity !== null && e.going >= e.capacity;
        const about = `${e.title}, ${whenText(e)}`;
        return (
          <li key={e.eventId}>
            <div>
              <strong>{e.title}</strong> <Pill variant="blue">{KIND_LABEL[e.kind]}</Pill> {e.audience && <Pill>{AUDIENCE_LABEL[e.audience]}</Pill>}{' '}
              {e.cancelled && <Pill variant="red">Cancelled</Pill>}
              <p>
                {whenText(e)} · {e.place}
              </p>
              {e.description && <p>{e.description}</p>}
              {e.book && (
                <p>
                  {e.kind === 'BOOK_CLUB' ? 'Reading now: ' : 'Book: '}
                  <Link to={paths.book(libraryId!, e.book.bookId)}>{e.book.title}</Link>
                </p>
              )}
              <small>{placesText(e)}</small>
              {!e.cancelled &&
                e.mine.map((m) => {
                  const self = m.userId === people[0]?.userId;
                  return (
                    <p key={m.userId}>
                      <Pill variant={m.status === 'GOING' ? 'green' : 'yellow'}>
                        {self ? "You're" : `${m.name} is`} {m.status === 'GOING' ? 'going' : `number ${m.waitingPosition} in line`}
                      </Pill>{' '}
                      {!started && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`${m.status === 'GOING' ? "Can't come" : 'Leave the waitlist'}: ${self ? '' : `${m.name}, `}${about}`}
                          onClick={() => onOpen({ kind: 'withdraw', event: e, userId: m.userId, who: self ? 'your' : `${m.name}'s` })}
                        >
                          {m.status === 'GOING' ? "Can't come" : 'Leave the waitlist'}
                        </Button>
                      )}
                    </p>
                  );
                })}
              {hidden > 0 && (
                <p>
                  <button type="button" className="link-button" onClick={() => setOpened(new Set(opened).add(e.seriesId!))}>
                    Show {hidden} more {hidden === 1 ? 'session' : 'sessions'}
                  </button>
                </p>
              )}
            </div>
            <div className="row-actions">
              {!past && !started && !e.cancelled && e.mine.length < people.length && (
                <Button size="sm" variant={isStaff ? 'secondary' : 'primary'} disabled={busy} aria-label={`${full ? 'Join the waitlist' : 'Sign up'}: ${about}`} onClick={() => onSignUp(e)}>
                  {full ? 'Join the waitlist' : 'Sign up'}
                </Button>
              )}
              {isStaff && !e.cancelled && (
                <Button size="sm" aria-label={`${past ? 'Who came' : 'Who is coming'}: ${about}`} onClick={() => onOpen({ kind: 'attendance', event: e })}>
                  {past ? 'Who came' : 'Who is coming'}
                </Button>
              )}
              {isStaff && !e.cancelled && !started && (
                <>
                  <Button size="sm" variant="ghost" aria-label={`Edit: ${about}`} onClick={() => onOpen({ kind: 'edit', event: e })}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={`Cancel: ${about}`} onClick={() => onOpen({ kind: 'cancel', event: e })}>
                    Cancel
                  </Button>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
};

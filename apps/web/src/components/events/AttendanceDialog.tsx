import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LibraryEventDto } from '@library/contracts';
import { withSignal } from '../../api/client';
import { eventsApi } from '../../api/community';
import { formatTime, localDay } from '../../lib/dates';
import { CardScanForm } from '../circulation/CardLookupPanel';
import { useDeskIds } from '../circulation/desk/queries';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { whenText } from './eventText';

/** Who signed up and, on the day, checking them in by name or card. */
export const AttendanceDialog: React.FC<{ event: LibraryEventDto; onClose: () => void }> = ({ event, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const queryClient = useQueryClient();
  const key = ['events', orgId, libraryId, 'attendees', event.eventId];
  const [scans, setScans] = useState(0);
  const [note, setNote] = useState<{ text: string; problem: boolean } | null>(null);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => withSignal(signal, () => eventsApi.attendees(orgId!, libraryId!, event.eventId)),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const checkIn = useMutation({
    mutationFn: (who: { userId: string } | { cardNumber: string }) => eventsApi.checkIn(orgId!, libraryId!, event.eventId, who),
    onSuccess: ({ name, walkIn }) => setNote({ text: `${name} is checked in.${walkIn ? " They weren't on the list, or were still waiting." : ''}`, problem: false }),
    onError: (err: Error) => setNote({ text: err.message, problem: true }),
    onSettled: () => {
      setScans((n) => n + 1);
      return refresh();
    },
  });
  const undo = useMutation({
    mutationFn: (userId: string) => eventsApi.undoCheckIn(orgId!, libraryId!, event.eventId, userId),
    onError: (err: Error) => setNote({ text: err.message, problem: true }),
    onSettled: refresh,
  });
  const doorOpen = localDay(new Date()) >= localDay(event.startsAt);

  return (
    <Dialog isOpen onClose={onClose} title={event.title} description={`${whenText(event)}, ${event.place}`}>
      <div className="stack-form">
        {doorOpen ? (
          <CardScanForm key={scans} autoFocus submitLabel="Check in" loading={checkIn.isPending} onSubmit={(cardNumber) => checkIn.mutate({ cardNumber })} />
        ) : (
          <p className="home-empty">On the day of the event, you can check people in here by name or card.</p>
        )}
        {note && (
          <p role={note.problem ? 'alert' : 'status'} className={note.problem ? 'form-problem' : 'home-empty'}>
            {note.text}
          </p>
        )}
        <SectionStatus query={query} loadingMessage="Loading the list...">
          {(people) => (
            <>
              <p className="home-empty">
                {people.filter((p) => p.status === 'GOING').length} signed up
                {event.capacity !== null && ` for ${event.capacity} places`}, {people.filter((p) => p.attendedAt).length} checked in
              </p>
              {people.length > 0 && (
                <ul className="card plain-list">
                  {people.map((p) => (
                    <li key={p.userId}>
                      <div>
                        <strong>{p.name}</strong> {p.status === 'WAITLISTED' && <Pill variant="yellow">Waiting</Pill>}{' '}
                        {p.attendedAt && <Pill variant="green">Here since {formatTime(p.attendedAt)}</Pill>}
                      </div>
                      {doorOpen &&
                        (p.attendedAt ? (
                          <Button size="sm" variant="ghost" aria-label={`Undo check-in: ${p.name}`} disabled={undo.isPending} onClick={() => undo.mutate(p.userId)}>
                            Undo
                          </Button>
                        ) : (
                          <Button size="sm" aria-label={`Check in ${p.name}`} disabled={checkIn.isPending} onClick={() => checkIn.mutate({ userId: p.userId })}>
                            Check in
                          </Button>
                        ))}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </SectionStatus>
      </div>
    </Dialog>
  );
};

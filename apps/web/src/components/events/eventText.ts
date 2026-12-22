import { Audience, EventKind, LibraryEventDto, SaveEventRequest } from '@library/contracts';
import { formatDay, formatTime, getDisplayTimeZone, localDay } from '../../lib/dates';

export const KIND_LABEL: Record<EventKind, string> = {
  STORY_TIME: 'Story time',
  AUTHOR_TALK: 'Author talk',
  WORKSHOP: 'Workshop',
  BOOK_CLUB: 'Book club',
  OTHER: 'Event',
};

export const AUDIENCE_LABEL: Record<Audience, string> = { CHILDREN: 'Children', TEEN: 'Teenagers', ADULT: 'Adults' };
export const AUDIENCE_OPTIONS = [
  { value: '', label: 'Everyone' },
  ...Object.entries(AUDIENCE_LABEL).map(([value, label]) => ({ value, label })),
];

export const whenText = (e: LibraryEventDto) => `${formatDay(e.startsAt)}, ${formatTime(e.startsAt)} to ${formatTime(e.endsAt)}`;

export function placesText({ capacity, going, waiting }: LibraryEventDto): string {
  if (capacity === null) return going ? `${going} going` : 'Room for everyone';
  const free = capacity - going;
  if (free > 0) return `${free} of ${capacity} places free`;
  return waiting ? `Full, ${waiting} waiting` : 'Full';
}

const clock = (at: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: getDisplayTimeZone(), hour: '2-digit', minute: '2-digit' }).format(new Date(at));

export const toForm = (e: LibraryEventDto): SaveEventRequest => ({
  kind: e.kind,
  title: e.title,
  description: e.description,
  place: e.place,
  date: localDay(e.startsAt),
  startTime: clock(e.startsAt),
  endTime: clock(e.endsAt),
  capacity: e.capacity,
  audience: e.audience,
  bookId: e.book?.bookId ?? null,
});

/** Only the next session of a series until it is opened, and those the reader or their child is on. */
export function collapseSeries(events: LibraryEventDto[], opened: Set<string>): { event: LibraryEventDto; hidden: number }[] {
  const seen = new Map<string, { event: LibraryEventDto; hidden: number }>();
  const rows: { event: LibraryEventDto; hidden: number }[] = [];
  for (const event of events) {
    const first = event.seriesId ? seen.get(event.seriesId) : undefined;
    if (first && !opened.has(event.seriesId!) && event.mine.length === 0) {
      first.hidden++;
      continue;
    }
    const row = { event, hidden: 0 };
    rows.push(row);
    if (event.seriesId && !first) seen.set(event.seriesId, row);
  }
  return rows;
}

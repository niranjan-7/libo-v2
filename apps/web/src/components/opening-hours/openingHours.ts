import { useQuery } from '@tanstack/react-query';
import { OpeningDayDto, OpeningHoursDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const openingHoursKey = (orgId?: string, libraryId?: string) => ['openingHours', orgId, libraryId] as const;

export function useOpeningHours() {
  const { currentOrg, currentLibrary } = useAuth();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const query = useQuery({
    queryKey: openingHoursKey(orgId, libraryId),
    queryFn: ({ signal }) => withSignal(signal, () => api.openingHours.get(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    staleTime: 5 * 60_000, // changes rarely
  });
  return { orgId, libraryId, query };
}

/** "09:00" as "9:00 am". */
export function clock(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** The weekday of a calendar day, which has no time zone. */
export const dayName = (date: string) => DAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()];

export const dayText = (day: OpeningDayDto) =>
  day.hours
    ? `${clock(day.hours.opensAt)} – ${clock(day.hours.closesAt)}`
    : day.closedFor
      ? `Closed (${day.closedFor})`
      : 'Closed';

/** Whether the library is open at `now`, and when that next changes. Null if it can't be told. */
export function openingStatus(hours: OpeningHoursDto, now: Date): { open: boolean; text: string } | null {
  if (!hours.configured) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: hours.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  // Found by date, not position: the page may have been open since yesterday.
  const index = hours.nextDays.findIndex((d) => d.date === date);
  if (index < 0) return null;
  const today = hours.nextDays[index];

  if (today.hours && time >= today.hours.opensAt && time < today.hours.closesAt) {
    return { open: true, text: `Open now · until ${clock(today.hours.closesAt)}` };
  }
  if (today.hours && time < today.hours.opensAt) {
    return { open: false, text: `Closed now · opens today at ${clock(today.hours.opensAt)}` };
  }
  const closed = today.hours ? 'Closed now' : today.closedFor ? `Closed today (${today.closedFor})` : 'Closed today';
  const next = hours.nextDays.slice(index + 1).find((d) => d.hours);
  if (!next?.hours) return { open: false, text: closed };
  const when = hours.nextDays[index + 1] === next ? 'tomorrow' : dayName(next.date);
  return { open: false, text: `${closed} · opens ${when} at ${clock(next.hours.opensAt)}` };
}

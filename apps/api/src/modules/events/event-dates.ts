import { EventRepeat } from '@library/contracts';
import { addDays, weekday } from '../opening-hours/library-calendar';

/** The days of a repeating event, from its first one (all YYYY-MM-DD). */
export function sessionDates(first: string, repeat: EventRepeat, count: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    repeat === 'MONTHLY' ? sameWeekdayOfMonth(first, i) : addDays(first, i * (repeat === 'WEEKLY' ? 7 : 14)),
  );
}

/** "The second Tuesday", `months` later. A fifth one becomes the last where a month has only four. */
function sameWeekdayOfMonth(first: string, months: number): string {
  const [year, month, day] = first.split('-').map(Number);
  const monthStart = new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10);
  const toWeekday = (weekday(first) - weekday(monthStart) + 7) % 7;
  const date = addDays(monthStart, toWeekday + 7 * Math.floor((day - 1) / 7));
  return date.slice(0, 7) === monthStart.slice(0, 7) ? date : addDays(date, -7);
}

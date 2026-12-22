/**
 * One way to show dates and times: Indian English ("12 Mar 2026"), in the
 * current library's time zone rather than whatever zone the browser is in.
 *
 * Date-only values ("2026-03-12", e.g. a publication or fine date) are
 * calendar days, not instants, so they're shown as-is and never shifted a
 * day by a time zone.
 */

const LOCALE = 'en-IN';
/** Same fallback the API uses for libraries without a time zone. */
export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

let displayTimeZone = DEFAULT_TIME_ZONE;

const isValidZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat(LOCALE, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** Set by the shell when the current library changes. Unknown zones fall back to the default. */
export function setDisplayTimeZone(zone: string | null | undefined): void {
  displayTimeZone = zone && isValidZone(zone) ? zone : DEFAULT_TIME_ZONE;
}

export const getDisplayTimeZone = () => displayTimeZone;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

type DateInput = string | number | Date | null | undefined;

function toInstant(value: DateInput): { date: Date; dateOnly: boolean } | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const m = DATE_ONLY.exec(value);
    // A calendar day: pin it to UTC midnight and format it in UTC, so no zone can move it.
    if (m) return { date: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])), dateOnly: true };
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : { date, dateOnly: false };
}

function format(value: DateInput, options: Intl.DateTimeFormatOptions, timeZone?: string): string {
  const parsed = toInstant(value);
  if (!parsed) return '';
  return new Intl.DateTimeFormat(LOCALE, {
    ...options,
    timeZone: parsed.dateOnly ? 'UTC' : (timeZone ?? displayTimeZone),
  }).format(parsed.date);
}

/** "12 Mar 2026" */
export const formatDate = (value: DateInput, timeZone?: string) =>
  format(value, { day: 'numeric', month: 'short', year: 'numeric' }, timeZone);

/** "12 Mar" */
export const formatShortDate = (value: DateInput, timeZone?: string) =>
  format(value, { day: 'numeric', month: 'short' }, timeZone);

/** "Fri, 12 Mar" */
export const formatDay = (value: DateInput, timeZone?: string) =>
  format(value, { weekday: 'short', day: 'numeric', month: 'short' }, timeZone);

/** "March 2026" */
export const formatMonth = (value: DateInput, timeZone?: string) =>
  format(value, { month: 'long', year: 'numeric' }, timeZone);

/** The library's calendar day for an instant, as "2026-03-12". */
export const localDay = (value: string | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: displayTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(value),
  );

/** "4:05 pm" */
export const formatTime = (value: DateInput, timeZone?: string) =>
  format(value, { hour: 'numeric', minute: '2-digit', hour12: true }, timeZone);

/** "12 Mar 2026, 4:05 pm" */
export const formatDateTime = (value: DateInput, timeZone?: string) =>
  format(value, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }, timeZone);

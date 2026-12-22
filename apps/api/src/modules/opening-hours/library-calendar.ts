import { ClosureDto, DayHoursDto, OpeningDayDto } from '@library/contracts';

const FALLBACK_TIME_ZONE = 'Asia/Kolkata';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Longest stretch searched for an open day; past this the date is left alone. */
const MAX_DAYS_AHEAD = 400;

/** What was in force from `effectiveFrom` until the next version's date. */
export interface OpeningHoursVersion {
  /** Library-local day, YYYY-MM-DD. */
  effectiveFrom: string;
  /** Sunday first; null is a day the library doesn't open. */
  weekly: (DayHoursDto | null)[];
  closures: ClosureDto[];
}

/** The `opening_hours` library setting, oldest version first. */
export interface StoredOpeningHours {
  versions: OpeningHoursVersion[];
}

interface Queryable {
  query(sql: string, params?: any[]): Promise<any>;
}

/**
 * Which days a library is open, in its own time zone. A library that hasn't set
 * its hours is treated as open every day, as before the feature existed.
 *
 * Past days are judged by the hours in force at the time, so changing the weekly
 * hours never adds fines for days that used to be closed. A closure entered after
 * the event ("we were flooded yesterday") does count for those days.
 */
export class LibraryCalendar {
  readonly timeZone: string;
  readonly versions: readonly OpeningHoursVersion[];
  private readonly dayFormat: Intl.DateTimeFormat;

  constructor(stored: StoredOpeningHours | null, timeZone?: string) {
    this.versions = stored?.versions ?? [];
    let zone = timeZone || FALLBACK_TIME_ZONE;
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: zone });
    } catch {
      zone = FALLBACK_TIME_ZONE;
    }
    this.timeZone = zone;
    this.dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  }

  get current(): OpeningHoursVersion | null {
    return this.versions[this.versions.length - 1] ?? null;
  }

  /** The library-local calendar day of a moment, as YYYY-MM-DD. */
  localDate(at: Date): string {
    const parts = Object.fromEntries(this.dayFormat.formatToParts(at).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  /** Opening times for a local day, or why it's closed. */
  day(date: string): OpeningDayDto {
    const inForce = this.versionOn(date);
    const closure =
      this.current?.closures.find((c) => covers(c, date)) ?? inForce?.closures.find((c) => covers(c, date));
    if (closure) return { date, hours: null, closedFor: closure.name };
    if (!inForce) return { date, hours: null, closedFor: null };
    return { date, hours: inForce.weekly[weekday(date)], closedFor: null };
  }

  isClosed(date: string): boolean {
    const { hours, closedFor } = this.day(date);
    if (closedFor !== null) return true;
    return this.versionOn(date) !== null && hours === null;
  }

  /** The same moment if its day is open, otherwise the same time on the next open day. */
  nextOpen(at: Date): Date {
    for (let i = 0; i <= MAX_DAYS_AHEAD; i++) {
      const candidate = new Date(at.getTime() + i * DAY_MS);
      if (!this.isClosed(this.localDate(candidate))) return candidate;
    }
    return at;
  }

  /** `hours` later, with whole closed days not counted. Always lands on an open day. */
  addOpenHours(at: Date, hours: number): Date {
    let end = new Date(at.getTime() + hours * 60 * 60 * 1000);
    let day = this.localDate(at);
    for (let i = 0; i <= MAX_DAYS_AHEAD && day <= this.localDate(end); i++, day = addDays(day, 1)) {
      if (this.isClosed(day)) end = new Date(end.getTime() + DAY_MS);
    }
    return end;
  }

  private versionOn(date: string): OpeningHoursVersion | null {
    for (let i = this.versions.length - 1; i >= 0; i--) {
      if (this.versions[i].effectiveFrom <= date) return this.versions[i];
    }
    return null;
  }
}

/** Reads a library's hours; pass a transaction's manager to read inside it. */
export async function loadLibraryCalendar(db: Queryable, libraryId: string): Promise<LibraryCalendar> {
  const [row] = await db.query(
    `SELECT l."timezone", s."value"
     FROM "libraries" l
     LEFT JOIN "library_settings" s ON s."library_id" = l."library_id" AND s."setting_key" = 'opening_hours'
     WHERE l."library_id" = $1`,
    [libraryId],
  );
  const value = typeof row?.value === 'string' ? JSON.parse(row.value) : row?.value;
  return new LibraryCalendar(value ?? null, row?.timezone);
}

/** 0 = Sunday. */
export const weekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function covers(closure: ClosureDto, date: string): boolean {
  if (date < closure.startDate) return false; // a yearly closure starts in its first year
  if (!closure.yearly) return date <= closure.endDate;
  const day = date.slice(5);
  const from = closure.startDate.slice(5);
  const to = closure.endDate.slice(5);
  // e.g. 24 Dec to 2 Jan runs over the new year.
  return from <= to ? day >= from && day <= to : day >= from || day <= to;
}

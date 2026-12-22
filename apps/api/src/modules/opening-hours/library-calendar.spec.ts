import { LibraryCalendar, OpeningHoursVersion } from './library-calendar';
import { cleanOpeningHours } from './opening-hours.dto';

const nine = { opensAt: '09:00', closesAt: '18:00' };
const closedSundays = [null, nine, nine, nine, nine, nine, nine];
const everyDay = Array(7).fill(nine);
const version = (effectiveFrom: string, over: Partial<OpeningHoursVersion> = {}): OpeningHoursVersion => ({
  effectiveFrom,
  weekly: closedSundays,
  closures: [],
  ...over,
});
const calendar = (...versions: OpeningHoursVersion[]) => new LibraryCalendar({ versions }, 'Asia/Kolkata');

describe('LibraryCalendar', () => {
  it('is open every day until hours are set', () => {
    const none = new LibraryCalendar(null, 'Asia/Kolkata');
    const at = new Date('2026-12-20T06:00:00Z'); // a Sunday
    expect(none.isClosed('2026-12-20')).toBe(false);
    expect(none.nextOpen(at)).toEqual(at);
  });

  it('uses the library’s day, not the UTC one', () => {
    // 20:00 UTC on Saturday is already Sunday in India; moved to Monday, same time of day.
    expect(calendar(version('2026-01-01')).nextOpen(new Date('2026-12-19T20:00:00Z'))).toEqual(
      new Date('2026-12-20T20:00:00Z'),
    );
  });

  it('skips a holiday that runs into the weekly closed day', () => {
    const c = calendar(
      version('2026-01-01', {
        closures: [{ name: 'Christmas', startDate: '2026-12-25', endDate: '2026-12-26', yearly: false }],
      }),
    );
    // Friday 25th and Saturday 26th are holidays, the 27th is a Sunday.
    expect(c.nextOpen(new Date('2026-12-25T06:00:00Z'))).toEqual(new Date('2026-12-28T06:00:00Z'));
    expect(c.day('2026-12-25')).toEqual({ date: '2026-12-25', hours: null, closedFor: 'Christmas' });
  });

  it('repeats yearly closures, including over the new year', () => {
    const c = calendar(
      version('2020-01-01', {
        weekly: everyDay,
        closures: [{ name: 'Winter break', startDate: '2025-12-30', endDate: '2026-01-02', yearly: true }],
      }),
    );
    expect(['2027-12-30', '2028-01-02'].map((d) => c.isClosed(d))).toEqual([true, true]);
    expect(['2027-12-29', '2028-01-03', '2024-12-31'].map((d) => c.isClosed(d))).toEqual([false, false, false]);
  });

  it('judges past days by the hours in force then, plus closures entered later', () => {
    const c = calendar(
      version('2026-01-01'),
      version('2026-12-10', {
        weekly: everyDay,
        closures: [{ name: 'Flood', startDate: '2026-12-08', endDate: '2026-12-08', yearly: false }],
      }),
    );
    expect(c.isClosed('2026-12-06')).toBe(true); // a Sunday, before Sundays opened
    expect(c.isClosed('2026-12-13')).toBe(false); // a Sunday, after
    expect(c.isClosed('2026-12-08')).toBe(true); // entered two days later
    expect(c.isClosed('2025-12-28')).toBe(false); // before any hours were set
  });

  it('leaves the date alone if nothing opens', () => {
    const at = new Date('2026-12-20T06:00:00Z');
    expect(calendar(version('2026-01-01', { weekly: Array(7).fill(null) })).nextOpen(at)).toEqual(at);
  });

  it("doesn't count closed days towards a number of hours", () => {
    const friday = new Date('2026-12-18T06:00:00Z');
    expect(calendar(version('2026-01-01')).addOpenHours(friday, 24)).toEqual(new Date('2026-12-19T06:00:00Z'));
    expect(calendar(version('2026-01-01')).addOpenHours(friday, 72)).toEqual(new Date('2026-12-22T06:00:00Z'));
    const closed = { name: 'Holiday', startDate: '2026-12-21', endDate: '2026-12-22', yearly: false };
    expect(calendar(version('2026-01-01', { closures: [closed] })).addOpenHours(friday, 72)).toEqual(new Date('2026-12-24T06:00:00Z'));
  });
});

describe('cleanOpeningHours', () => {
  const closure = { name: ' Diwali ', startDate: '2026-11-08' };

  it('tidies closures and defaults a one-day closure', () => {
    expect(cleanOpeningHours({ weekly: closedSundays, closures: [closure] }).closures).toEqual([
      { name: 'Diwali', startDate: '2026-11-08', endDate: '2026-11-08', yearly: false },
    ]);
  });

  it.each([
    [{ weekly: Array(7).fill(null), closures: [] }, /at least one day/],
    [{ weekly: [nine], closures: [] }, /all seven days/],
    [{ weekly: [{ opensAt: '18:00', closesAt: '09:00' }, ...closedSundays.slice(1)], closures: [] }, /Sunday: closing/],
    [{ weekly: [{ opensAt: '9am', closesAt: '18:00' }, ...closedSundays.slice(1)], closures: [] }, /HH:MM/],
    [{ weekly: everyDay, closures: [{ ...closure, name: '' }] }, /name/],
    [{ weekly: everyDay, closures: [{ ...closure, startDate: '2026-02-30' }] }, /valid date/],
    [{ weekly: everyDay, closures: [{ ...closure, endDate: '2026-11-01' }] }, /before the first/],
    [{ weekly: everyDay, closures: [{ ...closure, endDate: '2027-11-08' }] }, /up to a year/],
  ])('rejects bad input %#', (dto, message) => {
    expect(() => cleanOpeningHours(dto)).toThrow(message);
  });
});

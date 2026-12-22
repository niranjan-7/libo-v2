import { LibraryCalendar } from '../opening-hours/library-calendar';
import { stillOpen } from './seats.controller';

describe('whether seats still count today', () => {
  const hours = { opensAt: '09:00', closesAt: '18:00' };
  const calendar = new LibraryCalendar(
    { versions: [{ effectiveFrom: '2026-01-01', weekly: [null, hours, hours, hours, hours, hours, hours], closures: [] }] }, // closed on Sundays
    'Asia/Kolkata',
  );
  it.each([
    ['2026-12-21T17:59:00+05:30', true],
    ['2026-12-21T18:00:00+05:30', false],
    ['2026-12-20T12:00:00+05:30', false],
  ])('at %s: %s', (at, open) => expect(stillOpen(calendar, new Date(at))).toBe(open));

  it('is always, for a library without opening hours', () => {
    expect(stillOpen(new LibraryCalendar(null), new Date())).toBe(true);
  });
});

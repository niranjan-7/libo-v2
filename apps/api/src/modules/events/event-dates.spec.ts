import { sessionDates } from './event-dates';

describe('the days of a repeating event', () => {
  it('goes week by week, across months and years', () => {
    expect(sessionDates('2026-12-22', 'WEEKLY', 3)).toEqual(['2026-12-22', '2026-12-29', '2027-01-05']);
    expect(sessionDates('2026-12-22', 'FORTNIGHTLY', 3)).toEqual(['2026-12-22', '2027-01-05', '2027-01-19']);
  });

  it('keeps the same weekday of the month', () => {
    // Second Tuesdays
    expect(sessionDates('2026-12-08', 'MONTHLY', 4)).toEqual(['2026-12-08', '2027-01-12', '2027-02-09', '2027-03-09']);
  });

  it('takes the last one where a month has no fifth', () => {
    // Fifth Thursday of December; January has four, April five
    expect(sessionDates('2026-12-31', 'MONTHLY', 5)).toEqual(['2026-12-31', '2027-01-28', '2027-02-25', '2027-03-25', '2027-04-29']);
  });
});

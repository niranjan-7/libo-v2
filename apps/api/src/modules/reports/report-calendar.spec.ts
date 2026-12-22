import { coveredPeriod, latestRun, nextRun } from './report-calendar';

describe('report calendar', () => {
  it('sends daily reports about the day before', () => {
    expect(latestRun('DAILY', '2026-03-01')).toBe('2026-03-01');
    expect(nextRun('DAILY', '2026-12-31')).toBe('2027-01-01');
    expect(coveredPeriod('DAILY', '2026-03-01')).toEqual({ from: '2026-02-28', to: '2026-02-28' });
  });

  it('sends weekly reports on Mondays about the week before', () => {
    expect(latestRun('WEEKLY', '2026-12-21')).toBe('2026-12-21'); // a Monday
    expect(latestRun('WEEKLY', '2026-12-27')).toBe('2026-12-21'); // the Sunday after
    expect(nextRun('WEEKLY', '2026-12-21')).toBe('2026-12-28');
    expect(coveredPeriod('WEEKLY', '2026-12-21')).toEqual({ from: '2026-12-14', to: '2026-12-20' });
  });

  it('sends monthly reports on the 1st about the month before, whatever its length', () => {
    expect(latestRun('MONTHLY', '2026-03-31')).toBe('2026-03-01');
    expect(nextRun('MONTHLY', '2026-01-31')).toBe('2026-02-01');
    expect(nextRun('MONTHLY', '2026-02-01')).toBe('2026-03-01');
    expect(nextRun('MONTHLY', '2026-12-15')).toBe('2027-01-01');
    expect(coveredPeriod('MONTHLY', '2026-03-01')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });
});

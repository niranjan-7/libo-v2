import { describe, expect, it } from 'vitest';
import { OpeningDayDto, OpeningHoursDto } from '@library/contracts';
import { clock, openingStatus } from './openingHours';

const nine = { opensAt: '09:00', closesAt: '18:00' };
const day = (date: string, hours: OpeningDayDto['hours'] = nine, closedFor: string | null = null) => ({ date, hours, closedFor });
const week = (...nextDays: OpeningDayDto[]): OpeningHoursDto => ({
  configured: true,
  timezone: 'Asia/Kolkata',
  weekly: [],
  closures: [],
  nextDays,
});
/** India is 5:30 ahead of UTC. */
const at = (time: string) => new Date(`2026-12-22T${time}:00+05:30`);

describe('openingStatus', () => {
  const hours = week(day('2026-12-22'), day('2026-12-23'));

  it('follows the library clock through the day', () => {
    expect(openingStatus(hours, at('08:59'))).toEqual({ open: false, text: 'Closed now · opens today at 9:00 am' });
    expect(openingStatus(hours, at('09:00'))).toEqual({ open: true, text: 'Open now · until 6:00 pm' });
    expect(openingStatus(hours, at('18:00'))).toEqual({ open: false, text: 'Closed now · opens tomorrow at 9:00 am' });
  });

  it('names the holiday and the next open day', () => {
    const closed = week(day('2026-12-22', null, 'Founders Day'), day('2026-12-23', null), day('2026-12-24'));
    expect(openingStatus(closed, at('12:00'))?.text).toBe('Closed today (Founders Day) · opens Thursday at 9:00 am');
  });

  it('says nothing without hours, or when the data is from an earlier week', () => {
    expect(openingStatus({ ...hours, configured: false }, at('12:00'))).toBeNull();
    expect(openingStatus(week(day('2026-12-01')), at('12:00'))).toBeNull();
  });
});

it('writes noon and midnight properly', () => {
  expect([clock('00:05'), clock('12:00'), clock('21:30')]).toEqual(['12:05 am', '12:00 pm', '9:30 pm']);
});

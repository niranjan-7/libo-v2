import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_TIME_ZONE,
  formatDate,
  formatDateTime,
  formatShortDate,
  formatTime,
  getDisplayTimeZone,
  setDisplayTimeZone,
} from './dates';

describe('dates', () => {
  afterEach(() => setDisplayTimeZone(null));

  it('shows Indian English dates in the library time zone', () => {
    // 20:00 UTC on 11 March is already 12 March in India.
    expect(formatDate('2026-03-11T20:00:00Z')).toBe('12 Mar 2026');
    expect(formatShortDate('2026-03-11T20:00:00Z')).toBe('12 Mar');
    expect(formatTime('2026-03-11T20:00:00Z')).toMatch(/^1:30\s?am$/i);
    expect(formatDateTime('2026-03-11T20:00:00Z')).toMatch(/^12 Mar 2026, 1:30\s?am$/i);
  });

  it('follows the library time zone once set', () => {
    setDisplayTimeZone('America/New_York');
    expect(getDisplayTimeZone()).toBe('America/New_York');
    expect(formatDate('2026-03-11T20:00:00Z')).toBe('11 Mar 2026');
    expect(formatDate('2026-03-11T20:00:00Z', 'Asia/Kolkata')).toBe('12 Mar 2026');
  });

  it('never shifts a date-only value, whatever the zone', () => {
    for (const zone of ['America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Kiritimati']) {
      setDisplayTimeZone(zone);
      expect(formatDate('1902-01-01')).toBe('1 Jan 1902');
    }
  });

  it('falls back to the default zone and returns empty text for missing or bad values', () => {
    setDisplayTimeZone('Not/AZone');
    expect(getDisplayTimeZone()).toBe(DEFAULT_TIME_ZONE);
    expect(formatDate(null)).toBe('');
    expect(formatDate('')).toBe('');
    expect(formatDate('nonsense')).toBe('');
  });
});

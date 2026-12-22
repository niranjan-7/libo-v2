import { ReportFrequency } from '@library/contracts';

/** Dates here are calendar days, YYYY-MM-DD, in the library's time zone. */
const shift = (day: string, days: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const daysSinceMonday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/** The latest sending day up to and including `today`: today, this week's Monday, or the 1st. */
export function latestRun(frequency: ReportFrequency, today: string): string {
  if (frequency === 'DAILY') return today;
  if (frequency === 'WEEKLY') return shift(today, -daysSinceMonday(today));
  return `${today.slice(0, 7)}-01`;
}

/** The first sending day after `today`. */
export function nextRun(frequency: ReportFrequency, today: string): string {
  const latest = latestRun(frequency, today);
  if (frequency === 'DAILY') return shift(latest, 1);
  if (frequency === 'WEEKLY') return shift(latest, 7);
  return latestRun('MONTHLY', shift(latest, 31));
}

/** What a report sent on `runOn` covers: the full day, week or month before it. */
export function coveredPeriod(frequency: ReportFrequency, runOn: string): { from: string; to: string } {
  const to = shift(runOn, -1);
  if (frequency === 'DAILY') return { from: to, to };
  if (frequency === 'WEEKLY') return { from: shift(runOn, -7), to };
  return { from: latestRun('MONTHLY', to), to };
}

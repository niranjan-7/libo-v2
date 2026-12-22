import { ReservationDto } from '@library/contracts';

/** "about 2 weeks": deliberately vague, since the wait is only an estimate. */
export function waitText(days: number): string {
  if (days <= 1) return 'about a day';
  if (days < 11) return `about ${days} days`;
  const weeks = Math.round(days / 7);
  if (weeks < 9) return `about ${weeks} weeks`;
  return `about ${Math.round(days / 30)} months`;
}

/** "You're #3 · about 2 weeks", or null when the hold isn't in the queue. */
export function queueText(hold: Pick<ReservationDto, 'queuePosition' | 'estimatedWaitDays'>): string | null {
  if (!hold.queuePosition) return null;
  const wait = hold.estimatedWaitDays ? ` · ${waitText(hold.estimatedWaitDays)}` : '';
  return `You're #${hold.queuePosition}${wait}`;
}

/** Past loans of a book needed before its own loan length is trusted over the policy's. */
export const MIN_LOANS_FOR_MEDIAN = 3;

/**
 * Roughly how many days until the reader at `position` gets a copy. Each copy is
 * handed to the next in line as it comes free, then is out for a typical loan again.
 *
 * `daysOut` has one entry per copy the library can lend: how long it has been on
 * loan, or null if it isn't on loan (it's set aside for someone about to borrow it).
 */
export function estimateWaitDays(position: number, daysOut: (number | null)[], loanDays: number): number | null {
  if (daysOut.length === 0) return null;
  const typical = Math.max(1, loanDays);
  const freeIn = daysOut.map((days) =>
    // A book kept past the usual length could be back any day, but rarely is today.
    days === null ? typical : Math.max(typical - days, typical / 4),
  );
  let wait = 0;
  for (let i = 0; i < position; i++) {
    const next = freeIn.indexOf(Math.min(...freeIn));
    wait = freeIn[next];
    freeIn[next] += typical;
  }
  return Math.max(1, Math.ceil(wait));
}

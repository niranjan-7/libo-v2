/** Dates in messages to readers: "12 Mar 2026", in the library's time zone. */
export function formatLibraryDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(at);
}

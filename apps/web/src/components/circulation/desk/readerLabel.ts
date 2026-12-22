/** What the desk shows for a reader: their name, or a short form of their ID when the API has no profile name. */
export function readerLabel(item: { readerUserId: string | null; readerName?: string }): string {
  if (!item.readerUserId) return 'Not kept';
  return item.readerName?.trim() || `${item.readerUserId.slice(0, 8)}…`;
}

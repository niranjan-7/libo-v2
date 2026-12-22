import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LibraryCardDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';

/**
 * Library cards kept on this device, so one can be scanned with no signal.
 * Removed when the reader signs out or their session ends.
 */
const STORAGE_KEY = 'saved_library_cards';

export interface SavedCard {
  card: LibraryCardDto;
  /** Drawn ahead of time: the QR code library may not be loadable offline. */
  qrSrc: string;
}

export function savedCards(): Record<string, SavedCard> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function store(cards: Record<string, SavedCard>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cards));
  } catch {
    // Storage full or blocked: the card just won't show offline.
  }
}

export function clearSavedCards() {
  localStorage.removeItem(STORAGE_KEY);
}

export const libraryCardKey = (orgId?: string, libraryId?: string) => ['libraryCard', orgId, libraryId] as const;

/** null = this user has no card in this library (a manager who isn't a member). */
export async function fetchCard(orgId: string, libraryId: string, signal?: AbortSignal): Promise<LibraryCardDto | null> {
  try {
    return await withSignal(signal, () => api.libraryCard.getMine(orgId, libraryId));
  } catch (err) {
    if (/no library card/i.test((err as Error).message || '')) return null;
    throw err;
  }
}

/** Fetches the reader's card for the open library in the background and keeps this device's copy current. */
export function useKeepCardForOffline(orgId: string | undefined, libraryId: string | undefined) {
  const { data: card } = useQuery({
    queryKey: libraryCardKey(orgId, libraryId),
    queryFn: ({ signal }) => fetchCard(orgId!, libraryId!, signal),
    enabled: !!orgId && !!libraryId,
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    if (!libraryId || card === undefined) return;
    if (card === null) {
      const { [libraryId]: _gone, ...rest } = savedCards();
      store(rest);
      return;
    }
    let cancelled = false;
    void import('./cardQr')
      .then(({ cardQrDataUrl }) => cardQrDataUrl(card.cardNumber))
      .then((qrSrc) => !cancelled && store({ ...savedCards(), [libraryId]: { card, qrSrc } }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [card, libraryId]);
}

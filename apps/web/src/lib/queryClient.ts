import { QueryClient, onlineManager } from '@tanstack/react-query';
import { ApiError, RECONNECTED_EVENT, subscribeConnectionStatus } from '../api/network';

/** Whether a failed query is worth retrying: connection trouble or a server error, never a 4xx. */
export function isRetryable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.kind === 'network' || error.kind === 'timeout') return true;
  return error.kind === 'http' && (error.status ?? 0) >= 500;
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Revisiting a page shows cached data at once and refreshes it in the background.
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        // request() already retries once; up to two more here, waiting 1 s, then 2 s, capped at 10 s.
        retry: (failureCount, error) => isRetryable(error) && failureCount < 2,
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 10_000),
      },
      mutations: {
        // Writes are never repeated automatically: a retried checkout could double-book.
        retry: false,
      },
    },
  });
}

export const queryClient = createQueryClient();

// Pause queries while the device is offline (not merely while the server is unreachable,
// where retries with backoff are what we want).
onlineManager.setEventListener((setOnline) =>
  subscribeConnectionStatus((status) => setOnline(status !== 'offline')),
);

// When the server comes back, reload whatever is on screen.
if (typeof window !== 'undefined') {
  window.addEventListener(RECONNECTED_EVENT, () => {
    queryClient.invalidateQueries();
  });
}

import type { ClientErrorReport } from '@library/contracts';
import { API_REQUEST_HEADERS } from '../api/client';
import { ApiError } from '../api/network';

/**
 * Sends browser crashes (uncaught errors, unhandled promise rejections and
 * React render errors) to the API's error monitoring. Best effort: it never
 * throws, sends each distinct error once per tab and at most 10 per tab, and
 * leaves out noise that isn't a bug in this app.
 */

const MAX_PER_TAB = 10;
const RELEASE: string = import.meta.env.VITE_APP_RELEASE || (import.meta.env.DEV ? 'dev' : 'web');

let context: { organizationId?: string; libraryId?: string } = {};
const sent = new Set<string>();
let sentCount = 0;

/** Set by the auth context: which organization and library the user has open. */
export function setErrorContext(next: { organizationId?: string | null; libraryId?: string | null }): void {
  context = { organizationId: next.organizationId ?? undefined, libraryId: next.libraryId ?? undefined };
}

const NOISE = [/ResizeObserver loop/i, /^Script error\.?$/i, /Loading chunk \d+ failed/i, /Failed to fetch dynamically imported module/i];

function shouldIgnore(error: unknown, message: string, stack?: string): boolean {
  // API failures are recorded on the server (5xx) or are expected answers (4xx).
  if (error instanceof ApiError) return true;
  if ((error as Error)?.name === 'AbortError') return true;
  if (NOISE.some((re) => re.test(message))) return true;
  // Browser extensions injecting into the page.
  if (stack && /(chrome|moz|safari)-extension:\/\//.test(stack) && !/\/assets\/|\/src\//.test(stack)) return true;
  return false;
}

/** Reports one error. Safe to call from anywhere. */
export function reportError(error: unknown, kind: ClientErrorReport['kind'] = 'error'): void {
  try {
    const err = error instanceof Error ? error : null;
    const message = (err?.message ?? (typeof error === 'string' ? error : JSON.stringify(error) ?? String(error))).slice(0, 1500);
    const stack = err?.stack?.slice(0, 5000);
    if (shouldIgnore(error, message, stack)) return;

    const key = `${err?.name}|${message}|${stack?.split('\n')[1] ?? ''}`;
    if (sent.has(key) || sentCount >= MAX_PER_TAB) return;
    sent.add(key);
    sentCount += 1;

    const report: ClientErrorReport = {
      kind,
      name: err?.name,
      message: message || '(no message)',
      stack,
      path: window.location.pathname,
      release: RELEASE,
      ...context,
    };
    void fetch('/api/v1/client-errors', {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...API_REQUEST_HEADERS },
      body: JSON.stringify(report),
    }).catch(() => undefined);
  } catch {
    // Reporting must never cause another error.
  }
}

/** Listens for uncaught errors and rejections; returns a function that stops listening. */
export function installErrorReporter(): () => void {
  const onError = (event: ErrorEvent) => reportError(event.error ?? event.message, 'error');
  const onRejection = (event: PromiseRejectionEvent) => reportError(event.reason, 'unhandledrejection');
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}

/** Test helper: forget what was sent. */
export function resetErrorReporter(): void {
  sent.clear();
  sentCount = 0;
  context = {};
}

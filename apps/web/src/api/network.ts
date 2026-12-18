/**
 * Network resilience for API calls: timeouts, one retry for safe requests,
 * plain-language errors, and a shared "can we reach the server?" status.
 */

export const REQUEST_TIMEOUT_MS = 15_000;
/** Fired on window once the server is reachable again, so screens can reload what failed. */
export const RECONNECTED_EVENT = 'libo:reconnected';
/** Delay before the single retry of a GET that failed on the network. */
export const RETRY_DELAY_MS = 800;

export type ApiErrorKind = 'network' | 'timeout' | 'http' | 'aborted';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly kind: ApiErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const MESSAGES = {
  network: "Can't reach the server. Check your connection and try again.",
  timeout: 'The server is taking too long to respond. Please try again in a moment.',
  serverDown: (status: number) => `The server had a problem (${status}). Please try again in a moment.`,
};

// ---- Connection status (shared by every request and the offline banner) ----

export type ConnectionStatus = 'online' | 'offline' | 'unreachable';
type Listener = (status: ConnectionStatus) => void;

let status: ConnectionStatus =
  typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online';
const listeners = new Set<Listener>();

export function getConnectionStatus(): ConnectionStatus {
  return status;
}

export function setConnectionStatus(next: ConnectionStatus) {
  if (next === status) return;
  status = next;
  listeners.forEach((l) => l(next));
}

export function subscribeConnectionStatus(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => setConnectionStatus('offline'));
  // Back online at the OS level; a request (or the banner's probe) confirms the server.
  window.addEventListener('online', () => setConnectionStatus('unreachable'));
}

// ---- fetch with timeout + retry ----

const isGatewayError = (s: number) => s === 502 || s === 503 || s === 504;

/**
 * Our API always answers errors in JSON. A 5xx without a JSON body came from something
 * in front of it (the dev proxy, nginx, a load balancer) saying the API didn't answer:
 * treat it like a network failure, not like an error the API reported.
 */
const isProxyFailure = (res: Response) =>
  res.status >= 500 && !(res.headers.get('content-type') ?? '').includes('application/json');

/**
 * fetch() that times out, retries a GET/HEAD once after a network failure or
 * gateway error, and reports reachability. Throws ApiError for network,
 * timeout and abort failures; HTTP error responses are returned to the caller.
 */
export async function resilientFetch(
  url: string,
  init: RequestInit = {},
  { timeoutMs = REQUEST_TIMEOUT_MS, retryDelayMs = RETRY_DELAY_MS } = {},
): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const canRetry = method === 'GET' || method === 'HEAD';
  const attempts = canRetry ? 2 : 1;

  let lastError: ApiError | null = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const callerSignal = init.signal;
    const onCallerAbort = () => controller.abort(callerSignal?.reason);
    if (callerSignal?.aborted) throw new ApiError('Request cancelled', 'aborted');
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (isProxyFailure(res)) {
        setConnectionStatus(navigator.onLine === false ? 'offline' : 'unreachable');
        lastError = new ApiError(MESSAGES.network, 'network', res.status);
      } else if (canRetry && attempt < attempts && isGatewayError(res.status)) {
        lastError = new ApiError(MESSAGES.serverDown(res.status), 'http', res.status);
      } else {
        setConnectionStatus('online');
        return res;
      }
    } catch (err) {
      if (callerSignal?.aborted) throw new ApiError('Request cancelled', 'aborted');
      lastError = timedOut ? new ApiError(MESSAGES.timeout, 'timeout') : new ApiError(MESSAGES.network, 'network');
      // Only a network failure says the server is unreachable; a slow reply doesn't.
      if (!timedOut) setConnectionStatus(navigator.onLine === false ? 'offline' : 'unreachable');
      if (timedOut) break; // already waited the full timeout; don't double it
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, retryDelayMs));
  }
  throw lastError ?? new ApiError(MESSAGES.network, 'network');
}

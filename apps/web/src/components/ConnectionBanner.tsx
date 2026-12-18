import React, { useEffect, useRef, useState } from 'react';
import { CloudOff, RefreshCw, Wifi } from 'lucide-react';
import {
  ConnectionStatus,
  getConnectionStatus,
  resilientFetch,
  setConnectionStatus,
  subscribeConnectionStatus,
} from '../api/network';

/** Fired once the server is reachable again, so screens can reload what failed. */
export const RECONNECTED_EVENT = 'libo:reconnected';

const PROBE_DELAYS_MS = [2000, 4000, 8000, 15000, 30000];

/** Checks the server directly; a success flips the shared status back to online. */
async function probe(): Promise<boolean> {
  try {
    const res = await resilientFetch('/api/v1/health/live', {}, { timeoutMs: 5000, retryDelayMs: 0 });
    return res.ok;
  } catch {
    return false;
  }
}

export function useConnectionStatus(): ConnectionStatus {
  const [status, setStatus] = useState(getConnectionStatus);
  useEffect(() => subscribeConnectionStatus(setStatus), []);
  return status;
}

/**
 * A slim bar at the top of the app while the browser is offline or the API can't be reached.
 * While the server is unreachable it re-checks with growing gaps, and says when it's back.
 */
export const ConnectionBanner: React.FC = () => {
  const status = useConnectionStatus();
  const [showRecovered, setShowRecovered] = useState(false);
  const [checking, setChecking] = useState(false);
  const wasDown = useRef(false);
  const attempt = useRef(0);

  useEffect(() => {
    if (status !== 'online') {
      wasDown.current = true;
      setShowRecovered(false);
      return;
    }
    if (!wasDown.current) return;
    wasDown.current = false;
    attempt.current = 0;
    window.dispatchEvent(new Event(RECONNECTED_EVENT));
    setShowRecovered(true);
    const t = setTimeout(() => setShowRecovered(false), 2500);
    return () => clearTimeout(t);
  }, [status]);

  // Re-check the server while it's unreachable (not while the device itself is offline).
  useEffect(() => {
    if (status !== 'unreachable') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const delay = PROBE_DELAYS_MS[Math.min(attempt.current, PROBE_DELAYS_MS.length - 1)];
      timer = setTimeout(async () => {
        if (cancelled) return;
        setChecking(true);
        const ok = await probe();
        if (cancelled) return;
        setChecking(false);
        attempt.current += 1;
        if (ok) setConnectionStatus('online');
        else schedule();
      }, delay);
    };
    schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [status]);

  const retryNow = async () => {
    setChecking(true);
    const ok = await probe();
    setChecking(false);
    if (ok) setConnectionStatus('online');
  };

  if (status === 'online' && !showRecovered) return null;

  if (status === 'online') {
    return (
      <div className="connection-banner ok" role="status">
        <Wifi size={15} aria-hidden="true" /> Back online
      </div>
    );
  }

  return (
    <div className="connection-banner" role="status">
      <CloudOff size={15} aria-hidden="true" />
      <span>
        {status === 'offline'
          ? "You're offline. Changes can't be saved until you reconnect."
          : "Can't reach the server. Reconnecting…"}
      </span>
      {status === 'unreachable' && (
        <button type="button" className="connection-banner-retry" onClick={retryNow} disabled={checking}>
          <RefreshCw size={13} className={checking ? 'spin' : undefined} aria-hidden="true" />
          {checking ? 'Checking…' : 'Retry now'}
        </button>
      )}
    </div>
  );
};

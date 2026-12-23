import { ComponentType, lazy } from 'react';

type Loader = () => Promise<unknown>;
const loaders: Loader[] = [];

/** A screen's file couldn't be downloaded. Only opening the page again helps: browsers may remember the failure. */
export class ScreenLoadError extends Error {}

const RELOADED_AT = 'screens-reloaded-at';
/** Long enough that a server which keeps answering with an incomplete release can't make the page reload forever. */
const RELOAD_AGAIN_AFTER_MS = 60_000;

/** True when the server has a newer release than this tab, whose files are then gone from it. */
async function isOutdated(): Promise<boolean> {
  const mine = document.querySelector('script[type="module"][src]')?.getAttribute('src');
  if (!mine) return false;
  const page = await fetch('/', { cache: 'no-store' });
  const html = await page.text();
  return page.ok && html.includes('id="root"') && !html.includes(mine);
}

/** Loads a screen. A tab left open while the app was upgraded opens itself again, in the new release. */
export async function loadScreen<M>(load: () => Promise<M>, reload = () => window.location.reload()): Promise<M> {
  try {
    return await load();
  } catch {
    if (await isOutdated().catch(() => false)) {
      try {
        if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT)) > RELOAD_AGAIN_AFTER_MS) {
          sessionStorage.setItem(RELOADED_AT, String(Date.now()));
          reload();
          return await new Promise<never>(() => undefined); // the page is on its way out
        }
      } catch {
        // Without storage there is no telling whether this was tried already, so leave it to the reader.
      }
    }
    throw new ScreenLoadError('This page could not be loaded');
  }
}

/**
 * React.lazy for a named export, remembered so all screens can be fetched ahead of
 * time once the app is idle (see preloadScreens). Each screen becomes its own file,
 * so the first load only downloads what the first page needs.
 */
export function lazyScreen<K extends string, M extends Record<K, ComponentType<any>>>(load: () => Promise<M>, name: K) {
  loaders.push(load);
  return lazy(async () => ({ default: (await loadScreen(load))[name] }));
}

/**
 * After the first page is up, quietly download the other screens so later
 * navigation doesn't wait on the network. Skipped when the user asked to save data
 * or the connection is very slow (they will load on demand instead).
 */
export function preloadScreens() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? '')) return;
  const run = () => loaders.forEach((load) => load().catch(() => undefined));
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void })
    .requestIdleCallback;
  if (idle) idle(run, { timeout: 5000 });
  else setTimeout(run, 2000);
}

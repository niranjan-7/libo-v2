import { ComponentType, lazy } from 'react';

type Loader = () => Promise<unknown>;
const loaders: Loader[] = [];

/**
 * React.lazy for a named export, remembered so all screens can be fetched ahead of
 * time once the app is idle (see preloadScreens). Each screen becomes its own file,
 * so the first load only downloads what the first page needs.
 */
export function lazyScreen<K extends string, M extends Record<K, ComponentType<any>>>(load: () => Promise<M>, name: K) {
  loaders.push(load);
  return lazy(async () => ({ default: (await load())[name] }));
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

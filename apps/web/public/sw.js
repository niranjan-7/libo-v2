/*
 * Lets the installed app open with a weak signal or none. It keeps the app's own
 * files only: nothing from /api is ever stored here (the offline library card is
 * kept by the app itself, see savedCards.ts).
 */
const PAGES = 'pages-v1';
const FILES = 'files-v1';
const MAX_FILES = 150;
/** How long to wait for the network before opening the saved copy of the app. */
const PAGE_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(saveApp());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/** The page that installs this worker loaded without it, so fetch what it needs to open again. */
async function saveApp() {
  const page = await fetch('/', { cache: 'no-cache' });
  if (!page.ok) throw new Error('The app page could not be saved');
  const html = await page.clone().text();
  const files = [...new Set(html.match(/\/assets\/[^"']+/g) || [])];
  await (await caches.open(FILES)).addAll(files);
  await (await caches.open(PAGES)).put('/', page);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api')) return;
  if (request.mode === 'navigate') event.respondWith(openPage(event));
  // Built files have a hash in their name, so a saved one is never out of date.
  else if (url.pathname.startsWith('/assets/')) event.respondWith(openFile(event));
});

/** Every address serves the same app page: the newest if the network answers in time, else the saved one. */
async function openPage(event) {
  const cache = await caches.open(PAGES);
  const fresh = fetch(event.request).then(async (response) => {
    if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
      await cache.put('/', response.clone());
    }
    return response;
  });
  event.waitUntil(fresh.catch(() => undefined));
  const saved = await cache.match('/');
  if (!saved) return fresh;
  const tooSlow = new Promise((resolve) => setTimeout(() => resolve(saved), PAGE_TIMEOUT_MS));
  return Promise.race([fresh.catch(() => saved), tooSlow]);
}

async function openFile(event) {
  const cache = await caches.open(FILES);
  // Servers often vary on Origin, which script tags send and the install step doesn't. The file is the same.
  const saved = await cache.match(event.request, { ignoreVary: true });
  if (saved) return saved;
  const response = await fetch(event.request);
  // A server that answers every address with the app page must not have that saved as a script.
  if (response.ok && !(response.headers.get('content-type') || '').includes('text/html')) {
    event.waitUntil(cache.put(event.request, response.clone()).then(() => prune(cache)));
  }
  return response;
}

/** Drops the oldest files, which belong to earlier releases. */
async function prune(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_FILES)).map((key) => cache.delete(key)));
}

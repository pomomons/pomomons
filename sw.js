/* PomoMons service worker.
 *
 * Goal: the app opens instantly and still works with no connection, without
 * ever trapping someone on a stale version.
 *
 *   - CACHE_VERSION is stamped by build.js from the hashes of the built
 *     assets, so it changes exactly when their content does and never needs
 *     bumping by hand. Old caches are deleted on activate. The literal below
 *     is only what a directly-served source tree falls back to.
 *   - Asset URLs in the precache list carry the same ?v= content hash that
 *     build.js stamps into index.html. That is what makes an upgrade safe:
 *     the page is always fetched fresh, so it always names the current
 *     hashes, and a stale cached entry under an old hash simply never
 *     matches. Before this, a returning visitor's first load paired the new
 *     index.html with the previous stylesheet out of the cache — which broke
 *     fonts outright the day the stylesheet started self-hosting them.
 *   - Navigations (the HTML page) are network-first, so an online visitor
 *     always gets the freshest index.html and only falls back to the cached
 *     copy when offline. Only the app shell's own path writes the cached
 *     shell; the standalone content pages (/research/, /pomodex/) cache
 *     under their own URLs. See networkFirstPage.
 *   - Other same-origin files (CSS/JS/sprites/backgrounds) are
 *     stale-while-revalidate: served from cache immediately, refreshed in the
 *     background for next time.
 *   - Google Fonts are cache-first (they never change under a given URL).
 *   - The signup endpoint (script.google.com) and GoatCounter are left alone
 *     entirely — they must always hit the network, and failing offline is
 *     already handled in the app.
 */

const CACHE_VERSION = 'v12';
const PRECACHE = `pomomons-precache-${CACHE_VERSION}`;
const RUNTIME  = `pomomons-runtime-${CACHE_VERSION}`;

// The app shell — enough to boot and run a full session offline. Individual
// mon sprites are intentionally left out (there are dozens); they get cached
// on first view by the stale-while-revalidate path below.
const PRECACHE_URLS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'style.css',
  'style-v2.css',
  'style-v3.css',
  'monsters.js',
  'game.js',
  'collection.js',
  'backup.js',
  'audio.js',
  'app.js',
  'strings.js',
  'signup.js',
  'assets/backgrounds/valley-sky-green.webp',
  'assets/backgrounds/valley2-trees-green.png',
  'assets/backgrounds/glade-clouds-green.png',
  'assets/backgrounds/valley-sky-red.webp',
  'assets/backgrounds/valley2-trees-red.png',
  'assets/backgrounds/glade-clouds-red.png',
  'assets/backgrounds/valley-tree-sprites.png',
  'assets/backgrounds/valley-tree-sprites.json',
  'assets/backgrounds/forest-valley2-green.webp',
  'assets/backgrounds/forest-valley2-red.webp',
  'assets/sprites/Ground/Ground2.png',
  'assets/sprites/Tomato/Tomato.png',
  'assets/sprites/Tomato/Tomato16.png',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  // Both faces are self-hosted now, so both belong in the shell.
  'assets/fonts/PressStart2P-latin.woff2',
  'assets/fonts/PomoDigits-L.woff2',
  'assets/fonts/PomoDigits-S.woff2',
];


self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PRECACHE);
    // add() one at a time rather than addAll(): a single missing file must not
    // abort the whole install.
    await Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([PRECACHE, RUNTIME]);
    const names = await caches.keys();
    await Promise.all(names.map((n) => (keep.has(n) ? null : caches.delete(n))));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only ever touch GET. Let POSTs (the signup) and everything else pass.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Cross-origin: nothing left to cache here. Both fonts are same-origin now,
  // and GoatCounter must always hit the network, so don't intercept at all.
  if (url.origin !== self.location.origin) return;

  // Same-origin navigation (the HTML document): network-first.
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstPage(request));
    return;
  }

  // Same-origin static asset: stale-while-revalidate.
  event.respondWith(staleWhileRevalidate(request));
});

// The app shell is the only page allowed to occupy the 'index.html' cache
// slot. This used to write EVERY navigation there, which was harmless while
// the site was a single page and actively wrong the moment it was not: one
// visit to /research/ stored that page's HTML as the shell, and the next
// offline launch of the app opened a page of prose instead of the timer.
// Content pages get their own runtime entry under their own URL, and only fall
// back to the shell when they have none.
const isShellPath = (p) => p === '/' || p === '/index.html';

async function networkFirstPage(request) {
  const cache   = await caches.open(PRECACHE);
  const runtime = await caches.open(RUNTIME);
  const shell   = isShellPath(new URL(request.url).pathname);

  try {
    const fresh = await fetch(request);
    // Only cache a real page. Caching unconditionally meant one 404 or 5xx
    // from the host — served with a body, so fetch resolves rather than
    // throwing — became the permanent offline shell.
    if (fresh && fresh.ok) {
      if (shell) cache.put('index.html', fresh.clone());
      else       runtime.put(request, fresh.clone());
    }
    return fresh;
  } catch (err) {
    if (!shell) {
      const hit = await runtime.match(request);
      if (hit) return hit;
    }
    return (
      (await cache.match('index.html')) ||
      (await cache.match('./')) ||
      Response.error()
    );
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(RUNTIME);
  // Check the precache too. Install fills PRECACHE, but every static request
  // was being looked up in RUNTIME alone, so the whole app shell was stored
  // on install and then never served from — downloaded twice on a first
  // visit, and kept twice. Same-URL lookup, so the ?v= hash still decides
  // whether an entry is current.
  const cached = (await cache.match(request))
    || (await (await caches.open(PRECACHE)).match(request));

  const network = fetch(request)
    .then((resp) => {
      // Only cache real, complete responses (not opaque / 206 range / errors).
      if (resp && resp.ok && resp.status === 200) cache.put(request, resp.clone());
      return resp;
    })
    .catch(() => undefined);

  return cached || (await network) || fetch(request);
}

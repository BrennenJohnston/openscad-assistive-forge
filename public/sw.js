/**
 * OpenSCAD Assistive Forge - Service Worker
 * Provides offline functionality and caching for PWA
 */

const CACHE_VERSION = '__SW_CACHE_VERSION__';
const CACHE_NAME = `openscad-forge-${CACHE_VERSION}`;

// The official OpenSCAD engines a person chose to download
// (src/js/engine-choice.js). They outlive every version of the app: only
// Remove and the app's Clear Cache delete them.
const ENGINE_CACHE = 'forge-engines-v1';
const KEPT_CACHES = [ENGINE_CACHE];

// How a kept file is looked up. Every file here is the same for everybody,
// but a host may still send `Vary: Origin`; then a file this worker stored
// would not be found for the page's own request, which has other headers.
const KEPT_FILE = { ignoreVary: true };

// Assets to cache immediately on install
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  // Note: Built assets will be discovered and cached on first load
];

// Cache strategies by resource type
const CACHE_STRATEGIES = {
  // App shell: cache-first (fast, offline-capable)
  appShell: ['/', '/index.html'],
  
  // Static assets: cache-first (CSS, JS, fonts)
  static: [/\.css$/, /\.js$/, /\.woff2?$/, /\.ttf$/],
  
  // Fonts for text() support (loaded by worker): cache-first
  fonts: [/\/fonts\//],
  
  // Examples: cache-first (they don't change often)
  examples: [/\/examples\//],
  
  // WASM: cache-first with network fallback (large, rarely changes)
  wasm: [/\/wasm\//, /\.wasm$/, /\.data$/],
  
  // Libraries: cache-first (OpenSCAD library files)
  libraries: [/\/libraries\//],
  
  // Images/icons: cache-first
  images: [/\.png$/, /\.jpg$/, /\.svg$/, /\.ico$/, /\.webp$/],
};

/**
 * Install event - precache essential assets
 */
self.addEventListener('install', (event) => {
  console.log('[Service Worker] Installing version:', CACHE_VERSION);
  
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[Service Worker] Precaching app shell');
      return cache.addAll(PRECACHE_ASSETS);
    }).then(() => {
      // Force activate immediately
      return self.skipWaiting();
    })
  );
});

/**
 * Activate event - clean up old caches and notify clients
 */
self.addEventListener('activate', (event) => {
  console.log('[Service Worker] Activating version:', CACHE_VERSION);
  
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter(
            (name) =>
              name.startsWith('openscad-forge-') &&
              name !== CACHE_NAME &&
              !KEPT_CACHES.includes(name)
          )
          .map((name) => {
            console.log('[Service Worker] Deleting old cache:', name);
            return caches.delete(name);
          })
      );
    }).then(() => {
      // Take control of all pages immediately
      return self.clients.claim();
    }).then(() => {
      // Notify all clients that a new version is active
      return self.clients.matchAll().then((clients) => {
        clients.forEach((client) => {
          client.postMessage({
            type: 'SW_UPDATED',
            version: CACHE_VERSION,
          });
        });
      });
    })
  );
});

/**
 * Fetch event - handle requests with appropriate caching strategy
 */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  
  // Skip non-GET requests
  if (request.method !== 'GET') {
    return;
  }
  
  // Skip cross-origin requests entirely — the app is fully self-hosted
  // (the old Monaco-from-jsdelivr caching branch was dead code: the
  // dependency was removed and the CSP blocks that origin anyway).
  if (url.origin !== self.location.origin) {
    return;
  }

  // A downloaded engine is answered from its own cache. This worker never
  // stores one: only a download that checked every byte puts it there.
  if (url.pathname.startsWith('/wasm/engines/')) {
    event.respondWith(keptEngineFirst(request));
    return;
  }

  // A request made with cache: 'reload' asks for the server's copy (the
  // engine worker does this when a cached engine fails its integrity check):
  // answer it from the network, and keep that answer in place of the cached one.
  if (request.cache === 'reload') {
    event.respondWith(networkFirst(request, event.clientId));
    return;
  }

  // Determine caching strategy
  const strategy = getCacheStrategy(url.pathname);
  
  event.respondWith(
    strategy === 'cache-first'
      ? cacheFirst(request, event.clientId)
      : networkFirst(request, event.clientId)
  );
});

/**
 * Determine cache strategy based on URL
 */
function getCacheStrategy(pathname) {
  // App shell
  if (CACHE_STRATEGIES.appShell.some((pattern) => pathname === pattern || pathname.match(pattern))) {
    return 'cache-first';
  }
  
  // Static assets
  if (CACHE_STRATEGIES.static.some((pattern) => pathname.match(pattern))) {
    return 'cache-first';
  }
  
  // Fonts (for OpenSCAD text() support)
  if (CACHE_STRATEGIES.fonts.some((pattern) => pathname.match(pattern))) {
    return 'cache-first';
  }
  
  // Examples
  if (CACHE_STRATEGIES.examples.some((pattern) => pathname.match(pattern))) {
    return 'cache-first';
  }
  
  // WASM files (including .wasm and .data files)
  if (CACHE_STRATEGIES.wasm.some((pattern) => pathname.match(pattern))) {
    return 'cache-first';
  }
  
  // OpenSCAD libraries
  if (CACHE_STRATEGIES.libraries.some((pattern) => pathname.match(pattern))) {
    return 'cache-first';
  }
  
  // Images
  if (CACHE_STRATEGIES.images.some((pattern) => pathname.match(pattern))) {
    return 'cache-first';
  }
  
  // Default: network-first
  return 'network-first';
}

/**
 * Maximum number of entries to keep per cache category.
 * WASM files are large (~10MB); we cap cached entries to prevent
 * unbounded storage growth from stale versions.
 */
const MAX_WASM_CACHE_ENTRIES = 6; // openscad.js + openscad.wasm + INTEGRITY.json + headroom
// The sound sets alone are a hundred files; the trim must leave them room.
const MAX_GENERAL_CACHE_ENTRIES = 400;

/** The files to keep for offline use, written by the build. */
const OFFLINE_LIST = '/offline-files.json';

/**
 * The shell's own files: the page, this worker, and the built assets the
 * page names. The trim never removes them: a page whose stylesheet or script
 * is gone from the cache asks the host for it, and after a deploy the host
 * no longer has that build's files.
 */
function isShellFile(url) {
  const pathname = typeof url === 'string' ? new URL(url, self.location.origin).pathname : url.pathname;
  return (
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/sw.js' ||
    pathname.startsWith('/assets/')
  );
}

/**
 * The host answers a path it does not have with a page: a code file under
 * /assets/ with its not-found page (404), any other path with the app's
 * page (200). For a script, a stylesheet, a worker or a font that answer is
 * not the file: it must not be stored, and it means the page asking runs a
 * build the host has moved on from.
 */
function isFallbackHtml(request, response) {
  const type = (response.headers && response.headers.get('content-type')) || '';
  if (!type.includes('text/html')) return false;
  if (request.mode === 'navigate' || request.destination === 'document') return false;
  const pathname = new URL(request.url, self.location.origin).pathname;
  return !(pathname === '/' || /\.html?$/.test(pathname));
}

/**
 * A deploy takes some seconds to reach every part of the host, and in that
 * time a file of the new build can be answered with the page. So the worker
 * asks again, after each of these waits, before it takes the file as gone.
 * 'reload' goes past the browser's own copy: the host sends the page under a
 * real file's year-long cache header, and the browser keeps it.
 */
const FALLBACK_RETRY_WAITS_MS = [1000, 2000, 4000, 8000];

async function askPastFallback(request, response) {
  for (const waitMs of FALLBACK_RETRY_WAITS_MS) {
    if (!isFallbackHtml(request, response)) break;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    response = await fetch(request, { cache: 'reload' });
  }
  return response;
}

/**
 * A page sent to reload is not sent again within this time. A reload makes a
 * new page with a new client id, so only the address can end a chain of
 * reloads. The address is the path alone: the app drops its ?example= and
 * other parameters from the address once it has read them.
 */
const STALE_RELOAD_WINDOW_MS = 60000;
const lastStaleReloadAt = new Map();

/**
 * A page whose built file the host no longer has is an older build still
 * open after a deploy. Its scripts may not run at all, so the worker sends
 * the page itself to the address it is at: the reload fetches the current
 * page and its files.
 */
async function reloadStaleClient(clientId) {
  if (!clientId || !self.clients.get) return;
  const client = await self.clients.get(clientId);
  if (!client || typeof client.navigate !== 'function') return;
  if (await pageKeepsItself(client)) return;
  const address = new URL(client.url).pathname;
  const last = lastStaleReloadAt.get(address);
  if (last !== undefined && Date.now() - last < STALE_RELOAD_WINDOW_MS) return;
  lastStaleReloadAt.set(address, Date.now());
  console.warn('[Service Worker] A page runs a build the host has moved on from; reloading it');
  // Not awaited: a person who answers the browser's leave-page question
  // with Stay keeps the navigation open for good, and the request that
  // found the file gone must still get its answer.
  client.navigate(client.url).catch((error) => {
    console.warn('[Service Worker] The page was not reloaded:', error);
  });
}

/**
 * How long a page has to say it keeps itself before it is reloaded. A page
 * whose own scripts never ran cannot answer.
 */
const STALE_ASK_MS = 1000;

/**
 * Ask the page whether it keeps itself after one of its files is gone. A
 * page with a project open says yes and offers the update itself, so the
 * person's work is not reloaded away; the Main Page says no.
 */
function pageKeepsItself(client) {
  if (typeof MessageChannel !== 'function' || typeof client.postMessage !== 'function') {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), STALE_ASK_MS);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data?.handled === true);
    };
    client.postMessage({ type: 'STALE_FILE' }, [channel.port2]);
  });
}

/**
 * Evict oldest entries from a cache when it exceeds maxEntries.
 * Uses the request URL as the sort key (FIFO by insertion).
 */
async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;

  // Delete oldest entries (first inserted), never the shell's own files nor
  // the ones kept for offline use: a library can bring hundreds of files.
  const list = await cache.match(OFFLINE_LIST, KEPT_FILE);
  const offline = new Set(
    (list ? await list.json() : []).map((file) => new URL(file, self.location.origin).href)
  );
  const expendable = keys.filter(
    (key) =>
      !isShellFile(key.url) &&
      !offline.has(key.url) &&
      new URL(key.url).pathname !== OFFLINE_LIST
  );
  const toDelete = Math.min(expendable.length, keys.length - maxEntries);
  for (let i = 0; i < toDelete; i++) {
    await cache.delete(expendable[i]);
  }
  console.log(`[Service Worker] Trimmed ${toDelete} stale entries from ${cacheName}`);
}

/**
 * Check if a URL is a WASM-related asset (large binary, rarely changes).
 */
function isWasmAsset(url) {
  const pathname = url.pathname || url;
  return CACHE_STRATEGIES.wasm.some((pattern) => String(pathname).match(pattern));
}

/**
 * Cache-first strategy: Try cache, fall back to network
 * Best for: Static assets, WASM files, examples
 */
async function cacheFirst(request, clientId) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, KEPT_FILE);
  
  if (cached) {
    return cached;
  }
  
  try {
    let response = await fetch(request);
    if (response && isFallbackHtml(request, response) && isShellFile(request.url)) {
      response = await askPastFallback(request, response);
    }
    if (response && isFallbackHtml(request, response)) {
      if (isShellFile(request.url)) await reloadStaleClient(clientId);
      return response;
    }
    if (response && response.status === 200) {
      // Clone the response (can only be consumed once)
      const responseToCache = response.clone();
      await cache.put(request, responseToCache);

      // Trim WASM cache to prevent unbounded storage growth
      const url = new URL(request.url);
      if (isWasmAsset(url)) {
        trimCache(CACHE_NAME, MAX_WASM_CACHE_ENTRIES + MAX_GENERAL_CACHE_ENTRIES);
      }
    }
    
    return response;
  } catch (error) {
    console.error('[Service Worker] Fetch failed:', error);
    
    // If offline and not in cache, return offline page
    if (request.mode === 'navigate') {
      const offlineResponse = await cache.match('/', KEPT_FILE);
      if (offlineResponse) {
        return offlineResponse;
      }
    }
    
    throw error;
  }
}

/**
 * A kept engine's file from ENGINE_CACHE, else the network (stored nowhere).
 * cache: 'reload' skips the kept copy, as the engine worker asks when a copy
 * fails its integrity check.
 */
async function keptEngineFirst(request) {
  if (request.cache !== 'reload') {
    const kept = await (await caches.open(ENGINE_CACHE)).match(request, KEPT_FILE);
    if (kept) return kept;
  }
  return fetch(request);
}

/**
 * Network-first strategy: Try network, fall back to cache
 * Best for: API calls, dynamic content
 */
async function networkFirst(request, clientId) {
  const cache = await caches.open(CACHE_NAME);
  
  try {
    let response = await fetch(request);
    if (response && isFallbackHtml(request, response) && isShellFile(request.url)) {
      response = await askPastFallback(request, response);
    }
    if (response && isFallbackHtml(request, response)) {
      if (isShellFile(request.url)) await reloadStaleClient(clientId);
      return response;
    }
    if (response && response.status === 200) {
      const responseToCache = response.clone();
      cache.put(request, responseToCache);
    }
    
    return response;
  } catch (error) {
    console.error('[Service Worker] Network failed, trying cache:', error);
    
    // Fall back to cache
    const cached = await cache.match(request, KEPT_FILE);
    if (cached) {
      return cached;
    }
    
    throw error;
  }
}

/**
 * Keep every file of the build's offline list that is not kept yet: the
 * engine, the examples, the parts of the app they open, the braille tables.
 * The page asks for it once its engine has started, so nothing of a first
 * visit waits for it. A connection lost half way leaves the rest for the next
 * visit.
 *
 * Once a newer version of this worker is there, this one stops: its cache is
 * about to go, and the browser lets the newer one take charge only when this
 * one has nothing left to do.
 */
const OFFLINE_FILES_AT_ONCE = 4;
const newerVersionThere = () =>
  Boolean(self.registration.installing || self.registration.waiting);

async function keepForOffline() {
  if (newerVersionThere()) return;
  const list = await fetch(OFFLINE_LIST, { cache: 'no-store' });
  if (!list.ok) throw new Error(`${OFFLINE_LIST}: HTTP ${list.status}`);
  // Read before it is kept: while a deploy spreads the host can answer a
  // missing list with the app's page.
  const files = await list.clone().json();
  const cache = await caches.open(CACHE_NAME);
  await cache.put(OFFLINE_LIST, list);
  let kept = 0;

  const keepNext = async () => {
    while (files.length > 0 && !newerVersionThere()) {
      const request = new Request(new URL(files.shift(), self.location.origin));
      if (await cache.match(request, KEPT_FILE)) continue;
      const response = await fetch(request);
      if (response.status !== 200 || isFallbackHtml(request, response)) {
        console.warn('[Service Worker] Not there to keep:', request.url);
        continue;
      }
      await cache.put(request, response);
      kept += 1;
    }
  };
  await Promise.all(Array.from({ length: OFFLINE_FILES_AT_ONCE }, keepNext));
  console.log(`[Service Worker] ${kept} files kept for offline use`);
}

/**
 * Message handler for cache management
 */
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'KEEP_FOR_OFFLINE') {
    event.waitUntil(
      keepForOffline().catch((error) => {
        console.warn('[Service Worker] Not everything is kept for offline use yet:', error);
      })
    );
  }

  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  
  if (event.data && event.data.type === 'CLEAR_CACHE') {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .then(() => {
          // Respond via MessageChannel port if available (fixes race condition / freeze bug)
          // The sw-manager.js sends a MessageChannel and waits for a response on port1
          if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({ type: 'CACHE_CLEARED' });
          }
          // Also broadcast to all clients for any listeners
          return self.clients.matchAll();
        })
        .then((clients) => {
          if (clients) {
            clients.forEach((client) => {
              client.postMessage({ type: 'CACHE_CLEARED' });
            });
          }
        })
    );
  }
  
  if (event.data && event.data.type === 'GET_VERSION') {
    event.ports[0].postMessage({ version: CACHE_VERSION });
  }
});

/**
 * Background sync for queued operations (future enhancement)
 */
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-presets') {
    // Future: sync presets to cloud
    console.log('[Service Worker] Background sync:', event.tag);
  }
});

/**
 * Periodic background sync (future enhancement)
 */
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'check-updates') {
    // Future: check for library updates
    console.log('[Service Worker] Periodic sync:', event.tag);
  }
});

console.log('[Service Worker] Loaded version:', CACHE_VERSION);

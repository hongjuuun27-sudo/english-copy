// Service worker: keeps the app (shell, modules, 240 materials, icons) on the device so it opens offline.
// Every path is relative to this file, so the same file works at / and under a sub-path (e.g. /english-copy/).
// Only same-origin GETs of the files below are answered; ElevenLabs, other origins and anything else on this
// origin (other apps on the same GitHub Pages host, the old app's /api/…) go to the network untouched.
//
// Release rule: when any app file changes, run `node tools/sw-stamp.mjs` — it rewrites PRECACHE from the files the
// app really loads, updates PRECACHE_HASH and bumps VERSION (tests/unit/sw.test.js fails until you do). A new
// VERSION = new sw.js bytes + a new cache name: the browser installs it, takes over at once, deletes this app's
// older caches, and open pages reload once (js/sw-register.js) — no one stays on old files.
const VERSION = 'v2';
const PRECACHE_HASH = '6eeca593ac7c';
const APP = 'english-copy';
// The scope path is part of the name, so two copies of the app on one origin (/ and /english-copy/, or a test copy)
// never delete or overwrite each other's cache, and caches of other apps (other prefixes) are never touched.
const SCOPE = new URL('./', self.location).pathname;
const CACHE = `${APP}-${VERSION}@${SCOPE}`;
const isOwnCache = (name) => name.startsWith(`${APP}-`) && name.endsWith(`@${SCOPE}`);

const PRECACHE = [
  './assets/icons/apple-touch-icon.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './css/app.css',
  './favicon.svg',
  './index.html',
  './js/app.js',
  './js/copy-bank.js',
  './js/copy-store.js',
  './js/copy-v1.js',
  './js/copy.js',
  './js/dates.js',
  './js/materials.js',
  './js/settings.js',
  './js/sw-register.js',
  './js/text.js',
  './js/tts.js',
  './js/ui/icons.js',
  './manifest.webmanifest',
];

const url = (p) => new URL(p, self.location).href;
const PRECACHED = new Set(PRECACHE.map(url));
const INDEX = url('./index.html');
// "./" and "./index.html" are the app's only pages (routes are #hashes): both are answered with the cached shell.
const PAGES = new Set([url('./'), INDEX]);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // cache: 'reload' skips the HTTP cache, so a new version never precaches yesterday's files.
    // addAll is all-or-nothing: if one file fails, this version isn't installed and the old one keeps working.
    await cache.addAll(PRECACHE.map((p) => new Request(url(p), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => isOwnCache(n) && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'version') return;
  const reply = { type: 'version', version: VERSION, hash: PRECACHE_HASH, cache: CACHE };
  if (event.ports?.[0]) event.ports[0].postMessage(reply);
  else event.source?.postMessage(reply);
});

async function fromCache(key, req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    return await fetch(req); // cache evicted or incomplete: the network still works
  } catch (e) {
    if (req.mode === 'navigate') {
      const shell = await cache.match(INDEX);
      if (shell) return shell;
    }
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return; // ElevenLabs etc.: not ours
  const key = u.origin + u.pathname; // ?query is ignored (#hash never reaches here)
  if (req.mode === 'navigate') {
    if (PAGES.has(key)) event.respondWith(fromCache(INDEX, req));
    return;
  }
  if (PRECACHED.has(key)) event.respondWith(fromCache(key, req));
});

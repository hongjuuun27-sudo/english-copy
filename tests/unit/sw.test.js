// Service worker: precache list = the files the app really loads, version stamped, relative paths only, and the
// worker's install/activate/fetch behaviour (run in a vm sandbox with fake caches) at / and at a sub-path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import { ROOT, appFiles, readSw, precacheHash, wantedList, absoluteRefs, stamp } from '../../tools/sw-stamp.mjs';

const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('precache list = every file the app loads (index.html, manifest icons, CSS, import graph)', () => {
  const sw = readSw();
  assert.deepEqual(sw.list, wantedList(), 'sw.js PRECACHE is stale: run node tools/sw-stamp.mjs');
  const files = appFiles();
  for (const must of ['./index.html', './manifest.webmanifest', './css/app.css', './favicon.svg', './js/app.js',
    './js/materials.js', './js/copy-bank.js', './js/copy-v1.js', './js/sw-register.js', './assets/icons/apple-touch-icon.png']) {
    assert.ok(files.includes(must), `${must} missing`);
  }
  for (const ic of JSON.parse(read('manifest.webmanifest')).icons) assert.ok(files.includes(`./${ic.src}`), ic.src);
  // every module named in an import is listed (independent of appFiles' walk)
  for (const f of files.filter((p) => p.endsWith('.js'))) {
    for (const m of read(f).matchAll(/from\s+'(\.\.?\/[^']+)'/g)) {
      const p = new URL(m[1], `file:///${f.slice(2)}`).pathname.slice(1);
      assert.ok(files.includes(`./${p}`), `${f} imports ${m[1]} — not precached`);
    }
  }
  assert.ok(!files.includes('./js/merge.js') && !files.some((p) => p.startsWith('./server/') || p.startsWith('./tests/')), 'unused files are not precached');
  assert.ok(!files.includes('./sw.js'));
});

test('PRECACHE_HASH matches the files (change a file → run node tools/sw-stamp.mjs → new VERSION)', () => {
  const sw = readSw();
  assert.equal(sw.hash, precacheHash(sw.list), 'app files changed but sw.js was not re-stamped: run node tools/sw-stamp.mjs');
  assert.match(sw.version, /^v\d+$/);
});

test('stamp: a changed file bumps VERSION and hash once; unchanged files leave sw.js alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sw-stamp-'));
  try {
    for (const p of [...appFiles(), './sw.js']) { mkdirSync(dirname(join(dir, p)), { recursive: true }); copyFileSync(join(ROOT, p), join(dir, p)); }
    const before = readSw(dir);
    assert.equal(stamp(dir).changed, false);
    writeFileSync(join(dir, 'css/app.css'), `${read('css/app.css')}\n/* changed */\n`);
    const r = stamp(dir);
    assert.equal(r.changed, true);
    assert.equal(r.version, `v${Number(before.version.slice(1)) + 1}`);
    const after = readSw(dir);
    assert.notEqual(after.hash, before.hash);
    assert.deepEqual(after.list, before.list);
    assert.equal(stamp(dir).changed, false);
    // a new module is picked up by the list
    writeFileSync(join(dir, 'js/extra.js'), 'export const x = 1;\n');
    writeFileSync(join(dir, 'js/text.js'), `${read('js/text.js')}\nexport { x } from './extra.js';\n`);
    stamp(dir);
    assert.ok(readSw(dir).list.includes('./js/extra.js'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('relative paths: index.html assets, manifest start_url/scope/id/icons, worker registration', () => {
  assert.deepEqual(absoluteRefs(read('index.html')), []);
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.equal(m.id, './');
  assert.equal(m.name, '영어 필사');
  for (const ic of m.icons) assert.doesNotMatch(ic.src, /^(?:\/|[a-z]+:)/i);
  assert.ok(m.icons.some((i) => i.purpose === 'maskable') && m.icons.some((i) => i.sizes === '512x512'));
  assert.match(read('js/sw-register.js'), /register\('\.\/sw\.js'\)/);
  for (const p of readSw().list) assert.match(p, /^\.\/[^/]/);
  assert.match(read('index.html'), /rel="apple-touch-icon" href="assets\/icons\/apple-touch-icon\.png"/);
});

test('in-app logo, favicon and icons are the 필사 mark (no W left)', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, />W</);
  assert.equal((html.match(/class="brand-mark"[^>]*><svg/g) || []).length, 2);
  assert.doesNotMatch(read('favicon.svg'), /<text/);
});

// ------------------------------------------------------------ the worker itself
function loadWorker(swUrl, { net = {}, names = [] } = {}) {
  const store = new Map(names.map((n) => [n, new Map()]));
  const handlers = {};
  const calls = { skipWaiting: 0, claim: 0, deleted: [], added: [], fetched: [] };
  const mkCache = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      addAll: async (reqs) => { for (const r of reqs) { calls.added.push({ url: r.url, cache: r.cache }); m.set(r.url, `body:${r.url}`); } },
      match: async (k) => m.get(typeof k === 'string' ? k : k.url),
    };
  };
  const self = {
    location: new URL(swUrl),
    addEventListener: (t, f) => { handlers[t] = f; },
    skipWaiting: async () => { calls.skipWaiting++; },
    clients: { claim: async () => { calls.claim++; } },
    registration: { scope: new URL('./', swUrl).href },
  };
  const ctx = {
    self, URL, Set, Promise,
    Request: class { constructor(url, o = {}) { this.url = url; this.cache = o.cache; } },
    caches: {
      open: async (n) => mkCache(n),
      keys: async () => [...store.keys()],
      delete: async (n) => { calls.deleted.push(n); return store.delete(n); },
    },
    fetch: async (req) => { calls.fetched.push(req.url); if (net[req.url]) return net[req.url]; throw new TypeError('offline'); },
  };
  vm.runInNewContext(read('sw.js'), ctx);
  const sw = readSw();
  const lifecycle = async (type) => { let p; handlers[type]({ waitUntil: (x) => { p = x; } }); await p; };
  const fetchEvent = async (url, { method = 'GET', mode = 'no-cors' } = {}) => {
    let res = null; let responded = false;
    handlers.fetch({ request: { url, method, mode }, respondWith: (p) => { responded = true; res = p; } });
    return responded ? { responded, body: await res.catch((e) => `error:${e.message}`) } : { responded };
  };
  return { calls, store, lifecycle, fetchEvent, cacheName: `english-copy-${sw.version}@${new URL('./', swUrl).pathname}` };
}

for (const base of ['https://me.github.io/english-copy/', 'http://127.0.0.1:8787/']) {
  const scope = new URL(base).pathname;
  test(`worker at ${scope}: install precaches every file under its own path, bypassing the HTTP cache`, async () => {
    const w = loadWorker(`${base}sw.js`);
    await w.lifecycle('install');
    const list = readSw().list;
    assert.equal(w.calls.added.length, list.length);
    assert.deepEqual(w.calls.added.map((a) => a.url), list.map((p) => new URL(p, base).href));
    assert.ok(w.calls.added.every((a) => a.cache === 'reload' && a.url.startsWith(base)));
    assert.equal(w.calls.skipWaiting, 1);
    assert.deepEqual([...w.store.keys()], [w.cacheName]);
    assert.match(w.cacheName, new RegExp(`^english-copy-v\\d+@${scope.replace(/\//g, '\\/')}$`));
  });

  test(`worker at ${scope}: activate deletes only this app's older caches at this path, then claims`, async () => {
    const other = scope === '/' ? '/english-copy/' : '/';
    const keep = ['english-writing-tts', 'other-app-v3', 'english-copy-v0@' + other, 'workbox-precache-v2-x'];
    const w = loadWorker(`${base}sw.js`, { names: ['english-copy-v0@' + scope, `english-copy-old@${scope}`, ...keep] });
    await w.lifecycle('install');
    await w.lifecycle('activate');
    assert.deepEqual(w.calls.deleted.sort(), [`english-copy-old@${scope}`, `english-copy-v0@${scope}`]);
    assert.deepEqual([...w.store.keys()].sort(), [...keep, w.cacheName].sort());
    assert.equal(w.calls.claim, 1);
  });

  test(`worker at ${scope}: answers only same-origin GETs of app files; pages fall back to the cached shell`, async () => {
    const w = loadWorker(`${base}sw.js`);
    await w.lifecycle('install');
    const u = (p) => new URL(p, base).href;
    // app files from the cache (query ignored), offline
    assert.deepEqual(await w.fetchEvent(u('js/materials.js')), { responded: true, body: `body:${u('js/materials.js')}` });
    assert.deepEqual(await w.fetchEvent(u('css/app.css?v=2')), { responded: true, body: `body:${u('css/app.css')}` });
    // the page, at "./", "./index.html" and with a query, offline → index.html
    for (const p of ['./', 'index.html', './?m=x']) assert.deepEqual(await w.fetchEvent(u(p), { mode: 'navigate' }), { responded: true, body: `body:${u('index.html')}` });
    // not ours: other origins (ElevenLabs), non-GET, other files/apps on this origin, other pages
    assert.equal((await w.fetchEvent('https://api.elevenlabs.io/v1/text-to-speech/x/with-timestamps')).responded, false);
    assert.equal((await w.fetchEvent('https://api.elevenlabs.io/v1/text-to-speech/x', { method: 'POST' })).responded, false);
    assert.equal((await w.fetchEvent(u('js/materials.js'), { method: 'POST' })).responded, false);
    assert.equal((await w.fetchEvent(u('server/sync-server.js'))).responded, false);
    assert.equal((await w.fetchEvent(u('js/merge.js'))).responded, false);
    assert.equal((await w.fetchEvent(new URL('/api/sync', base).href)).responded, false);
    assert.equal((await w.fetchEvent(new URL('/other-app/', base).href, { mode: 'navigate' })).responded, false);
    assert.equal((await w.fetchEvent(u('docs/'), { mode: 'navigate' })).responded, false);
    assert.equal(w.calls.fetched.length, 0, 'nothing went to the network');
  });

  test(`worker at ${scope}: empty cache → network; offline page without cache → error, not a wrong file`, async () => {
    const u = (p) => new URL(p, base).href;
    const w = loadWorker(`${base}sw.js`, { net: { [u('js/app.js')]: 'net:app' } });
    assert.deepEqual(await w.fetchEvent(u('js/app.js')), { responded: true, body: 'net:app' });
    assert.deepEqual(await w.fetchEvent(u('index.html'), { mode: 'navigate' }), { responded: true, body: 'error:offline' });
  });
}

test('worker answers version questions over a MessageChannel port', () => {
  const handlers = {};
  vm.runInNewContext(read('sw.js'), { self: { location: new URL('https://me.github.io/english-copy/sw.js'), addEventListener: (t, f) => { handlers[t] = f; } }, URL, Set });
  let got;
  handlers.message({ data: { type: 'version' }, ports: [{ postMessage: (d) => { got = d; } }] });
  const sw = readSw();
  assert.deepEqual({ ...got }, { type: 'version', version: sw.version, hash: sw.hash, cache: `english-copy-${sw.version}@/english-copy/` });
});

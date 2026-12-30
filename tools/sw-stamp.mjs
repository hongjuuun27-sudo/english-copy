#!/usr/bin/env node
// Keeps sw.js in step with the app files.
//
//   node tools/sw-stamp.mjs          rewrite PRECACHE (from the real file graph), PRECACHE_HASH and — if anything
//                                    changed — bump VERSION (v1 → v2 …), so browsers pick up the new files
//   node tools/sw-stamp.mjs --check  exit 1 when sw.js is stale (tests/unit/sw.test.js does the same check)
//
// "The real file graph" = what the browser loads: every href/src in index.html, the manifest's icons, url(...) in
// the CSS, and every module reachable from the entry scripts through static/dynamic imports.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SW_FILE = 'sw.js';

const isLocal = (ref) => ref && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);
const clean = (ref) => ref.split('#')[0].split('?')[0];
const rel = (p) => `./${p}`;

/** References in index.html that are not relative paths (e.g. "/css/app.css", "https://…"). */
export function absoluteRefs(html) {
  return [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1])
    .filter((r) => r && !r.startsWith('#') && !isLocal(r));
}

/** Every same-origin file the app loads, as "./path" (sorted; sw.js itself is not part of it). */
export function appFiles(root = ROOT) {
  const out = new Set();
  const read = (p) => readFileSync(join(root, p), 'utf8');
  const add = (from, ref) => {
    if (!isLocal(ref)) return null;
    const p = posix.normalize(posix.join(posix.dirname(from), clean(ref)));
    if (p.startsWith('..')) throw new Error(`${from}: ${ref} points outside the app`);
    if (!existsSync(join(root, p))) throw new Error(`${from}: ${ref} → ${p} does not exist`);
    if (out.has(p)) return null;
    out.add(p);
    return p;
  };
  const walkJs = (p) => {
    const src = read(p);
    const refs = [
      ...src.matchAll(/^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/gm),
      ...src.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm),
      ...src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((m) => m[1]);
    for (const r of refs) { const q = add(p, r); if (q) walkJs(q); }
  };
  const html = read('index.html');
  out.add('index.html');
  for (const m of html.matchAll(/<(link|script)\b[^>]*?\s(?:href|src)="([^"]+)"[^>]*>/g)) {
    const p = add('index.html', m[2]);
    if (!p) continue;
    if (p.endsWith('.js')) walkJs(p);
    if (p.endsWith('.css')) for (const u of read(p).matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) if (!u[1].startsWith('data:')) add(p, u[1]);
    if (p.endsWith('.webmanifest')) for (const ic of JSON.parse(read(p)).icons || []) add(p, ic.src);
  }
  return [...out].sort().map(rel);
}

/** VERSION, PRECACHE_HASH and PRECACHE as written in sw.js. */
export function readSw(root = ROOT) {
  const src = readFileSync(join(root, SW_FILE), 'utf8');
  const version = src.match(/^const VERSION = '([^']+)';$/m)?.[1];
  const hash = src.match(/^const PRECACHE_HASH = '([^']+)';$/m)?.[1];
  const block = src.match(/^const PRECACHE = \[\n([\s\S]*?)\];$/m)?.[1];
  if (!version || !hash || block == null) throw new Error('sw.js: VERSION / PRECACHE_HASH / PRECACHE not found');
  const list = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  return { src, version, hash, list };
}

/** The list sw.js should precache (the scope root "./" is answered with ./index.html, so it isn't listed). */
export const wantedList = (root = ROOT) => appFiles(root);

/** Short content hash over the list and every listed file (a change anywhere → a new hash → a new VERSION). */
export function precacheHash(list, root = ROOT) {
  const h = createHash('sha256');
  for (const p of list) {
    h.update(p + '\0');
    h.update(readFileSync(join(root, p)));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 12);
}

export function stamp(root = ROOT) {
  const sw = readSw(root);
  const list = wantedList(root);
  const hash = precacheHash(list, root);
  const same = hash === sw.hash && list.join() === sw.list.join();
  if (same) return { changed: false, version: sw.version, hash };
  const n = Number(sw.version.match(/^v(\d+)$/)?.[1] || 0);
  const version = `v${n + 1}`;
  const src = sw.src
    .replace(/^const VERSION = '[^']+';$/m, `const VERSION = '${version}';`)
    .replace(/^const PRECACHE_HASH = '[^']+';$/m, `const PRECACHE_HASH = '${hash}';`)
    .replace(/^const PRECACHE = \[\n[\s\S]*?\];$/m, `const PRECACHE = [\n${list.map((p) => `  '${p}',\n`).join('')}];`);
  writeFileSync(join(root, SW_FILE), src);
  return { changed: true, from: sw.version, version, hash };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const sw = readSw();
    const list = wantedList();
    const ok = sw.hash === precacheHash(list) && sw.list.join() === list.join();
    console.log(ok ? `sw.js ${sw.version} is up to date` : 'sw.js is stale: run node tools/sw-stamp.mjs');
    process.exit(ok ? 0 : 1);
  }
  const r = stamp();
  console.log(r.changed ? `sw.js ${r.from} → ${r.version} (hash ${r.hash})` : `sw.js ${r.version} is up to date`);
}

// Registers ./sw.js (relative, so it works at / and under a sub-path) and follows new versions.
// When a NEW worker takes over an open page, the page reloads once so it runs the new files — but never while the
// user is typing: then it waits until they leave the box, switch screens or hide the app. Text is saved first.
// No service worker (http:// on a LAN address, old browsers): the app works the same, just not offline.
const UPDATE_EVERY_MS = 60 * 60 * 1000;

export const swSupported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && !!window.isSecureContext;

/**
 * @param {{ flush?: () => void, busy?: () => boolean }} o
 *   flush: save whatever is typed; busy: true while reloading now would interrupt the user
 */
export function registerServiceWorker({ flush = () => {}, busy = () => false } = {}) {
  if (!swSupported()) return null;
  const sw = navigator.serviceWorker;
  // The very first install also "takes over" (clients.claim) — that's not an update, nothing to reload.
  let controlled = !!sw.controller;
  // A shift-reload opens the page without a controller although a worker is active: a later takeover is an update.
  sw.getRegistration('./').then((r) => { if (r?.active) controlled = true; }).catch(() => {});
  let pending = false;
  let reloading = false;

  // force: the app is hidden — nobody is typing, even if the box still has focus
  const reloadNow = (force = false) => {
    if (reloading) return;
    if (!force && busy()) { pending = true; return; }
    pending = false;
    reloading = true;
    try { flush(); } catch (e) { console.error(e); }
    location.reload();
  };
  const retry = () => { if (pending) setTimeout(() => reloadNow(document.visibilityState === 'hidden'), 0); }; // after focus moved / the route rendered

  sw.addEventListener('controllerchange', () => {
    if (!controlled) { controlled = true; return; }
    reloadNow(document.visibilityState === 'hidden');
  });
  document.addEventListener('focusout', retry);
  window.addEventListener('hashchange', retry);

  const ready = sw.register('./sw.js').catch((e) => { console.warn('service worker not registered', e); return null; });
  // A home-screen app can stay open for days: look for a new version when it comes back and once an hour.
  const update = () => ready.then((reg) => reg?.update()).catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') retry();
    else update();
  });
  setInterval(() => { if (document.visibilityState === 'visible') update(); }, UPDATE_EVERY_MS);
  return ready;
}

/** What the controlling worker says about itself: { version, cache } or null (none / no answer). */
export function swVersion(timeoutMs = 1500) {
  const c = swSupported() ? navigator.serviceWorker.controller : null;
  if (!c) return Promise.resolve(null);
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), timeoutMs);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data || null); };
    c.postMessage({ type: 'version' }, [ch.port2]);
  });
}

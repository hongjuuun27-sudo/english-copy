#!/usr/bin/env python3
"""Offline + home-screen check in headless Chrome, at the root (/) and under a sub-path (/english-copy/).

Copies the app files (the sw.js PRECACHE list + sw.js) into a temp dir twice — <tmp>/ and <tmp>/english-copy/ — and
serves both from ONE origin (python http.server on 127.0.0.1, a secure context), like GitHub Pages hosting several
apps on one user site. For each path it checks:
  register   worker scope = that path, controller, cache english-copy-<v>@<path> holds exactly PRECACHE,
             every file the page loaded is in PRECACHE, manifest via CDP (start_url/scope/id, icons 200 + sizes)
  offline    offline reload / new tab / index.html?query → app opens, 필사 → 대조 → 기록 → 설정 work, draft survives
  external   ElevenLabs request is not answered by the worker (from_service_worker false) and never cached
  update     served sw.js gets a new VERSION (+ a marked index.html): new cache, own old cache deleted, other caches
             (other app, the other path's copy, TTS) kept; idle tab reloads once, typing tab waits until blur and
             keeps the text; afterwards offline opens the new version; ew.db.v1 / ew.settings.v1 untouched
Usage: /workspace/pwenv/bin/python tests/e2e/sw_check.py [shots_dir]
"""
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CHROME = '/usr/bin/google-chrome'
SUB = '/english-copy/'
MP3 = os.path.join(ROOT, 'tests', 'fixtures', 'tone-2500ms.mp3')
V1_DB = json.dumps({'copies': {}, 'passages': {}, 'marker': 'old-app-db'})
V1_SETTINGS = json.dumps({'elevenKey': '', 'marker': 'old-app-settings'})

results = []


def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail and not cond else ''), flush=True)
    return cond


def sw_source():
    return open(os.path.join(ROOT, 'sw.js'), encoding='utf8').read()


def precache():
    block = re.search(r"^const PRECACHE = \[\n([\s\S]*?)\];$", sw_source(), re.M).group(1)
    return re.findall(r"'([^']+)'", block)


def version():
    return re.search(r"^const VERSION = '([^']+)';$", sw_source(), re.M).group(1)


def copy_app(dst):
    for p in precache() + ['./sw.js']:
        src = os.path.join(ROOT, p[2:])
        out = os.path.join(dst, p[2:])
        os.makedirs(os.path.dirname(out), exist_ok=True)
        shutil.copyfile(src, out)


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


def wait_controlled(page):
    # A reload that lands exactly while the very first worker activates is not claimed (clients.claim only takes pages
    # that already exist) — that page is controlled from its next load on. Reload once in that case.
    try:
        page.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller', timeout=6000)
    except Exception:  # noqa: BLE001
        page.reload()
        page.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller', timeout=15000)


def cache_names(page):
    return page.evaluate('caches.keys()')


def cache_urls(page, name):
    return page.evaluate('async (n) => (await (await caches.open(n)).keys()).map((r) => r.url)', name)


def run_base(browser, origin, base, tmp, shots):
    url = origin + base
    v = version()
    cache = f'english-copy-{v}@{base}'
    tag = f'[{base}]'
    ctx = browser.new_context(viewport={'width': 412, 'height': 915}, service_workers='allow')
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    loaded = []
    page.on('request', lambda r: loaded.append(r.url) if r.url.startswith(origin) else None)
    every = []  # every request of this context, the worker's included
    ctx.on('request', lambda r: every.append(r.url))
    page.goto(url)
    # the old app's keys on this origin: read-only for the new app
    page.evaluate('([a, b]) => { localStorage.setItem("ew.db.v1", a); localStorage.setItem("ew.settings.v1", b); }', [V1_DB, V1_SETTINGS])
    page.reload()
    wait_controlled(page)
    page.wait_for_selector('[data-test=copy-original]')

    # ---- register
    reg = page.evaluate('navigator.serviceWorker.getRegistration().then((r) => ({ scope: r.scope, script: r.active && r.active.scriptURL }))')
    check(f'{tag} worker registered with scope = this path', reg['scope'] == url and reg['script'] == url + 'sw.js', str(reg))
    names = cache_names(page)
    check(f'{tag} cache name has version + path ({cache})', cache in names, str(names))
    want = sorted(origin + base + p[2:] for p in precache())
    got = sorted(cache_urls(page, cache))
    check(f'{tag} cache holds exactly the {len(want)} PRECACHE files', got == want, f'missing {set(want) - set(got)} extra {set(got) - set(want)}')
    page.goto(url + '#/history')
    page.goto(url + '#/settings')
    page.wait_for_selector('[data-test=sw-status]')
    page.wait_for_function(f'document.querySelector("[data-test=sw-status]").textContent.includes("{v}")', timeout=5000)
    check(f'{tag} 설정 shows offline ready + version', '인터넷이 없어도 열려요' in page.text_content('[data-test=sw-status]'))
    page_files = {u.split('?')[0].split('#')[0] for u in loaded} - {url, url + 'sw.js'}
    check(f'{tag} every file the page loaded is precached', page_files <= set(want), str(page_files - set(want)))

    cdp = ctx.new_cdp_session(page)
    man = cdp.send('Page.getAppManifest')
    m = json.loads(man.get('data') or '{}')
    check(f'{tag} manifest found at this path', man.get('url') == url + 'manifest.webmanifest' and not man.get('errors'), str(man.get('errors')))
    check(f'{tag} manifest start_url/scope/id relative "./"', m.get('start_url') == './' and m.get('scope') == './' and m.get('id') == './', str(m))
    # 'in-incognito' only means Playwright's throw-away profile; everything else would be a real problem
    inst = [e for e in cdp.send('Page.getInstallabilityErrors').get('installabilityErrors', []) if e['errorId'] != 'in-incognito']
    check(f'{tag} installable (no installability errors)', not inst, str(inst))
    icons = page.evaluate('''(icons) => Promise.all(icons.map((ic) => new Promise((res) => {
      const im = new Image(); const u = new URL(ic.src, location.href + 'manifest.webmanifest').href;
      im.onload = () => res({ u, ok: im.naturalWidth + 'x' + im.naturalHeight === ic.sizes, s: im.naturalWidth });
      im.onerror = () => res({ u, ok: false }); im.src = u; })))''', m.get('icons', []))
    check(f'{tag} manifest icons load with their sizes, under this path', all(i['ok'] and i['u'].startswith(url) for i in icons), str(icons))

    # ---- external (online): ElevenLabs goes to the network, not to the worker
    hits = []
    def eleven(route):
        hits.append(route.request.url)
        route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({
            'audio_base64': __import__('base64').b64encode(open(MP3, 'rb').read()).decode(),
            'alignment': {'characters': [], 'character_start_times_seconds': [], 'character_end_times_seconds': []}}))
    ctx.route('https://api.elevenlabs.io/**', eleven)
    page.goto(url + '#/settings')
    page.click('details.adv summary')
    page.fill('#elevenkey', 'sk_test_fake')
    with page.expect_response(lambda r: 'api.elevenlabs.io' in r.url) as resp:
        page.click('[data-test=test-eleven]')
    page.wait_for_function('document.querySelector("[data-test=eleven-status]").textContent.includes("연결됐어요")', timeout=10000)
    check(f'{tag} ElevenLabs request not answered by the worker', hits and resp.value.from_service_worker is False, f'hits={len(hits)} fromSW={resp.value.from_service_worker}')
    all_cached = [u for n in cache_names(page) for u in cache_urls(page, n)]
    check(f'{tag} nothing outside the app is cached', all(u.startswith(origin) for u in all_cached))
    page.fill('#elevenkey', '')
    page.click('[data-action=save-eleven]')

    # ---- offline
    ctx.set_offline(True)
    page.goto(url)
    page.reload()
    page.wait_for_selector('[data-test=copy-original]', timeout=10000)
    check(f'{tag} offline reload opens the app', page.is_visible('#copy-text'))
    page.fill('#copy-text', 'Offline draft line')
    page.wait_for_function('document.querySelector("[data-test=copy-savestate]").textContent.includes("저장됨")', timeout=5000)
    page.reload()
    page.wait_for_selector('#copy-text')
    check(f'{tag} offline: the draft survives a reload', page.input_value('#copy-text') == 'Offline draft line')
    page.click('[data-test=copy-check]')
    page.wait_for_selector('[data-test=copy-meaning]', timeout=5000)
    check(f'{tag} offline: 대조 shows the compare + meaning', page.is_visible('[data-test=copy-compare] .cp-cmp, [data-test=copy-compare] *') and page.is_visible('[data-test=copy-meaning]'))
    page.click('[data-test=copy-next]')
    page.wait_for_selector('#copy-text')
    check(f'{tag} offline: 다음 필사 gives a new empty material', page.input_value('#copy-text') == '')
    page.goto(url + '#/history')
    page.wait_for_selector('[data-test=history-item]')
    check(f'{tag} offline: 기록 lists the check', page.locator('[data-test=history-item]').count() >= 1)
    page.locator('[data-test=history-item]').first.click()
    page.wait_for_selector('[data-test=history-original]')
    check(f'{tag} offline: a record opens (원문·내 글·대조)', 'Offline draft line' in page.text_content('#view'))
    page.goto(url + 'index.html?from=homescreen#/settings')
    page.wait_for_selector('[data-test=font-settings]')
    page.click('button[data-font]:last-child')
    check(f'{tag} offline: index.html?query opens 설정, font size changes', page.evaluate('document.documentElement.dataset.fs') == page.evaluate('JSON.parse(localStorage.getItem("ew.copy.settings.v1")).fontSize'))
    page.click('button[data-font]:nth-child(2)')
    p2 = ctx.new_page()
    p2.goto(url + '#/history')
    p2.wait_for_selector('[data-test=history-item]', timeout=10000)
    check(f'{tag} offline: a new tab opens the app', True)
    p2.close()
    icon_ok = page.evaluate("fetch('assets/icons/icon-192.png').then((r) => r.ok && r.headers.get('content-type').includes('png'))")
    check(f'{tag} offline: icons come from the cache', icon_ok)
    p3 = ctx.new_page()
    try:
        p3.goto(origin + '/not-this-app/', timeout=5000)
        foreign = 'copy-original' in p3.content() or '영어 필사' in (p3.title() or '')
    except Exception:
        foreign = False
    p3.close()
    check(f'{tag} offline: other paths on this origin are NOT answered with this app', not foreign)
    if shots:
        page.goto(url)
        page.wait_for_selector('[data-test=copy-original]')
        page.screenshot(path=os.path.join(shots, f'offline{base.replace("/", "-").rstrip("-") or "-root"}-412.png'))
    ctx.set_offline(False)
    outside = [u for u in every if not u.startswith(('data:', 'blob:', url, 'https://api.elevenlabs.io/'))
               and not u.startswith(origin + '/not-this-app/')]
    check(f'{tag} every request stays under this path (ElevenLabs only with the key)', not outside, str(outside[:5]))
    check(f'{tag} no sync / Grok / x.ai requests', not any(re.search(r'x\.ai|/api/|grok', u, re.I) for u in every))
    check(f'{tag} no page errors', not errors, '; '.join(errors[:3]))
    return ctx, page


def run_update(ctx, origin, base, tmp, other_base):
    url = origin + base
    tag = f'[{base} update]'
    old_v = version()
    old_cache = f'english-copy-{old_v}@{base}'
    a = ctx.pages[0]
    a.goto(url)
    a.wait_for_selector('#copy-text')
    b = ctx.new_page()
    b.goto(url + '#/history')
    b.wait_for_selector('[data-test=history-stats]')
    loads = {'a': 0, 'b': 0}
    a.on('load', lambda _: loads.__setitem__('a', loads['a'] + 1))
    b.on('load', lambda _: loads.__setitem__('b', loads['b'] + 1))
    # caches of others on this origin: another app, the old app's (if it had any), the other path's copy
    foreign = ['other-app-v1', 'english-writing-cache', f'english-copy-v0@{other_base}']
    a.evaluate('(ns) => Promise.all(ns.map((n) => caches.open(n).then((c) => c.put("/x-" + n, new Response("x")))))', foreign)
    # user is typing on A (focused, not yet saved)
    a.click('#copy-text')
    a.keyboard.type('typing while a new version lands')
    a.evaluate('window.__mark = 1')
    b.evaluate('window.__mark = 1')

    # publish a new version at this path only
    d = tmp + base
    sw = open(os.path.join(d, 'sw.js'), encoding='utf8').read()
    new_v = 'v' + str(int(old_v[1:]) + 1)
    open(os.path.join(d, 'sw.js'), 'w', encoding='utf8').write(sw.replace(f"const VERSION = '{old_v}';", f"const VERSION = '{new_v}';"))
    html = open(os.path.join(d, 'index.html'), encoding='utf8').read()
    open(os.path.join(d, 'index.html'), 'w', encoding='utf8').write(html.replace('<html lang="ko">', '<html lang="ko" data-build="new">'))
    b.evaluate('navigator.serviceWorker.getRegistration().then((r) => r.update())')
    new_cache = f'english-copy-{new_v}@{base}'
    # B reloads by itself (its execution context goes away), so poll instead of waiting inside the page
    deadline = time.time() + 15
    while time.time() < deadline:
        try:
            if b.evaluate('document.documentElement.dataset.build') == 'new':
                break
        except Exception:
            pass
        time.sleep(0.2)
    names = b.evaluate('caches.keys()')
    check(f'{tag} new cache {new_cache}, own old cache deleted', new_cache in names and old_cache not in names, str(names))
    check(f'{tag} other caches kept (other app, other path, old-app name)', all(n in names for n in foreign), str(names))
    b.wait_for_selector('[data-test=history-stats]')
    check(f'{tag} idle tab reloaded once onto the new files', b.evaluate('document.documentElement.dataset.build') == 'new' and b.evaluate('window.__mark') is None and loads['b'] == 1, str(loads))
    time.sleep(1.0)
    check(f'{tag} typing tab NOT reloaded while the box has focus', a.evaluate('window.__mark') == 1 and loads['a'] == 0, str(loads))
    a.click('[data-test=copy-guide]')  # leave the box
    a.wait_for_function('document.documentElement.dataset.build === "new"', timeout=10000)
    a.wait_for_selector('#copy-text')
    check(f'{tag} typing tab reloaded after blur and the text is kept', a.input_value('#copy-text').endswith('typing while a new version lands') and loads['a'] == 1, a.input_value('#copy-text'))
    time.sleep(1.5)
    check(f'{tag} no reload loop', loads == {'a': 1, 'b': 1}, str(loads))
    v = a.evaluate('''() => new Promise((res) => { const ch = new MessageChannel(); ch.port1.onmessage = (e) => res(e.data.version);
      navigator.serviceWorker.controller.postMessage({ type: 'version' }, [ch.port2]); })''')
    check(f'{tag} controller is the new version', v == new_v, v)
    ctx.set_offline(True)
    b.reload()
    b.wait_for_selector('[data-test=history-stats]')
    check(f'{tag} offline after update opens the new version', b.evaluate('document.documentElement.dataset.build') == 'new')
    ctx.set_offline(False)
    kept = a.evaluate('[localStorage.getItem("ew.db.v1"), localStorage.getItem("ew.settings.v1")]')
    check(f'{tag} ew.db.v1 / ew.settings.v1 untouched', kept == [V1_DB, V1_SETTINGS], str(kept))
    b.close()


def main():
    shots = sys.argv[1] if len(sys.argv) > 1 else None
    if shots:
        os.makedirs(shots, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='sw-check-')
    copy_app(tmp)
    copy_app(tmp + SUB)
    port = free_port()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1', '--directory', tmp],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    origin = f'http://127.0.0.1:{port}'
    try:
        for _ in range(50):
            try:
                socket.create_connection(('127.0.0.1', port), timeout=0.2).close()
                break
            except OSError:
                time.sleep(0.1)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROME, headless=True)
            ctx_root, _ = run_base(browser, origin, '/', tmp, shots)
            ctx_sub, _ = run_base(browser, origin, SUB, tmp, shots)
            # one origin, both apps installed side by side
            for ctx in (ctx_root, ctx_sub):
                ctx.close()
            ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, service_workers='allow')
            for base in ('/', SUB):
                p = ctx.new_page()
                p.goto(origin + base)
                if base == '/':
                    p.evaluate('([a, b]) => { localStorage.setItem("ew.db.v1", a); localStorage.setItem("ew.settings.v1", b); }', [V1_DB, V1_SETTINGS])
                wait_controlled(p)
                p.wait_for_selector('[data-test=copy-original]')
            names = ctx.pages[0].evaluate('caches.keys()')
            v = version()
            check('[both] root and sub-path keep separate caches on one origin', f'english-copy-{v}@/' in names and f'english-copy-{v}@{SUB}' in names, str(names))
            scopes = ctx.pages[0].evaluate('navigator.serviceWorker.getRegistrations().then((rs) => rs.map((r) => r.scope).sort())')
            check('[both] two registrations, one per path', scopes == sorted([origin + '/', origin + SUB]), str(scopes))
            if shots:
                ctx.pages[1].screenshot(path=os.path.join(shots, 'subpath-1440.png'))
            for p in ctx.pages[1:]:
                p.close()
            # update the sub-path copy only; the root copy's cache must stay
            sub = ctx.pages[0]
            sub.goto(origin + SUB)
            wait_controlled(sub)
            sub.wait_for_selector('#copy-text')
            run_update(ctx, origin, SUB, tmp, '/')
            names = ctx.pages[0].evaluate('caches.keys()')
            check('[both] updating the sub-path left the root cache alone', f'english-copy-{v}@/' in names, str(names))
            ctx.close()
            # and the root copy updates on its own
            ctx = browser.new_context(viewport={'width': 412, 'height': 915}, service_workers='allow')
            p = ctx.new_page()
            p.goto(origin + '/')
            p.evaluate('([a, b]) => { localStorage.setItem("ew.db.v1", a); localStorage.setItem("ew.settings.v1", b); }', [V1_DB, V1_SETTINGS])
            p.reload()
            wait_controlled(p)
            p.wait_for_selector('#copy-text')
            run_update(ctx, origin, '/', tmp, SUB)
            ctx.close()
            browser.close()
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()

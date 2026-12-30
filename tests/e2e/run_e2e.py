#!/usr/bin/env python3
"""E2E for the static 필사 app in headless Chrome (Playwright), at / and under a sub-path (/english-copy/).

Copies the app files (sw.js PRECACHE + sw.js) into <tmp>/ and <tmp>/english-copy/ and serves both from one static
server (python http.server), like GitHub Pages. Every test runs at both paths in a fresh browser context and
records EVERY request the page makes: all of them must stay under the app's own path (no sync server, no Grok /
x.ai, nothing else); ElevenLabs (mocked with context.route, never the real API) only in the test that saves a key.
Offline reopen + service-worker update are checked by tests/e2e/sw_check.py (run-all.sh runs both).

Usage: /workspace/pwenv/bin/python tests/e2e/run_e2e.py [name-filter]
"""
import base64
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import traceback

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(__file__))
from sw_check import copy_app, free_port  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CHROME = '/usr/bin/google-chrome'
SUB = '/english-copy/'
MP3 = os.path.join(ROOT, 'tests', 'fixtures', 'tone-2500ms.mp3')
ELEVEN = 'https://api.elevenlabs.io/'

results = []  # (name, ok)
CHECKS = [0, 0]  # passed, total


def fixture():
    """The old app's data (tests/fixtures/v1-copy-data.js) as JSON."""
    js = ("import('./tests/fixtures/v1-copy-data.js').then((m) => console.log(JSON.stringify("
          "{ db: m.v1DbRaw(), file: m.v1ExportFile(), settings: m.V1_SETTINGS_RAW, ids: m.EXPECTED_IDS })))")
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', js], cwd=ROOT))


FX = fixture()


class T:
    """One test at one base path: a fresh context + page, a request log, checks."""

    def __init__(self, browser, origin, base, name, viewport=(412, 915), **ctx_opts):
        self.origin, self.base, self.url, self.name = origin, base, origin + base, name
        self.ctx = browser.new_context(viewport={'width': viewport[0], 'height': viewport[1]}, service_workers='block',
                                       accept_downloads=True, **ctx_opts)
        self.requests = []
        self.ctx.on('request', lambda r: self.requests.append(r.url))
        self.page = self.ctx.new_page()
        self.errors = []
        self.page.on('pageerror', lambda e: self.errors.append(str(e)))
        self.ok = True

    def check(self, what, cond, detail=''):
        CHECKS[1] += 1
        CHECKS[0] += 1 if cond else 0
        if not cond:
            self.ok = False
            print(f'   FAIL {what}' + (f' — {detail}' if detail else ''), flush=True)
        return cond

    def open(self, hash_='#/'):
        self.page.goto(self.url + hash_)
        self.page.wait_for_selector('.vroot')

    def seed(self, items):
        """Set localStorage keys before the app runs (blank page of the same origin first)."""
        self.page.goto(self.url + 'manifest.webmanifest')
        self.page.evaluate('(kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }', items)

    def ls(self, key):
        return self.page.evaluate('(k) => localStorage.getItem(k)', key)

    def entries(self):
        return list((json.loads(self.ls('ew.copy.v2') or '{}').get('entries') or {}).values())

    def material(self):
        return self.page.get_attribute('[data-test=copy-original]', 'data-material')

    def material_text(self, mid=None):
        """The material's words without A:/B: labels, as a user would type them."""
        mid = mid or self.material()
        return self.page.evaluate('''async (id) => { const m = await import('./js/materials.js'); const c = await import('./js/copy.js');
          return c.stripSpeakers(m.MATERIAL_BY_ID[id].en).replace(/\\n/g, ' '); }''', mid)

    def type_copy(self, text):
        self.page.fill('#copy-text', text)
        self.page.wait_for_function('document.querySelector("[data-test=copy-savestate]").textContent.includes("저장됨")', timeout=5000)

    def toast(self):
        self.page.wait_for_selector('#toast:not([hidden])', timeout=5000)
        return self.page.text_content('#toast')

    def finish(self, allow_eleven=False):
        bad = []
        for u in self.requests:
            if u.startswith(('data:', 'blob:')) or u.startswith(self.url):
                continue
            if allow_eleven and u.startswith(ELEVEN):
                continue
            bad.append(u)
        self.check('every request stays under the app path' + (' (+ ElevenLabs)' if allow_eleven else ''), not bad, str(bad[:5]))
        self.check('no sync / Grok / x.ai requests', not any(re.search(r'x\.ai|/api/|sync|grok', u, re.I) for u in self.requests),
                   str([u for u in self.requests if re.search(r'x\.ai|/api/|sync|grok', u, re.I)][:5]))
        self.check('no page errors', not self.errors, '; '.join(self.errors[:3]))
        self.ctx.close()
        return self.ok


# ------------------------------------------------------------------ tests
def t_copy_check_next(t):
    """필사 → 대조 (똑같이 / 틀린 철자) → 뜻·표현·노트 → 다음 필사."""
    t.open()
    p = t.page
    t.check('opens straight to a material', p.is_visible('[data-test=copy-original]') and p.is_visible('#copy-text'))
    t.check('textarea: spellcheck/autocorrect/autocapitalize off', p.evaluate('''() => { const a = document.querySelector('#copy-text');
      return a.spellcheck === false && a.getAttribute('autocorrect') === 'off' && a.getAttribute('autocapitalize') === 'off'; }'''))
    m1 = t.material()
    text = t.material_text()
    t.check('no meaning before 대조', not p.is_visible('[data-test=copy-meaning]'))
    t.type_copy(text)
    t.check('word count n / total', re.match(r'^\d+ / \d+단어$', p.text_content('[data-test=copy-wc]')) is not None, p.text_content('[data-test=copy-wc]'))
    p.click('[data-test=copy-check]')
    p.wait_for_selector('[data-test=copy-compare] .cp-cmp, [data-test=copy-compare]')
    t.check('identical copy → "원문과 똑같이 썼어요."', '원문과 똑같이 썼어요' in p.text_content('[data-test=copy-note]'))
    t.check('no score shown', not re.search(r'\d+\s*점|\d+%', p.text_content('[data-test=copy-compare]')))
    t.check('after 대조: 한글 뜻 + 핵심 표현 + 노트', p.is_visible('[data-test=copy-ko]') and p.is_visible('[data-test=copy-expr]') and p.is_visible('[data-test=copy-note-ko]'))
    t.check('[다른 거] gone after 대조, [다음 필사] shown', not p.is_visible('[data-test=copy-other]') and p.is_visible('[data-test=copy-next]'))
    p.click('[data-test=copy-next]')
    p.wait_for_selector('#copy-text')
    m2 = t.material()
    t.check('다음 필사 → another material, empty box', m2 != m1 and p.input_value('#copy-text') == '', f'{m1} → {m2}')
    # a typo, a missing word and an added word
    words = t.material_text().split(' ')
    typo = words[0][:-1] + ('x' if words[0][-1] != 'x' else 'y') if len(words[0]) > 3 else words[0]
    w = [typo] + words[1:2] + ['banana'] + words[3:]
    t.type_copy(' '.join(w))
    p.click('[data-test=copy-check]')
    p.wait_for_selector('[data-test=copy-compare] mark, [data-test=copy-compare] del')
    t.check('missing word marked', p.locator('[data-test=cp-orig] mark.cp-miss').count() >= 1)
    t.check('added word marked', 'banana' in ' '.join(p.locator('[data-test=cp-typed] del.cp-extra').all_text_contents()))
    if typo != words[0]:
        t.check('misspelled word marked + listed', p.locator('[data-test=cp-orig] mark.cp-typo').count() >= 1 and typo in p.text_content('[data-test=cp-typos]'))
    t.check('2 checked entries stored, no score field', len([e for e in t.entries() if e.get('checkedAt')]) == 2 and not any('score' in e for e in t.entries()))


def t_other(t):
    """[다른 거] keeps the draft; it is listed as 쓰다 만 필사 and continues from there."""
    t.open()
    p = t.page
    m1 = t.material()
    t.type_copy('Half of the first sentence')
    p.click('[data-test=copy-other]')
    t.check('toast: draft kept', '쓰던 글은 저장해 뒀어요' in t.toast())
    m2 = t.material()
    t.check('다른 거 → another material, empty box', m2 != m1 and p.input_value('#copy-text') == '')
    prev, same = m2, []
    for _ in range(8):
        p.click('[data-test=copy-other]')
        cur = t.material()
        if cur == prev:
            same.append(cur)
        prev = cur
    t.check('다른 거 again and again → always a different one from the one on screen', not same, str(same))
    t.open('#/history')
    t.check('draft listed under 쓰다 만 필사', p.locator('[data-test=history-draft]').count() == 1 and '이어 쓰기' in p.text_content('[data-test=history-drafts]'))
    t.check('stats count checked ones only (0)', p.text_content('[data-test=history-stats]') == '오늘 0개 · 전체 0개')
    p.click('[data-test=history-draft]')
    p.wait_for_selector('#copy-text')
    t.check('이어 쓰기 opens that material with its text', t.material() == m1 and p.input_value('#copy-text') == 'Half of the first sentence')
    t.check('address back to #/', p.evaluate('location.hash') == '#/')


def t_category(t):
    """카테고리: 고르면 그 상황의 재료만, 다음·다른 거·새로고침 뒤에도 유지."""
    t.open()
    p = t.page
    cats = p.eval_on_selector_all('.cat-opt', 'els => els.map((e) => e.dataset.cat)')
    t.check('category bar: 전체 + 12 situations', cats[0] == 'all' and len(cats) == 13, str(cats))
    p.click('.cat-opt[data-cat=cafe]')
    t.check('cafe selected (aria-pressed)', p.get_attribute('.cat-opt[data-cat=cafe]', 'aria-pressed') == 'true')
    ids = [t.material()]
    for _ in range(4):
        p.click('[data-test=copy-other]')
        ids.append(t.material())
    t.check('cafe: every material is m_cafe_*', all(i.startswith('m_cafe_') for i in ids), str(ids))
    t.check('category chip says 카페·식당', '카페' in p.text_content('[data-test=cat-chip]'), p.text_content('[data-test=cat-chip]'))
    t.type_copy(t.material_text())
    p.click('[data-test=copy-check]')
    p.click('[data-test=copy-next]')
    t.check('다음 필사 stays in the category', t.material().startswith('m_cafe_'))
    p.reload()
    p.wait_for_selector('[data-test=copy-original]')
    t.check('category kept after reload', p.get_attribute('.cat-opt[data-cat=cafe]', 'aria-pressed') == 'true' and t.material().startswith('m_cafe_'))
    p.click('.cat-opt[data-cat=health]')
    t.check('switching category → a health material', t.material().startswith('m_health_'))
    vis = lambda: p.evaluate('''() => { const r = document.querySelector('.cat-opt[aria-pressed="true"]').getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth; }''')
    t.check('selected chip on screen (mobile row scrolls to it)', vis())
    p.reload()
    p.wait_for_selector('[data-test=copy-original]')
    t.check('selected chip on screen after reload', vis())
    p.click('.cat-opt[data-cat=all]')
    t.check('전체 keeps the material on screen', t.material().startswith('m_health_'))


def t_resume(t):
    """이어 쓰기: 쓰던 글이 새로고침·다시 열기 뒤에도 그 재료와 함께; 한 문장씩 보기."""
    t.open()
    p = t.page
    m1 = t.material()
    t.type_copy('I typed this before the reload')
    p.reload()
    p.wait_for_selector('#copy-text')
    t.check('reload → same material, text kept', t.material() == m1 and p.input_value('#copy-text') == 'I typed this before the reload')
    # unsaved (debounce) text is flushed on pagehide
    p.fill('#copy-text', 'typed and left at once')
    p.goto(t.url + 'manifest.webmanifest')
    t.open()
    t.check('text typed right before leaving is kept', p.input_value('#copy-text') == 'typed and left at once')
    p2 = t.ctx.new_page()
    p2.goto(t.url)
    p2.wait_for_selector('#copy-text')
    t.check('new tab shows the same draft', p2.get_attribute('[data-test=copy-original]', 'data-material') == m1 and p2.input_value('#copy-text') == 'typed and left at once')
    p2.close()
    # sentence view
    pos = p.text_content('[data-test=copy-sent-pos]')
    mm = re.search(r'문장 (\d+) / (\d+)', pos)
    t.check('원문 card: 문장 1 / N', mm and mm.group(1) == '1' and int(mm.group(2)) >= 2, pos)
    t.check('이전 disabled on the first sentence', p.is_disabled('[data-test=copy-sent-prev]'))
    first = p.text_content('[data-test=copy-source]')
    p.click('[data-test=copy-sent-next]')
    t.check('다음 → sentence 2', '문장 2 /' in p.text_content('[data-test=copy-sent-pos]') and p.text_content('[data-test=copy-source]') != first)
    p.click('[data-test=copy-sent-hide]')
    t.check('이 문장 가리기 hides it', p.is_visible('[data-test=copy-sent-hidden]') and not p.is_visible('[data-test=copy-source]'))
    p.click('[data-test=copy-sent-hide]')
    p.click('[data-test=copy-sent-all]')
    t.check('전체 보기 shows the whole material', p.get_attribute('[data-test=copy-source]', 'data-mode') == 'all')
    t.check('sentence nav left the box untouched', p.input_value('#copy-text') == 'typed and left at once')


def t_history(t):
    """기록: 오늘 N·전체 N, 날짜별 목록, 다시 보기 (원문·내가 쓴 글·대조·뜻), 다시 필사."""
    t.open('#/history')
    p = t.page
    t.check('empty history → empty state', '아직 기록이 없어요' in p.text_content('#view'))
    t.open()
    mids = []
    for i in range(2):
        mids.append(t.material())
        t.type_copy(t.material_text() + (' extra' if i else ''))
        p.click('[data-test=copy-check]')
        p.click('[data-test=copy-next]')
    t.open('#/history')
    t.check('stats 오늘 2개 · 전체 2개', p.text_content('[data-test=history-stats]') == '오늘 2개 · 전체 2개', p.text_content('[data-test=history-stats]'))
    t.check('one 오늘 group with 2 items', p.locator('.hgroup h2', has_text='오늘').count() == 1 and p.locator('[data-test=history-item]').count() == 2)
    t.check('no streak / 연속 wording', '연속' not in p.text_content('#view'))
    p.locator('[data-test=history-item]').first.click()  # newest first = the second one (with " extra")
    p.wait_for_selector('[data-test=history-original]')
    t.check('다시 보기: 원문 + 내가 쓴 글 + 대조 + 뜻', p.is_visible('[data-test=history-source]') and 'extra' in p.text_content('[data-test=cp-typed]')
            and p.locator('[data-test=cp-typed] del.cp-extra').count() == 1 and p.is_visible('[data-test=copy-ko]'))
    t.check('date shown', '오늘' in p.text_content('[data-test=history-when]') or re.search(r'\d+월 \d+일', p.text_content('[data-test=history-when]')))
    p.click('[data-test=history-again]')
    p.wait_for_selector('#copy-text')
    t.check('이 재료 다시 필사하기 → that material, new empty sitting', t.material() == mids[1] and p.input_value('#copy-text') == '')
    t.open('#/history/c_nope')
    t.check('unknown record → not found page', '찾을 수 없어요' in p.text_content('#view'))


def t_export_import(t):
    """내보내기/가져오기: 새 앱 백업, 예전 앱(english-writing) 파일, 합치기·중복 없음, 키 제외."""
    p = t.page
    t.seed({'ew.copy.settings.v1': json.dumps({'elevenKey': 'sk_secret_device_key'})})
    t.open()
    t.type_copy(t.material_text())
    p.click('[data-test=copy-check]')
    p.click('[data-test=copy-next]')
    t.type_copy('a draft in the backup')
    t.open('#/settings')
    with p.expect_download() as dl:
        p.click('[data-test=export]')
    path = dl.value.path()
    raw = open(path, encoding='utf8').read()
    data = json.loads(raw)
    t.check('file name english-copy-<date>.json', re.match(r'^english-copy-\d{4}-\d{2}-\d{2}\.json$', dl.value.suggested_filename), dl.value.suggested_filename)
    t.check('backup: app english-copy, schema 2, 2 entries', data.get('app') == 'english-copy' and data.get('schema') == 2 and len(data.get('entries', [])) == 2)
    t.check('backup has no API key', 'sk_secret_device_key' not in raw and 'elevenKey' not in raw)
    tmp = tempfile.mkdtemp(prefix='e2e-files-')
    backup = os.path.join(tmp, 'backup.json')
    shutil.copyfile(path, backup)
    v1file = os.path.join(tmp, 'old-app.json')
    json.dump(FX['file'], open(v1file, 'w', encoding='utf8'))
    bad = os.path.join(tmp, 'bad.json')
    open(bad, 'w').write('{"app":"something-else"}')

    # another device: has its own record, imports the backup → merged
    t2 = T(t.page.context.browser, t.origin, t.base, t.name + '/device2')
    q = t2.page
    t2.open()
    t2.type_copy(t2.material_text())
    q.click('[data-test=copy-check]')
    t2.open('#/settings')
    q.set_input_files('#importfile', backup)
    t.check('import backup → "새 기록 2개"', '새 기록 2개' in t2.toast(), q.text_content('#toast'))
    t.check('merged: own record kept + 2 imported', len(t2.entries()) == 3)
    q.set_input_files('#importfile', backup)
    t.check('same backup again → 0 new (no duplicates)', '새 기록 0개' in t2.toast() and len(t2.entries()) == 3, q.text_content('#toast'))
    q.set_input_files('#importfile', v1file)
    t.check('old app file → 예전 앱 필사 기록 10개', '예전 앱 필사 기록을 가져왔어요 · 새 기록 10개' in t2.toast(), q.text_content('#toast'))
    ids = sorted(e['id'] for e in t2.entries() if e['id'].startswith('v1_'))
    t.check('old app file: exactly the expected 필사 entries', ids == FX['ids'], str(ids))
    t.check('old app file: questions/answers/keys not imported', 'xai' not in (t2.ls('ew.copy.v2') or '') and 'What did you do last weekend' not in t2.ls('ew.copy.v2'))
    q.set_input_files('#importfile', v1file)
    t.check('old app file again → nothing new', '새로 가져올 필사 기록이 없어요' in t2.toast() and len(t2.entries()) == 13, q.text_content('#toast'))
    q.set_input_files('#importfile', bad)
    t.check('other JSON → Korean error, nothing changed', '영어 필사 백업 파일이나' in t2.toast() and len(t2.entries()) == 13)
    t2.open('#/history')
    t.check('history after import: 예전 앱 chips + 쓰다 만 필사', q.locator('[data-test=v1-chip]').count() >= 1 and q.locator('[data-test=history-draft]').count() >= 1)
    t.check('old app keys never created on this device', t2.ls('ew.db.v1') is None and t2.ls('ew.settings.v1') is None)
    t.check('device 2 network', t2.finish())
    shutil.rmtree(tmp, ignore_errors=True)


def t_migrate(t):
    """같은 주소의 예전 데이터: ew.db.v1 → ew.copy.v2 한 번만, 원본 그대로."""
    p = t.page
    t.seed({'ew.db.v1': FX['db'], 'ew.settings.v1': FX['settings']})
    t.open()
    t.check('toast: 10 old records moved', '예전 앱의 필사 기록 10개를 옮겨 왔어요' in t.toast(), p.text_content('#toast'))
    ids = sorted(e['id'] for e in t.entries())
    t.check('ew.copy.v2 has exactly the expected entries', ids == FX['ids'], str(ids))
    st = json.loads(t.ls('ew.copy.v2'))
    t.check('migratedV1At set', bool(st.get('migratedV1At')))
    t.check('ElevenLabs key copied once into the new settings', json.loads(t.ls('ew.copy.settings.v1')).get('elevenKey') == 'sk_old_eleven')
    p.reload()
    p.wait_for_selector('.vroot')
    p.goto(t.url + '#/history')
    p.reload()
    p.wait_for_selector('[data-test=history-stats]')
    t.check('reopening never migrates again (no duplicates)', sorted(e['id'] for e in t.entries()) == FX['ids'])
    t.check('ew.db.v1 byte-identical', t.ls('ew.db.v1') == FX['db'])
    t.check('ew.settings.v1 byte-identical', t.ls('ew.settings.v1') == FX['settings'])
    t.check('history: old records with 예전 앱 chip', p.locator('[data-test=v1-chip]').count() >= 5)
    p.locator('[data-test=history-item]', has_text='Is it good to get up early').first.click()
    p.wait_for_selector('[data-test=history-original]')
    t.check('old AI passage readable from its snapshot (원문·질문·대조)', 'Is it good to get up early' in p.text_content('[data-test=history-source]')
            and p.is_visible('[data-test=old-question-ko]') and p.is_visible('[data-test=copy-compare]'))
    t.check('old record: no 다시 필사 link (not a material)', not p.is_visible('[data-test=history-again]'))
    # cleared key never comes back
    t.open('#/settings')
    p.click('[data-action=clear-eleven]')
    p.reload()
    p.wait_for_selector('[data-test=tts-settings]')
    t.check('a cleared key is not copied again', json.loads(t.ls('ew.copy.settings.v1')).get('elevenKey') == '')
    t.check('old keys still untouched', t.ls('ew.db.v1') == FX['db'] and t.ls('ew.settings.v1') == FX['settings'])


def t_listen(t):
    """듣기: 키 없음 → 브라우저 음성 (네트워크 없음); 키 저장 → ElevenLabs (mock) 만."""
    p = t.page
    t.open()
    p.evaluate('''() => { window.__spoken = []; const ss = window.speechSynthesis;
      ss.speak = (u) => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 50); }; }''')
    p.click('[data-test=copy-listen]')
    p.wait_for_function('window.__spoken.some((x) => x)', timeout=3000)
    spoken = [x for x in p.evaluate('window.__spoken') if x]
    t.check('no key: browser voice reads the current sentence', len(spoken) == 1 and spoken[0] == p.text_content('[data-test=copy-source]'), str(spoken))
    t.check('no key: no ElevenLabs request', not any(u.startswith(ELEVEN) for u in t.requests))
    hits = []

    def eleven(route):
        hits.append(route.request)
        route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({
            'audio_base64': base64.b64encode(open(MP3, 'rb').read()).decode(),
            'alignment': {'characters': [], 'character_start_times_seconds': [], 'character_end_times_seconds': []}}))
    t.ctx.route(ELEVEN + '**', eleven)
    t.open('#/settings')
    p.click('details.adv summary')
    p.fill('#elevenkey', 'sk_test_fake')
    p.click('[data-action=save-eleven]')
    t.open()
    p.click('[data-test=copy-listen]')
    p.wait_for_function('document.querySelector("[data-test=copy-listen]").dataset.state === "playing"', timeout=8000)
    t.check('with key: one ElevenLabs request with xi-api-key', len(hits) == 1 and hits[0].headers.get('xi-api-key') == 'sk_test_fake')
    p.click('[data-test=copy-listen]')
    return 'eleven'


REMOVED = ['동기화', 'Grok', 'xAI', 'x.ai', '오늘 질문', '답 쓰기', '첨삭', '복습', '일주일치', 'API 주소', '모델', '떠올려', '외울 문장', '질문 건너뛰기', '되돌리기']


def t_no_removed(t):
    """없앤 기능의 흔적 없음: 메뉴 3개, 화면 문구, 예전 주소."""
    p = t.page
    t.open()
    t.type_copy(t.material_text())
    p.click('[data-test=copy-check]')
    texts = {}
    texts['copy'] = p.inner_text('body')
    for h in ('#/history', '#/settings'):
        t.open(h)
        if h == '#/settings':
            p.click('details.adv summary')
        texts[h] = p.inner_text('body')
    p.locator('#nav-tab [data-nav=history], #nav-side [data-nav=history]').locator('visible=true').first.click()
    p.locator('[data-test=history-item]').first.click()
    p.wait_for_selector('[data-test=history-original]')
    texts['item'] = p.inner_text('body')
    found = {k: [w for w in REMOVED if w in v] for k, v in texts.items()}
    t.check('no trace of removed features in any screen', not any(found.values()), str(found))
    t.check('menu: 필사 · 기록 · 설정 only', p.eval_on_selector_all('#nav-tab a', 'els => els.map((e) => e.textContent.trim())') == ['필사', '기록', '설정'])
    t.check('title 영어 필사', '영어 필사' in p.title())
    for h in ('#/today', '#/review', '#/write/q_1', '#/generate', '#/practice/q_1'):
        t.open(h)
        t.check(f'old route {h} → not found page', '페이지를 찾을 수 없어요' in p.text_content('#view'))
    t.open('#/copy')
    t.check('old 필사 route #/copy still opens 필사', p.is_visible('[data-test=copy-original]'))
    html = open(os.path.join(ROOT, 'index.html'), encoding='utf8').read()
    t.check('index.html loads no sync/grok code', not re.search(r'sync|grok|store\.js|merge', html, re.I))


def t_layout(t, viewport):
    """No horizontal scroll; every button reachable (not under the tab bar when scrolled into view)."""
    p = t.page
    t.open()
    t.type_copy(t.material_text()[:-8])
    p.click('[data-test=copy-check]')
    screens = [('after-check', None), ('copy', '#/'), ('history', '#/history'), ('settings', '#/settings')]
    for name, h in screens:
        if h:
            t.open(h)
        if name == 'copy':
            p.click('[data-test=copy-next]') if p.is_visible('[data-test=copy-next]') else None
        if name == 'settings':
            p.click('details.adv summary')
        over = p.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
        t.check(f'{viewport[0]} {name}: no horizontal scroll', over <= 0, f'overflow {over}px')
        hidden = p.evaluate('''() => {
          const bad = [];
          const tab = document.querySelector('#nav-tab');
          const tabTop = getComputedStyle(tab).display === 'none' ? Infinity : tab.getBoundingClientRect().top;
          for (const b of document.querySelectorAll('#view button, #view a.btn, #view label.btn')) {
            if (!b.offsetParent) continue;
            b.scrollIntoView({ block: 'center' });
            const r = b.getBoundingClientRect();
            if (r.right > innerWidth + 1 || r.left < -1) { bad.push('cut ' + b.textContent.trim()); continue; }
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (!(b === hit || b.contains(hit) || b.htmlFor && hit && hit.id === b.htmlFor) || r.bottom > tabTop + 1) bad.push('covered ' + b.textContent.trim());
          }
          window.scrollTo(0, 0);
          return bad; }''')
        t.check(f'{viewport[0]} {name}: buttons not cut or covered by the bottom menu', not hidden, str(hidden[:6]))


def t_layout_412(t):
    t_layout(t, (412, 915))


def t_layout_1440(t):
    t_layout(t, (1440, 900))


def t_dark(t):
    """Dark theme follows the system."""
    t.open()
    bg = t.page.evaluate('getComputedStyle(document.body).backgroundColor')
    nums = [int(x) for x in re.findall(r'\d+', bg)[:3]]
    t.check('dark background', sum(nums) < 150, bg)


def t_storage_keys(t):
    """Only ew.copy.v2 / ew.copy.settings.v1 are written."""
    p = t.page
    t.open()
    t.type_copy(t.material_text())
    p.click('[data-test=copy-check]')
    t.open('#/settings')
    p.click('button[data-font=large]')
    keys = sorted(p.evaluate('Object.keys(localStorage)'))
    t.check('localStorage keys: ew.copy.settings.v1, ew.copy.v2 only', keys == ['ew.copy.settings.v1', 'ew.copy.v2'], str(keys))
    t.check('font size applied', p.evaluate('document.documentElement.dataset.fs') == 'large')


TESTS = [
    ('copy-check-next', t_copy_check_next, {}),
    ('other', t_other, {}),
    ('category', t_category, {}),
    ('resume', t_resume, {}),
    ('history', t_history, {}),
    ('export-import', t_export_import, {}),
    ('migrate-v1', t_migrate, {}),
    ('listen', t_listen, {}),
    ('no-removed-features', t_no_removed, {}),
    ('storage-keys', t_storage_keys, {}),
    ('layout-412', t_layout_412, {'viewport': (412, 915)}),
    ('layout-412-dark', t_layout_412, {'viewport': (412, 915), 'color_scheme': 'dark'}),
    ('layout-1440', t_layout_1440, {'viewport': (1440, 900)}),
    ('dark', t_dark, {'color_scheme': 'dark'}),
]


def serve(tmp):
    port = free_port()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1', '--directory', tmp],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    return srv, f'http://127.0.0.1:{port}'


def main():
    flt = sys.argv[1] if len(sys.argv) > 1 else ''
    tmp = tempfile.mkdtemp(prefix='e2e-copy-')
    copy_app(tmp)
    copy_app(tmp + SUB)
    srv, origin = serve(tmp)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROME, headless=True)
            for name, fn, opts in TESTS:
                if flt and flt not in name:
                    continue
                for base in ('/', SUB):
                    full = f'{name} [{base}]'
                    t = T(browser, origin, base, full, **opts)
                    try:
                        extra = fn(t)
                        ok = t.finish(allow_eleven=extra == 'eleven')
                    except Exception as e:  # noqa: BLE001
                        traceback.print_exc()
                        t.check('no exception', False, repr(e)[:300])
                        ok = False
                        try:
                            t.ctx.close()
                        except Exception:  # noqa: BLE001
                            pass
                    results.append((full, ok))
                    print(('PASS ' if ok else 'FAIL ') + full, flush=True)
            browser.close()
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)
    failed = [r for r in results if not r[1]]
    print(f'\nchecks {CHECKS[0]}/{CHECKS[1]}')
    print(f'{len(results) - len(failed)}/{len(results)} passed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""Screenshots of the 필사 app: 412×915 light, 412×915 dark, 1440×900 × 필사 / 대조 뒤 / 기록 / 기록 다시 보기 / 설정 / 상황 고른 필사.

Serves a copy of the app (sw.js PRECACHE + sw.js) with a static server, fills some records, then saves what is on
screen (viewport, so the fixed top bar / bottom menu sit where the user sees them): <size>-<theme>-<NN>-<screen>-top.png,
and -bottom.png scrolled to the end when the page is taller than the screen; 대조 뒤 also -after.png = the position
the app scrolls to right after 대조.
Usage: /workspace/pwenv/bin/python tests/e2e/screenshots.py [out_dir]   (default /workspace/english-writing-redesign/shots)
"""
import os
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(__file__))
from sw_check import copy_app  # noqa: E402
from run_e2e import serve, CHROME  # noqa: E402

OUT = sys.argv[1] if len(sys.argv) > 1 else '/workspace/english-writing-redesign/shots'
SETS = [((412, 915), 'light'), ((412, 915), 'dark'), ((1440, 900), 'light')]
WRITTEN = ['m_smalltalk_01', 'm_work_04']  # checked before the shots (one with a typo)


def material_text(page, mid):
    return page.evaluate('''async (id) => { const m = await import('./js/materials.js'); const c = await import('./js/copy.js');
      return c.stripSpeakers(m.MATERIAL_BY_ID[id].en).replace(/\\n/g, ' '); }''', mid)


def snap(p, base):
    p.evaluate('window.scrollTo(0, 0)')
    p.wait_for_timeout(150)
    p.screenshot(path=base + '-top.png')
    if p.evaluate('document.documentElement.scrollHeight > innerHeight + 4'):
        p.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
        p.wait_for_timeout(150)
        p.screenshot(path=base + '-bottom.png')


def shoot(browser, url, size, theme):
    ctx = browser.new_context(viewport={'width': size[0], 'height': size[1]}, color_scheme=theme, service_workers='allow')
    p = ctx.new_page()
    name = lambda n: os.path.join(OUT, f'{size[0]}x{size[1]}-{theme}-{n}')  # noqa: E731
    p.goto(url)
    p.wait_for_selector('#copy-text')
    p.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller', timeout=15000)
    for i, mid in enumerate(WRITTEN):
        p.goto(url + f'#/?m={mid}')
        p.wait_for_selector('#copy-text')
        text = material_text(p, mid)
        p.fill('#copy-text', text.replace('the ', 'teh ', 1) if i else text)
        p.click('[data-test=copy-check]')
        p.wait_for_selector('[data-test=copy-meaning]')
    # 필사 screen: a dialogue material with a draft half typed
    p.goto(url + '#/?m=m_cafe_03')
    p.wait_for_selector('#copy-text')
    text = material_text(p, 'm_cafe_03')
    p.fill('#copy-text', ' '.join(text.split(' ')[:9]))
    p.click('[data-test=copy-guide]')
    snap(p, name('01-copy'))
    # 대조 뒤: finish with one word missing and one added
    words = text.split(' ')
    p.fill('#copy-text', ' '.join(words[:5] + words[6:] + ['today']))
    p.click('[data-test=copy-check]')
    p.wait_for_selector('[data-test=copy-meaning]')
    p.wait_for_timeout(200)
    p.screenshot(path=name('02-checked-after.png'))
    snap(p, name('02-checked'))
    p.goto(url + '#/history')
    p.wait_for_selector('[data-test=history-item]')
    snap(p, name('03-history'))
    p.locator('[data-test=history-item]').nth(1).click()
    p.wait_for_selector('[data-test=history-original]')
    snap(p, name('04-history-item'))
    p.goto(url + '#/settings')
    p.wait_for_selector('[data-test=tts-settings]')
    p.click('details.adv summary')
    p.wait_for_function('document.querySelector("[data-test=sw-status]").textContent.includes("앱 버전")', timeout=15000)
    snap(p, name('05-settings'))
    # a category near the end of the (mobile: sideways-scrolling) row stays in view after choosing it
    p.goto(url + '#/')
    p.wait_for_selector('.cat-opt')
    p.click('.cat-opt[data-cat=health]')
    p.wait_for_timeout(200)
    p.screenshot(path=name('06-copy-category.png'))
    ctx.close()


def main():
    os.makedirs(OUT, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='shots-copy-')
    copy_app(tmp)
    srv, origin = serve(tmp)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROME, headless=True)
            for size, theme in SETS:
                shoot(browser, origin + '/', size, theme)
            browser.close()
    finally:
        srv.terminate()
        shutil.rmtree(tmp, ignore_errors=True)
    print('\n'.join(sorted(f for f in os.listdir(OUT) if f.endswith('.png'))))


if __name__ == '__main__':
    main()

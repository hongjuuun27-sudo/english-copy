#!/usr/bin/env python3
"""Render the PWA icon drafts (headless Chrome) and optionally install one as the app icon.

Usage:
  /workspace/pwenv/bin/python tools/make_icons.py            render drafts → design/icons/draft-N/ + design/icons/drafts.png
  /workspace/pwenv/bin/python tools/make_icons.py --use N    also copy draft N → assets/icons/ (the files the manifest links)

Each draft yields: icon-192.png, icon-512.png (rounded tile, transparent corners),
icon-maskable-512.png (full bleed, glyph inside the 80% safe zone), apple-touch-icon.png (180, full bleed, opaque;
iOS rounds the corners itself). Drafts 1–3 = the old writing app's W; draft 4 = the 필사 app's mark (also favicon.svg and the in-app .brand-mark):
#2E5BBA tile, white lines + pen.
"""
import os
import shutil
import sys

from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DRAFTS_DIR = os.path.join(ROOT, 'design', 'icons')
ASSETS_DIR = os.path.join(ROOT, 'assets', 'icons')
CHROME = '/usr/bin/google-chrome'
BLUE = '#2E5BBA'
SERIF = '"Noto Serif", Georgia, serif'  # what .brand-mark renders with here (Charter/Georgia aren't installed)

# Glyphs are drawn in a 100×100 box; `scale` shrinks them for the maskable safe zone.
DRAFTS = {
    1: {'name': '로고 그대로', 'note': '앱 상단 로고와 같은 세리프 W',
        'glyph': f'<text x="50" y="50" text-anchor="middle" dominant-baseline="central" '
                 f'font-family=\'{SERIF}\' font-weight="800" font-size="50" fill="#fff">W</text>'},
    2: {'name': '펜 획 W', 'note': '파비콘과 같은 둥근 펜 획',
        'glyph': '<path d="M22 31 l11 41 11-28 h6 l11 28 11-41" fill="none" stroke="#fff" stroke-width="8" '
                 'stroke-linecap="round" stroke-linejoin="round"/>'},
    3: {'name': '공책 줄 W', 'note': '세리프 W 아래 쓰기 줄',
        'glyph': f'<text x="50" y="46" text-anchor="middle" dominant-baseline="central" '
                 f'font-family=\'{SERIF}\' font-weight="800" font-size="46" fill="#fff">W</text>'
                 '<rect x="26" y="70" width="48" height="5" rx="2.5" fill="#fff" opacity=".55"/>'},
    # 필사 앱 (2026-12-30): W(쓰기) 대신 "원문 줄을 보고 아래 줄에 펜으로 따라 쓰기". Paths only, so favicon.svg and the in-app
    # .brand-mark can use the very same drawing without depending on a font.
    4: {'name': '원문과 따라 쓴 줄', 'note': '원문 두 줄 아래 펜으로 따라 쓰는 줄 (필사 앱 최종)',
        'glyph': '<rect x="22" y="26" width="56" height="7" rx="3.5" fill="#fff"/>'
                 '<rect x="22" y="40" width="40" height="7" rx="3.5" fill="#fff"/>'
                 '<path d="M22 70 c4-9 8-9 10 0 s6 9 10 0 s6-9 10 0" fill="none" stroke="#fff" stroke-width="6" '
                 'stroke-linecap="round" stroke-linejoin="round"/>'
                 '<path d="M60 74 l14-14 4 4-14 14-6 2z" fill="#fff"/>'},
}


def svg(draft, size, kind):
    """kind: any (rounded tile, transparent corners) | maskable (full bleed, 0.8 scale) | apple (full bleed)."""
    g = DRAFTS[draft]['glyph']
    # .brand-mark uses a 10px radius on 34px (≈29%); 22% reads better at icon size.
    bg = f'<rect width="100" height="100" rx="{22 if kind == "any" else 0}" fill="{BLUE}"/>'
    scale = 0.8 if kind == 'maskable' else 1
    inner = g if scale == 1 else f'<g transform="translate(50 50) scale({scale}) translate(-50 -50)">{g}</g>'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="{size}" height="{size}">'
            f'{bg}{inner}</svg>')


OUTPUTS = [('icon-192.png', 192, 'any'), ('icon-512.png', 512, 'any'),
           ('icon-maskable-512.png', 512, 'maskable'), ('apple-touch-icon.png', 180, 'apple')]


def render(page, markup, size, path, transparent):
    page.set_viewport_size({'width': size, 'height': size})
    page.set_content(f'<html><body style="margin:0;background:transparent">{markup}</body></html>')
    page.evaluate('document.fonts.ready')
    page.screenshot(path=path, omit_background=transparent, clip={'x': 0, 'y': 0, 'width': size, 'height': size})


def sheet(page, path):
    """Comparison sheet: each draft as tile, maskable (circle + squircle crop, safe zone), iOS, home screens."""
    def img(d, f):
        return f'draft-{d}/{f}'
    rows = []
    for d, info in DRAFTS.items():
        rows.append(f'''
        <section>
          <h2>시안 {d} · {info["name"]}<small>{info["note"]}</small></h2>
          <div class="row">
            <figure><img src="{img(d, "icon-512.png")}" width="128"><figcaption>512 · any</figcaption></figure>
            <figure><img src="{img(d, "icon-192.png")}" width="48"><figcaption>192 → 48</figcaption></figure>
            <figure class="safe"><img src="{img(d, "icon-maskable-512.png")}" width="128"><i></i><figcaption>maskable · 안전 영역</figcaption></figure>
            <figure><img src="{img(d, "icon-maskable-512.png")}" width="128" style="border-radius:50%"><figcaption>maskable · 원형</figcaption></figure>
            <figure><img src="{img(d, "apple-touch-icon.png")}" width="120" style="border-radius:27px"><figcaption>iPhone 180</figcaption></figure>
            <div class="home light"><img src="{img(d, "apple-touch-icon.png")}" width="60" style="border-radius:14px"><span>영어 필사</span></div>
            <div class="home dark"><img src="{img(d, "icon-maskable-512.png")}" width="60" style="border-radius:50%"><span>영어 필사</span></div>
          </div>
        </section>''')
    html = f'''<html><head><meta charset="utf-8"><style>
      body {{ margin:0; padding:28px 32px; background:#fff; font-family:"Noto Sans CJK KR",sans-serif; color:#1C1E21; width:1100px }}
      h1 {{ font-size:22px; margin:0 0 18px }}
      section {{ border-top:1px solid #e5e2da; padding:18px 0 }}
      h2 {{ font-size:17px; margin:0 0 12px }} h2 small {{ font-weight:400; color:#5D636B; margin-left:10px; font-size:14px }}
      .row {{ display:flex; gap:26px; align-items:center }}
      figure {{ margin:0; text-align:center; position:relative }} figcaption {{ font-size:12px; color:#5D636B; margin-top:6px }}
      .safe i {{ position:absolute; left:12.8px; top:12.8px; width:102.4px; height:102.4px; border-radius:50%;
                 border:1.5px dashed rgba(255,255,255,.8); box-sizing:border-box }}
      .home {{ width:110px; height:130px; border-radius:16px; display:flex; flex-direction:column; align-items:center;
               justify-content:center; gap:8px; font-size:12px }}
      .home.light {{ background:linear-gradient(160deg,#dfe8f5,#f3efe6); color:#1C1E21 }}
      .home.dark {{ background:linear-gradient(160deg,#1d2330,#121315); color:#eee }}
    </style></head><body><h1>앱 아이콘 시안 (홈 화면 미리보기: 밝은 배경 = iPhone, 어두운 배경 = Android 원형 마스크)</h1>
    {"".join(rows)}</body></html>'''
    tmp = os.path.join(DRAFTS_DIR, '_sheet.html')
    with open(tmp, 'w') as f:
        f.write(html)
    page.set_viewport_size({'width': 1164, 'height': 400})
    page.goto('file://' + tmp)
    page.wait_for_load_state('load')
    page.screenshot(path=path, full_page=True)
    os.remove(tmp)


def main():
    use = int(sys.argv[sys.argv.index('--use') + 1]) if '--use' in sys.argv else None
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=CHROME, headless=True)
        page = b.new_page(device_scale_factor=1)
        for d in DRAFTS:
            out = os.path.join(DRAFTS_DIR, f'draft-{d}')
            os.makedirs(out, exist_ok=True)
            for name, size, kind in OUTPUTS:
                render(page, svg(d, size, kind), size, os.path.join(out, name), transparent=(kind == 'any'))
        sheet(page, os.path.join(DRAFTS_DIR, 'drafts.png'))
        b.close()
    print(f'drafts → {os.path.relpath(DRAFTS_DIR, ROOT)}/')
    if use:
        os.makedirs(ASSETS_DIR, exist_ok=True)
        for name, _, _ in OUTPUTS:
            shutil.copyfile(os.path.join(DRAFTS_DIR, f'draft-{use}', name), os.path.join(ASSETS_DIR, name))
        print(f'draft {use} → {os.path.relpath(ASSETS_DIR, ROOT)}/')


if __name__ == '__main__':
    main()

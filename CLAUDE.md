# 영어 필사 (English copy-writing app) — formerly 영어 쓰기 연습

Built from scratch. Do NOT copy/reuse code from /workspace/english-card (reference for taste only).
Static, serverless 필사-only app. This repository starts with a fresh history of the redesigned app.

## Deployment
- Working folder: `/workspace/english-copy`, branch `main`, remote `origin`.
- Public repository: https://github.com/hongjuuun27-sudo/english-copy
- Live app (GitHub Pages, `main` / root): https://hongjuuun27-sudo.github.io/english-copy/
- Commit here and push only to `origin main` (`git push origin main`) of `hongjuuun27-sudo/english-copy`, after the user's approval. Pushing to `main` deploys the app.
- Never push to, or change, the old private writing-app repository.
- This repository and everything in it are public. Never commit API keys, tokens, .env files, personal records, backups, or logs.

## Hard rules
- Never `git push`, deploy/upload anywhere, create repos or change GitHub Pages, or sign up for services without the user's approval. Default to local commits only.
- Never hardcode an API key. The only key is the optional ElevenLabs key, typed by the user in 설정 and stored on that device only (never exported).
- App code must never delete or write the old localStorage keys `ew.db.v1` / `ew.settings.v1` (read-only, for migration). New data: `ew.copy.v2`, `ew.copy.settings.v1`.
- Don't touch the user's devices (PC/phone data, settings, the PC's old server autostart).
- Do not delete files outside this folder.
- Do not open GUI windows; use headless Chrome (/usr/bin/google-chrome) via Playwright (python: /workspace/pwenv/bin/python, launch with executable_path='/usr/bin/google-chrome').
- **After changing any app file run `node tools/sw-stamp.mjs`** (rewrites sw.js PRECACHE/hash, bumps VERSION); tests/unit/sw.test.js fails otherwise.

## Product (user-approved)
1. Desktop-first responsive web app, works on mobile (412 px) and installs to the home screen (PWA, offline).
2. Opens straight to one material. 240 materials = 12 situations × 20 (2–4 sentences, 15–45 words, natural everyday English, written fresh; dialogue lines `A:`/`B:`).
3. 원문 card one sentence at a time (문장 N/M, 이전/다음, 이 문장 가리기, 전체 보기); textarea autosaves, spellcheck/autocorrect off; [다 썼어요 · 원문과 대조] marks typos / missing / added words, no score; speaker labels ignored.
4. After 대조: 한글 뜻, 핵심 표현, 노트, [다음 필사]. [다른 거] skips (draft kept). Category bar 전체/12.
5. Order: never-checked first at random, then the one checked longest ago. Drafts continue when reopened.
6. 원문 듣기: browser speechSynthesis by default; ElevenLabs (Liam) only on a device with a key, falling back to the browser voice.
7. 기록: 오늘 N · 전체 N, by day, re-view (원문·내가 쓴 글·대조·뜻). No streaks.
8. 설정: 글자 크기, JSON export/import (merge; also takes the old app's `english-writing` export, 필사 only), optional ElevenLabs, 오프라인 version.
9. No server, no sync, no AI. Every device keeps its own records.

## Layout
(Claude Code: keep this section updated with file structure, run commands, test commands, and status.)

No build step, no npm runtime deps. `package.json` only sets `"type":"module"` + scripts.

```
index.html, favicon.svg, css/app.css   shell (sidebar ≥960 px, top bar + bottom tab bar on mobile), tokens, light/dark
manifest.webmanifest   "영어 필사", standalone, start_url/scope/id "./", relative icon paths
sw.js                  service worker: PRECACHE (20 files, written by tools/sw-stamp.mjs) in cache english-copy-<VERSION>@<scope path>;
                       install cache:'reload' + skipWaiting, activate deletes only this app's older caches at this path + claim;
                       same-origin GETs of precached files cache-first (query ignored), ./ and ./index.html → cached shell;
                       everything else (ElevenLabs, other paths/apps, non-GET) not intercepted; answers {type:'version'}
assets/icons/          icon-192, icon-512, icon-maskable-512, apple-touch-icon = draft 4 (원문 줄 + 따라 쓴 줄 + 펜)
tools/make_icons.py    [--use N] renders icon drafts → design/icons/ (generated, not tracked)
js/app.js              router (#/ 필사, #/?m=<materialId> opens a material then shows #/, #/history[/:entryId], #/settings; #/copy = 필사;
                       anything else → 찾을 수 없어요), views, 듣기 engine (one sound at a time), flushPending (save typed text before
                       re-render / pagehide), storage event → store.reload() + settings, category row scrolls the chosen chip into view,
                       sw registration (busy while typing / unsaved key), toast when old records were migrated; window.__ew debug hook
js/materials.js        CATEGORIES (12, id + label) + MATERIALS (240: id m_<cat>_NN, category, en, ko, expressions 1–2, note, level 중|중상)
js/copy.js             materialSentences (speaker kept per sentence), stripSpeakers, materialWordCount, copyTokens (A:/B: = separators),
                       compareCopy (typo / missing / extra / rest, no score; case + punctuation ignored)
js/copy-store.js       `ew.copy.v2` = { app:'english-copy', schema:2, entries{id→entry}, current{materialId,entryId}, migratedV1At };
                       entry = { id c_…, materialId, text, createdAt, updatedAt, checkedAt ISO|null, checkedOn local day|null } (+ old-app
                       snapshot/from:'v1'/v1); one entry per sitting; pickMaterial (fresh random → oldest check), draftFor, open/next/
                       saveText/check, stats, historyGroups; multi-tab merge (newer updatedAt wins) on every write; exportData;
                       importData (v2 file or old `english-writing` export → copies+passages only; merge by id, newer wins, nothing
                       deleted; else Korean error); migrateV1 (once, `migratedV1At`, reads ew.db.v1 only)
js/copy-v1.js          old 필사 shape → entries: copies (per day, slots dialogue/logic {passageId,text,checkedAt}) + passages (AI) →
                       `v1_<copy id>_<kind>` with snapshot {title,en,expressions,questionKo?}; deleted days / identical conflict copies out
js/copy-bank.js        the old app's 12 built-in passages (ps_bank_d01…, ps_bank_l01…) — only for reading old records
js/settings.js         `ew.copy.settings.v1`: category, fontSize (normal|large|xlarge), elevenKey, ttsModel, v1KeyCheckedAt;
                       adoptV1Key copies elevenKey from ew.settings.v1 once (never writes it)
js/tts.js              ElevenLabs requestSpeech (with-timestamps, xi-api-key, Liam TX3LPaxmHKxFdv7VOQHJ, eleven_v4), TtsError codes,
                       IndexedDB clip cache `english-writing-tts` (shared with the old app on purpose) + memory fallback, silent-WAV prime
js/sw-register.js      registers ./sw.js (secure contexts only), reloads once on a NEW controller (deferred while busy), update() hourly/visible
js/dates.js, js/text.js, js/ui/icons.js   local-day math (todayLocal, formatKo …), sentence split / word count / escape, inline SVGs
tools/sw-stamp.mjs     PRECACHE from index.html hrefs/srcs + manifest icons + CSS url() + JS import graph; hash; VERSION bump; --check
tests/validate-materials.mjs   material checker (CLI + validateMaterials export)
tests/unit/            node --test: materials, copy (대조, speakers), copy-store (order, drafts, history, export/import, multi-tab, keys),
                       copy-v1 (이전, old export import, ElevenLabs key), sw (precache list/hash/stamp, relative paths, worker logic), tts
tests/fixtures/        v1-copy-data.js (old app ew.db.v1 / export file / ew.settings.v1 shapes), tone-2500ms.mp3 (ElevenLabs mock audio)
tests/e2e/run_e2e.py   Playwright, 14 tests × 2 paths (/ and /english-copy/ on one static server): copy-check-next, other, category,
                       resume, history, export-import, migrate-v1, listen, no-removed-features, storage-keys, layout-412(-dark),
                       layout-1440, dark; every request logged → nothing outside the app path (ElevenLabs only in `listen`, mocked)
tests/e2e/sw_check.py  offline + SW: register/cache/manifest/installability, offline reopen (필사·대조·기록·설정, new tab), ElevenLabs not
                       intercepted, update (new cache, old one deleted, others kept, idle tab reloads once, typing tab waits), both paths
tests/e2e/screenshots.py  → /workspace/english-writing-redesign/shots/ <size>-<theme>-NN-<screen>-top|bottom.png (412×915 light/dark, 1440×900)
tests/run-all.sh       materials + unit × 5 TZ + run_e2e + sw_check, summary with pass/total
```

### Commands
- Run app: `python3 -m http.server 8787` (or `npm start`) → http://127.0.0.1:8787 (any static server; works under a sub-path)
- All tests: `bash tests/run-all.sh` (browser suites pick free ports themselves)
- Unit only: `node --test tests/unit/*.test.js` (run with TZ=… for time-zone checks)
- E2E only: `/workspace/pwenv/bin/python tests/e2e/run_e2e.py [name-filter]`; offline/SW: `… tests/e2e/sw_check.py [shots_dir]`
- Screenshots: `/workspace/pwenv/bin/python tests/e2e/screenshots.py [out_dir]`
- After app-file changes: `node tools/sw-stamp.mjs` (check: `node tools/sw-stamp.mjs --check`)
- Icons: `/workspace/pwenv/bin/python tools/make_icons.py [--use N]`

### Moving old records
- Same origin as the old app: automatic once on first open (ew.db.v1 → ew.copy.v2, original untouched) + ElevenLabs key once.
- Other origin: old app 설정 → 데이터 → [JSON 내보내기] → new app 설정 → 백업 → [JSON 가져오기] (필사 only, merged, no duplicates).

### Status (2026-12-30) — 6단계 done; deployed to `hongjuuun27-sudo/english-copy` with the user's approval
- 6단계 확인·문서: old-app tests removed (tests/mock-grok.js, summarize.py, e2e/pwa_check.py, e2e/screenshots*.py); new run_e2e.py,
  screenshots.py, run-all.sh, tests/unit/materials.test.js; sw_check also logs every request. Fix found by screenshots: on mobile the
  sideways category row jumped back to the start after choosing a later category (chosen chip off-screen) → mount scrolls it into view.
  `bash tests/run-all.sh` → ALL PASS: materials 1/1, unit 65/65 × 5 TZ, e2e 28/28 (316/316 checks), sw_check 69/69. Real phones NOT tested.
- 5단계 오프라인·홈 화면 설치 (697bb02), 4단계 예전 기록 이전·백업 (add98cc), 3단계 필사 전용 앱 (2b4f49a), 2단계 재료 240 (2c2ac0b).
- The old sync server, its merge code, and old-app docs, screenshots, and icon drafts are excluded from this public repository.

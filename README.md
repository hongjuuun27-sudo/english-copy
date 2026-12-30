# 영어 필사

생각날 때 바로 일상 영어 한 편을 따라 쓰고, 원문과 대조하는 필사 앱이에요.

- **필사 재료 240개**: 상황 12개(스몰토크·안부, 약속 잡기·미루기, 직장·동료, 카페·식당, 쇼핑·교환, 전화, 문자, 부탁·거절, 길·교통, 집·생활, 병원·약국, 의견 말하기) × 20개. 한 편은 2~4문장, 15~45단어예요.
- **필사 화면**: 열면 바로 재료 하나. 원문은 한 문장씩(문장 N/M, 이전/다음, 이 문장 가리기, 전체 보기). 입력칸은 자동 저장되고 맞춤법 검사·자동 수정이 꺼져 있어요.
- **[다 썼어요 · 원문과 대조]**: 틀린 철자·빠진 단어·덧붙인 단어만 표시해요(점수 없음, 대소문자·문장부호·화자 표시 `A:`/`B:`는 보지 않아요). 대조 뒤에는 한글 뜻·핵심 표현·노트와 **[다음 필사]**.
- **[다른 거]**로 넘길 수 있고, 위쪽에서 **상황**(전체/12개)을 고를 수 있어요. 순서는 안 한 재료 먼저 무작위, 다 하면 오래전에 한 것부터.
- 쓰다 만 글은 다시 열면(새로고침해도) 이어서 보여요. 기록 화면의 "쓰다 만 필사"에서도 이어 쓸 수 있어요.
- **기록**: 오늘 N개 · 전체 N개, 날짜별 목록, 누르면 원문·내가 쓴 글·대조 결과·뜻을 다시 봐요(연속 일수 없음).
- **원문 듣기**: 기본은 브라우저 음성(키·인터넷 필요 없음). 설정에 ElevenLabs 키를 넣은 기기에서만 ElevenLabs(Liam) 목소리를 쓰고, 실패하면 브라우저 음성으로 읽어요.
- **서버 없음·동기화 없음**: 정적 파일만으로 열려요. 기록은 기기마다 따로(브라우저 localStorage) 저장되고, 설정에서 JSON으로 내보내기/가져오기 할 수 있어요.
- **오프라인·홈 화면 설치**: 서비스 워커가 앱 파일과 재료를 저장해 두어서, 한 번 열고 나면 인터넷 없이도 열려요(https 또는 localhost 주소에서).

배포 주소: **https://hongjuuun27-sudo.github.io/english-copy/** (GitHub Pages, `main` 브랜치의 루트)

빌드 과정도, npm 패키지도 없어요.

## 실행 (정적 서버)

```bash
cd english-copy
python3 -m http.server 8787        # 또는 npm start
```

브라우저에서 **http://127.0.0.1:8787** 을 열어요. 아무 정적 서버나 돼요. 모든 경로가 상대 경로라서 하위 경로(예: GitHub Pages의 `/english-copy/`)에 올려도 그대로 동작해요.

- 오프라인 저장(서비스 워커)은 **https 주소나 localhost**에서만 켜져요. `http://192.168.…`·`http://100.…` 같은 LAN 주소로 열면 필사·기록은 그대로 되지만 인터넷 없이 열리지는 않아요(설정 → 오프라인에 안내가 나와요).
- 휴대폰과 PC의 기록은 서로 오가지 않아요. 옮기고 싶으면 한쪽에서 JSON 내보내기 → 다른 쪽에서 JSON 가져오기(합치기)를 써요.

## 저장 위치 (localStorage)

| 키 | 내용 |
| --- | --- |
| `ew.copy.v2` | 필사 기록(쓰는 중·대조한 것), 지금 화면의 재료, 예전 기록을 옮긴 시각 |
| `ew.copy.settings.v1` | 상황, 글자 크기, ElevenLabs 키·모델 (이 기기에만, 내보내기에 안 들어감) |
| `ew.db.v1`, `ew.settings.v1` | 예전 영어 쓰기 앱의 데이터 — 새 앱은 **읽기만** 하고 절대 지우거나 바꾸지 않아요 |

ElevenLabs 음성은 IndexedDB `english-writing-tts`에 저장해 두고 다시 들을 때 재사용해요.

## 예전 영어 쓰기 앱의 필사 기록 옮기기

- **같은 주소**에서 새 앱을 열면: 예전 `ew.db.v1`에 있던 필사 기록(대화형·논리형 단락)을 처음 한 번만 자동으로 복사해요(원본은 그대로, 여러 번 열어도 중복 없음). ElevenLabs 키도 한 번 복사해요.
- **다른 주소**(예: 예전엔 PC 서버 `http://…:8787`, 새 앱은 다른 곳)라면:
  1. 예전 앱에서 **설정 → 데이터 → [JSON 내보내기]** 로 파일(`english-writing-….json`)을 받아요.
  2. 새 앱에서 **설정 → 백업 → [JSON 가져오기]** 로 그 파일을 골라요.
  3. 필사 기록만 가져오고(질문·답·첨삭·키는 가져오지 않음), 지금 기록을 지우지 않고 합쳐요. 같은 파일을 다시 가져와도 중복되지 않아요.
- 옮겨 온 기록은 기록 화면에 "예전 앱" 표시와 함께 원문·내가 쓴 글·대조 결과로 보여요.

## 테스트

```bash
bash tests/run-all.sh
```

한 번에 다 돌려요(각 브라우저 검사가 빈 포트에 자기 정적 서버를 띄워요):

1. 필사 재료 검사 `node tests/validate-materials.mjs` (개수 12 × 20, id 중복, 필수 항목, 영어에 한글 없음, 문장 2~4·단어 15~45, 같은 문장 중복)
2. 단위 테스트 `node --test tests/unit/*.test.js` — 시간대 UTC · Asia/Seoul · America/New_York · Pacific/Kiritimati · Pacific/Pago_Pago 5번
3. Playwright E2E `tests/e2e/run_e2e.py` — `/` 와 `/english-copy/` 두 경로에서: 필사 → 대조 → 다음 필사, 다른 거, 상황, 이어 쓰기(새로고침), 기록, 내보내기/가져오기(새 앱 백업·예전 앱 파일, 합치기·중복 없음), 예전 데이터 이전, 듣기, 없앤 기능 흔적, 저장 키, 412/1440 레이아웃·다크. 모든 네트워크 요청을 기록해 앱 경로 밖 요청(동기화·Grok·x.ai 등)이 없는지 확인해요(ElevenLabs는 키를 넣은 테스트에서만, 가짜 응답).
4. 오프라인·서비스 워커 `tests/e2e/sw_check.py` — 두 경로에서 등록·캐시·오프라인 다시 열기·새 버전 갱신.

Python Playwright가 필요해요(기본 `/workspace/pwenv/bin/python`, `PY=...`로 변경). 헤드리스 Chrome `/usr/bin/google-chrome`을 써요.

- 단위만: `node --test tests/unit/*.test.js` (`TZ=Pacific/Kiritimati node --test …`처럼 시간대 지정)
- E2E 하나만: `/workspace/pwenv/bin/python tests/e2e/run_e2e.py category`
- 스크린샷: `/workspace/pwenv/bin/python tests/e2e/screenshots.py [폴더]` (412×915 라이트·다크, 1440×900)

## 앱 파일을 바꿨다면: 서비스 워커 버전 갱신

```bash
node tools/sw-stamp.mjs        # 또는 npm run sw:stamp
```

앱이 실제로 불러오는 파일 목록(PRECACHE)·해시를 `sw.js`에 다시 쓰고 `VERSION`을 올려요. 새 버전이 올라가면 브라우저가 새 캐시를 받고 이 앱의 옛 캐시를 지우며, 열려 있던 화면은 입력 중이 아닐 때 한 번 새로고침돼요. 잊으면 `tests/unit/sw.test.js`가 실패해요(`npm run sw:check`로도 확인).

## 폴더 구조

```
index.html, favicon.svg, css/app.css, manifest.webmanifest, sw.js
assets/icons/   홈 화면 아이콘
js/             app.js(화면) + materials(재료 240), copy(대조·문장 나누기), copy-store(저장·순서·백업),
                copy-v1·copy-bank(예전 기록 읽기), settings, tts, dates, text, sw-register, ui/icons
tools/          sw-stamp.mjs (서비스 워커 목록·버전), make_icons.py (아이콘 그리기)
tests/          validate-materials.mjs, unit/, e2e/ (run_e2e, sw_check, screenshots), fixtures/, run-all.sh
```

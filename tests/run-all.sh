#!/usr/bin/env bash
# One command for the 필사 app: material check, unit tests in 5 time zones, Playwright E2E (/ and /english-copy/),
# offline + service-worker check. Each browser suite starts its own static server on a free 127.0.0.1 port.
#   bash tests/run-all.sh            (PY=… to use another Python with Playwright)
set -u
cd "$(dirname "$0")/.."
PY=${PY:-/workspace/pwenv/bin/python}
OUT=tests/out
mkdir -p "$OUT"
SUMMARY=()
FAIL=0

record() { # name pass total status
  SUMMARY+=("$(printf '%-34s %s  %s/%s' "$1" "$4" "$2" "$3")")
  [ "$4" = PASS ] || FAIL=1
}

echo "== 필사 재료 검사 (tests/validate-materials.mjs) =="
if node tests/validate-materials.mjs > "$OUT/materials.log" 2>&1; then record "materials (240)" 1 1 PASS; else record "materials (240)" 0 1 FAIL; fi
tail -2 "$OUT/materials.log"

echo "== unit tests (node --test) × 5 time zones =="
for tz in UTC Asia/Seoul America/New_York Pacific/Kiritimati Pacific/Pago_Pago; do
  log="$OUT/unit-${tz//\//_}.log"
  if TZ=$tz node --test tests/unit/*.test.js > "$log" 2>&1; then st=PASS; else st=FAIL; fi
  p=$(grep -E '^ℹ pass' "$log" | awk '{print $3}'); t=$(grep -E '^ℹ tests' "$log" | awk '{print $3}')
  record "unit TZ=$tz" "${p:-0}" "${t:-?}" $st
  echo "TZ=$tz: $st ${p:-0}/${t:-?}"
  [ $st = PASS ] || grep -E '^✖|not ok' "$log" | head -20
done

echo "== E2E (tests/e2e/run_e2e.py) =="
"$PY" tests/e2e/run_e2e.py > "$OUT/e2e.log" 2>&1; rc=$?
line=$(grep -E '^[0-9]+/[0-9]+ passed' "$OUT/e2e.log" | tail -1)
grep -E "^checks " "$OUT/e2e.log"
grep -E '^(FAIL|   FAIL)' "$OUT/e2e.log"
record "e2e (14 tests × 2 paths)" "${line%%/*}" "$(echo "$line" | sed -E 's#^[0-9]+/([0-9]+).*#\1#')" $([ $rc = 0 ] && echo PASS || echo FAIL)
echo "$line"

echo "== offline / service worker (tests/e2e/sw_check.py) =="
"$PY" tests/e2e/sw_check.py "${SHOTS:-}" > "$OUT/sw.log" 2>&1; rc=$?
line=$(grep -E '^[0-9]+/[0-9]+ passed' "$OUT/sw.log" | tail -1)
grep -E '^FAIL' "$OUT/sw.log"
record "sw_check (offline, update)" "${line%%/*}" "$(echo "$line" | sed -E 's#^[0-9]+/([0-9]+).*#\1#')" $([ $rc = 0 ] && echo PASS || echo FAIL)
echo "$line"

echo
echo "== summary (logs in $OUT/) =="
printf '%s\n' "${SUMMARY[@]}"
if [ $FAIL = 0 ]; then echo "ALL PASS"; else echo "SOME FAILED"; fi
exit $FAIL

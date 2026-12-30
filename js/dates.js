// Local calendar-day utilities. Dates are plain 'YYYY-MM-DD' strings.
// Day arithmetic is done on the civil calendar with integers only (no
// millisecond math, no Date objects), so DST shifts, time zones, leap years
// and month/year ends cannot move a due date.

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y, m) {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

export function parseYmd(s) {
  const m = YMD_RE.exec(String(s || ''));
  if (!m) throw new Error(`잘못된 날짜 형식: ${s}`);
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) throw new Error(`없는 날짜: ${s}`);
  return { y, m: mo, d };
}

export function isValidYmd(s) {
  try { parseYmd(s); return true; } catch { return false; }
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function formatYmd({ y, m, d }) {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Today's date in the device's local time zone. */
export function todayLocal(now = new Date()) {
  return formatYmd({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });
}

/** Add n (may be negative) calendar days. Pure integer stepping. */
export function addDays(ymd, n) {
  let { y, m, d } = parseYmd(ymd);
  let k = Math.trunc(n);
  while (k > 0) {
    const left = daysInMonth(y, m) - d; // days remaining in this month
    if (k <= left) { d += k; k = 0; break; }
    k -= left + 1; d = 1; m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  while (k < 0) {
    if (-k < d) { d += k; k = 0; break; }
    k += d; m -= 1;
    if (m < 1) { m = 12; y -= 1; }
    d = daysInMonth(y, m);
  }
  return formatYmd({ y, m, d });
}

/** Compare two YMD strings (lexicographic works for zero-padded dates). */
export function cmpYmd(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whole calendar days from a to b (b - a). */
export function diffDays(a, b) {
  const toDays = (s) => {
    // days-from-civil (Howard Hinnant), integers only
    let { y, m, d } = parseYmd(s);
    y -= m <= 2 ? 1 : 0;
    const era = Math.floor(y / 400);
    const yoe = y - era * 400;
    const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe;
  };
  return toDays(b) - toDays(a);
}

/** Day of week 0=Sun..6=Sat, computed from the calendar (TZ independent). */
export function weekday(ymd) {
  // 1970-01-01 was a Thursday (4)
  return (((diffDays('1970-01-01', ymd) + 4) % 7) + 7) % 7;
}

const WD_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function formatKo(ymd, { withWeekday = true } = {}) {
  const { m, d } = parseYmd(ymd);
  return withWeekday ? `${m}월 ${d}일 ${WD_KO[weekday(ymd)]}요일` : `${m}월 ${d}일`;
}

export function formatKoShort(ymd) {
  const { m, d } = parseYmd(ymd);
  return `${m}/${d}(${WD_KO[weekday(ymd)]})`;
}

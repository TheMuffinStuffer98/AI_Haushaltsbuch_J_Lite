// Datumsrechnung auf 'YYYY-MM-DD'-Strings, rein in UTC (keine Zeitzonen-Effekte).

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const pad = (n) => String(n).padStart(2, '0');

const parts = (date) => date.split('-').map(Number);
const toUtc = (date) => {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function isDate(value) {
  return typeof value === 'string' && /^[12]\d{3}-\d{2}-\d{2}$/.test(value) && fromUtc(toUtc(value)) === value;
}

export function isMonthKey(value) {
  return typeof value === 'string' && /^[12]\d{3}-(0[1-9]|1[0-2])$/.test(value);
}

export function addDays(date, n) {
  return fromUtc(toUtc(date) + n * 86400000);
}

/** Monate addieren; der Tag wird aufs Monatsende gekappt. */
export function addMonths(date, n) {
  const [y, m, d] = parts(date);
  const key = shiftPeriod(`${y}-${pad(m)}`, n);
  const [ny, nm] = parts(key);
  return `${key}-${pad(Math.min(d, daysInMonth(ny, nm)))}`;
}

/** Tage von a bis b (positiv, wenn b später liegt). */
export function diffDays(a, b) {
  return Math.round((toUtc(b) - toUtc(a)) / 86400000);
}

export function shiftPeriod(key, n) {
  const [y, m] = parts(key);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

/* ---------- Werktage ---------- */

/** Ostersonntag nach der gregorianischen Osterformel. */
function easter(y) {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return `${y}-${pad(Math.floor(n / 31))}-${pad((n % 31) + 1)}`;
}

const FIXED_HOLIDAYS = ['01-01', '05-01', '10-03', '12-25', '12-26'];

/** Montag bis Freitag, ohne die bundesweiten Feiertage. */
export function isWorkday(date) {
  const weekday = new Date(toUtc(date)).getUTCDay();
  if (weekday === 0 || weekday === 6 || FIXED_HOLIDAYS.includes(date.slice(5))) return false;
  // Karfreitag, Ostermontag, Himmelfahrt, Pfingstmontag
  return ![-2, 1, 39, 50].includes(diffDays(easter(Number(date.slice(0, 4))), date));
}

export const DAY_RULES = ['lastWorkday', 'firstWorkday', 'lastDay'];

/** Der Tag, den eine Regel in diesem Kalendermonat trifft. */
export function ruleDay(key, rule) {
  const first = `${key}-01`;
  let date = rule === 'firstWorkday' ? first : addDays(addMonths(first, 1), -1);
  if (rule === 'lastDay') return date;
  while (!isWorkday(date)) date = addDays(date, rule === 'firstWorkday' ? 1 : -1);
  return date;
}

/** Budgetmonat beginnt mit dem Gehalt am letzten Werktag des Vormonats. */
export const START_LAST_WORKDAY = 'lastWorkday';

/* ---------- Budgetmonat ---------- */

/** Budgetmonat eines Datums. Ab startDay 16 zählt das Gehalt schon zum Folgemonat. */
export function periodOf(date, startDay = 1) {
  const key = date.slice(0, 7);
  if (startDay === START_LAST_WORKDAY) return date >= ruleDay(key, 'lastWorkday') ? shiftPeriod(key, 1) : key;
  const day = Number(date.slice(8, 10));
  if (startDay <= 1) return key;
  if (startDay <= 15) return day >= startDay ? key : shiftPeriod(key, -1);
  return day >= startDay ? shiftPeriod(key, 1) : key;
}

export function periodRange(key, startDay = 1) {
  if (startDay === START_LAST_WORKDAY) {
    return { from: ruleDay(shiftPeriod(key, -1), 'lastWorkday'), to: addDays(ruleDay(key, 'lastWorkday'), -1) };
  }
  const first = startDay >= 16 ? shiftPeriod(key, -1) : key;
  const from = `${first}-${pad(Math.max(1, startDay))}`;
  return { from, to: addDays(addMonths(from, 1), -1) };
}

export function periodLabel(key) {
  const [y, m] = parts(key);
  return `${MONTHS[m - 1]} ${y}`;
}

/** Woche Montag bis Sonntag. */
export function weekRange(date) {
  const offset = (new Date(toUtc(date)).getUTCDay() + 6) % 7;
  const from = addDays(date, -offset);
  return { from, to: addDays(from, 6) };
}

/** Lokales Datum von heute. */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

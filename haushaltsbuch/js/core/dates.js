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

/** Budgetmonat eines Datums. Ab startDay 16 zählt das Gehalt schon zum Folgemonat. */
export function periodOf(date, startDay = 1) {
  const key = date.slice(0, 7);
  const day = Number(date.slice(8, 10));
  if (startDay <= 1) return key;
  if (startDay <= 15) return day >= startDay ? key : shiftPeriod(key, -1);
  return day >= startDay ? shiftPeriod(key, 1) : key;
}

export function periodRange(key, startDay = 1) {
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

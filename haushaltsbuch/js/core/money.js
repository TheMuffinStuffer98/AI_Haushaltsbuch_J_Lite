// Geldbeträge sind überall ganze Cent.

/** "1.234,56" | "12,5" | "12.50" | "1.234" -> Cent, sonst null. */
export function parseMoney(str) {
  let s = String(str ?? '').replace(/€|eur(o)?/gi, '').replace(/\s/g, '');
  let sign = 1;
  if (s.startsWith('-') || s.startsWith('−')) { sign = -1; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  s = s.replace(/,-{1,2}$/, '');

  let whole;
  let frac = '';
  let m;
  if ((m = s.match(/^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/))) {
    whole = m[1].replace(/\./g, '');
    frac = m[2] ?? '';
  } else if ((m = s.match(/^(\d{1,3}(?:,\d{3})+)\.(\d{1,2})$/))) { // englisch: 1,234.56
    whole = m[1].replace(/,/g, '');
    frac = m[2];
  } else if ((m = s.match(/^(\d+)(?:[.,](\d{0,2}))?$/)) || (m = s.match(/^()[.,](\d{1,2})$/))) {
    whole = m[1] || '0';
    frac = m[2] ?? '';
  } else {
    return null;
  }
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return null;
  return cents === 0 ? 0 : sign * cents;
}

export function fmt(cents, { sign = false, round = false } = {}) {
  const value = Number.isFinite(cents) ? cents / 100 : 0;
  return new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: round ? 0 : 2,
    maximumFractionDigits: round ? 0 : 2,
    signDisplay: sign ? 'exceptZero' : 'auto',
  }).format(value);
}

/** Cent -> "12,50" für Eingabefelder. */
export function toInput(cents) {
  if (!Number.isFinite(cents)) return '';
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/** Teilt total nach Gewichten (Prozent) auf; Summe ist exakt total (größter Rest, Gleichstand: Reihenfolge). */
export function splitShares(total, pct) {
  const entries = Object.entries(pct);
  const sum = entries.reduce((s, [, p]) => s + p, 0);
  if (!entries.length || !(sum > 0) || entries.some(([, p]) => !(p >= 0))) {
    throw new Error('Ungültige Aufteilung.');
  }
  const parts = entries.map(([id, p], index) => {
    const exact = (total * p) / sum;
    const base = Math.floor(exact + 1e-9);
    return { id, index, base, rest: exact - base };
  });
  let missing = total - parts.reduce((s, x) => s + x.base, 0);
  for (const part of [...parts].sort((a, b) => b.rest - a.rest || a.index - b.index)) {
    if (missing <= 0) break;
    part.base += 1;
    missing -= 1;
  }
  return Object.fromEntries(parts.map((x) => [x.id, x.base]));
}

/** Mein Anteil in Prozent bei Aufteilung nach Einkommen. */
export function pctByIncome(mine, theirs) {
  const total = Math.max(0, mine) + Math.max(0, theirs);
  return total > 0 ? Math.round((Math.max(0, mine) / total) * 100) : 50;
}

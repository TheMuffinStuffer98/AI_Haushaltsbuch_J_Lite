// Versteht kurze deutsche Eingaben ("23,50 rewe gestern karte 1") und Kassenbon-Texte.
import { addDays, diffDays, isDate } from './dates.js';
import { parseMoney } from './money.js';

const CAT_WORDS = {
  lebensmittel: ['lebensmittel', 'einkauf', 'supermarkt', 'rewe', 'edeka', 'aldi', 'lidl', 'netto', 'penny', 'kaufland', 'bäcker', 'baecker', 'bäckerei', 'metzger', 'obst', 'gemüse', 'milch', 'brot', 'tegut', 'norma'],
  drogerie: ['drogerie', 'dm', 'rossmann', 'müller'],
  restaurant: ['restaurant', 'café', 'cafe', 'kaffee', 'essen gehen', 'pizza', 'döner', 'doener', 'burger', 'bar', 'kneipe', 'mittagessen', 'abendessen', 'lieferando', 'imbiss'],
  transport: ['tanken', 'benzin', 'diesel', 'sprit', 'bahn', 'zug', 'ticket', 'bus', 'taxi', 'uber', 'parken', 'parkhaus', 'fahrkarte', 'öpnv', 'tankstelle', 'aral', 'shell', 'esso', 'jet'],
  wohnen: ['möbel', 'moebel', 'ikea', 'baumarkt', 'obi', 'hornbach', 'bauhaus', 'haushalt'],
  miete: ['miete'],
  nebenkosten: ['strom', 'gas', 'wasser', 'internet', 'nebenkosten'],
  abos: ['netflix', 'spotify', 'abo'],
  versicherung: ['versicherung'],
  freizeit: ['kino', 'konzert', 'spiel', 'sport', 'fitness', 'gym', 'buch', 'bücher', 'urlaub', 'reise', 'hotel', 'freizeit'],
  kleidung: ['kleidung', 'schuhe', 'hose', 'jacke', 'h&m', 'zara', 'zalando', 'pullover', 'klamotten', 'c&a'],
  gesundheit: ['apotheke', 'arzt', 'zahnarzt', 'medikament', 'tabletten', 'brille', 'gesundheit'],
};

const NUMBER_WORDS = {
  null: 0, ein: 1, eins: 1, eine: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10,
  elf: 11, zwölf: 12, zwoelf: 12, dreizehn: 13, vierzehn: 14, fünfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19,
  zwanzig: 20, dreißig: 30, dreissig: 30, vierzig: 40, fünfzig: 50, fuenfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90, hundert: 100,
};

const WEEKDAYS = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];

// Wortgrenzen, die auch Umlaute kennen (\b tut das nicht)
const word = (source, flags = 'i') => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, `${flags}u`);
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function wordNumber(input) {
  const w = input.toLowerCase();
  if (Object.hasOwn(NUMBER_WORDS, w)) return NUMBER_WORDS[w];
  let m = w.match(/^([a-zäöüß]*?)hundert(?:und)?([a-zäöüß]*)$/);
  if (m) {
    const hundreds = m[1] ? NUMBER_WORDS[m[1]] : 1;
    const rest = m[2] ? wordNumber(m[2]) : 0;
    return hundreds === undefined || rest === null ? null : hundreds * 100 + rest;
  }
  m = w.match(/^([a-zäöüß]+?)und([a-zäöüß]+)$/);
  if (m && NUMBER_WORDS[m[1]] !== undefined && NUMBER_WORDS[m[2]] !== undefined) return NUMBER_WORDS[m[1]] + NUMBER_WORDS[m[2]];
  return null;
}

const NUMBER = '\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?';

/** Findet den Betrag und gibt {cents, rest} zurück. */
function extractAmount(text) {
  const cut = (m) => `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
  const cents = (raw) => parseMoney(raw);

  // Zuerst Zahlen mit Währungsangabe ("12 euro 50"), sonst die erste Zahl
  let m = new RegExp(`(${NUMBER})\\s*(?:€|euro(?![\\p{L}])|eur(?![\\p{L}]))(?:\\s*(?:und\\s*)?(\\d{1,2})(?![\\d.,\\p{L}])(?:\\s*cent)?)?`, 'iu').exec(text);
  if (m) {
    let value = cents(m[1]);
    if (m[2] && !/,\d{1,2}$|\.\d{1,2}$/.test(m[1])) value += Number(m[2]);
    return { cents: value, rest: cut(m) };
  }
  m = /(?<![\p{L}])([a-zäöüß]+)\s*(?:€|euro(?![\p{L}])|eur(?![\p{L}]))(?:\s*(?:und\s*)?(\d{1,2}(?!\d)|[a-zäöüß]+)(?:\s*cent)?)?/iu.exec(text);
  if (m && wordNumber(m[1]) !== null) {
    const sub = m[2] ? (/^\d+$/.test(m[2]) ? Number(m[2]) : wordNumber(m[2])) : null;
    // Folgt kein Zahlwort ("zwölf euro döner"), bleibt das Wort im Rest erhalten
    const matched = sub === null && m[2] ? m[0].slice(0, m[0].length - m[2].length) : m[0];
    return { cents: wordNumber(m[1]) * 100 + (sub ?? 0), rest: `${text.slice(0, m.index)} ${text.slice(m.index + matched.length)}` };
  }
  m = word('(\\d{1,3})\\s*cent').exec(text);
  if (m) return { cents: Number(m[1]), rest: cut(m) };
  m = new RegExp(`(?<![\\p{L}\\d])(${NUMBER})(?![\\p{L}\\d])`, 'u').exec(text);
  if (m) return { cents: cents(m[1]), rest: cut(m) };
  return { cents: null, rest: text };
}

/** Datum aus dem Text; Angaben werden immer in der Vergangenheit gedeutet. */
function extractDate(text, today) {
  const take = (m, date) => ({ date, rest: `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}` });
  let m;
  if ((m = word('vorgestern').exec(text))) return take(m, addDays(today, -2));
  if ((m = word('gestern').exec(text))) return take(m, addDays(today, -1));
  if ((m = word('heute').exec(text))) return take(m, today);

  // "am 3.12." / "3.12.2025"; ohne "am" braucht es den zweiten Punkt, sonst wäre es ein Betrag
  m = word('(?:am\\s+|vom\\s+)(\\d{1,2})\\.(\\d{1,2})\\.?(\\d{4}|\\d{2})?').exec(text)
    ?? /(?<![\d.,])(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?!\d)/.exec(text);
  if (m) {
    const [, d, mo, y] = m;
    const year = y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : Number(today.slice(0, 4));
    const build = (yy) => `${yy}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    let date = build(year);
    if (!y && (!isDate(date) || date > today)) date = build(year - 1);
    if (isDate(date)) return take(m, date > today ? today : date);
  }
  m = word(`(?:am\\s+|letzten?\\s+)?(${WEEKDAYS.join('|')})`).exec(text);
  if (m) {
    const now = new Date(`${today}T00:00:00Z`).getUTCDay();
    const back = (now - WEEKDAYS.indexOf(m[1].toLowerCase()) + 7) % 7;
    return take(m, addDays(today, -back));
  }
  return { date: today, rest: text };
}

/** Zahlungsmittel aus dem Text. */
function extractAccount(text, state) {
  const accounts = state.accounts.filter((a) => !a.archived);
  const cards = accounts.filter((a) => a.type === 'kredit');
  const take = (m, id) => ({ accountId: id, rest: `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}` });
  let m;
  for (const a of [...accounts].sort((x, y) => y.name.length - x.name.length)) {
    if (a.type === 'bar') continue;
    if ((m = word(`(?:(?:mit|per|via|von)\\s+(?:der\\s+|dem\\s+)?)?${escapeRegex(a.name)}`).exec(text))) return take(m, a.id);
  }
  m = word('(?:(?:mit|per|via|von)\\s+(?:der\\s+|dem\\s+)?)?(?:kredit)?karte\\s*(\\d|eins|zwei|drei|vier)').exec(text);
  if (m) {
    const n = /\d/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1].toLowerCase()];
    if (cards[n - 1]) return take(m, cards[n - 1].id);
  }
  if ((m = word('(?:mit\\s+(?:der\\s+)?)?kreditkarte').exec(text)) && cards[0]) return take(m, cards[0].id);
  if ((m = word('(?:mit|per|via|vom)\\s+(?:der\\s+|dem\\s+)?(?:konto|ec(?:[- ]karte)?|girocard)').exec(text))) {
    const giro = accounts.find((a) => a.type === 'giro');
    if (giro) return take(m, giro.id);
  }
  if ((m = word('(?:in\\s+)?(?:bar|bargeld|cash)(?:\\s+(?:bezahlt|gezahlt))?').exec(text))) return take(m, 'bar');
  return { accountId: null, rest: text };
}

function fallbackCategory(state, kind) {
  const usable = state.categories.filter((c) => c.kind === kind && !c.archived);
  const preferred = kind === 'income' ? 'einnahme-sonstige' : 'sonstiges';
  return (usable.find((c) => c.id === preferred) ?? usable[0])?.id ?? null;
}

/** Kategorie raten: erst aus früheren Buchungen lernen, dann Namen, dann Wortliste. */
export function guessCategory(text, state, kind = 'expense') {
  const lower = String(text ?? '').toLowerCase().trim();
  const usable = state.categories.filter((c) => c.kind === kind && !c.archived);
  const ids = new Set(usable.map((c) => c.id));
  if (!lower) return fallbackCategory(state, kind);

  let learned = null;
  for (const t of state.tx) {
    const payee = t.payee?.trim().toLowerCase();
    if (!payee || payee.length < 2 || !ids.has(t.categoryId)) continue;
    if (lower !== payee && !word(escapeRegex(payee)).test(lower)) continue;
    // längster passender Empfänger gewinnt
    if (!learned || payee.length > learned.payee.length) learned = { payee, counts: new Map() };
    if (payee === learned.payee) learned.counts.set(t.categoryId, (learned.counts.get(t.categoryId) ?? 0) + 1);
  }
  if (learned) return [...learned.counts].sort((a, b) => b[1] - a[1])[0][0];

  for (const c of usable) if (word(escapeRegex(c.name.toLowerCase())).test(lower)) return c.id;
  for (const [id, words] of Object.entries(CAT_WORDS)) {
    if (ids.has(id) && words.some((w) => word(escapeRegex(w)).test(lower))) return id;
  }
  return fallbackCategory(state, kind);
}

const INCOME_WORDS = 'einnahme|zusatzeinnahme|gehalt|lohn|prämie|praemie|bonus|zuschlag|zuschläge|urlaubsgeld|weihnachtsgeld|nebenverdienst|erstattung|rückzahlung';

const titleCase = (s) => s.replace(/(^|[\s-])(\p{Ll})/gu, (m, sep, c) => sep + c.toUpperCase());

function cleanPayee(rest) {
  const filler = 'euro|eur|cent|ausgabe|ausgegeben|bezahlt|gezahlt|gekauft|für|fuer|ich|habe|hab|mit|per|via|bei|beim|im|in|am|an|der|die|das|den|dem|und';
  return titleCase(
    rest
      .replace(/€/g, ' ')
      .replace(word(filler, 'gi'), ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s:,.;-]+|[\s:,.;-]+$/g, ''),
  );
}

export function parseQuick(text, state, today) {
  let rest = String(text ?? '').trim();
  // Satzzeichen am Ende weg, außer beim Datum "3.12."
  if (!/\d{1,2}\.\d{1,2}\.$/.test(rest)) rest = rest.replace(/[.!?]+$/, '');
  if (!rest) return null;
  const original = rest;

  let shared = false;
  const sharedPattern = word('gemeinsame?[nrs]?|geteilt|zusammen', 'gi');
  if (sharedPattern.test(rest)) {
    shared = true;
    rest = rest.replace(word('gemeinsame?[nrs]?|geteilt|zusammen', 'gi'), ' ');
  }

  let fund = 'month';
  let m = word('(?:aus|von)\\s+(?:den\\s+|der\\s+)?(?:rücklagen?|ruecklagen?)').exec(rest);
  if (m) {
    fund = 'reserve';
    rest = rest.replace(m[0], ' ');
  } else {
    for (const goal of state.goals) {
      m = word(`(?:aus|von)\\s+(?:dem\\s+ziel\\s+|ziel\\s+)?${escapeRegex(goal.name)}`).exec(rest);
      if (m) {
        fund = `goal:${goal.id}`;
        rest = rest.replace(m[0], ' ');
        break;
      }
    }
  }

  const withdraw = word('abgehoben|abheben|abhebung|abhebe|bargeld\\s+(?:geholt|gezogen)|geldautomat').test(rest);
  if (withdraw) rest = rest.replace(word('abgehoben|abheben|abhebung|abhebe|bargeld|geholt|gezogen|geldautomat', 'gi'), ' ');

  const dated = extractDate(rest, today);
  const paid = extractAccount(dated.rest, state);
  const amount = extractAmount(paid.rest);
  if (!amount.cents || amount.cents <= 0) return null;
  rest = amount.rest;

  const base = { amount: amount.cents, date: dated.date, fund, shared };
  if (withdraw) {
    const from = paid.accountId && paid.accountId !== 'bar' ? paid.accountId : state.settings.withdrawAccount;
    return { ...base, type: 'transfer', payee: 'Bargeldabhebung', categoryId: null, accountId: from, toAccountId: 'bar', fund: 'month' };
  }

  const incomeMatch = word(INCOME_WORDS).exec(rest);
  const type = incomeMatch ? 'income' : 'expense';
  if (incomeMatch && /^(einnahme|zusatzeinnahme)$/i.test(incomeMatch[0])) rest = rest.replace(incomeMatch[0], ' ');

  const place = /(?<![\p{L}])(?:bei|beim)\s+([\p{L}&.-]+(?:\s+[\p{Lu}][\p{L}&.-]+)?)/u.exec(rest);
  const payee = place ? titleCase(place[1].trim()) : cleanPayee(rest);
  let categoryId = guessCategory(payee || original, state, type);
  if (categoryId === fallbackCategory(state, type)) categoryId = guessCategory(original, state, type);
  if (type === 'income' && word('gehalt|lohn').test(original) && state.categories.some((c) => c.id === 'gehalt')) categoryId = 'gehalt';

  return {
    ...base,
    type,
    payee,
    categoryId,
    accountId: paid.accountId ?? state.settings.defaultAccount,
    toAccountId: null,
  };
}

/** Fasst mehrere Lesungen desselben Bons zusammen: sicher ist, was zweimal gleich gelesen wurde. */
export function mergeReceipts(reads) {
  const hits = reads.filter((r) => r.amount);
  const same = hits.find((r) => hits.some((x) => x !== r && x.amount === r.amount));
  const best = hits.find((r) => r.sure) ?? same ?? hits[0] ?? reads[0];
  return {
    ...best,
    sure: best.sure || best === same,
    payee: best.payee || reads.find((r) => r.payee)?.payee || '',
    date: best.date ?? reads.find((r) => r.date)?.date ?? null,
  };
}

/** Liest Summe, Händler und Datum aus dem OCR-Text eines Kassenbons. */
export function parseReceipt(text, state, today) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const lineAmount = (line) => {
    const all = [...line.matchAll(/(?<!\d)(\d{1,3}(?:\.\d{3})+|\d{1,5})\s?[,.]\s?(\d{2})(?!\d|[.]\d)/g)];
    if (!all.length) return null;
    const [, whole, frac] = all[all.length - 1];
    return Number(whole.replace(/\./g, '')) * 100 + Number(frac);
  };
  // Zwischensummen, Steuer, Rabatt und Rückgeld sind nie der Endbetrag
  const noise = /zwischen|zw\.|m?w\.?st|steuer|\bust\b|netto\w|nettobe|rabatt|ersparnis|gespart|r[uü]ckgeld|wechselgeld|gegeben|\bgeg\b|punkte|coupon|%/i;
  const firstIn = (pattern, strict = true) => {
    for (const [i, line] of lines.entries()) {
      if (!pattern.test(line) || (strict && noise.test(line))) continue;
      // Steht der Betrag in der Zeile darunter, zählt der
      const next = lines[i + 1];
      const n = lineAmount(line) ?? (next && !/[a-zäöü]{4,}/i.test(next) ? lineAmount(next) : null);
      if (n > 0) return n;
    }
    return null;
  };

  // Vom eindeutigsten Wort zum schwächsten; "s[uü]mm?e" fängt typische Lesefehler mit ab
  let amount = firstIn(/zu zahlen|zu bezahlen|end(betrag|summe)|rechnungsbetrag|zahlbetrag|gesamt(betrag|summe)/i)
    ?? firstIn(/[s5][uü][mn]{2,3}[ea]|gesamt|\btotal\b|\bsum\b/i)
    ?? firstIn(/\b(ec|karte|kartenzahlung|girocard|visa|mastercard|maestro|bar)\b/i)
    ?? firstIn(/gesamt(betrag|summe)|[s5][uü][mn]{2,3}[ea]|betrag/i, false)
    ?? firstIn(/\b(ec|karte|girocard|visa|mastercard|maestro|bar)\b/i, false)
    ?? firstIn(/gegeben/i, false);
  if (amount === null) {
    let max = 0;
    for (const line of lines) {
      if (/\d{2}[:.]\d{2}[:.]\d{2}|uhr|mwst|ust|%/i.test(line)) continue;
      const n = lineAmount(line);
      if (n > max && n < 1000000) max = n;
    }
    amount = max || null;
  }

  const known = ['rewe', 'edeka', 'aldi', 'lidl', 'netto', 'penny', 'kaufland', 'dm', 'rossmann', 'müller', 'real', 'norma', 'tegut', 'denns', 'ikea', 'obi', 'hornbach', 'bauhaus', 'media markt', 'saturn', 'h&m', 'zara', 'c&a', 'shell', 'aral', 'esso', 'total', 'jet', 'apotheke', 'bäckerei', 'baeckerei'];
  let payee = '';
  // Händler steht oben; "total"/"real" weiter unten wären Fehltreffer
  const head = lines.slice(0, 6).join('\n').toLowerCase();
  const hit = known.find((k) => word(escapeRegex(k)).test(head));
  if (hit) {
    payee = titleCase(hit);
  } else {
    const line = lines.slice(0, 5).find((l) => /[a-zäöü]{3,}/i.test(l) && !/\d{4,}/.test(l));
    if (line) payee = line.replace(/[^\p{L}\p{N}&\s.-]/gu, '').trim().slice(0, 30);
  }

  let date = null;
  const dm = String(text ?? '').match(/(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})(?!\d)/);
  if (dm) {
    const year = dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3]);
    const candidate = `${year}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
    if (isDate(candidate) && candidate <= today && diffDays(candidate, today) < 400) date = candidate;
  }

  const categoryId = payee ? guessCategory(`${payee} ${String(text).slice(0, 300)}`, state) : fallbackCategory(state, 'expense');
  // Auf den meisten Bons steht der Endbetrag mehrfach (Summe, Zahlung, Steuertabelle)
  const sure = amount !== null && lines.filter((l) => lineAmount(l) === amount).length > 1;
  return { amount, payee, date, categoryId, sure };
}

import { DAY_RULES, START_LAST_WORKDAY, isDate, isMonthKey } from './dates.js';

const cat = (id, name, icon, group) => Object.freeze({ id, name, icon, kind: 'expense', group, archived: false });
const incomeCat = (id, name, icon) => Object.freeze({ id, name, icon, kind: 'income', archived: false });

export const DEFAULT_CATEGORIES = Object.freeze([
  cat('lebensmittel', 'Lebensmittel', '🛒', 'bedarf'),
  cat('drogerie', 'Drogerie', '🧴', 'bedarf'),
  cat('transport', 'Transport', '🚗', 'bedarf'),
  cat('gesundheit', 'Gesundheit', '💊', 'bedarf'),
  cat('miete', 'Miete', '🏠', 'fix'),
  cat('wohnen', 'Wohnen', '🛋️', 'fix'),
  cat('nebenkosten', 'Nebenkosten', '💡', 'fix'),
  cat('abos', 'Abos', '🔁', 'fix'),
  cat('versicherung', 'Versicherung', '🛡️', 'fix'),
  cat('restaurant', 'Restaurant & Café', '🍽️', 'wunsch'),
  cat('freizeit', 'Freizeit', '🎟️', 'wunsch'),
  cat('kleidung', 'Kleidung', '👕', 'wunsch'),
  cat('sonstiges', 'Sonstiges', '💳', 'wunsch'),
  incomeCat('gehalt', 'Gehalt', '💶'),
  incomeCat('einnahme-sonstige', 'Sonstige Einnahmen', '➕'),
]);

export const TX_TYPES = ['expense', 'income', 'transfer', 'settlement'];
export const ACCOUNT_TYPES = ['giro', 'spar', 'depot', 'bar', 'kredit'];
/** Konten fürs Zurücklegen: ihr Geld zählt nicht zum Ausgeben. */
export const SAVING_TYPES = ['spar', 'depot'];
export const INTERVALS = [1, 2, 3, 6, 12];

export function uid() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);
export const isId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id) && !RESERVED.has(id);

const defaultSettings = () => ({
  startDay: 1,
  defaultAccount: 'konto',
  withdrawAccount: 'konto',
  hideAmounts: false,
  theme: 'dark',
  voice: false,
  lastBackup: null,
  essentialsMonths: 3,
  onboarded: false,
  closedMonth: null, // letzter Monat, dessen Abschluss erledigt ist
  savingsDone: null, // Monat, dessen Sparrate schon vor dem Eintragen überwiesen war
});

const cashAccount = () => ({ id: 'bar', name: 'Bargeld', type: 'bar', opening: null, openingDate: null, archived: false });

export function emptyState(today) {
  return {
    schema: 2,
    createdAt: today,
    settings: defaultSettings(),
    accounts: [
      { id: 'konto', name: 'Girokonto', type: 'giro', opening: null, openingDate: null, archived: false },
      cashAccount(),
    ],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    tx: [],
    recurring: [],
    plan: { start: today.slice(0, 7), savingsStart: 0, reserveStart: 0, versions: [], overrides: {} },
    adjust: [],
    goals: [],
    allocations: [],
    projects: [],
    people: [],
  };
}

/* ---------- Prüfung ---------- */

function fail(message) {
  throw new Error(`Daten ungültig: ${message}`);
}
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v) => Number.isSafeInteger(v);

function need(condition, message) {
  if (!condition) fail(message);
}

function list(state, name) {
  if (state[name] == null) state[name] = [];
  need(Array.isArray(state[name]), `${name} ist keine Liste`);
  const seen = new Set();
  for (const item of state[name]) {
    need(isObject(item), `Eintrag in ${name} ist kein Objekt`);
    need(isId(item.id), `ungültige ID in ${name}`);
    need(!seen.has(item.id), `doppelte ID in ${name}`);
    seen.add(item.id);
  }
  return seen;
}

function optionalDate(obj, key, where) {
  if (obj[key] == null || obj[key] === '') obj[key] = null;
  else need(isDate(obj[key]), `Datum in ${where}`);
}

function optionalRef(obj, key, where) {
  if (obj[key] == null || obj[key] === '') obj[key] = null;
  else need(isId(obj[key]), `Verweis in ${where}`);
}

/** Prüft und vervollständigt einen Zustand. Gibt eine Kopie zurück; wirft bei Strukturfehlern. */
export function validateState(input) {
  need(isObject(input), 'kein Objekt');
  need(input.schema === 2, 'unbekannte Version');
  need(Array.isArray(input.tx), 'Buchungen fehlen');
  const state = structuredClone(input);

  need(state.settings == null || isObject(state.settings), 'Einstellungen');
  state.settings = { ...defaultSettings(), ...state.settings };
  const s = state.settings;
  if (s.startDay !== START_LAST_WORKDAY && !(isInt(s.startDay) && s.startDay >= 1 && s.startDay <= 28)) s.startDay = 1;
  if (!(isInt(s.essentialsMonths) && s.essentialsMonths >= 0 && s.essentialsMonths <= 60)) s.essentialsMonths = 3;
  if (!isMonthKey(s.savingsDone)) s.savingsDone = null;
  if (!isMonthKey(s.closedMonth)) s.closedMonth = null;
  if (s.lastBackup != null && typeof s.lastBackup !== 'string') s.lastBackup = null;
  if (!isDate(state.createdAt)) state.createdAt = state.tx.map((t) => t?.date).filter(isDate).sort()[0] ?? '2000-01-01';

  const accountIds = list(state, 'accounts');
  if (!accountIds.has('bar')) {
    state.accounts.push(cashAccount());
    accountIds.add('bar');
  }
  if (!state.accounts.some((a) => a.type === 'giro')) {
    const id = accountIds.has('konto') ? uid() : 'konto';
    state.accounts.unshift({ id, name: 'Girokonto', type: 'giro' });
    accountIds.add(id);
  }
  const giro = state.accounts.find((a) => a.type === 'giro').id;
  for (const a of state.accounts) {
    need(ACCOUNT_TYPES.includes(a.type), 'unbekannte Kontoart');
    a.name = String(a.name ?? 'Konto');
    a.archived = !!a.archived;
    a.opening ??= null;
    need(a.opening === null || isInt(a.opening), 'Anfangsbestand');
    optionalDate(a, 'openingDate', 'Konto');
    if (a.type === 'kredit') {
      a.cut ??= 28;
      a.offset ??= 1;
      a.debitDay ??= 28;
      need(isInt(a.cut) && a.cut >= 1 && a.cut <= 31, 'Stichtag');
      need(isInt(a.offset) && a.offset >= 0 && a.offset <= 3, 'Abbuchungsversatz');
      need(isInt(a.debitDay) && a.debitDay >= 1 && a.debitDay <= 28, 'Abbuchungstag');
      if (!state.accounts.some((x) => x.id === a.debitAccount && x.type !== 'kredit')) a.debitAccount = giro;
    }
  }
  const accountOr = (id, fallback) => (accountIds.has(id) ? id : fallback);
  s.defaultAccount = accountOr(s.defaultAccount, giro);
  s.withdrawAccount = accountOr(s.withdrawAccount, giro);

  const categoryIds = list(state, 'categories');
  if (!state.categories.length) {
    state.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    for (const c of state.categories) categoryIds.add(c.id);
  }
  for (const c of state.categories) {
    c.name = String(c.name ?? 'Kategorie');
    c.icon = String(c.icon ?? '💳');
    c.kind = c.kind === 'income' ? 'income' : 'expense';
    if (c.kind === 'expense' && !['fix', 'bedarf', 'wunsch'].includes(c.group)) c.group = 'wunsch';
    c.archived = !!c.archived;
  }
  // Unbekannte Kategorie auf eine Sammelkategorie umbiegen (bei Bedarf anlegen)
  const fallbackCategory = (type) => {
    const id = type === 'income' ? 'einnahme-sonstige' : 'sonstiges';
    if (!categoryIds.has(id)) {
      state.categories.push({ ...DEFAULT_CATEGORIES.find((c) => c.id === id) });
      categoryIds.add(id);
    }
    return id;
  };

  const personIds = list(state, 'people');
  need(!personIds.has('me'), 'Person mit reservierter ID');
  for (const p of state.people) {
    p.name = String(p.name ?? 'Unbekannt');
    if (!(p.defaultMyPct >= 0 && p.defaultMyPct <= 100)) p.defaultMyPct = 50;
  }
  const ensurePerson = (id) => {
    need(isId(id), 'Person');
    if (!personIds.has(id)) {
      state.people.push({ id, name: 'Unbekannt', defaultMyPct: 50 });
      personIds.add(id);
    }
  };

  const projectIds = list(state, 'projects');
  for (const p of state.projects) {
    p.name = String(p.name ?? 'Projekt');
    p.budget ??= 0;
    need(isInt(p.budget) && p.budget >= 0, 'Projektbudget');
    optionalDate(p, 'start', 'Projekt');
    optionalDate(p, 'end', 'Projekt');
    p.closed = !!p.closed;
  }

  const fundOf = (fund) => {
    if (fund == null || fund === '' || fund === 'month') return 'month';
    need(fund === 'reserve' || (typeof fund === 'string' && fund.startsWith('goal:') && isId(fund.slice(5))), 'Topf');
    return fund;
  };

  list(state, 'tx');
  for (const t of state.tx) {
    need(TX_TYPES.includes(t.type), 'unbekannte Buchungsart');
    need(isInt(t.amount) && t.amount > 0, 'Betrag muss eine positive ganze Cent-Zahl sein');
    need(isDate(t.date), 'Buchungsdatum');
    t.fund = fundOf(t.fund);
    t.payee = String(t.payee ?? '');
    t.note = String(t.note ?? '');
    t.split ??= null;
    if (t.split) {
      need(isObject(t.split) && isObject(t.split.shares), 'Aufteilung');
      if (t.split.paidBy !== 'me') ensurePerson(t.split.paidBy);
      let sum = 0;
      for (const [who, value] of Object.entries(t.split.shares)) {
        if (who !== 'me') ensurePerson(who);
        need(isInt(value) && value >= 0, 'Anteil');
        sum += value;
      }
      need(sum === t.amount, 'Anteile ergeben nicht den Betrag');
      t.split.shares.me ??= 0;
    }
    const paidByOther = t.split && t.split.paidBy !== 'me';
    t.accountId = paidByOther ? accountOr(t.accountId, null) : accountOr(t.accountId, s.defaultAccount);
    if (t.type === 'transfer') {
      t.toAccountId = accountOr(t.toAccountId, t.accountId === 'bar' ? giro : 'bar');
    } else {
      t.toAccountId = null;
    }
    if (t.type === 'expense' || t.type === 'income') {
      if (!categoryIds.has(t.categoryId)) t.categoryId = fallbackCategory(t.type);
    } else {
      t.categoryId = null;
    }
    if (t.type === 'settlement') {
      ensurePerson(t.personId);
      need(t.direction === 'in' || t.direction === 'out', 'Richtung des Ausgleichs');
    }
    optionalRef(t, 'projectId', 'Buchung');
    if (!projectIds.has(t.projectId)) t.projectId = null;
    optionalRef(t, 'recurringId', 'Buchung');
    optionalRef(t, 'photoId', 'Buchung');
    optionalDate(t, 'occDate', 'Buchung');
    if (!Number.isFinite(t.created)) t.created = 0;
  }

  list(state, 'recurring');
  for (const r of state.recurring) {
    need(['expense', 'income', 'transfer'].includes(r.type), 'Art der Vorlage');
    need(isInt(r.amount) && r.amount > 0, 'Betrag der Vorlage');
    need(INTERVALS.includes(r.interval), 'Intervall');
    r.rule = DAY_RULES.includes(r.rule) ? r.rule : null;
    r.name = String(r.name ?? '');
    r.note = String(r.note ?? '');
    r.paused = !!r.paused;
    r.fund = fundOf(r.fund);
    optionalDate(r, 'start', 'Vorlage');
    optionalDate(r, 'end', 'Vorlage');
    optionalDate(r, 'cancelBy', 'Vorlage');
    optionalDate(r, 'bookedUntil', 'Vorlage');
    r.split ??= null;
    if (r.split) {
      need(isObject(r.split) && isObject(r.split.pct), 'Aufteilung der Vorlage');
      if (r.split.paidBy !== 'me') ensurePerson(r.split.paidBy);
      let sum = 0;
      for (const [who, value] of Object.entries(r.split.pct)) {
        if (who !== 'me') ensurePerson(who);
        need(Number.isFinite(value) && value >= 0, 'Prozentanteil');
        sum += value;
      }
      need(sum > 0, 'Prozentanteile');
    }
    r.accountId = accountOr(r.accountId, s.defaultAccount);
    r.toAccountId = r.type === 'transfer' ? accountOr(r.toAccountId, r.accountId === 'bar' ? giro : 'bar') : null;
    if (r.type === 'transfer') r.categoryId = null;
    else if (!categoryIds.has(r.categoryId)) r.categoryId = fallbackCategory(r.type);
  }

  need(state.plan == null || isObject(state.plan), 'Plan');
  const plan = (state.plan = { savingsStart: 0, reserveStart: 0, versions: [], overrides: {}, ...state.plan });
  if (!isMonthKey(plan.start)) plan.start = state.createdAt.slice(0, 7);
  need(isInt(plan.savingsStart) && isInt(plan.reserveStart), 'Startbestände');
  need(Array.isArray(plan.versions) && isObject(plan.overrides), 'Planversionen');
  const rate = (v) => isInt(v) && v >= 0;
  for (const v of plan.versions) {
    need(isObject(v) && isMonthKey(v.from), 'Planversion');
    v.savings ??= 0;
    v.reserve ??= 0;
    v.budgets ??= {};
    need(rate(v.savings) && rate(v.reserve) && isObject(v.budgets), 'Planbeträge');
    for (const [id, value] of Object.entries(v.budgets)) need(isId(id) && rate(value), 'Kategoriebudget');
  }
  plan.versions.sort((a, b) => a.from.localeCompare(b.from));
  for (const [key, o] of Object.entries(plan.overrides)) {
    need(isMonthKey(key) && isObject(o), 'Monatsabweichung');
    for (const field of ['savings', 'reserve']) {
      if (o[field] == null) delete o[field];
      else need(rate(o[field]), 'Monatsabweichung');
    }
  }

  list(state, 'adjust');
  for (const a of state.adjust) {
    need(a.pot === 'savings' || a.pot === 'reserve', 'Topf im Abgleich');
    need(isInt(a.amount) && isDate(a.date), 'Abgleich');
    a.note = String(a.note ?? '');
  }
  list(state, 'goals');
  for (const g of state.goals) {
    g.name = String(g.name ?? 'Ziel');
    g.icon = String(g.icon ?? '🎯');
    need(isInt(g.target) && g.target >= 0, 'Zielbetrag');
    optionalDate(g, 'deadline', 'Ziel');
    if (!isDate(g.created)) g.created = state.createdAt;
    g.done = !!g.done;
  }
  list(state, 'allocations');
  for (const a of state.allocations) need(isId(a.goalId) && isInt(a.amount) && isDate(a.date), 'Zuweisung');

  return state;
}

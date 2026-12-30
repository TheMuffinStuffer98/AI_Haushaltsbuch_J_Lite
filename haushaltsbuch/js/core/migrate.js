// Übernimmt die Daten der alten App (localStorage 'assistent.v1') ins neue Modell.
import { isDate, isMonthKey } from './dates.js';
import { DEFAULT_CATEGORIES, INTERVALS, emptyState, isId, uid, validateState } from './model.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const asList = (v) => (Array.isArray(v) ? v.filter(isObject) : []);

export function isV1(obj) {
  return isObject(obj) && obj.schema === undefined && (Array.isArray(obj.entries) || isObject(obj.plan));
}

export function isV2(obj) {
  return isObject(obj) && obj.schema === 2 && Array.isArray(obj.tx);
}

export const PHOTO_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Euro (Zahl oder Text) -> Cent, oder null. */
function cents(value) {
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const c = Math.round(n * 100);
  return Number.isSafeInteger(c) ? c : null;
}
const positive = (value) => {
  const c = cents(value);
  return c > 0 ? c : null;
};

const GROUPS = { miete: 'fix', wohnen: 'fix', nebenkosten: 'fix', abos: 'fix', versicherung: 'fix', lebensmittel: 'bedarf', drogerie: 'bedarf', transport: 'bedarf', gesundheit: 'bedarf' };

const OLD_DEFAULT_CARDS = [
  { id: 'k1', name: 'Karte 1', type: 'kredit', cut: 22, offset: 0 },
  { id: 'k2', name: 'Karte 2', type: 'kredit', cut: 8, offset: 1 },
];

export function migrateV1(old, today) {
  if (!isV1(old)) throw new Error('Das sind keine Daten der alten App.');
  const state = emptyState(today);
  const photos = {};
  const report = { entries: 0, skipped: 0, recurring: 0, extras: 0, photos: 0, dropped: {}, notes: [] };
  const settings = isObject(old.settings) ? old.settings : {};
  const plan = isObject(old.plan) ? old.plan : {};
  const entries = asList(old.entries);
  const fixed = asList(plan.fixed);
  const usedIds = new Set();
  const freshId = (wanted) => {
    let id = isId(wanted) && !usedIds.has(wanted) ? wanted : uid();
    usedIds.add(id);
    return id;
  };

  /* Konten */
  const cards = Array.isArray(old.cards) ? asList(old.cards) : [...OLD_DEFAULT_CARDS];
  if (!cards.some((c) => c.id === 'konto')) cards.unshift({ id: 'konto', name: 'Girokonto', type: 'konto' });
  const accountMap = new Map([['bar', 'bar']]);
  const accounts = [];
  for (const c of cards) {
    if (c.id === 'bar') continue;
    const type = (c.type ?? 'kredit') === 'konto' || c.id === 'konto' ? 'giro' : 'kredit';
    let id = isId(c.id) && !accounts.some((a) => a.id === c.id) ? c.id : uid();
    accountMap.set(c.id, id);
    const account = { id, name: String(c.name || (type === 'giro' ? 'Girokonto' : 'Karte')), type, opening: null, openingDate: null, archived: false };
    if (type === 'kredit') {
      const cut = Math.round(Number(c.cut));
      const offset = Math.round(Number(c.offset));
      account.cut = cut >= 1 && cut <= 31 ? cut : 28;
      account.offset = offset >= 0 && offset <= 3 ? offset : 0;
      account.debitDay = 28;
    }
    accounts.push(account);
  }
  const giro = accounts.find((a) => a.type === 'giro').id;
  for (const a of accounts) if (a.type === 'kredit') a.debitAccount = giro;
  accounts.push({ id: 'bar', name: 'Bargeld', type: 'bar', opening: cents(settings.cashStart) ?? 0, openingDate: null, archived: false });
  state.accounts = accounts;

  const defaultPay = accountMap.get(settings.defaultPay) ?? giro;
  const payOf = (pay) => accountMap.get(pay) ?? defaultPay;
  const withdrawFrom = accountMap.get(settings.withdrawCard);
  state.settings.defaultAccount = defaultPay;
  state.settings.withdrawAccount = withdrawFrom && withdrawFrom !== 'bar' ? withdrawFrom : giro;
  state.settings.onboarded = true;

  /* Kategorien (alt: nur Namen) */
  const categories = state.categories;
  const byName = new Map(categories.filter((c) => c.kind === 'expense').map((c) => [c.name.toLowerCase(), c.id]));
  const categoryOf = (name) => {
    const clean = String(name ?? '').trim() || 'Sonstiges';
    const key = clean.toLowerCase();
    if (!byName.has(key)) {
      const id = uid();
      categories.push({ id, name: clean, icon: '💳', kind: 'expense', group: GROUPS[key] ?? 'wunsch', archived: false });
      byName.set(key, id);
    }
    return byName.get(key);
  };
  if (Array.isArray(old.categories) && old.categories.length) {
    // Nur die eigenen Kategorien behalten (plus Sonstiges und Einnahmen)
    const wanted = old.categories.map((n) => String(n).trim().toLowerCase());
    for (const c of DEFAULT_CATEGORIES) {
      if (c.kind !== 'expense' || c.id === 'sonstiges' || wanted.includes(c.name.toLowerCase())) continue;
      categories.splice(categories.findIndex((x) => x.id === c.id), 1);
      byName.delete(c.name.toLowerCase());
    }
    old.categories.forEach(categoryOf);
  }

  /* Fixkosten -> Vorlagen */
  const recurringMap = new Map();
  const bookedDates = (fixedId) => [...entries.filter((e) => e.fixedId === fixedId), ...asList(old.fixedSkip).filter((s) => s.fixedId === fixedId)]
    .map((x) => x.occDate)
    .filter(isDate)
    .sort();
  for (const f of fixed) {
    const amount = positive(f.amount);
    if (!amount) {
      report.skipped++;
      continue;
    }
    const id = freshId(f.id);
    recurringMap.set(f.id, id);
    state.recurring.push({
      id,
      type: 'expense',
      name: String(f.name || 'Fixkosten'),
      amount,
      interval: INTERVALS.includes(Number(f.interval)) ? Number(f.interval) : 1,
      start: isDate(f.due) ? f.due : null,
      end: null,
      accountId: payOf(f.pay),
      toAccountId: null,
      categoryId: categoryOf(f.category),
      fund: 'month',
      split: null,
      paused: false,
      cancelBy: null,
      bookedUntil: bookedDates(f.id).pop() ?? null,
      note: '',
    });
    report.recurring++;
  }

  /* Buchungen */
  const baseTx = { toAccountId: null, categoryId: null, payee: '', note: '', fund: 'month', split: null, projectId: null, recurringId: null, occDate: null, photoId: null, created: 0 };
  for (const e of entries) {
    const amount = positive(e.amount);
    if (!amount || !isDate(e.date)) {
      report.skipped++;
      continue;
    }
    const tx = {
      ...baseTx,
      id: freshId(e.id),
      amount,
      date: e.date,
      payee: String(e.merchant ?? ''),
      note: String(e.note ?? ''),
      created: Number.isFinite(e.created) ? e.created : 0,
    };
    if (e.kind === 'withdraw') {
      let from = payOf(e.pay);
      if (from === 'bar') from = defaultPay === 'bar' ? giro : defaultPay;
      Object.assign(tx, { type: 'transfer', accountId: from, toAccountId: 'bar' });
    } else {
      Object.assign(tx, {
        type: 'expense',
        accountId: payOf(e.pay),
        categoryId: categoryOf(e.category),
        fund: e.fromReserve ? 'reserve' : 'month',
        recurringId: recurringMap.get(e.fixedId) ?? null,
        occDate: isDate(e.occDate) ? e.occDate : null,
      });
    }
    if (typeof e.photo === 'string' && e.photo) {
      if (PHOTO_PATTERN.test(e.photo)) {
        tx.photoId = uid();
        photos[tx.photoId] = e.photo;
        report.photos++;
      } else {
        report.notes.push('Ein Bonfoto hatte ein unbekanntes Format und wurde nicht übernommen.');
      }
    }
    state.tx.push(tx);
    report.entries++;
  }

  /* Plan */
  const months = isObject(old.months) ? Object.entries(old.months).filter(([k, v]) => isMonthKey(k) && isObject(v)) : [];
  const earliest = state.tx.map((t) => t.date.slice(0, 7)).sort()[0];
  const start = isMonthKey(plan.start) ? plan.start : earliest ?? today.slice(0, 7);
  state.plan.start = start;
  state.plan.savingsStart = cents(plan.savingsStart) ?? 0;
  state.plan.reserveStart = cents(plan.reserveStart) ?? 0;

  const oldBudgets = isObject(old.budgets) ? old.budgets : {};
  const budgets = {};
  for (const [name, value] of Object.entries(isObject(oldBudgets.byCat) ? oldBudgets.byCat : {})) {
    const amount = positive(value);
    if (amount) budgets[categoryOf(name)] = amount;
  }
  state.plan.versions = [{ from: start, savings: positive(plan.savings) ?? 0, reserve: positive(plan.reserve) ?? 0, budgets }];

  const income = positive(plan.income);
  if (income) {
    state.recurring.push({
      id: uid(), type: 'income', name: 'Gehalt', amount: income, interval: 1, start: `${start}-01`, end: null,
      accountId: giro, toAccountId: null, categoryId: 'gehalt', fund: 'month', split: null, paused: false,
      cancelBy: null, bookedUntil: null, note: '',
    });
  } else if (positive(oldBudgets.total)) {
    report.notes.push('Das alte Gesamtbudget ohne Einkommen wurde nicht übernommen. Trag dein Gehalt unter „Plan“ ein.');
  }

  for (const [key, data] of months) {
    const override = {};
    for (const field of ['savings', 'reserve']) {
      const value = data[field] == null ? null : cents(data[field]);
      if (value !== null && value >= 0) override[field] = value;
    }
    if (Object.keys(override).length) state.plan.overrides[key] = override;
    for (const x of asList(data.extras)) {
      const amount = positive(x.amount);
      if (!amount) {
        report.skipped++;
        continue;
      }
      state.tx.push({ ...baseTx, id: freshId(x.id), type: 'income', amount, date: `${key}-01`, accountId: giro, categoryId: 'einnahme-sonstige', payee: String(x.label ?? 'Extra') });
      report.extras++;
    }
  }

  for (const a of asList(old.adjust)) {
    const amount = cents(a.amount);
    if (!amount) continue;
    state.adjust.push({ id: freshId(a.id), pot: a.pot === 'savings' ? 'savings' : 'reserve', amount, date: isDate(a.date) ? a.date : today, note: String(a.note ?? '') });
  }

  for (const [name, label] of [['notes', 'notes'], ['reminders', 'reminders'], ['events', 'events'], ['contacts', 'contacts']]) {
    report.dropped[label] = Array.isArray(old[name]) ? old[name].length : 0;
  }
  state.createdAt = [`${start}-01`, today].sort()[0];

  return { state: validateState(state), photos, report };
}

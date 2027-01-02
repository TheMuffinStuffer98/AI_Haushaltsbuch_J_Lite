// Reine Finanzlogik. Alle Beträge in Cent, "today" immer als Parameter.
import { addDays, addMonths, diffDays, periodOf, periodRange, ruleDay, shiftPeriod, weekRange } from './dates.js';
import { SAVING_TYPES } from './model.js';
import { fmt, splitShares, pctByIncome } from './money.js';

export { splitShares, pctByIncome };

const sum = (items, fn) => items.reduce((s, x) => s + fn(x), 0);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const startDayOf = (state) => state.settings.startDay;
const byId = (items, idOrItem) => (typeof idOrItem === 'object' ? idOrItem : items.find((x) => x.id === idOrItem));

/* ---------- Grundbausteine ---------- */

export function txOfPeriod(state, key) {
  const { from, to } = periodRange(key, startDayOf(state));
  return state.tx.filter((t) => t.date >= from && t.date <= to);
}

/** Mein Anteil an einer Ausgabe, unabhängig vom Topf. */
export function myShare(tx) {
  if (tx.type !== 'expense') return 0;
  return tx.split ? tx.split.shares.me ?? 0 : tx.amount;
}

/** Betrag, der gegen das Monatsbudget zählt. */
export function budgetAmount(tx) {
  return (tx.fund ?? 'month') === 'month' ? myShare(tx) : 0;
}

export function planFor(state, key) {
  let version = null;
  for (const v of state.plan.versions) if (v.from <= key && (!version || v.from >= version.from)) version = v;
  const override = state.plan.overrides[key] ?? {};
  return {
    savings: override.savings ?? version?.savings ?? 0,
    reserve: override.reserve ?? version?.reserve ?? 0,
    budgets: { ...(version?.budgets ?? {}) },
  };
}

/** Termine einer Vorlage von Beginn an bis "to" (immer vom Startdatum aus gerechnet). */
export function occurrences(recurring, to) {
  const out = [];
  if (!recurring.start) return out;
  const last = recurring.end && recurring.end < to ? recurring.end : to;
  for (let k = 0; k < 2400; k++) {
    const month = addMonths(recurring.start, k * recurring.interval);
    const date = recurring.rule ? ruleDay(month.slice(0, 7), recurring.rule) : month;
    if (date > last) break;
    if (date < recurring.start) continue;
    out.push(date);
  }
  return out;
}

/** Mein Anteil an einer Vorlage. */
export function templateShare(recurring) {
  if (recurring.type === 'transfer') return 0;
  if (recurring.type === 'expense' && recurring.split) return splitShares(recurring.amount, recurring.split.pct).me ?? 0;
  return recurring.amount;
}

/** Noch nicht gebuchte Termine im Zeitraum. */
export function upcoming(state, from, to) {
  const out = [];
  for (const recurring of state.recurring) {
    if (recurring.paused) continue;
    for (const date of occurrences(recurring, to)) {
      if (date < from || (recurring.bookedUntil && date <= recurring.bookedUntil)) continue;
      out.push({ recurring, date, amount: recurring.amount, myAmount: templateShare(recurring) });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.recurring.name.localeCompare(b.recurring.name));
}

function upcomingOfPeriod(state, key) {
  const { from, to } = periodRange(key, startDayOf(state));
  return upcoming(state, from, to);
}

const pendingExpenses = (items) => items.filter((u) => u.recurring.type === 'expense' && u.recurring.fund === 'month');

function incomeParts(state, key) {
  const booked = sum(txOfPeriod(state, key).filter((t) => t.type === 'income'), (t) => t.amount);
  const pending = sum(upcomingOfPeriod(state, key).filter((u) => u.recurring.type === 'income'), (u) => u.amount);
  return { booked, total: booked + pending };
}

export function incomeOf(state, key) {
  return incomeParts(state, key).total;
}

export function spentOf(state, key) {
  return sum(txOfPeriod(state, key), budgetAmount);
}

/* ---------- Monatsübersicht ---------- */

/** Abgeschlossene Perioden vor "today" mit Monatsausgaben; neueste zuerst. */
function closedPeriodsWithBookings(state, today, limit = 3) {
  const current = periodOf(today, startDayOf(state));
  const expenses = state.tx.filter((t) => budgetAmount(t) > 0);
  const keys = new Set(expenses.map((t) => periodOf(t.date, startDayOf(state))).filter((k) => k < current));
  return [...keys].sort().reverse().slice(0, limit);
}

const variableSpent = (items) => sum(items.filter((t) => !t.recurringId), budgetAmount);

function forecastRest(state, today, from, to, items) {
  const elapsed = diffDays(from, today) + 1;
  const remaining = diffDays(today, to);
  if (elapsed >= 5) {
    return Math.round((variableSpent(items.filter((t) => t.date <= today)) / elapsed) * remaining);
  }
  const previous = closedPeriodsWithBookings(state, today);
  if (!previous.length) return null;
  let spent = 0;
  let days = 0;
  for (const key of previous) {
    const range = periodRange(key, startDayOf(state));
    spent += variableSpent(txOfPeriod(state, key));
    days += diffDays(range.from, range.to) + 1;
  }
  return Math.round((spent / days) * remaining);
}

export function summary(state, key, today) {
  const startDay = startDayOf(state);
  const { from, to } = periodRange(key, startDay);
  const current = periodOf(today, startDay);
  const isCurrent = key === current;
  const isPast = key < current;

  const items = txOfPeriod(state, key);
  const { booked: incomeBooked, total: income } = incomeParts(state, key);
  const { savings, reserve } = planFor(state, key);
  const available = income - savings - reserve;
  const spent = sum(items, budgetAmount);
  const spentFixed = sum(items.filter((t) => t.recurringId), budgetAmount);
  const due = sum(pendingExpenses(upcomingOfPeriod(state, key)), (u) => u.myAmount);
  const money = isCurrent ? ledger(state, key, today) : null;
  const free = money ? money.free : available - spent - due;
  const daysLeft = isPast ? 0 : diffDays(isCurrent ? today : from, to) + 1;

  let forecast = null;
  let forecastFree = null;
  if (isPast) {
    forecast = spent;
    forecastFree = available - spent;
  } else if (isCurrent) {
    const rest = forecastRest(state, today, from, to, items);
    if (rest !== null) {
      forecast = spent + due + rest;
      forecastFree = free - rest;
    }
  }

  return {
    key, from, to, isCurrent, isPast,
    income, incomeBooked, savings, reserve, available,
    spent, spentFixed, spentVariable: spent - spentFixed,
    upcoming: due, free, daysLeft,
    perDay: daysLeft > 0 ? Math.floor(Math.max(0, free) / daysLeft) : 0,
    forecast,
    forecastFree,
    ledger: money,
    savingsRate: income > 0 ? clamp01((income - spent - due) / income) : null,
    fixedRatio: income > 0 ? clamp01((spentFixed + due) / income) : null,
  };
}

/**
 * Feste Zahlungen laufen immer über die Fixkosten. Gegen ein Budget zählen sie nur, wenn die
 * Kategorie selbst zu den Fixkosten gehört (Budget "Miete" für die Miete).
 */
export function categoryStatus(state, key) {
  const { budgets } = planFor(state, key);
  const items = txOfPeriod(state, key);
  const due = pendingExpenses(upcomingOfPeriod(state, key));
  return state.categories
    .filter((c) => c.kind === 'expense')
    .map((category) => {
      const spent = sum(items.filter((t) => t.categoryId === category.id), budgetAmount);
      const pending = sum(due.filter((u) => u.recurring.categoryId === category.id), (u) => u.myAmount);
      const budget = budgets[category.id] ?? 0;
      const booked = sum(items.filter((t) => t.categoryId === category.id && t.recurringId), budgetAmount);
      const outside = category.group === 'fix' ? 0 : booked + pending;
      const used = category.group === 'fix' ? spent : spent - booked;
      const open = category.group === 'fix' ? pending : 0;
      return {
        category,
        spent,
        upcoming: pending,
        budget,
        used, // zählt gegen das Budget
        open, // noch fällig und zählt gegen das Budget
        outside, // feste Zahlungen dieser Kategorie, laufen über die Fixkosten
        outsideDone: outside ? booked : 0,
        left: budget > 0 ? budget - used - open : 0,
        ratio: budget > 0 ? used / budget : 0,
      };
    })
    .filter((x) => !x.category.archived || x.spent > 0 || x.upcoming > 0);
}

/* ---------- Echtes Geld ---------- */

const isSaving = (account) => !!account && SAVING_TYPES.includes(account.type);

/** Alle aktiven Girokonten, wenn jedes einen Stand hat; sonst null. */
function trackedGiros(state) {
  const giros = state.accounts.filter((a) => a.type === 'giro' && !a.archived);
  return giros.length && giros.every((a) => a.opening !== null) ? giros : null;
}

/** Erster Budgetmonat, ab dem der Girostand bekannt ist, oder null. */
function trackedSince(state) {
  const giros = trackedGiros(state);
  if (!giros) return null;
  const first = giros.map((a) => a.openingDate).filter(Boolean).sort()[0];
  return first ? periodOf(first, startDayOf(state)) : state.plan.start;
}

/**
 * Was vom Geld auf Girokonto und Bargeld bis zum Monatsende wirklich frei ist.
 * Umbuchungen aufs Tagesgeld oder Depot senken den Betrag von selbst. Die Sparrate bleibt
 * reserviert, bis sie umgebucht ist. null, solange ein Girokonto keinen Stand hat.
 */
export function ledger(state, key, today) {
  const since = trackedSince(state);
  if (since === null) return null;
  const { to } = periodRange(key, startDayOf(state));
  const account = (id) => state.accounts.find((a) => a.id === id);
  const everyday = state.accounts.filter((a) => a.type === 'bar' || (a.type === 'giro' && !a.archived));
  const cards = state.accounts.filter((a) => a.type === 'kredit' && !isSaving(account(a.debitAccount)));
  const cashAt = (date) => sum(everyday, (a) => accountBalance(state, a, date));
  const cardsAt = (date) => sum(cards, (a) => cardStatus(state, a, date).open);

  const cash = cashAt(today);
  const cardsOpen = cardsAt(today);
  // Schon eingetragene Buchungen mit Datum zwischen morgen und Monatsende
  const planned = (cashAt(to) - cardsAt(to)) - (cash - cardsOpen);

  const pending = upcomingOfPeriod(state, key);
  const fromEveryday = (u) => !isSaving(account(u.recurring.accountId));
  const income = sum(pending.filter((u) => u.recurring.type === 'income' && fromEveryday(u)), (u) => u.amount);
  const due = sum(pendingExpenses(pending).filter(fromEveryday), (u) => u.myAmount);

  const items = txOfPeriod(state, key);
  const moves = (x) => x.type === 'transfer' && isSaving(account(x.toAccountId)) !== isSaving(account(x.accountId));
  const inward = (x) => isSaving(account(x.toAccountId));
  const moved = items.filter(moves);
  const movedIn = sum(moved.filter(inward), (t) => t.amount);
  const movedOut = sum(moved.filter((t) => !inward(t)), (t) => t.amount);
  const orders = pending.filter((u) => moves(u.recurring));
  const pendingIn = sum(orders.filter((u) => inward(u.recurring)), (u) => u.amount);
  const pendingOut = sum(orders.filter((u) => !inward(u.recurring)), (u) => u.amount);

  const funded = (list) => sum(list.filter((t) => t.type === 'expense' && t.fund !== 'month' && !isSaving(account(t.accountId))), myShare);
  const rateOf = (k) => { const p = planFor(state, k); return p.savings + p.reserve; };
  const rate = state.settings.savingsDone === key ? 0 : rateOf(key);
  const hasSavingAccount = state.accounts.some((a) => isSaving(a) && !a.archived);

  let held;
  let refund = 0;
  if (hasSavingAccount) {
    held = Math.max(pendingIn, rate - movedIn);
    // Aus Erspartem bezahlt, aber noch nicht vom Sparkonto zurückgeholt
    refund = Math.max(0, funded(items) - movedOut - pendingOut);
  } else {
    // Ohne Sparkonto liegt alles Zurückgelegte mit auf dem Girokonto
    const { from } = periodRange(since, startDayOf(state));
    held = rate;
    for (let k = since, guard = 0; k < key && guard < 1200; k = shiftPeriod(k, 1), guard++) if (incomeOf(state, k) > 0) held += rateOf(k);
    held = Math.max(0, held - funded(state.tx.filter((t) => t.date >= from && t.date <= to)));
  }
  held = Math.max(0, held);
  // Der Teil, für den noch kein Dauerauftrag ansteht
  const heldOpen = Math.max(0, held - pendingIn);
  const shared = sum(state.people, (p) => personBalance(state, p.id));

  return {
    cash, income, cards: cardsOpen, due, held, heldOpen, refund, shared, planned, pendingOut, movedIn, movedOut, hasSavingAccount,
    free: cash + income + planned + pendingOut + shared + refund - cardsOpen - due - held,
  };
}

/** Runde Beträge über dem Rest: nächster Hunderter und nächster Fünfhunderter (bei kleinen Resten feiner). */
function roundUps(rest) {
  const steps = rest < 20000 ? [1000, 5000] : [10000, 50000];
  return [...new Set([rest, ...steps.map((step) => (Math.floor(rest / step) + 1) * step)])].sort((a, b) => a - b);
}

/**
 * Monatsabschluss: Was lag am Ende des Vormonats auf den Girokonten, offene Karten abgezogen?
 * null, wenn es nichts abzuschließen gibt.
 */
export function monthClose(state, today) {
  const startDay = startDayOf(state);
  const current = periodOf(today, startDay);
  const key = shiftPeriod(current, -1);
  const { to } = periodRange(key, startDay);
  const giros = trackedGiros(state);
  const targets = state.accounts.filter((a) => isSaving(a) && !a.archived);
  if (!giros || !targets.length || (state.settings.closedMonth ?? '') >= key) return null;
  if (giros.some((a) => a.openingDate && a.openingDate > to)) return null;

  const then = { ...state, tx: state.tx.filter((t) => t.date <= to) };
  const cards = state.accounts.filter((a) => a.type === 'kredit' && giros.some((g) => g.id === a.debitAccount));
  const debts = sum(state.people, (p) => Math.min(0, personBalance(then, p.id)));
  const rest = sum(giros, (a) => accountBalance(then, a, to)) - sum(cards, (a) => cardStatus(then, a, to).open) + debts;
  const now = ledger(state, current, today);
  if (rest <= 0 || now.movedIn >= rest) return null;

  const from = giros.find((a) => a.id === state.settings.defaultAccount) ?? giros[0];
  const target = targets.find((a) => a.type === 'spar') ?? targets[0];
  const options = roundUps(rest);
  const fits = options.filter((amount) => {
    const after = afterMove(state, { amount, from: from.id, to: target.id }, today);
    return after.buffer >= 0 && after.balance >= 0;
  });
  return { key, rest, options, suggested: fits.at(-1) ?? options[0], from: from.id, to: target.id, incomePending: now.income };
}

/** Wie sähe der laufende Monat nach dieser Umbuchung aus? */
export function afterMove(state, { amount, from, to }, today) {
  const move = { id: 'vorschau', type: 'transfer', amount, date: today, accountId: from, toAccountId: to, fund: 'month', split: null, created: 0 };
  const next = { ...state, tx: [...state.tx, move] };
  const { free, buffer } = envelopes(next, periodOf(today, startDayOf(state)), today);
  return { free, buffer, balance: accountBalance(next, from, today) };
}

/**
 * Geldfluss eines Monats: links woher, rechts wohin. Beide Seiten haben immer dieselbe Summe.
 * "done" ist der Teil, der schon ausgegeben oder umgebucht ist; der Rest ist geplant.
 */
export function moneyFlow(state, key, today) {
  const { month, rows, buffer } = envelopes(state, key, today);
  const money = month.ledger;
  const status = categoryStatus(state, key);
  const past = month.isPast;
  const uses = [];
  const add = (list, id, label, amount, extra = {}) => { if (amount > 0) list.push({ id, label, amount, ...extra }); };
  const sizeOf = (r) => (past ? r.used : Math.max(r.budget, r.used + r.open));
  const outside = (r) => (past ? r.outsideDone : r.outside);

  const fix = status.filter((r) => r.category.group === 'fix');
  add(uses, 'fix', 'Fixkosten', sum(fix, sizeOf) + sum(status, outside), { kind: 'fix', done: sum(fix, (r) => r.used) + sum(status, (r) => r.outsideDone) });
  for (const r of status.filter((x) => x.category.group !== 'fix').sort((a, b) => sizeOf(b) - sizeOf(a))) {
    add(uses, r.category.id, r.category.name, sizeOf(r), {
      kind: 'budget', icon: r.category.icon, done: r.used, budget: r.budget, over: r.budget > 0 && r.left < 0,
    });
  }

  let movedIn = 0;
  let movedOut = 0;
  let held = month.savings + month.reserve;
  const tracked = trackedSince(state);
  if (money) {
    ({ movedIn, held } = money);
    movedOut = money.movedOut + money.pendingOut;
  } else if (past && tracked !== null && tracked <= key) {
    const account = (id) => state.accounts.find((a) => a.id === id);
    const moves = txOfPeriod(state, key).filter((t) => t.type === 'transfer');
    movedIn = sum(moves.filter((t) => isSaving(account(t.toAccountId)) && !isSaving(account(t.accountId))), (t) => t.amount);
    movedOut = sum(moves.filter((t) => isSaving(account(t.accountId)) && !isSaving(account(t.toAccountId))), (t) => t.amount);
    held = 0;
  }
  add(uses, 'saving', 'Sparen', movedIn + held, { kind: 'saving', done: past ? movedIn + held : movedIn });

  const sources = [];
  add(sources, 'income', 'Einnahmen', month.income);
  add(sources, 'savings', 'Vom Ersparten', movedOut);
  const inflow = month.income + movedOut;
  if (past) {
    const rest = inflow - sum(uses, (u) => u.amount);
    add(uses, 'free', 'Übrig', rest, { kind: 'free', done: 0 });
    add(sources, 'before', 'Aus Vormonaten', -rest);
  } else {
    add(uses, 'free', 'Nicht verplant', buffer, { kind: 'free', done: 0 });
    // Was weder Einnahme noch Erspartes ist, lag schon auf dem Konto (oder fehlte dort).
    const before = sum(uses, (u) => u.amount) - Math.max(0, -buffer) - inflow;
    add(sources, 'before', 'Übertrag', before);
    add(uses, 'gap', 'Kontominus', -before, { kind: 'gap', done: -before });
    add(sources, 'missing', 'Nicht gedeckt', -buffer, { kind: 'missing' });
  }
  return { key, past, sources, uses, total: sum(uses, (u) => u.amount), budgets: rows.length };
}

/** Alles zusammen: Alltag, Erspartes, Depot, offene Karten. Konten ohne Stand zählen nicht mit. */
export function wealth(state, today) {
  const of = (...types) => sum(state.accounts.filter((a) => types.includes(a.type) && !a.archived), (a) => accountBalance(state, a, today) ?? 0);
  const everyday = of('giro', 'bar');
  const savings = of('spar');
  const depot = of('depot');
  const cards = sum(state.accounts.filter((a) => a.type === 'kredit'), (a) => cardStatus(state, a, today).open);
  return { everyday, savings, depot, cards, total: everyday + savings + depot - cards };
}

/**
 * Umschlag-Prinzip: Budgets sind reserviertes Geld. Ausgaben leeren zuerst ihren Umschlag,
 * erst was darüber hinausgeht, geht vom nicht verplanten Geld ab.
 * Es gilt immer: free = inBudgets + buffer.
 */
export function envelopes(state, key, today) {
  const month = summary(state, key, today);
  const status = categoryStatus(state, key);
  const rows = status.filter((r) => r.budget > 0);
  const budgeted = new Set(rows.filter((r) => r.category.group === 'fix').map((r) => r.category.id));
  const inBudgets = sum(rows, (r) => Math.max(0, r.left));
  const budgetTotal = sum(rows, (r) => r.budget);
  const fixed = month.spentFixed + month.upcoming;

  // Fixkosten ohne eigenen Umschlag gehen vor dem Verteilen ab
  const booked = txOfPeriod(state, key).filter((t) => t.recurringId && !budgeted.has(t.categoryId));
  const due = pendingExpenses(upcomingOfPeriod(state, key)).filter((u) => !budgeted.has(u.recurring.categoryId));
  const fixedOutside = sum(booked, budgetAmount) + sum(due, (u) => u.myAmount);

  const everyday = month.spentVariable + Math.max(0, month.free);
  return {
    month,
    rows,
    free: month.free,
    inBudgets,
    buffer: month.free - inBudgets,
    budgetTotal,
    overspent: sum(rows, (r) => Math.max(0, -r.left)),
    fixed,
    fixedOutside,
    toAssign: month.available - fixedOutside - budgetTotal,
    usedRatio: everyday > 0 ? clamp01(month.spentVariable / everyday) : 0,
  };
}

/* ---------- Töpfe ---------- */

function essentialsAverage(state, today) {
  const keys = closedPeriodsWithBookings(state, today);
  if (!keys.length) return recurringMonthly(state, today).fixed;
  const necessary = new Set(state.categories.filter((c) => c.group === 'fix' || c.group === 'bedarf').map((c) => c.id));
  const total = sum(keys, (key) => sum(txOfPeriod(state, key).filter((t) => necessary.has(t.categoryId)), budgetAmount));
  return Math.round(total / keys.length);
}

export function pots(state, today) {
  const startDay = startDayOf(state);
  const current = periodOf(today, startDay);
  const { start } = state.plan;
  let savings = state.plan.savingsStart;
  let reserve = state.plan.reserveStart;
  const closed = [];
  const since = trackedSince(state);

  for (let key = start, guard = 0; key <= current && guard < 1200; key = shiftPeriod(key, 1), guard++) {
    const income = incomeOf(state, key);
    if (income === 0) continue;
    const plan = planFor(state, key);
    savings += plan.savings;
    reserve += plan.reserve;
    if (key < current) {
      const surplus = income - plan.savings - plan.reserve - spentOf(state, key);
      // Ist der Girostand bekannt, bleibt der Rest dort und ist im nächsten Monat frei.
      if (since === null || key < since) reserve += surplus;
      closed.push({ key, surplus });
    }
  }

  const goals = Object.fromEntries(state.goals.map((g) => [g.id, 0]));
  for (const a of state.allocations) if (a.goalId in goals) goals[a.goalId] += a.amount;

  for (const t of state.tx) {
    if (t.type !== 'expense' || t.fund === 'month' || periodOf(t.date, startDay) < start) continue;
    if (t.fund === 'reserve') {
      reserve -= myShare(t);
    } else {
      savings -= myShare(t);
      const goalId = t.fund.slice(5);
      if (goalId in goals) goals[goalId] -= myShare(t);
    }
  }
  for (const a of state.adjust) {
    if (a.pot === 'savings') savings += a.amount;
    else reserve += a.amount;
  }

  // Mit Tagesgeldkonto ist dessen Stand die Wahrheit; Rücklagen sind ein Teil davon.
  const savingAccounts = state.accounts.filter((a) => a.type === 'spar' && !a.archived && a.opening !== null);
  const money = savingAccounts.length ? ledger(state, current, today) : null;
  if (money) {
    const total = sum(savingAccounts, (a) => accountBalance(state, a, today)) + money.held - money.refund;
    reserve = Math.min(Math.max(0, reserve), Math.max(0, total));
    savings = total - reserve;
  }

  const essentialsAvg = essentialsAverage(state, today);
  return {
    linked: money !== null,
    savings,
    reserve,
    unallocated: savings - sum(Object.values(goals), (v) => v),
    goals,
    closed,
    rangeMonths: essentialsAvg > 0 ? Math.max(0, reserve) / essentialsAvg : null,
    essentialsAvg,
    emergencyTarget: essentialsAvg * state.settings.essentialsMonths,
  };
}

/* ---------- Konten & Karten ---------- */

/** Belastungsmonat und -datum eines Kartenumsatzes. */
export function cardDebit(card, date) {
  const shift = (Number(date.slice(8, 10)) >= card.cut ? 1 : 0) + card.offset;
  const key = shiftPeriod(date.slice(0, 7), shift);
  return { key, date: `${key}-${String(card.debitDay ?? 28).padStart(2, '0')}` };
}

/** Kartenumsätze mit Vorzeichen (positiv = wird abgebucht). */
function cardCharges(state, card) {
  const out = [];
  for (const t of state.tx) {
    let amount = 0;
    if (t.type === 'transfer') {
      if (t.accountId === card.id) amount += t.amount;
      if (t.toAccountId === card.id) amount -= t.amount;
    } else if (t.accountId === card.id) {
      if (t.type === 'expense') amount = !t.split || t.split.paidBy === 'me' ? t.amount : 0;
      else if (t.type === 'income') amount = -t.amount;
      else amount = t.direction === 'out' ? t.amount : -t.amount;
    }
    if (amount !== 0) out.push({ ...cardDebit(card, t.date), amount });
  }
  return out;
}

export function cardStatus(state, card, today) {
  const account = byId(state.accounts, card);
  const months = new Map();
  for (const c of cardCharges(state, account)) {
    if (c.date <= today) continue;
    const entry = months.get(c.key) ?? { key: c.key, date: c.date, amount: 0 };
    entry.amount += c.amount;
    months.set(c.key, entry);
  }
  const byMonth = [...months.values()].sort((a, b) => a.key.localeCompare(b.key));
  return { open: sum(byMonth, (m) => m.amount), byMonth };
}

/** Kontostand in Cent, oder null, wenn kein Anfangsbestand hinterlegt ist. */
export function accountBalance(state, accountOrId, today) {
  const account = byId(state.accounts, accountOrId);
  if (!account || account.type === 'kredit') return null;
  if (account.opening === null && account.type !== 'bar') return null;
  const inWindow = (date) => date <= today && (!account.openingDate || date >= account.openingDate);
  let balance = account.opening ?? 0;

  for (const t of state.tx) {
    if (!inWindow(t.date)) continue;
    if (t.type === 'transfer') {
      if (t.accountId === account.id) balance -= t.amount;
      if (t.toAccountId === account.id) balance += t.amount;
    } else if (t.accountId === account.id) {
      if (t.type === 'income') balance += t.amount;
      else if (t.type === 'expense') balance -= !t.split || t.split.paidBy === 'me' ? t.amount : 0;
      else balance += t.direction === 'in' ? t.amount : -t.amount;
    }
  }
  for (const card of state.accounts) {
    if (card.type !== 'kredit' || card.debitAccount !== account.id) continue;
    balance -= sum(cardCharges(state, card).filter((c) => inWindow(c.date)), (c) => c.amount);
  }
  return balance;
}

export function realAvailable(state, accountOrId, today) {
  const account = byId(state.accounts, accountOrId);
  const balance = accountBalance(state, account, today);
  if (balance === null) return null;
  const cards = state.accounts.filter((c) => c.type === 'kredit' && c.debitAccount === account.id);
  return balance - sum(cards, (c) => cardStatus(state, c, today).open);
}

/* ---------- Ziele, Projekte, Personen ---------- */

export function goalStatus(state, goalOrId, today) {
  const goal = byId(state.goals, goalOrId);
  const startDay = startDayOf(state);
  const spent = state.tx.filter((t) => t.fund === `goal:${goal.id}` && periodOf(t.date, startDay) >= state.plan.start);
  const saved = sum(state.allocations.filter((a) => a.goalId === goal.id), (a) => a.amount) - sum(spent, myShare);
  const left = Math.max(0, goal.target - saved);

  let monthsLeft = null;
  let perMonth = null;
  let late = false;
  if (goal.deadline) {
    const [ty, tm] = today.split('-').map(Number);
    const [dy, dm] = goal.deadline.split('-').map(Number);
    monthsLeft = Math.max(0, (dy - ty) * 12 + (dm - tm));
    perMonth = Math.ceil(left / Math.max(1, monthsLeft));
    const total = diffDays(goal.created, goal.deadline);
    const expected = total > 0 ? goal.target * clamp01(diffDays(goal.created, today) / total) : goal.target;
    // Verzug: Frist vorbei oder mehr als 10 % des Ziels hinter dem gleichmäßigen Tempo
    late = !goal.done && left > 0 && (goal.deadline < today || saved < expected - goal.target * 0.1);
  }
  return { saved, left, ratio: goal.target > 0 ? clamp01(saved / goal.target) : 0, monthsLeft, perMonth, late };
}

export function projectStatus(state, projectOrId) {
  const project = byId(state.projects, projectOrId);
  const items = state.tx.filter((t) => t.projectId === project.id && t.type === 'expense');
  const spent = sum(items, myShare);
  return {
    spent,
    total: sum(items, (t) => t.amount),
    budget: project.budget,
    left: project.budget - spent,
    ratio: project.budget > 0 ? spent / project.budget : 0,
    count: items.length,
  };
}

function personDelta(t, personId) {
  if (t.type === 'expense' && t.split) {
    if (t.split.paidBy === 'me') return t.split.shares[personId] ?? 0;
    if (t.split.paidBy === personId) return -(t.split.shares.me ?? 0);
  }
  if (t.type === 'settlement' && t.personId === personId) return t.direction === 'in' ? -t.amount : t.amount;
  return 0;
}

/** > 0: die Person schuldet mir. */
export function personBalance(state, personId) {
  return sum(state.tx, (t) => personDelta(t, personId));
}

/** Datum, seit dem der Saldo ununterbrochen offen ist (oder null). */
export function balanceOpenSince(state, personId) {
  let balance = 0;
  let since = null;
  for (const t of [...state.tx].sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created)) {
    const delta = personDelta(t, personId);
    if (!delta) continue;
    const before = balance;
    balance += delta;
    if (balance === 0) since = null;
    else if (before === 0 || Math.sign(before) !== Math.sign(balance)) since = t.date;
  }
  return since;
}

/* ---------- Vorlagen ---------- */

function isActive(recurring, today) {
  return !recurring.paused && !!recurring.start && !(today && recurring.end && recurring.end < today);
}

export function recurringMonthly(state, today) {
  const active = state.recurring.filter((r) => isActive(r, today));
  const yearlyOf = (type) => sum(active.filter((r) => r.type === type), (r) => (templateShare(r) * 12) / r.interval);
  const yearly = yearlyOf('expense');
  return { fixed: Math.round(yearly / 12), income: Math.round(yearlyOf('income') / 12), yearly: Math.round(yearly) };
}

export function suggestedReserve(state, today) {
  const irregular = state.recurring.filter((r) => isActive(r, today) && r.type === 'expense' && r.interval > 1);
  return Math.round(sum(irregular, (r) => templateShare(r) / r.interval));
}

/* ---------- Auswertungen ---------- */

export function groupShares(state, key) {
  const result = { fix: 0, bedarf: 0, wunsch: 0, sparen: 0 };
  const income = incomeOf(state, key);
  if (income <= 0) return result;
  let used = 0;
  for (const row of categoryStatus(state, key)) {
    const amount = row.spent + row.upcoming;
    result[row.category.group] += amount;
    used += amount;
  }
  for (const group of ['fix', 'bedarf', 'wunsch']) result[group] = clamp01(result[group] / income);
  result.sparen = clamp01((income - used) / income);
  return result;
}

export function weekly(state, today) {
  const range = weekRange(today);
  const variable = state.tx.filter((t) => !t.recurringId && budgetAmount(t) > 0);
  const between = ({ from, to }) => variable.filter((t) => t.date >= from && t.date <= to);

  const month = summary(state, periodOf(today, startDayOf(state)), today);
  const days = diffDays(month.from, month.to) + 1;
  const fixed = month.spentFixed + month.upcoming;
  const weekBudget = Math.max(0, Math.floor(((month.available - fixed) * 7) / days));

  let streak = 0;
  const first = variable.map((t) => t.date).sort()[0];
  if (weekBudget > 0 && first) {
    for (let i = 1; i <= 52; i++) {
      const week = { from: addDays(range.from, -7 * i), to: addDays(range.to, -7 * i) };
      if (week.to < first || sum(between(week), budgetAmount) > weekBudget) break;
      streak++;
    }
  }

  const totals = new Map();
  for (const t of between(range)) totals.set(t.categoryId, (totals.get(t.categoryId) ?? 0) + budgetAmount(t));
  const top = [...totals]
    .map(([id, amount]) => ({ category: state.categories.find((c) => c.id === id), amount }))
    .filter((x) => x.category)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3);

  return {
    thisWeek: sum(between(range), budgetAmount),
    lastWeek: sum(between({ from: addDays(range.from, -7), to: addDays(range.to, -7) }), budgetAmount),
    weekBudget,
    streak,
    top,
  };
}

export function trend(state, n, today) {
  const current = periodOf(today, startDayOf(state));
  return Array.from({ length: n }, (_, i) => {
    const s = summary(state, shiftPeriod(current, i - n + 1), today);
    return { key: s.key, income: s.income, spent: s.spent, saved: s.income > 0 ? s.income - s.spent - s.upcoming : 0, free: s.free };
  });
}

export function topPayees(state, key, limit = 5) {
  const totals = new Map();
  for (const t of txOfPeriod(state, key)) {
    const name = t.payee.trim();
    if (!name || myShare(t) === 0) continue;
    const entry = totals.get(name.toLowerCase()) ?? { payee: name, amount: 0, count: 0 };
    entry.amount += myShare(t);
    entry.count += 1;
    totals.set(name.toLowerCase(), entry);
  }
  return [...totals.values()].sort((a, b) => b.amount - a.amount).slice(0, limit);
}

export function suggestBudgets(state, today) {
  const keys = closedPeriodsWithBookings(state, today);
  const result = {};
  if (!keys.length) return result;
  const periods = keys.map((key) => txOfPeriod(state, key));
  for (const c of state.categories) {
    if (c.kind !== 'expense' || c.archived) continue;
    const values = periods.map((items) => sum(items.filter((t) => t.categoryId === c.id && (c.group === 'fix' || !t.recurringId)), budgetAmount)).sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
    if (median > 0) result[c.id] = Math.max(500, Math.round(median / 500) * 500);
  }
  return result;
}

/** Bleibt nach dem Kauf noch genug Luft im Monat? Entscheidet zwischen "Ja" und "Knapp". */
function leavesEnoughRoom({ freeAfter, perDayAfter, daysLeft, available }) {
  // TODO(human): Eigene Regel festlegen, ab wann ein Kauf "Ja" statt "Knapp" ist.
  return freeAfter >= available * 0.2;
}

export function affordability(state, amount, today) {
  const { month, buffer } = envelopes(state, periodOf(today, startDayOf(state)), today);
  const reserve = Math.max(0, pots(state, today).reserve);
  const fromBudgets = Math.max(0, amount - Math.max(0, buffer));
  const freeAfter = month.free - amount;
  const perDayAfter = month.daysLeft > 0 ? Math.floor(Math.max(0, freeAfter) / month.daysLeft) : 0;
  const shortfall = Math.max(0, amount - Math.max(0, month.free));
  const monthly = month.savings + month.reserve;

  let verdict;
  let fromReserve = 0;
  let monthsToSave = 0;
  let text;
  if (freeAfter >= 0 && fromBudgets > 0) {
    verdict = 'knapp';
    text = `Knapp. ${fmt(fromBudgets)} davon müsstest du aus deinen Budgets nehmen. Danach bleiben ${fmt(freeAfter)}.`;
  } else if (freeAfter >= 0) {
    verdict = leavesEnoughRoom({ freeAfter, perDayAfter, daysLeft: month.daysLeft, available: month.available }) ? 'ja' : 'knapp';
    text = verdict === 'ja'
      ? `Ja. Danach bleiben ${fmt(freeAfter)}, also ${fmt(perDayAfter)} pro Tag.`
      : `Knapp. Danach bleiben nur ${fmt(freeAfter)}, also ${fmt(perDayAfter)} pro Tag.`;
  } else if (shortfall <= reserve) {
    verdict = 'knapp';
    fromReserve = shortfall;
    text = `Nur mit ${fmt(fromReserve)} aus den Rücklagen.`;
  } else {
    verdict = 'nein';
    monthsToSave = monthly > 0 ? Math.ceil(shortfall / monthly) : null;
    text = monthsToSave === null
      ? 'Nein, dafür reicht das Geld im Moment nicht.'
      : `Nein. Wenn du weiter so zurücklegst, reicht es in ${monthsToSave} ${monthsToSave === 1 ? 'Monat' : 'Monaten'}.`;
  }
  return { verdict, freeAfter, perDayAfter, fromReserve, monthsToSave, text };
}

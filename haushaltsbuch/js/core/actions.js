// Alle Änderungen am Zustand. Ungültige Eingaben werfen Error mit deutscher Meldung.
import { DAY_RULES, isDate, isMonthKey, periodOf, periodRange, today as localToday } from './dates.js';
import { INTERVALS, ACCOUNT_TYPES, TX_TYPES, uid } from './model.js';
import { splitShares, pctByIncome } from './money.js';
import { accountBalance, occurrences, personBalance, planFor, pots } from './calc.js';

export { splitShares, pctByIncome };

function need(condition, message) {
  if (!condition) throw new Error(message);
}
const isAmount = (v) => Number.isSafeInteger(v) && v > 0;
const isRate = (v) => Number.isSafeInteger(v) && v >= 0;
const find = (items, id, label) => {
  const item = items.find((x) => x.id === id);
  need(item, `${label} nicht gefunden.`);
  return item;
};
const requireName = (name) => {
  const clean = String(name ?? '').trim();
  need(clean, 'Bitte gib einen Namen ein.');
  return clean;
};
const removeWhere = (items, predicate) => {
  for (let i = items.length - 1; i >= 0; i--) if (predicate(items[i])) items.splice(i, 1);
};

/* ---------- Buchungen ---------- */

function checkFund(state, fund) {
  if (fund === 'month' || fund === 'reserve') return fund;
  need(fund.startsWith('goal:'), 'Unbekannter Topf.');
  return fund;
}

function normalizeSplit(state, split, amount) {
  if (!split) return null;
  const paidBy = split.paidBy ?? 'me';
  if (paidBy !== 'me') find(state.people, paidBy, 'Person');
  const shares = split.shares ? { ...split.shares } : splitShares(amount, split.pct ?? {});
  shares.me ??= 0;
  for (const [who, value] of Object.entries(shares)) {
    if (who !== 'me') find(state.people, who, 'Person');
    need(isRate(value), 'Die Anteile sind ungültig.');
  }
  need(Object.values(shares).reduce((s, v) => s + v, 0) === amount, 'Die Anteile müssen zusammen den Betrag ergeben.');
  return { paidBy, shares };
}

function buildTx(state, data) {
  const type = data.type ?? 'expense';
  need(TX_TYPES.includes(type), 'Unbekannte Buchungsart.');
  need(isAmount(data.amount), 'Bitte gib einen Betrag größer als 0 ein.');
  need(isDate(data.date), 'Bitte gib ein gültiges Datum an.');
  const tx = {
    id: data.id ?? uid(),
    type,
    amount: data.amount,
    date: data.date,
    accountId: data.accountId ?? null,
    toAccountId: null,
    categoryId: null,
    payee: String(data.payee ?? '').trim(),
    note: String(data.note ?? '').trim(),
    fund: type === 'expense' ? checkFund(state, data.fund ?? 'month') : 'month',
    split: type === 'expense' ? normalizeSplit(state, data.split, data.amount) : null,
    projectId: data.projectId ?? null,
    recurringId: data.recurringId ?? null,
    occDate: data.occDate ?? null,
    photoId: data.photoId ?? null,
    created: data.created ?? Date.now(),
  };
  const paidByOther = tx.split && tx.split.paidBy !== 'me';
  if (paidByOther) tx.accountId = null;
  else {
    tx.accountId ??= state.settings.defaultAccount;
    find(state.accounts, tx.accountId, 'Konto');
  }
  if (type === 'transfer') {
    tx.toAccountId = data.toAccountId;
    find(state.accounts, tx.toAccountId, 'Zielkonto');
    need(tx.toAccountId !== tx.accountId, 'Quell- und Zielkonto müssen verschieden sein.');
  }
  if (type === 'expense' || type === 'income') {
    const fallback = type === 'income' ? 'einnahme-sonstige' : 'sonstiges';
    tx.categoryId = data.categoryId
      ?? (state.categories.find((c) => c.id === fallback) ?? state.categories.find((c) => c.kind === type))?.id;
    find(state.categories, tx.categoryId, 'Kategorie');
  }
  if (type === 'settlement') {
    find(state.people, data.personId, 'Person');
    need(data.direction === 'in' || data.direction === 'out', 'Richtung des Ausgleichs fehlt.');
    tx.personId = data.personId;
    tx.direction = data.direction;
  }
  if (tx.projectId) find(state.projects, tx.projectId, 'Projekt');
  return tx;
}

export function addTx(state, data) {
  const tx = buildTx(state, { ...data, id: undefined });
  state.tx.push(tx);
  return tx;
}

export function updateTx(state, id, patch) {
  const old = find(state.tx, id, 'Buchung');
  const merged = { ...old, ...patch, id };
  // Neuer Betrag ohne neue Aufteilung: bisheriges Verhältnis behalten
  if (old.split && merged.split === old.split && merged.amount !== old.amount && isAmount(merged.amount)) {
    merged.split = { paidBy: old.split.paidBy, shares: splitShares(merged.amount, old.split.shares) };
  }
  const tx = buildTx(state, merged);
  state.tx[state.tx.indexOf(old)] = tx;
  return tx;
}

/** Löscht eine Buchung und gibt eine Rückgängig-Funktion zurück. */
export function deleteTx(state, id) {
  const tx = find(state.tx, id, 'Buchung');
  const index = state.tx.indexOf(tx);
  state.tx.splice(index, 1);
  return () => {
    if (!state.tx.some((t) => t.id === id)) state.tx.splice(Math.min(index, state.tx.length), 0, tx);
  };
}

/* ---------- Wiederkehrendes ---------- */

export function saveRecurring(state, data, today = localToday()) {
  const old = data.id ? find(state.recurring, data.id, 'Vorlage') : null;
  const merged = {
    type: 'expense', interval: 1, rule: null, start: null, end: null, toAccountId: null, categoryId: null,
    fund: 'month', split: null, paused: false, cancelBy: null, bookedUntil: null, note: '',
    ...old,
    ...data,
  };
  need(['expense', 'income', 'transfer'].includes(merged.type), 'Unbekannte Art.');
  merged.name = requireName(merged.name);
  need(isAmount(merged.amount), 'Bitte gib einen Betrag größer als 0 ein.');
  need(INTERVALS.includes(merged.interval), 'Unbekanntes Intervall.');
  merged.rule ||= null;
  need(merged.rule === null || DAY_RULES.includes(merged.rule), 'Unbekannter Termin.');
  for (const key of ['start', 'end', 'cancelBy', 'bookedUntil']) {
    merged[key] ||= null;
    need(merged[key] === null || isDate(merged[key]), 'Bitte gib ein gültiges Datum an.');
  }
  merged.accountId ??= state.settings.defaultAccount;
  find(state.accounts, merged.accountId, 'Konto');
  checkFund(state, merged.fund);
  if (merged.type === 'transfer') {
    find(state.accounts, merged.toAccountId, 'Zielkonto');
    need(merged.toAccountId !== merged.accountId, 'Quell- und Zielkonto müssen verschieden sein.');
    merged.categoryId = null;
    merged.split = null;
  } else {
    merged.toAccountId = null;
    merged.categoryId ??= merged.type === 'income' ? 'einnahme-sonstige' : 'sonstiges';
    find(state.categories, merged.categoryId, 'Kategorie');
  }
  if (merged.type !== 'expense') merged.split = null;
  if (merged.split) {
    splitShares(merged.amount, merged.split.pct ?? {});
    for (const who of [merged.split.paidBy, ...Object.keys(merged.split.pct)]) if (who !== 'me') find(state.people, who, 'Person');
  }
  // Nach einer Pause nichts nachbuchen
  if (old?.paused && !merged.paused) skipUntil(merged, today);
  // Verschobener Zahltag: im schon gebuchten Budgetmonat nicht ein zweites Mal buchen
  if (old?.bookedUntil && merged.bookedUntil && (old.start !== merged.start || old.interval !== merged.interval || (old.rule ?? null) !== merged.rule)) {
    const { startDay } = state.settings;
    const bookedPeriod = periodOf(merged.bookedUntil, startDay);
    const alreadyBooked = state.tx.some((t) => t.recurringId === old.id && t.occDate && periodOf(t.occDate, startDay) === bookedPeriod);
    const last = occurrences(merged, periodRange(bookedPeriod, startDay).to).pop();
    if (alreadyBooked && last && last > merged.bookedUntil) merged.bookedUntil = last;
  }

  if (old) {
    Object.assign(old, merged);
    return old;
  }
  merged.id = uid();
  state.recurring.push(merged);
  return merged;
}

function skipUntil(recurring, today) {
  const last = occurrences(recurring, today).pop();
  if (last && (!recurring.bookedUntil || last > recurring.bookedUntil)) recurring.bookedUntil = last;
}

export function deleteRecurring(state, id) {
  find(state.recurring, id, 'Vorlage');
  removeWhere(state.recurring, (r) => r.id === id);
}

/** Bucht alle fälligen Termine. Gibt die Anzahl neuer Buchungen zurück. */
export function materialize(state, today) {
  let count = 0;
  const existing = new Set(state.tx.filter((t) => t.recurringId).map((t) => `${t.recurringId}|${t.occDate}`));
  for (const r of state.recurring) {
    for (const date of occurrences(r, today)) {
      if (r.bookedUntil && date <= r.bookedUntil) continue;
      r.bookedUntil = date;
      if (r.paused || existing.has(`${r.id}|${date}`)) continue;
      const split = r.split ? { paidBy: r.split.paidBy, shares: splitShares(r.amount, r.split.pct) } : null;
      if (split) split.shares.me ??= 0;
      state.tx.push({
        id: uid(),
        type: r.type,
        amount: r.amount,
        date,
        accountId: split && split.paidBy !== 'me' ? null : r.accountId,
        toAccountId: r.type === 'transfer' ? r.toAccountId : null,
        categoryId: r.type === 'transfer' ? null : r.categoryId,
        payee: r.name,
        note: r.note ?? '',
        fund: r.type === 'expense' ? r.fund : 'month',
        split,
        projectId: null,
        recurringId: r.id,
        occDate: date,
        photoId: null,
        created: Date.now(),
      });
      count++;
    }
  }
  return count;
}

/** Überspringt den nächsten noch nicht gebuchten Termin und gibt dessen Datum zurück. */
export function skipNext(state, id) {
  const r = find(state.recurring, id, 'Vorlage');
  need(r.start, 'Die Vorlage hat kein Startdatum.');
  const after = r.bookedUntil ?? '0000-00-00';
  const horizon = `${Number((after > r.start ? after : r.start).slice(0, 4)) + 2}-12-31`;
  const next = occurrences(r, horizon).find((d) => d > after);
  need(next, 'Es gibt keinen weiteren Termin.');
  r.bookedUntil = next;
  return next;
}

/* ---------- Plan ---------- */

/** Setzt den Plan ab einem Monat; frühere Monate bleiben unverändert. */
export function setPlan(state, fromKey, { savings, reserve, budgets } = {}) {
  need(isMonthKey(fromKey), 'Ungültiger Monat.');
  const existing = state.plan.versions.find((v) => v.from === fromKey);
  const base = existing ?? [...state.plan.versions].reverse().find((v) => v.from < fromKey);
  const version = {
    from: fromKey,
    savings: savings ?? base?.savings ?? 0,
    reserve: reserve ?? base?.reserve ?? 0,
    budgets: { ...(budgets ?? base?.budgets ?? {}) },
  };
  need(isRate(version.savings) && isRate(version.reserve), 'Sparrate und Rücklagenrate dürfen nicht negativ sein.');
  for (const [id, value] of Object.entries(version.budgets)) {
    need(isRate(value), 'Budgets dürfen nicht negativ sein.');
    if (value === 0) delete version.budgets[id];
  }
  if (existing) Object.assign(existing, version);
  else state.plan.versions.push(version);
  state.plan.versions.sort((a, b) => a.from.localeCompare(b.from));
  return planFor(state, fromKey);
}

/** Abweichung für einen einzelnen Monat; null/undefined entfernt das Feld. */
export function setOverride(state, key, values = {}) {
  need(isMonthKey(key), 'Ungültiger Monat.');
  const next = { ...state.plan.overrides[key] };
  for (const field of ['savings', 'reserve']) {
    if (!(field in values)) continue;
    if (values[field] == null) delete next[field];
    else {
      need(isRate(values[field]), 'Der Betrag darf nicht negativ sein.');
      next[field] = values[field];
    }
  }
  if (Object.keys(next).length) state.plan.overrides[key] = next;
  else delete state.plan.overrides[key];
}

/* ---------- Konten & Kategorien ---------- */

export function saveAccount(state, data) {
  const old = data.id ? find(state.accounts, data.id, 'Konto') : null;
  const a = { type: 'giro', opening: null, openingDate: null, archived: false, ...old, ...data };
  a.name = requireName(a.name);
  need(ACCOUNT_TYPES.includes(a.type), 'Unbekannte Kontoart.');
  need((a.id === 'bar') === (a.type === 'bar'), 'Bargeld gibt es genau einmal.');
  need(a.opening === null || Number.isSafeInteger(a.opening), 'Der Anfangsbestand ist ungültig.');
  a.openingDate ||= null;
  need(a.openingDate === null || isDate(a.openingDate), 'Bitte gib ein gültiges Datum an.');
  if (a.type === 'kredit') {
    a.cut ??= 28;
    a.offset ??= 1;
    a.debitDay ??= 28;
    a.debitAccount ??= state.accounts.find((x) => x.type === 'giro')?.id;
    need(Number.isInteger(a.cut) && a.cut >= 1 && a.cut <= 31, 'Der Stichtag muss zwischen 1 und 31 liegen.');
    need(Number.isInteger(a.offset) && a.offset >= 0 && a.offset <= 3, 'Ungültiger Abbuchungsmonat.');
    need(Number.isInteger(a.debitDay) && a.debitDay >= 1 && a.debitDay <= 28, 'Der Abbuchungstag muss zwischen 1 und 28 liegen.');
    need(find(state.accounts, a.debitAccount, 'Abbuchungskonto').type !== 'kredit', 'Von einer Karte kann nicht abgebucht werden.');
  }
  if (old) {
    Object.assign(old, a);
    return old;
  }
  a.id = uid();
  state.accounts.push(a);
  return a;
}

/** Setzt den tatsächlichen Stand von heute; der Anfangsbestand wird passend zurückgerechnet. */
export function setBalance(state, id, targetCents, today) {
  const account = find(state.accounts, id, 'Konto');
  need(account.type !== 'kredit', 'Kreditkarten haben keinen Kontostand.');
  need(Number.isSafeInteger(targetCents), 'Bitte gib einen Betrag ein.');
  if (account.opening === null) Object.assign(account, { opening: 0, openingDate: today });
  account.opening += targetCents - accountBalance(state, account, today);
}

/** Konten mit Buchungen werden archiviert statt gelöscht. */
export function deleteAccount(state, id) {
  const account = find(state.accounts, id, 'Konto');
  need(id !== 'bar', 'Bargeld kann nicht gelöscht werden.');
  const otherGiro = state.accounts.find((a) => a.id !== id && a.type === 'giro' && !a.archived);
  need(account.type !== 'giro' || otherGiro, 'Mindestens ein Girokonto muss bleiben.');
  const linked = state.accounts.filter((a) => a.type === 'kredit' && a.debitAccount === id && a.id !== id);
  const used = [...state.tx, ...state.recurring].some((t) => t.accountId === id || t.toAccountId === id);
  if (used) account.archived = true;
  else removeWhere(state.accounts, (a) => a.id === id);
  // Bei archivierten Konten bleibt die Kartenverknüpfung für die Historie bestehen
  if (!used) for (const card of linked) card.debitAccount = otherGiro.id;
  const fallback = (otherGiro ?? state.accounts.find((a) => a.type === 'giro')).id;
  if (state.settings.defaultAccount === id) state.settings.defaultAccount = fallback;
  if (state.settings.withdrawAccount === id) state.settings.withdrawAccount = fallback;
}

export function saveCategory(state, data) {
  const old = data.id ? find(state.categories, data.id, 'Kategorie') : null;
  const c = { icon: '💳', kind: 'expense', group: 'wunsch', archived: false, ...old, ...data };
  c.name = requireName(c.name);
  need(c.kind === 'expense' || c.kind === 'income', 'Unbekannte Kategorieart.');
  if (c.kind === 'expense') need(['fix', 'bedarf', 'wunsch'].includes(c.group), 'Unbekannte Gruppe.');
  need(
    !state.categories.some((x) => x.id !== c.id && !x.archived && x.kind === c.kind && x.name.toLowerCase() === c.name.toLowerCase()),
    'Diese Kategorie gibt es schon.',
  );
  if (old) {
    Object.assign(old, c);
    return old;
  }
  c.id = uid();
  state.categories.push(c);
  return c;
}

export function deleteCategory(state, id) {
  const category = find(state.categories, id, 'Kategorie');
  const others = state.categories.filter((c) => c.id !== id && c.kind === category.kind && !c.archived);
  need(others.length, 'Die letzte Kategorie kann nicht gelöscht werden.');
  if ([...state.tx, ...state.recurring].some((t) => t.categoryId === id)) {
    category.archived = true;
    return;
  }
  removeWhere(state.categories, (c) => c.id === id);
  for (const version of state.plan.versions) delete version.budgets[id];
}

/* ---------- Töpfe & Ziele ---------- */

/** Sparrate dieses Monats war schon überwiesen, bevor die Kontostände eingetragen wurden. */
export function setSavingsDone(state, key, done = true) {
  need(isMonthKey(key), 'Ungültiger Monat.');
  state.settings.savingsDone = done ? key : null;
}

/** Monatsabschluss: bucht den Betrag um (0 = nichts umbuchen) und gibt eine Rückgängig-Funktion zurück. */
export function closeMonth(state, key, { amount = 0, from, to } = {}, today = localToday()) {
  need(isMonthKey(key), 'Ungültiger Monat.');
  const before = state.settings.closedMonth ?? null;
  const tx = amount ? addTx(state, { type: 'transfer', amount, date: today, accountId: from, toAccountId: to, note: 'Monatsabschluss' }) : null;
  state.settings.closedMonth = key;
  return () => {
    state.settings.closedMonth = before;
    if (tx) removeWhere(state.tx, (t) => t.id === tx.id);
  };
}

/** Gleicht den rechnerischen Topfstand auf den tatsächlichen an. */
export function adjustPot(state, pot, targetCents, today) {
  need(pot === 'savings' || pot === 'reserve', 'Unbekannter Topf.');
  need(Number.isSafeInteger(targetCents), 'Bitte gib einen Betrag ein.');
  const now = pots(state, today);
  if (now.linked) {
    need(pot === 'reserve', 'Dein Gespartes kommt aus deinem Tagesgeldkonto. Ändere dort den Stand.');
    need(targetCents >= 0 && targetCents <= now.savings + now.reserve, 'So viel liegt nicht auf deinem Tagesgeldkonto.');
  }
  const amount = targetCents - now[pot];
  if (amount !== 0) state.adjust.push({ id: uid(), pot, amount, date: today, note: 'Abgleich' });
  return amount;
}

export function saveGoal(state, data, today = localToday()) {
  const old = data.id ? find(state.goals, data.id, 'Ziel') : null;
  const g = { icon: '🎯', deadline: null, created: today, done: false, ...old, ...data };
  g.name = requireName(g.name);
  need(isAmount(g.target), 'Bitte gib einen Zielbetrag ein.');
  g.deadline ||= null;
  need(g.deadline === null || isDate(g.deadline), 'Bitte gib ein gültiges Datum an.');
  if (old) {
    Object.assign(old, g);
    return old;
  }
  g.id = uid();
  state.goals.push(g);
  return g;
}

export function allocate(state, goalId, amount, today = localToday()) {
  find(state.goals, goalId, 'Ziel');
  need(Number.isSafeInteger(amount) && amount !== 0, 'Bitte gib einen Betrag ein.');
  const entry = { id: uid(), goalId, amount, date: today };
  state.allocations.push(entry);
  return entry;
}

/** Ausgaben aus dem Ziel behalten ihren Verweis und mindern weiter den Spartopf. */
export function deleteGoal(state, id) {
  find(state.goals, id, 'Ziel');
  removeWhere(state.goals, (g) => g.id === id);
  removeWhere(state.allocations, (a) => a.goalId === id);
  for (const r of state.recurring) if (r.fund === `goal:${id}`) r.fund = 'month';
}

/* ---------- Projekte & Personen ---------- */

export function saveProject(state, data) {
  const old = data.id ? find(state.projects, data.id, 'Projekt') : null;
  const p = { icon: '📁', budget: 0, start: null, end: null, closed: false, ...old, ...data };
  p.name = requireName(p.name);
  need(isRate(p.budget), 'Das Budget darf nicht negativ sein.');
  for (const key of ['start', 'end']) {
    p[key] ||= null;
    need(p[key] === null || isDate(p[key]), 'Bitte gib ein gültiges Datum an.');
  }
  if (old) {
    Object.assign(old, p);
    return old;
  }
  p.id = uid();
  state.projects.push(p);
  return p;
}

export function deleteProject(state, id) {
  find(state.projects, id, 'Projekt');
  removeWhere(state.projects, (p) => p.id === id);
  for (const t of state.tx) if (t.projectId === id) t.projectId = null;
}

export function savePerson(state, data) {
  const old = data.id ? find(state.people, data.id, 'Person') : null;
  const p = { defaultMyPct: 50, ...old, ...data };
  p.name = requireName(p.name);
  need(p.defaultMyPct >= 0 && p.defaultMyPct <= 100, 'Der Anteil muss zwischen 0 und 100 liegen.');
  if (old) {
    Object.assign(old, p);
    return old;
  }
  p.id = uid();
  state.people.push(p);
  return p;
}

/** Personen mit Buchungen werden nur ausgeblendet (archived). */
export function deletePerson(state, id) {
  const person = find(state.people, id, 'Person');
  need(personBalance(state, id) === 0, 'Gleicht zuerst den offenen Saldo aus.');
  const used = state.tx.some((t) => t.personId === id || (t.split && (t.split.paidBy === id || id in t.split.shares)))
    || state.recurring.some((r) => r.split && (r.split.paidBy === id || id in r.split.pct));
  if (used) person.archived = true;
  else removeWhere(state.people, (p) => p.id === id);
}

/** Ausgleich buchen; ohne Betrag wird der ganze offene Saldo ausgeglichen. */
export function settle(state, personId, data = {}, today = localToday()) {
  find(state.people, personId, 'Person');
  const balance = personBalance(state, personId);
  const amount = data.amount ?? Math.abs(balance);
  need(isAmount(amount), 'Es ist nichts auszugleichen.');
  return addTx(state, {
    type: 'settlement',
    personId,
    amount,
    direction: data.direction ?? (balance > 0 ? 'in' : 'out'),
    date: data.date ?? today,
    accountId: data.accountId,
    note: data.note,
  });
}

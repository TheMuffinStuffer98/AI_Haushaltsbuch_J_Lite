import test from 'node:test';
import assert from 'node:assert/strict';
import * as calc from '../haushaltsbuch/js/core/calc.js';
import * as actions from '../haushaltsbuch/js/core/actions.js';
import { insights } from '../haushaltsbuch/js/core/insights.js';
import { validateState } from '../haushaltsbuch/js/core/model.js';
import { state0, withSalary, spend } from './helpers.js';

function assertFinite(value, path = 'x') {
  if (typeof value === 'number') assert.ok(Number.isFinite(value), `${path} = ${value}`);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) assertFinite(v, `${path}.${k}`);
}

test('summary: Zahlen von Hand und Identität', () => {
  const s = withSalary(state0());
  actions.setPlan(s, '2026-01', { savings: 20000, reserve: 10000, budgets: { lebensmittel: 40000 } });
  actions.saveRecurring(s, { name: 'Miete', amount: 80000, interval: 1, start: '2026-03-20', categoryId: 'miete' });
  actions.materialize(s, '2026-03-15');
  spend(s, 30000, '2026-03-03');

  const m = calc.summary(s, '2026-03', '2026-03-15');
  assert.equal(m.income, 200000);
  assert.equal(m.incomeBooked, 200000);
  assert.equal(m.available, 170000);
  assert.equal(m.spent, 30000);
  assert.equal(m.upcoming, 80000);
  assert.equal(m.free, 60000);
  assert.equal(m.available, m.spent + m.upcoming + m.free);
  assert.equal(m.daysLeft, 17);
  assert.equal(m.perDay, 3529);
  // Schnitt 30000/15 = 2000 je Tag, 16 Resttage
  assert.equal(m.forecast, 30000 + 80000 + 32000);
  assert.equal(m.forecastFree, 28000);
  assert.equal(m.isCurrent, true);
  assert.equal(m.savingsRate, 0.45);
  assert.equal(m.fixedRatio, 0.4);

  const future = calc.summary(s, '2026-04', '2026-03-15');
  assert.equal(future.income, 200000);
  assert.equal(future.incomeBooked, 0);
  assert.equal(future.upcoming, 80000);
  assert.equal(future.daysLeft, 30);

  const row = calc.categoryStatus(s, '2026-03', '2026-03-15').find((r) => r.category.id === 'lebensmittel');
  assert.deepEqual([row.spent, row.budget, row.left, row.ratio], [30000, 40000, 10000, 0.75]);
});

test('frei wird nicht bei 0 gekappt, pro Tag schon', () => {
  const s = withSalary(state0(), 10000);
  actions.materialize(s, '2026-01-10');
  spend(s, 25000, '2026-01-05');
  const m = calc.summary(s, '2026-01', '2026-01-10');
  assert.equal(m.free, -15000);
  assert.equal(m.perDay, 0);
});

test('Gehalts- und Planänderung verändern die Vergangenheit nicht', () => {
  const s = withSalary(state0());
  actions.setPlan(s, '2026-01', { savings: 20000, reserve: 10000 });
  actions.materialize(s, '2026-02-10');
  const before = calc.summary(s, '2026-01', '2026-02-10');

  actions.saveRecurring(s, { id: 'gehalt1', amount: 300000 }, '2026-02-10');
  actions.setPlan(s, '2026-02', { savings: 50000 });
  actions.materialize(s, '2026-03-05');

  const jan = calc.summary(s, '2026-01', '2026-03-05');
  assert.equal(jan.income, before.income);
  assert.equal(jan.available, before.available);
  assert.equal(calc.summary(s, '2026-02', '2026-03-05').income, 200000);
  assert.equal(calc.summary(s, '2026-03', '2026-03-05').income, 300000);
  assert.deepEqual(calc.planFor(s, '2026-02'), { savings: 50000, reserve: 10000, budgets: {} });
  actions.setOverride(s, '2026-03', { savings: 0 });
  assert.equal(calc.planFor(s, '2026-03').savings, 0);
  assert.equal(calc.planFor(s, '2026-04').savings, 50000);
});

test('Töpfe über drei Monate', () => {
  const s = withSalary(state0('2025-12-01'));
  s.plan.savingsStart = 5000;
  s.plan.reserveStart = 1000;
  actions.setPlan(s, '2025-12', { savings: 20000, reserve: 10000 });
  actions.materialize(s, '2026-03-15');
  const goal = actions.saveGoal(s, { name: 'Fahrrad', target: 100000 }, '2026-01-01');
  actions.allocate(s, goal.id, 30000, '2026-01-02');

  spend(s, 150000, '2026-01-10');
  spend(s, 180000, '2026-02-10');
  spend(s, 30000, '2026-03-10');
  spend(s, 5000, '2026-02-12', { fund: 'reserve' });
  spend(s, 12000, '2026-02-13', { fund: `goal:${goal.id}` });
  spend(s, 99999, '2025-11-30', { fund: 'reserve' }); // vor plan.start: zählt nicht
  s.adjust.push({ id: 'a1', pot: 'reserve', amount: 500, date: '2026-03-01', note: '' });

  const p = calc.pots(s, '2026-03-15');
  // Dez 2025 ohne Einnahmen trägt nichts bei; Überschüsse Jan +20000, Feb -10000
  assert.equal(p.savings, 5000 + 3 * 20000 - 12000);
  assert.equal(p.reserve, 1000 + 3 * 10000 + 20000 - 10000 - 5000 + 500);
  assert.equal(p.goals[goal.id], 18000);
  assert.equal(p.unallocated, 53000 - 18000);
  assert.deepEqual(p.closed, [{ key: '2026-01', surplus: 20000 }, { key: '2026-02', surplus: -10000 }]);
  assert.equal(p.essentialsAvg, 165000);
  assert.equal(p.emergencyTarget, 495000);
  assert.equal(p.rangeMonths, 36500 / 165000);
  assert.equal(calc.goalStatus(s, goal, '2026-03-15').saved, 18000);

  actions.adjustPot(s, 'reserve', 100000, '2026-03-15');
  assert.equal(calc.pots(s, '2026-03-15').reserve, 100000);
});

test('Teilen: ungerade Cent, andere Person zahlt, Ausgleich auf 0', () => {
  const s = state0();
  const p = actions.savePerson(s, { name: 'Alex' });
  const mine = spend(s, 1001, '2026-01-02', { split: { paidBy: 'me', pct: { me: 50, [p.id]: 50 } } });
  assert.deepEqual(mine.split.shares, { me: 501, [p.id]: 500 });
  assert.equal(calc.budgetAmount(mine), 501);
  assert.equal(calc.personBalance(s, p.id), 500);

  const theirs = spend(s, 3001, '2026-01-03', { split: { paidBy: p.id, pct: { me: 50, [p.id]: 50 } } });
  assert.equal(theirs.accountId, null);
  assert.equal(calc.budgetAmount(theirs), 1501);
  assert.equal(calc.personBalance(s, p.id), 500 - 1501);

  const t = actions.settle(s, p.id, {}, '2026-01-04');
  assert.equal(t.direction, 'out');
  assert.equal(t.amount, 1001);
  assert.equal(calc.budgetAmount(t), 0);
  assert.equal(calc.personBalance(s, p.id), 0);
  assert.throws(() => actions.settle(s, p.id, {}, '2026-01-05'), /nichts auszugleichen/);
});

test('Kreditkarte: Stichtag, Versatz, Kontostand', () => {
  const s = state0('2026-03-01');
  actions.saveAccount(s, { id: 'konto', opening: 100000, openingDate: '2026-03-01' });
  const card = actions.saveAccount(s, { name: 'Karte', type: 'kredit', cut: 22, offset: 0, debitDay: 28, debitAccount: 'konto' });
  assert.deepEqual(calc.cardDebit(card, '2026-03-21'), { key: '2026-03', date: '2026-03-28' });
  assert.deepEqual(calc.cardDebit(card, '2026-03-22'), { key: '2026-04', date: '2026-04-28' });
  assert.deepEqual(calc.cardDebit({ cut: 8, offset: 1 }, '2026-03-07'), { key: '2026-04', date: '2026-04-28' });
  assert.deepEqual(calc.cardDebit({ cut: 8, offset: 1 }, '2026-12-08'), { key: '2027-02', date: '2027-02-28' });

  spend(s, 5000, '2026-02-25', { accountId: card.id });
  spend(s, 2000, '2026-03-10', { accountId: card.id });
  spend(s, 3000, '2026-03-23', { accountId: card.id });
  spend(s, 1000, '2026-03-05');

  assert.equal(calc.accountBalance(s, 'konto', '2026-03-15'), 99000);
  const status = calc.cardStatus(s, card, '2026-03-15');
  assert.equal(status.open, 10000);
  assert.deepEqual(status.byMonth.map((m) => [m.key, m.amount]), [['2026-03', 7000], ['2026-04', 3000]]);
  assert.equal(calc.realAvailable(s, 'konto', '2026-03-15'), 89000);
  assert.equal(calc.accountBalance(s, 'konto', '2026-03-28'), 92000);
  assert.equal(calc.realAvailable(s, 'konto', '2026-03-28'), 89000);

  // Vorab-Überweisung auf die Karte mindert die Abbuchung
  actions.addTx(s, { type: 'transfer', amount: 2000, date: '2026-03-12', accountId: 'konto', toAccountId: card.id });
  assert.equal(calc.cardStatus(s, card, '2026-03-15').open, 8000);
  assert.equal(calc.accountBalance(s, 'konto', '2026-03-28'), 92000);
  assert.equal(calc.accountBalance(s, card.id, '2026-03-28'), null);
});

test('Bargeld: null gilt als 0, Girokonto ohne Anfang ist null', () => {
  const s = state0();
  assert.equal(calc.accountBalance(s, 'konto', '2026-01-05'), null);
  assert.equal(calc.realAvailable(s, 'konto', '2026-01-05'), null);
  actions.addTx(s, { type: 'transfer', amount: 5000, date: '2026-01-02', accountId: 'konto', toAccountId: 'bar' });
  spend(s, 1200, '2026-01-03', { accountId: 'bar' });
  assert.equal(calc.accountBalance(s, 'bar', '2026-01-05'), 3800);
});

test('empfohlene Rücklage, Vorschläge, Leistbarkeit', () => {
  const s = withSalary(state0());
  actions.saveRecurring(s, { name: 'Versicherung', amount: 24000, interval: 12, start: '2026-09-01', categoryId: 'versicherung' });
  actions.saveRecurring(s, { name: 'Abo', amount: 1500, interval: 1, start: '2026-09-01', categoryId: 'abos' });
  assert.equal(calc.suggestedReserve(s), 2000);
  assert.deepEqual(calc.recurringMonthly(s), { fixed: 3500, income: 200000, yearly: 42000 });

  spend(s, 1000, '2026-01-10');
  spend(s, 2740, '2026-02-10');
  spend(s, 9000, '2026-03-10');
  assert.equal(calc.suggestBudgets(s, '2026-04-05').lebensmittel, 2500);

  actions.materialize(s, '2026-04-05');
  assert.equal(calc.affordability(s, 1000, '2026-04-05').verdict, 'ja');
  assert.equal(calc.affordability(s, 190000, '2026-04-05').verdict, 'knapp');
  assert.equal(calc.affordability(s, 100000000, '2026-04-05').verdict, 'nein');
});

test('alle Auswertungen auf leerem Zustand ohne NaN/Infinity und Absturz', () => {
  const s = state0();
  const today = '2026-01-15';
  const results = {
    tx: calc.txOfPeriod(s, '2026-01'), plan: calc.planFor(s, '2026-01'), income: calc.incomeOf(s, '2026-01'),
    spent: calc.spentOf(s, '2026-01'), upcoming: calc.upcoming(s, '2026-01-01', '2026-01-31'),
    summary: calc.summary(s, '2026-01', today), past: calc.summary(s, '2025-01', today), future: calc.summary(s, '2027-01', today),
    cats: calc.categoryStatus(s, '2026-01', today), pots: calc.pots(s, today), balance: calc.accountBalance(s, 'konto', today),
    real: calc.realAvailable(s, 'konto', today), monthly: calc.recurringMonthly(s), reserve: calc.suggestedReserve(s),
    groups: calc.groupShares(s, '2026-01', today), weekly: calc.weekly(s, today), trend: calc.trend(s, 12, today),
    payees: calc.topPayees(s, '2026-01'), budgets: calc.suggestBudgets(s, today), afford: calc.affordability(s, 5000, today),
    balanceP: calc.personBalance(s, 'x'), insights: insights(s, today),
  };
  assertFinite(results);
  assert.equal(results.summary.savingsRate, null);
  assert.equal(results.summary.forecast, 0);
  // vor dem 5. Tag ohne Vorperioden keine Prognose
  assert.equal(calc.summary(s, '2026-01', '2026-01-04').forecast, null);
  assert.equal(results.pots.rangeMonths, null);
  assert.deepEqual(results.insights, []);
  assert.equal(results.trend.length, 12);
});

test('insights: erkennt Überschreitung, Doppelbuchung, Backup; sortiert', () => {
  const s = withSalary(state0(), 100000);
  actions.setPlan(s, '2026-01', { budgets: { lebensmittel: 1000 } });
  actions.materialize(s, '2026-03-20');
  spend(s, 60000, '2026-03-10', { payee: 'Laden' });
  spend(s, 60000, '2026-03-10', { payee: 'Laden' });
  const list = insights(s, '2026-03-20');
  const ids = list.map((i) => i.id);
  assert.ok(ids.includes('budget-over'));
  assert.ok(ids.includes('cat-over-lebensmittel'));
  assert.ok(ids.some((i) => i.startsWith('double-')));
  assert.ok(ids.includes('backup'));
  assert.equal(list[0].level, 'bad');
  for (const i of list) assert.ok(i.title && i.text && i.link.startsWith('#/'));
});

test('validateState repariert Verweise und lehnt Unsinn ab', () => {
  const s = state0();
  s.tx.push({ id: 't1', type: 'expense', amount: 100, date: '2026-01-02', accountId: 'weg', categoryId: 'weg' });
  const ok = validateState(s);
  assert.equal(ok.tx[0].accountId, 'konto');
  assert.equal(ok.tx[0].categoryId, 'sonstiges');
  assert.equal(ok.tx[0].fund, 'month');
  assert.equal(s.tx[0].accountId, 'weg', 'Original bleibt unverändert');

  const broken = (patch) => ({ ...s, tx: [{ ...s.tx[0], ...patch }] });
  for (const patch of [{ amount: 1.5 }, { amount: 0 }, { amount: '5' }, { date: '2026-02-30' }, { id: 'a b' }, { id: '__proto__' }, { id: 5 }, { type: 'x' }]) {
    assert.throws(() => validateState(broken(patch)), /Daten ungültig/, JSON.stringify(patch));
  }
  assert.throws(() => validateState(null));
  assert.throws(() => validateState({ schema: 1 }));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { state0, withSalary, spend } from './helpers.js';
import { addTx, closeMonth, materialize, saveAccount, savePerson, saveRecurring, setBalance, setPlan } from '../haushaltsbuch/js/core/actions.js';
import { afterMove, moneyFlow, monthClose, summary } from '../haushaltsbuch/js/core/calc.js';

// 2.000 € Gehalt am 1., 800 € Miete am 1.; Ende Januar bleiben 800 €
function home() {
  const s = withSalary(state0());
  saveRecurring(s, { type: 'expense', name: 'Miete', amount: 80000, start: '2026-01-01', categoryId: 'miete' }, '2026-01-01');
  materialize(s, '2026-01-02');
  setBalance(s, 'konto', 120000, '2026-01-02');
  const tg = saveAccount(s, { name: 'Tagesgeld', type: 'spar' }).id;
  setBalance(s, tg, 500000, '2026-01-02');
  spend(s, 40000, '2026-01-20');
  materialize(s, '2026-02-02');
  return { s, tg };
}
const total = (list) => list.reduce((sum, x) => sum + x.amount, 0);
function balanced(s, key, today) {
  const f = moneyFlow(s, key, today);
  assert.equal(total(f.sources), total(f.uses), `${key}: links = rechts`);
  assert.equal(total(f.uses), f.total);
  for (const u of f.uses) assert.ok(u.done >= 0 && u.done <= u.amount, `${u.id}: erledigt passt in den Strom`);
  return f;
}
const pick = (list, id) => list.find((x) => x.id === id);

test('Abschluss: 800 € übrig, aufgerundet auf 1.000 €', () => {
  const { s, tg } = home();
  const c = monthClose(s, '2026-02-02');
  assert.deepEqual([c.key, c.rest, c.options, c.suggested, c.from, c.to], ['2026-01', 80000, [80000, 90000, 100000], 100000, 'konto', tg]);
  assert.equal(summary(s, '2026-02', '2026-02-02').free, 200000);
  assert.deepEqual(afterMove(s, { amount: 100000, from: 'konto', to: tg }, '2026-02-02'), { free: 100000, buffer: 100000, balance: 100000 });
  const undo = closeMonth(s, c.key, { amount: 100000, from: c.from, to: c.to }, '2026-02-02');
  assert.equal(summary(s, '2026-02', '2026-02-02').free, 100000); // 1.200 € nach Miete minus 200 € Aufrundung
  assert.equal(monthClose(s, '2026-02-02'), null);
  undo();
  assert.equal(monthClose(s, '2026-02-02').rest, 80000);
});

test('Abschluss: Vorschlag greift die Budgets nicht an', () => {
  const { s } = home();
  setPlan(s, '2026-02', { budgets: { lebensmittel: 110000 } }); // nicht verplant: 900 €
  assert.equal(monthClose(s, '2026-02-02').suggested, 90000);
});

test('Abschluss: offene Karte zählt ab, Einkäufe im neuen Monat nicht', () => {
  const { s } = home();
  const card = saveAccount(s, { name: 'Karte', type: 'kredit', cut: 28, offset: 1, debitDay: 5, debitAccount: 'konto' }).id;
  spend(s, 30000, '2026-01-15', { accountId: card });
  spend(s, 7000, '2026-02-01', { accountId: card });
  spend(s, 2000, '2026-02-02');
  assert.equal(monthClose(s, '2026-02-02').rest, 50000);
});

test('Abschluss: nichts zu tun ohne Rest, ohne Sparkonto, ohne Stand im Vormonat oder wenn schon umgebucht', () => {
  const { s, tg } = home();
  addTx(s, { type: 'transfer', accountId: 'konto', toAccountId: tg, amount: 80000, date: '2026-02-01' });
  assert.equal(monthClose(s, '2026-02-02'), null);
  const a = home().s;
  spend(a, 90000, '2026-01-25');
  assert.equal(monthClose(a, '2026-02-02'), null);
  assert.equal(monthClose(home().s, '2026-01-10'), null);
  const b = home().s;
  b.accounts = b.accounts.filter((x) => x.type !== 'spar');
  assert.equal(monthClose(b, '2026-02-02'), null);
});

test('Geldfluss: erst Budgets, dann füllen Ausgaben den Strom', () => {
  const { s } = home();
  setPlan(s, '2026-02', { savings: 10000, budgets: { lebensmittel: 30000, freizeit: 10000 } });
  let f = balanced(s, '2026-02', '2026-02-02');
  assert.deepEqual([pick(f.uses, 'lebensmittel').amount, pick(f.uses, 'lebensmittel').done], [30000, 0]);
  assert.deepEqual([pick(f.sources, 'income').amount, pick(f.sources, 'before').amount], [200000, 80000]);
  spend(s, 12000, '2026-02-02');
  f = balanced(s, '2026-02', '2026-02-02');
  assert.deepEqual([pick(f.uses, 'lebensmittel').amount, pick(f.uses, 'lebensmittel').done], [30000, 12000]);
  spend(s, 25000, '2026-02-02');
  f = balanced(s, '2026-02', '2026-02-02');
  assert.deepEqual([pick(f.uses, 'lebensmittel').amount, pick(f.uses, 'lebensmittel').over], [37000, true]);
  balanced(s, '2026-01', '2026-02-02');
  balanced(s, '2026-03', '2026-02-02');
});

test('Geldfluss geht in schwierigen Fällen auf', () => {
  const { s, tg } = home();
  setPlan(s, '2026-02', { savings: 30000, reserve: 5000, budgets: { lebensmittel: 400000, miete: 80000 } });
  let f = balanced(s, '2026-02', '2026-02-02');
  assert.ok(pick(f.sources, 'missing').amount > 0);
  const p = savePerson(s, { name: 'Alex', defaultMyPct: 50 }).id;
  spend(s, 9000, '2026-02-02', { split: { paidBy: 'me', pct: { me: 50, [p]: 50 } } });
  spend(s, 20000, '2026-02-02', { fund: 'reserve', categoryId: 'wohnen' });
  addTx(s, { type: 'transfer', accountId: tg, toAccountId: 'konto', amount: 15000, date: '2026-02-02' });
  addTx(s, { type: 'transfer', accountId: 'konto', toAccountId: tg, amount: 50000, date: '2026-02-02' });
  spend(s, 3000, '2026-02-20', { categoryId: 'kleidung' });
  balanced(s, '2026-02', '2026-02-02');
  setBalance(s, 'konto', -50000, '2026-02-02');
  f = balanced(s, '2026-02', '2026-02-02');
  assert.ok(pick(f.uses, 'gap').amount > 0);
  // Ohne Kontostand: Rechnung mit dem Lohn
  const w = withSalary(state0());
  materialize(w, '2026-01-10');
  setPlan(w, '2026-01', { savings: 20000, budgets: { lebensmittel: 30000 } });
  f = balanced(w, '2026-01', '2026-01-10');
  assert.equal(pick(f.sources, 'before'), undefined);
  assert.equal(moneyFlow(state0(), '2026-01', '2026-01-10').total, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { state0, withSalary, spend } from './helpers.js';
import { addTx, adjustPot, materialize, saveAccount, savePerson, saveRecurring, setBalance, setPlan, setSavingsDone } from '../haushaltsbuch/js/core/actions.js';
import { envelopes, ledger, pots, summary, wealth } from '../haushaltsbuch/js/core/calc.js';
import { validateState } from '../haushaltsbuch/js/core/model.js';

const DAY = '2026-01-10';
const free = (s, day = DAY, key = '2026-01') => summary(s, key, day).free;
// 2.000 € Gehalt am 1., 300 € sparen, 800 € Miete am 20.; Giro 2.600 €, Tagesgeld 5.000 €
function home({ tagesgeld = true } = {}) {
  const s = withSalary(state0());
  saveRecurring(s, { type: 'expense', name: 'Miete', amount: 80000, start: '2026-01-20', categoryId: 'miete' }, '2026-01-01');
  setPlan(s, '2026-01', { savings: 30000, reserve: 0, budgets: { lebensmittel: 30000 } });
  materialize(s, DAY);
  setBalance(s, 'konto', 260000, DAY);
  let tg = null;
  if (tagesgeld) {
    tg = saveAccount(s, { name: 'Tagesgeld', type: 'spar' }).id;
    setBalance(s, tg, 500000, DAY);
  }
  return { s, tg };
}
const move = (s, from, to, amount, date = DAY) => addTx(s, { type: 'transfer', accountId: from, toAccountId: to, amount, date });

test('Frei ist, was nach Miete und Sparrate wirklich auf dem Konto bleibt', () => {
  const { s } = home();
  assert.equal(free(s), 150000);
});

test('Sparrate umbuchen ändert die freie Summe nicht, mehr umbuchen senkt sie', () => {
  const { s, tg } = home();
  move(s, 'konto', tg, 30000);
  assert.equal(free(s), 150000);
  move(s, 'konto', tg, 20000);
  assert.equal(free(s), 130000);
});

test('Fall aus der Praxis: Rest vom Vormonat plus Teil vom Lohn aufs Tagesgeld, Konto liegt unter dem Lohn', () => {
  const s = withSalary(state0());
  materialize(s, DAY);
  const tg = saveAccount(s, { name: 'Tagesgeld', type: 'spar' }).id;
  setBalance(s, 'konto', 230000, '2026-01-01'); // 300 € Rest + 2.000 € Lohn
  move(s, 'konto', tg, 50000, '2026-01-02');
  assert.equal(free(s), 180000); // nicht 2.000 €
  spend(s, 1000, '2026-01-05');
  assert.equal(free(s), 179000);
});

test('Geld vom Tagesgeld zurückholen macht es wieder frei', () => {
  const { s, tg } = home();
  move(s, 'konto', tg, 30000);
  move(s, tg, 'konto', 10000);
  assert.equal(free(s), 160000);
});

test('Anschaffung aus Erspartem belastet den Monat nicht, vor und nach dem Zurückholen', () => {
  const { s, tg } = home();
  spend(s, 40000, DAY, { fund: 'reserve', categoryId: 'wohnen' });
  assert.equal(free(s), 150000);
  move(s, tg, 'konto', 40000);
  assert.equal(free(s), 150000);
});

test('Miete und Dauerauftrag: vor und nach der Buchung gleich viel frei', () => {
  const { s, tg } = home();
  saveRecurring(s, { type: 'transfer', name: 'Sparen', amount: 30000, start: '2026-01-15', accountId: 'konto', toAccountId: tg }, DAY);
  assert.equal(free(s), 150000);
  materialize(s, '2026-01-20');
  assert.equal(free(s, '2026-01-20'), 150000);
});

test('Kreditkarte zählt sofort, die spätere Abbuchung nicht noch einmal', () => {
  const { s } = home();
  const card = saveAccount(s, { name: 'Karte', type: 'kredit', cut: 1, offset: 0, debitDay: 25, debitAccount: 'konto' }).id;
  spend(s, 10000, DAY, { accountId: card });
  const before = free(s);
  assert.ok(before === 140000);
  materialize(s, '2026-01-31');
  assert.equal(ledger(s, '2026-01', '2026-01-31').free, 140000);
});

test('Geteilte Ausgabe kostet nur den eigenen Anteil, auch nach dem Ausgleich', () => {
  const { s } = home();
  const p = savePerson(s, { name: 'Alex', defaultMyPct: 50 }).id;
  spend(s, 10000, DAY, { split: { paidBy: 'me', pct: { me: 50, [p]: 50 } } });
  assert.equal(free(s), 145000);
  addTx(s, { type: 'settlement', personId: p, direction: 'in', amount: 5000, date: DAY });
  assert.equal(free(s), 145000);
});

test('Sparrate schon vor dem Eintragen überwiesen', () => {
  const { s } = home();
  setSavingsDone(s, '2026-01');
  assert.equal(free(s), 180000);
  assert.equal(validateState(s).settings.savingsDone, '2026-01');
});

test('Rest bleibt im nächsten Monat auf dem Konto frei', () => {
  const { s, tg } = home();
  move(s, 'konto', tg, 30000);
  materialize(s, '2026-02-01');
  // 1.500 € Rest + 2.000 € Lohn - 800 € Miete - 300 € Sparrate
  assert.equal(free(s, '2026-02-01', '2026-02'), 240000);
});

test('Ohne Tagesgeldkonto bleibt Zurückgelegtes auf dem Giro geschützt', () => {
  const { s } = home({ tagesgeld: false });
  assert.equal(free(s), 150000);
  materialize(s, '2026-02-01');
  assert.equal(free(s, '2026-02-01', '2026-02'), 240000);
  assert.equal(pots(s, '2026-02-01').savings, 60000);
  assert.equal(pots(s, '2026-02-01').reserve, 0);
});

test('Ohne Kontostand gilt weiter die Rechnung mit dem Lohn', () => {
  const s = withSalary(state0());
  materialize(s, DAY);
  assert.equal(ledger(s, '2026-01', DAY), null);
  assert.equal(free(s), 200000);
});

test('Gespart folgt dem Tagesgeld, Rücklagen sind ein Teil davon', () => {
  const { s, tg } = home();
  assert.deepEqual([pots(s, DAY).savings, pots(s, DAY).reserve], [530000, 0]); // inkl. 300 € noch auf dem Giro
  move(s, 'konto', tg, 30000);
  adjustPot(s, 'reserve', 200000, DAY);
  assert.deepEqual([pots(s, DAY).savings, pots(s, DAY).reserve], [330000, 200000]);
  assert.throws(() => adjustPot(s, 'savings', 1, DAY), /Tagesgeldkonto/);
  assert.throws(() => adjustPot(s, 'reserve', 99999999, DAY), /liegt nicht/);
  setBalance(s, tg, 531200, DAY); // Zinsen
  assert.equal(pots(s, DAY).savings, 331200);
  assert.equal(free(s), 150000);
});

test('Mehrere Tagesgeldkonten und Depots im Gesamtvermögen', () => {
  const { s } = home();
  for (const [name, type, value] of [['Tagesgeld 2', 'spar', 100000], ['Depot A', 'depot', 300000], ['Depot B', 'depot', 50000]]) {
    setBalance(s, saveAccount(s, { name, type }).id, value, DAY);
  }
  assert.deepEqual(wealth(s, DAY), { everyday: 260000, savings: 600000, depot: 350000, cards: 0, total: 1210000 });
  const depot = s.accounts.find((a) => a.name === 'Depot A').id;
  move(s, 'konto', depot, 30000); // ETF-Sparplan erfüllt die Sparrate
  assert.equal(free(s), 150000);
});

test('Umschläge: frei = Budgets + nicht verplant, auch mit echtem Geld und Buchung in der Zukunft', () => {
  const { s } = home();
  spend(s, 5000, '2026-01-25');
  const e = envelopes(s, '2026-01', DAY);
  assert.equal(e.free, 145000);
  assert.equal(e.free, e.inBudgets + e.buffer);
});

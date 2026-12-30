import test from 'node:test';
import assert from 'node:assert/strict';
import { state0, withSalary, spend } from './helpers.js';
import { saveRecurring, setPlan, materialize } from '../haushaltsbuch/js/core/actions.js';
import { affordability, envelopes } from '../haushaltsbuch/js/core/calc.js';

// 2.000 € Gehalt, 200 € sparen, 100 € Rücklage, 800 € Miete am 20., Budgets 300 € + 100 €
function month() {
  const state = withSalary(state0());
  saveRecurring(state, { type: 'expense', name: 'Miete', amount: 80000, start: '2026-01-20', categoryId: 'miete' }, '2026-01-01');
  setPlan(state, '2026-01', { savings: 20000, reserve: 10000, budgets: { lebensmittel: 30000, restaurant: 10000 } });
  materialize(state, '2026-01-10');
  return state;
}
const look = (state) => {
  const e = envelopes(state, '2026-01', '2026-01-10');
  assert.equal(e.free, e.inBudgets + e.buffer, 'frei = Budgets + nicht verplant');
  return { free: e.free, inBudgets: e.inBudgets, buffer: e.buffer };
};

test('Budgets sind am Monatsanfang reserviert', () => {
  const state = month();
  assert.deepEqual(look(state), { free: 90000, inBudgets: 40000, buffer: 50000 });
  assert.equal(envelopes(state, '2026-01', '2026-01-10').toAssign, 50000);
});

test('Einkauf leert den Umschlag und lässt das nicht verplante Geld in Ruhe', () => {
  const state = month();
  spend(state, 5000, '2026-01-05');
  assert.deepEqual(look(state), { free: 85000, inBudgets: 35000, buffer: 50000 });
});

test('Überzogenes Budget zieht nur den Überhang vom nicht verplanten Geld ab', () => {
  const state = month();
  spend(state, 13000, '2026-01-05', { categoryId: 'restaurant' });
  assert.deepEqual(look(state), { free: 77000, inBudgets: 30000, buffer: 47000 });
});

test('Ausgabe ohne Budget geht ganz vom nicht verplanten Geld ab', () => {
  const state = month();
  spend(state, 4000, '2026-01-05', { categoryId: 'kleidung' });
  assert.deepEqual(look(state), { free: 86000, inBudgets: 40000, buffer: 46000 });
});

test('Miete mit eigenem Budget wird nicht doppelt abgezogen, vor und nach der Buchung', () => {
  const state = month();
  setPlan(state, '2026-01', { budgets: { lebensmittel: 30000, restaurant: 10000, miete: 80000 } });
  assert.deepEqual(look(state), { free: 90000, inBudgets: 40000, buffer: 50000 });
  assert.equal(envelopes(state, '2026-01', '2026-01-10').toAssign, 50000);
  materialize(state, '2026-01-20');
  assert.deepEqual(look(state), { free: 90000, inBudgets: 40000, buffer: 50000 });
});

test('Zu hohe Budgets werden als Minus sichtbar', () => {
  const state = month();
  setPlan(state, '2026-01', { budgets: { lebensmittel: 100000 } });
  assert.deepEqual(look(state), { free: 90000, inBudgets: 100000, buffer: -10000 });
});

test('Größere Anschaffung warnt, wenn sie Budgets anknabbert', () => {
  const state = month();
  assert.equal(affordability(state, 20000, '2026-01-10').verdict, 'ja');
  const res = affordability(state, 60000, '2026-01-10');
  assert.equal(res.verdict, 'knapp');
  assert.match(res.text, /100,00.€ davon/);
});

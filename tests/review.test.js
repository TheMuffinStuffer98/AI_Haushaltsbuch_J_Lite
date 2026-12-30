import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../haushaltsbuch/js/core/model.js';
import { addTx, materialize, saveRecurring, setBalance } from '../haushaltsbuch/js/core/actions.js';
import { accountBalance } from '../haushaltsbuch/js/core/calc.js';

const salaries = (state) => state.tx.filter((t) => t.type === 'income').map((t) => t.date);
const withSalary = () => {
  const state = emptyState('2026-11-01');
  const salary = saveRecurring(state, { type: 'income', name: 'Gehalt', amount: 200000, start: '2026-11-01', categoryId: 'gehalt' }, '2026-11-01');
  materialize(state, '2026-12-30');
  return { state, salary };
};

test('Zahltag verschieben bucht das Gehalt im selben Monat nicht doppelt', () => {
  const { state, salary } = withSalary();
  saveRecurring(state, { id: salary.id, start: '2026-12-27' }, '2026-12-30');
  materialize(state, '2027-01-28');
  assert.deepEqual(salaries(state), ['2026-11-01', '2026-12-01', '2027-01-27']);
});

test('Zahltag am Monatsende zählt bei startDay 27 schon für den neuen Budgetmonat', () => {
  const { state, salary } = withSalary();
  state.settings.startDay = 27;
  saveRecurring(state, { id: salary.id, start: '2026-12-27' }, '2026-12-30');
  materialize(state, '2026-12-30');
  assert.deepEqual(salaries(state), ['2026-11-01', '2026-12-01', '2026-12-27']);
});

test('Kontostand abgleichen trifft den Stand genau und berücksichtigt spätere Buchungen', () => {
  const state = emptyState('2026-12-30');
  addTx(state, { type: 'expense', amount: 500, date: '2026-12-30', accountId: 'konto' });
  setBalance(state, 'konto', 100000, '2026-12-30');
  assert.equal(accountBalance(state, 'konto', '2026-12-30'), 100000);
  addTx(state, { type: 'expense', amount: 2500, date: '2026-12-31', accountId: 'konto' });
  assert.equal(accountBalance(state, 'konto', '2026-12-31'), 97500);
  setBalance(state, 'konto', -1000, '2026-12-31');
  assert.equal(accountBalance(state, 'konto', '2026-12-31'), -1000);
});

test('Noch nicht gebuchter Termin darf vorgezogen werden', () => {
  const state = emptyState('2026-12-30');
  const rent = saveRecurring(state, { type: 'expense', name: 'Miete', amount: 90000, start: '2027-01-05', bookedUntil: '2026-12-29' }, '2026-12-30');
  saveRecurring(state, { id: rent.id, start: '2026-12-31' }, '2026-12-30');
  assert.equal(materialize(state, '2026-12-31'), 1);
});

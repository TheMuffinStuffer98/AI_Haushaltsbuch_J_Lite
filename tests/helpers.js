// Nur erfundene Testdaten.
import { emptyState } from '../haushaltsbuch/js/core/model.js';
import { addTx } from '../haushaltsbuch/js/core/actions.js';

export const state0 = (today = '2026-01-01') => emptyState(today);

export function withSalary(state, amount = 200000, start = '2026-01-01') {
  state.recurring.push({
    id: 'gehalt1', type: 'income', name: 'Gehalt', amount, interval: 1, start, end: null, accountId: 'konto', toAccountId: null,
    categoryId: 'gehalt', fund: 'month', split: null, paused: false, cancelBy: null, bookedUntil: null, note: '',
  });
  return state;
}

export const spend = (state, amount, date, extra = {}) =>
  addTx(state, { type: 'expense', amount, date, categoryId: 'lebensmittel', ...extra });

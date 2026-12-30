import test from 'node:test';
import assert from 'node:assert/strict';
import * as actions from '../haushaltsbuch/js/core/actions.js';
import { validateState } from '../haushaltsbuch/js/core/model.js';
import { state0, spend } from './helpers.js';

const rent = (s, extra = {}) => actions.saveRecurring(s, { name: 'Miete', amount: 50000, interval: 1, start: '2026-01-31', categoryId: 'miete', ...extra });
const dates = (s) => s.tx.map((t) => t.date).sort();

test('materialize: Monatsende, keine Doppelbuchung, Gelöschtes bleibt weg', () => {
  const s = state0();
  rent(s);
  assert.equal(actions.materialize(s, '2026-04-30'), 4);
  assert.deepEqual(dates(s), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.equal(actions.materialize(s, '2026-04-30'), 0);

  actions.deleteTx(s, s.tx[1].id);
  assert.equal(actions.materialize(s, '2026-04-30'), 0);
  assert.equal(s.tx.length, 3);
});

test('materialize: Schaltjahr, Intervall, Ende, ohne Start', () => {
  const s = state0();
  rent(s, { start: '2027-11-30', interval: 3 });
  rent(s, { start: '2026-01-10', end: '2026-02-15' });
  rent(s, { start: null });
  actions.materialize(s, '2028-03-01');
  assert.deepEqual(dates(s), ['2026-01-10', '2026-02-10', '2027-11-30', '2028-02-29']);
});

test('Pause: nichts buchen, nichts nachholen', () => {
  const s = state0();
  const r = rent(s);
  actions.materialize(s, '2026-01-31');
  actions.saveRecurring(s, { id: r.id, paused: true }, '2026-02-01');
  actions.materialize(s, '2026-05-31');
  assert.equal(s.tx.length, 1);
  assert.equal(r.bookedUntil, '2026-05-31');
  actions.saveRecurring(s, { id: r.id, paused: false }, '2026-06-01');
  actions.materialize(s, '2026-06-30');
  assert.deepEqual(dates(s), ['2026-01-31', '2026-06-30']);

  // auch ohne zwischenzeitliches materialize wird nichts nachgebucht
  actions.saveRecurring(s, { id: r.id, paused: true }, '2026-07-01');
  actions.saveRecurring(s, { id: r.id, paused: false }, '2026-09-01');
  actions.materialize(s, '2026-09-01');
  assert.equal(s.tx.length, 2);
});

test('skipNext und Aufteilung in Vorlagen', () => {
  const s = state0();
  const p = actions.savePerson(s, { name: 'Alex' });
  const r = rent(s, { amount: 1001, split: { paidBy: 'me', pct: { me: 50, [p.id]: 50 } } });
  assert.equal(actions.skipNext(s, r.id), '2026-01-31');
  actions.materialize(s, '2026-02-28');
  assert.deepEqual(dates(s), ['2026-02-28']);
  assert.deepEqual(s.tx[0].split.shares, { me: 501, [p.id]: 500 });
  validateState(s);
});

test('addTx/updateTx: Prüfungen und Rückgängig', () => {
  const s = state0();
  assert.throws(() => spend(s, 0, '2026-01-02'), /Betrag/);
  assert.throws(() => spend(s, 100, '2026-13-01'), /Datum/);
  assert.throws(() => actions.addTx(s, { type: 'transfer', amount: 1, date: '2026-01-01', accountId: 'konto', toAccountId: 'konto' }), /verschieden/);
  assert.equal(s.tx.length, 0);

  const p = actions.savePerson(s, { name: 'Alex' });
  const t = spend(s, 1000, '2026-01-02', { split: { pct: { me: 70, [p.id]: 30 } } });
  const updated = actions.updateTx(s, t.id, { amount: 2000 });
  assert.deepEqual(updated.split.shares, { me: 1400, [p.id]: 600 });

  const undo = actions.deleteTx(s, t.id);
  assert.equal(s.tx.length, 0);
  undo();
  undo();
  assert.equal(s.tx.length, 1);
});

test('Konten, Kategorien, Ziele, Projekte, Personen löschen', () => {
  const s = state0();
  assert.throws(() => actions.deleteAccount(s, 'bar'));
  assert.throws(() => actions.deleteAccount(s, 'konto'), /Girokonto/);
  const card = actions.saveAccount(s, { name: 'Karte', type: 'kredit' });
  spend(s, 100, '2026-01-02', { accountId: card.id });
  actions.deleteAccount(s, card.id);
  assert.equal(s.accounts.find((a) => a.id === card.id).archived, true);

  actions.setPlan(s, '2026-01', { budgets: { kleidung: 500, lebensmittel: 1000 } });
  actions.deleteCategory(s, 'kleidung');
  actions.deleteCategory(s, 'lebensmittel');
  assert.ok(!s.categories.some((c) => c.id === 'kleidung'));
  assert.equal(s.categories.find((c) => c.id === 'lebensmittel').archived, true);
  assert.equal(s.plan.versions[0].budgets.kleidung, undefined);

  const goal = actions.saveGoal(s, { name: 'Urlaub', target: 1000 }, '2026-01-01');
  actions.allocate(s, goal.id, 500, '2026-01-01');
  actions.deleteGoal(s, goal.id);
  assert.equal(s.allocations.length, 0);

  const project = actions.saveProject(s, { name: 'Umzug', budget: 1000 });
  const t = spend(s, 100, '2026-01-03', { categoryId: 'sonstiges', projectId: project.id });
  actions.deleteProject(s, project.id);
  assert.equal(t.projectId, null);

  const p = actions.savePerson(s, { name: 'Alex' });
  spend(s, 200, '2026-01-03', { categoryId: 'sonstiges', split: { pct: { me: 50, [p.id]: 50 } } });
  assert.throws(() => actions.deletePerson(s, p.id), /Saldo/);
  actions.settle(s, p.id, {}, '2026-01-04');
  actions.deletePerson(s, p.id);
  assert.equal(s.people[0].archived, true);
  validateState(s);
});

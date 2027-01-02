import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuick, parseReceipt, guessCategory } from '../haushaltsbuch/js/core/quick.js';
import { saveAccount, saveGoal } from '../haushaltsbuch/js/core/actions.js';
import { state0, spend } from './helpers.js';

const TODAY = '2026-03-18'; // Mittwoch
const setup = () => {
  const s = state0();
  saveAccount(s, { name: 'Blaue Karte', type: 'kredit' });
  return s;
};
const parse = (text, s = setup()) => parseQuick(text, s, TODAY);
const pick = (r, keys) => Object.fromEntries(keys.map((k) => [k, r[k]]));

test('Schnelleingabe mit Datum und Karte', () => {
  const s = setup();
  const card = s.accounts.at(-1).id;
  assert.deepEqual(parse('23,50 rewe gestern karte 1', s), {
    type: 'expense', amount: 2350, payee: 'Rewe', categoryId: 'lebensmittel', date: '2026-03-17', accountId: card, toAccountId: null, fund: 'month', shared: false,
  });
  assert.equal(parse('karte 1 rewe 23,50', s).amount, 2350);
  assert.equal(parse('rewe 23,50 mit Blaue Karte', s).accountId, card);
  assert.equal(parse('5 bäcker bar').accountId, 'bar');
});

test('Abheben, gemeinsam, Einnahme, Zahlwörter', () => {
  assert.deepEqual(pick(parse('50 abgehoben'), ['type', 'amount', 'accountId', 'toAccountId']), { type: 'transfer', amount: 5000, accountId: 'konto', toAccountId: 'bar' });
  assert.deepEqual(pick(parse('gemeinsam 40 pizza'), ['amount', 'shared', 'categoryId', 'payee']), { amount: 4000, shared: true, categoryId: 'restaurant', payee: 'Pizza' });
  assert.deepEqual(pick(parse('Einnahme 100 Flohmarkt'), ['type', 'amount', 'payee', 'categoryId']), { type: 'income', amount: 10000, payee: 'Flohmarkt', categoryId: 'einnahme-sonstige' });
  assert.deepEqual(pick(parse('zwölf euro döner'), ['amount', 'payee', 'categoryId']), { amount: 1200, payee: 'Döner', categoryId: 'restaurant' });
  assert.equal(parse('12 Euro 50 bäcker').amount, 1250);
  assert.equal(parse('zwölf euro fünfzig bei Rewe').amount, 1250);
  assert.equal(parse('1.234,56 ikea').amount, 123456);
  assert.equal(parse('rewe'), null);
  assert.equal(parse(''), null);
});

test('Datum zeigt nie in die Zukunft', () => {
  assert.equal(parse('5 euro kino am 3.12.').date, '2025-12-03');
  assert.equal(parse('5 euro kino am 3.3.').date, '2026-03-03');
  assert.equal(parse('5 kino vorgestern').date, '2026-03-16');
  assert.equal(parse('5 kino montag').date, '2026-03-16');
  assert.equal(parse('5 kino 1.2.2026').date, '2026-02-01');
  assert.equal(parse('5 kino').date, TODAY);
});

test('Töpfe und Lernen aus Buchungen', () => {
  const s = setup();
  const goal = saveGoal(s, { name: 'Urlaub', target: 1000 }, TODAY);
  assert.deepEqual(pick(parse('80 euro reparatur aus Rücklagen', s), ['fund', 'payee', 'amount']), { fund: 'reserve', payee: 'Reparatur', amount: 8000 });
  assert.equal(parse('80 hotel aus Urlaub', s).fund, `goal:${goal.id}`);

  spend(s, 100, '2026-01-01', { payee: 'Rewe', categoryId: 'drogerie' });
  assert.equal(guessCategory('rewe', s), 'drogerie');
  assert.equal(parse('4 rewe', s).categoryId, 'drogerie');
  assert.equal(guessCategory('irgendwas', s), 'sonstiges');
});

test('Kassenbon', () => {
  const r = parseReceipt('REWE Markt\nHauptstr. 1\nBrot 2,49\nSUMME EUR 23,47\ngegeben 30,00\n17.03.2026 12:01', setup(), TODAY);
  assert.deepEqual(r, { amount: 2347, payee: 'Rewe', date: '2026-03-17', categoryId: 'lebensmittel', sure: false });
  assert.deepEqual(parseReceipt('', setup(), TODAY), { amount: null, payee: '', date: null, categoryId: 'sonstiges', sure: false });
});

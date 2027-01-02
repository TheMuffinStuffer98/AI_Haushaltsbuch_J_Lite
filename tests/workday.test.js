import test from 'node:test';
import assert from 'node:assert/strict';
import { state0, withSalary, spend } from './helpers.js';
import { materialize, saveRecurring, setPlan } from '../haushaltsbuch/js/core/actions.js';
import { categoryStatus, envelopes, incomeOf, moneyFlow, occurrences, suggestBudgets } from '../haushaltsbuch/js/core/calc.js';
import { addDays, isWorkday, periodOf, periodRange, ruleDay } from '../haushaltsbuch/js/core/dates.js';
import { validateState } from '../haushaltsbuch/js/core/model.js';
import { mergeReceipts, parseReceipt } from '../haushaltsbuch/js/core/quick.js';

test('Werktage kennen Wochenenden und bundesweite Feiertage', () => {
  // 2027: Karfreitag 26.3., Ostermontag 29.3., Himmelfahrt 6.5., Pfingstmontag 17.5.
  for (const d of ['2027-01-01', '2027-03-26', '2027-03-29', '2027-05-06', '2027-05-17', '2027-01-02']) assert.equal(isWorkday(d), false, d);
  for (const d of ['2027-03-25', '2027-03-30', '2026-12-31']) assert.equal(isWorkday(d), true, d);
  assert.equal(ruleDay('2026-12', 'lastWorkday'), '2026-12-31');
  assert.equal(ruleDay('2027-02', 'lastWorkday'), '2027-02-26');
  assert.equal(ruleDay('2024-03', 'lastWorkday'), '2024-03-28'); // 29.3. Karfreitag
  assert.equal(ruleDay('2027-01', 'firstWorkday'), '2027-01-04');
  assert.equal(ruleDay('2028-02', 'lastDay'), '2028-02-29');
});

test('Budgetmonat ab letztem Werktag ist lückenlos und passt zu periodOf', () => {
  let day = '2026-12-31';
  for (let key = '2027-01', i = 0; i < 48; i++) {
    const { from, to } = periodRange(key, 'lastWorkday');
    assert.equal(from, day);
    for (const d of [from, to]) assert.equal(periodOf(d, 'lastWorkday'), key);
    day = addDays(to, 1);
    key = periodOf(day, 'lastWorkday');
  }
});

test('Gehalt am letzten Werktag: genau eins pro Budgetmonat', () => {
  const s = state0('2026-12-31');
  s.settings.startDay = 'lastWorkday';
  saveRecurring(s, { type: 'income', name: 'Gehalt', amount: 200000, start: '2026-12-31', rule: 'lastWorkday', categoryId: 'gehalt' }, '2026-12-31');
  assert.deepEqual(occurrences(s.recurring[0], '2027-04-30'), ['2026-12-31', '2027-01-29', '2027-02-26', '2027-03-31', '2027-04-30']);
  materialize(s, '2027-01-02');
  for (const key of ['2027-01', '2027-02', '2027-03', '2027-12']) assert.equal(incomeOf(s, key), 200000, key);
  const copy = validateState(s);
  assert.equal(copy.settings.startDay, 'lastWorkday');
  assert.equal(copy.recurring[0].rule, 'lastWorkday');
});

test('Umstellung vom 1. auf den letzten Werktag bucht nicht doppelt', () => {
  const s = withSalary(state0('2027-01-01'), 200000, '2027-01-01');
  materialize(s, '2027-01-02');
  s.settings.startDay = 'lastWorkday';
  saveRecurring(s, { ...s.recurring[0], rule: 'lastWorkday' }, '2027-01-02');
  materialize(s, '2027-01-02');
  for (const key of ['2027-01', '2027-02', '2027-03']) assert.equal(incomeOf(s, key), 200000, key);
});

test('Abo in "Sonstiges" überzieht das Budget nicht, sondern zählt zu den Fixkosten', () => {
  const s = withSalary(state0());
  saveRecurring(s, { type: 'expense', name: 'Abo', amount: 8000, start: '2026-01-20', categoryId: 'sonstiges' }, '2026-01-01');
  setPlan(s, '2026-01', { budgets: { sonstiges: 5000 } });
  materialize(s, '2026-01-02');
  const look = (today) => {
    const r = categoryStatus(s, '2026-01').find((x) => x.category.id === 'sonstiges');
    const e = envelopes(s, '2026-01', today);
    const f = moneyFlow(s, '2026-01', today);
    assert.equal(f.sources.reduce((a, x) => a + x.amount, 0), f.total);
    return [r.left, e.inBudgets, e.free, e.toAssign, f.uses.find((u) => u.id === 'fix').amount];
  };
  assert.deepEqual(look('2026-01-02'), [5000, 5000, 192000, 187000, 8000]);
  materialize(s, '2026-01-20');
  assert.deepEqual(look('2026-01-20'), [5000, 5000, 192000, 187000, 8000]);
  spend(s, 1000, '2026-01-20', { categoryId: 'sonstiges' });
  assert.deepEqual(look('2026-01-20'), [4000, 4000, 191000, 187000, 8000]);
  assert.deepEqual(suggestBudgets(s, '2026-02-10'), { sonstiges: 1000 });
});

test('Kassenbon: Endbetrag statt Zwischensumme, Steuer oder Rückgeld', () => {
  const s = state0();
  const amount = (text) => parseReceipt(text, s, '2026-01-10').amount;
  assert.equal(amount('EDEKA\nZwischensumme 18,40\nRabatt -1,00\nSUMME EUR 17,40\nGegeben BAR 20,00\nRückgeld 2,60'), 1740);
  assert.equal(amount('REWE\nSUNME EUR 23,58\nGeg. Mastercard EUR 23,58\nGesamtbetrag 21,20 2,38 23,58'), 2358);
  assert.equal(amount('Lidl\nzu zahlen 9,87\nMwSt 7% 0,65\nSumme 9,22 0,65 9,87'), 987);
  assert.equal(amount('dm\nSUMME EUR\n12,35\nKartenzahlung 12,35'), 1235);
  assert.equal(amount('Shell\nSuper E10 45,02\nGesamtbetrag inkl. MwSt 45,02'), 4502);
  assert.equal(amount('ALDI SÜD\nBrot 1,99\nKarte 7,48\nSumme MwSt 0,49'), 748);
});

test('Kassenbon: Betrag gilt als sicher, wenn er zweimal dasteht', () => {
  const sure = (text) => parseReceipt(text, state0(), '2026-01-10').sure;
  assert.equal(sure('REWE\nSUMME EUR 23,58\nMastercard EUR 23,58'), true);
  assert.equal(sure('REWE\nSUMME EUR 23,58\nMastercard EUR 28,58'), false);
});

test('Kassenbon: zwei gleiche Lesungen schlagen eine abweichende', () => {
  const read = (amount, extra) => ({ amount, payee: '', date: null, categoryId: 'sonstiges', sure: false, ...extra });
  const r = mergeReceipts([read(2185, { payee: 'Dm' }), read(2785), read(2785, { date: '2026-01-01' })]);
  assert.deepEqual([r.amount, r.sure, r.payee, r.date], [2785, true, 'Dm', '2026-01-01']);
  assert.equal(mergeReceipts([read(2185), read(2785), read(null)]).sure, false);
  assert.equal(mergeReceipts([read(null)]).amount, null);
});

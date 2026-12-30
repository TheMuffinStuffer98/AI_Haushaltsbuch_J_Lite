import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMoney, fmt, toInput, splitShares, pctByIncome } from '../haushaltsbuch/js/core/money.js';
import { addMonths, addDays, diffDays, periodOf, periodRange, shiftPeriod, periodLabel, weekRange, today } from '../haushaltsbuch/js/core/dates.js';

test('parseMoney: deutsche und englische Schreibweisen', () => {
  const cases = {
    '1.234,56': 123456, '12,5': 1250, '12.50': 1250, '7': 700, '1.234': 123400, '1.234.567': 123456700, '1,234.56': 123456,
    '12,50 €': 1250, ' 3 Euro': 300, '0,05': 5, ',5': 50, '-5': -500, '12,-': 1200, '0': 0,
  };
  for (const [input, cents] of Object.entries(cases)) assert.equal(parseMoney(input), cents, input);
  for (const bad of ['', 'abc', '1,234', '12,345', '1.23.4', null, undefined, '5 6x']) assert.equal(parseMoney(bad), null, String(bad));
});

test('fmt und toInput', () => {
  assert.equal(fmt(123456).replace(/\s/g, ' '), '1.234,56 €');
  assert.equal(fmt(500, { sign: true }).replace(/\s/g, ' '), '+5,00 €');
  assert.equal(fmt(123456, { round: true }).replace(/\s/g, ' '), '1.235 €');
  assert.equal(toInput(1250), '12,50');
  assert.equal(toInput(-5), '-0,05');
  assert.equal(toInput(null), '');
});

test('splitShares: Summe exakt, größter Rest', () => {
  assert.deepEqual(splitShares(1001, { me: 50, p1: 50 }), { me: 501, p1: 500 });
  assert.deepEqual(splitShares(100, { me: 1, a: 1, b: 1 }), { me: 34, a: 33, b: 33 });
  assert.deepEqual(splitShares(1000, { me: 66, p: 34 }), { me: 660, p: 340 });
  assert.throws(() => splitShares(100, {}));
  assert.equal(pctByIncome(3000, 1000), 75);
  assert.equal(pctByIncome(0, 0), 50);
});

test('Monatsende und Schaltjahr', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-01-31', 2), '2026-03-31');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2028-02-29', 12), '2029-02-28');
  assert.equal(addMonths('2026-11-15', 3), '2027-02-15');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(diffDays('2026-03-28', '2026-03-30'), 2); // Zeitumstellung egal
});

test('Perioden mit startDay 1, 10, 27 und Jahreswechsel', () => {
  assert.equal(periodOf('2026-03-31', 1), '2026-03');
  assert.deepEqual(periodRange('2026-02', 1), { from: '2026-02-01', to: '2026-02-28' });

  assert.equal(periodOf('2026-03-09', 10), '2026-02');
  assert.equal(periodOf('2026-03-10', 10), '2026-03');
  assert.equal(periodOf('2027-01-05', 10), '2026-12');
  assert.deepEqual(periodRange('2026-02', 10), { from: '2026-02-10', to: '2026-03-09' });

  assert.equal(periodOf('2026-09-26', 27), '2026-09');
  assert.equal(periodOf('2026-09-27', 27), '2026-10');
  assert.equal(periodOf('2026-12-27', 27), '2027-01');
  assert.deepEqual(periodRange('2026-10', 27), { from: '2026-09-27', to: '2026-10-26' });
  assert.deepEqual(periodRange('2027-01', 27), { from: '2026-12-27', to: '2027-01-26' });
  assert.deepEqual(periodRange('2026-03', 28), { from: '2026-02-28', to: '2026-03-27' });

  assert.equal(shiftPeriod('2026-12', 1), '2027-01');
  assert.equal(shiftPeriod('2026-01', -1), '2025-12');
  assert.equal(periodLabel('2026-03'), 'März 2026');
  assert.deepEqual(weekRange('2026-03-18'), { from: '2026-03-16', to: '2026-03-22' });
  assert.deepEqual(weekRange('2026-03-22'), { from: '2026-03-16', to: '2026-03-22' });
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
});

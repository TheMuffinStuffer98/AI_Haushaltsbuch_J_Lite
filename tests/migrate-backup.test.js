import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateV1, isV1, isV2 } from '../haushaltsbuch/js/core/migrate.js';
import { exportBackup, importBackup, encrypt, toCSV } from '../haushaltsbuch/js/core/backup.js';
import { materialize } from '../haushaltsbuch/js/core/actions.js';
import { accountBalance, pots, summary } from '../haushaltsbuch/js/core/calc.js';
import { validateState } from '../haushaltsbuch/js/core/model.js';
import { state0, spend } from './helpers.js';

const PHOTO = 'data:image/jpeg;base64,QUJD';
const entry = (id, extra) => ({ id, amount: 10, merchant: 'Testladen', category: 'Lebensmittel', date: '2026-03-02', note: '', photo: null, created: 1, fromReserve: false, pay: 'konto', ...extra });
const rentEntry = (id, occDate) => entry(id, { kind: 'fixed', fixedId: 'f1', occDate, date: occDate, amount: 500, category: 'Wohnen' });

const oldData = () => ({
  categories: ['Lebensmittel', 'Wohnen', 'Haustier'],
  budgets: { total: 0, byCat: { Lebensmittel: 250.5, Haustier: 0 } },
  plan: {
    income: 2000, savings: 200, reserve: 100, start: '2026-01', savingsStart: 50, reserveStart: 10,
    fixed: [
      { id: 'f1', name: 'Testmiete', amount: 500, interval: 1, due: '2026-01-31', pay: 'konto', category: 'Wohnen' },
      { id: 'f2', name: 'Testbeitrag', amount: 12.99, interval: 12, due: '2026-06-15', pay: 'k2' },
    ],
  },
  entries: [
    entry('e1', { amount: 19.99 }), // ohne kind
    entry('e2', { kind: 'expense', pay: 'bar', amount: 30, photo: PHOTO }),
    entry('e3', { kind: 'expense', pay: 'gibtsnicht', fromReserve: true, amount: 5 }),
    entry('e4', { kind: 'withdraw', pay: 'k2', amount: 100 }),
    entry('e5', { kind: 'withdraw', pay: 'bar', amount: 20 }),
    entry('e6', { amount: 'kaputt' }),
    entry('e7', { amount: 0 }),
    rentEntry('r1', '2026-01-31'),
    rentEntry('r2', '2026-03-03'), // Drift der alten App: steht für Februar
    rentEntry('r3', '2026-04-03'), // steht für März
  ],
  fixedSkip: [],
  adjust: [{ id: 'a1', pot: 'reserve', amount: -12.34, date: '2026-02-01', note: 'Abgleich' }],
  months: { '2026-02': { savings: 0, extras: [{ id: 'x1', label: 'Bonus', amount: 150 }] } },
  cards: [{ id: 'konto', name: 'Girokonto', type: 'konto' }, { id: 'k2', name: 'Karte 2', type: 'kredit', cut: 8, offset: 1 }],
  settings: { defaultPay: 'konto', withdrawCard: 'k2', cashStart: 50, speak: true },
  notes: [{ id: 'n' }], contacts: [{}, {}], reminders: [], events: [],
});

test('Migration: Entry-Arten, Konten, Plan', () => {
  const { state, photos, report } = migrateV1(oldData(), '2026-04-15');
  validateState(state);
  assert.equal(report.skipped, 2);
  assert.equal(report.entries, 8);
  assert.equal(report.recurring, 2);
  assert.deepEqual(report.dropped, { notes: 1, reminders: 0, events: 0, contacts: 2 });

  const tx = Object.fromEntries(state.tx.map((t) => [t.id, t]));
  assert.equal(tx.e1.type, 'expense');
  assert.equal(tx.e1.amount, 1999);
  assert.equal(tx.e1.payee, 'Testladen');
  assert.equal(tx.e2.accountId, 'bar');
  assert.equal(photos[tx.e2.photoId], PHOTO);
  assert.equal(tx.e3.accountId, 'konto');
  assert.equal(tx.e3.fund, 'reserve');
  assert.deepEqual([tx.e4.type, tx.e4.accountId, tx.e4.toAccountId], ['transfer', 'k2', 'bar']);
  assert.deepEqual([tx.e5.accountId, tx.e5.toAccountId], ['konto', 'bar']);
  assert.equal(tx.r1.recurringId, 'f1');
  assert.deepEqual([tx.x1.type, tx.x1.amount, tx.x1.date], ['income', 15000, '2026-02-01']);

  const card = state.accounts.find((a) => a.id === 'k2');
  assert.deepEqual([card.type, card.cut, card.offset, card.debitDay, card.debitAccount], ['kredit', 8, 1, 28, 'konto']);
  assert.equal(state.accounts.find((a) => a.id === 'konto').opening, null);
  // 50 Start + 100 + 20 abgehoben - 30 bar bezahlt
  assert.equal(accountBalance(state, 'bar', '2026-04-15'), 14000);
  assert.equal(state.settings.withdrawAccount, 'k2');

  const pet = state.categories.find((c) => c.name === 'Haustier');
  assert.equal(pet.group, 'wunsch');
  assert.equal(state.categories.find((c) => c.name === 'Wohnen').group, 'fix');
  assert.deepEqual(state.plan.versions, [{ from: '2026-01', savings: 20000, reserve: 10000, budgets: { lebensmittel: 25050 } }]);
  assert.deepEqual(state.plan.overrides, { '2026-02': { savings: 0 } });
  assert.equal(state.plan.savingsStart, 5000);
  assert.equal(state.adjust[0].amount, -1234);
  const salary = state.recurring.find((r) => r.type === 'income');
  assert.deepEqual([salary.name, salary.amount, salary.start], ['Gehalt', 200000, '2026-01-01']);
});

test('Migration: Drift-Fall bucht nichts doppelt', () => {
  const { state } = migrateV1(oldData(), '2026-04-15');
  assert.equal(state.recurring.find((r) => r.id === 'f1').bookedUntil, '2026-04-03');
  assert.equal(state.recurring.find((r) => r.id === 'f2').bookedUntil, null);
  const rents = () => state.tx.filter((t) => t.recurringId === 'f1').map((t) => t.date).sort();
  materialize(state, '2026-04-15');
  assert.equal(rents().length, 3);
  materialize(state, '2026-05-31');
  assert.deepEqual(rents(), ['2026-01-31', '2026-03-03', '2026-04-03', '2026-04-30', '2026-05-31']);
  // Gehalt ist rückwirkend ab Planstart gebucht
  assert.equal(summary(state, '2026-01', '2026-05-31').income, 200000);
  assert.equal(summary(state, '2026-02', '2026-05-31').income, 215000);
  assert.ok(Number.isSafeInteger(pots(state, '2026-05-31').reserve));
});

test('Migration: fehlende Felder und leere Stände', () => {
  for (const old of [{ entries: [] }, { plan: {} }, { entries: [{ amount: 3, date: '2026-01-05' }] }, { entries: [], plan: { fixed: [{ name: 'X', amount: 1 }] } }]) {
    const { state } = migrateV1(old, '2026-04-15');
    validateState(state);
    materialize(state, '2026-04-15');
    assert.ok(state.accounts.some((a) => a.id === 'bar'));
  }
  assert.equal(migrateV1({ entries: [{ amount: 3, date: '2026-01-05' }] }, '2026-04-15').state.plan.start, '2026-01');
  assert.equal(isV1({ foo: 1 }), false);
  assert.equal(isV2(state0()), true);
  assert.equal(isV1(state0()), false);
  assert.throws(() => migrateV1({ foo: 1 }, '2026-04-15'));
});

const sample = () => {
  const s = state0();
  spend(s, 1234, '2026-01-02', { payee: 'Ärger & Söhne', photoId: 'p1' });
  return s;
};

test('Backup ohne Passwort', async () => {
  const state = sample();
  const text = exportBackup(state, { p1: PHOTO, p2: 'data:image/svg+xml;base64,QUJD', p3: 'https://example.invalid/x.png' });
  const result = await importBackup(text);
  assert.deepEqual(result.state, validateState(state));
  assert.deepEqual(result.photos, { p1: PHOTO });
  assert.equal(result.report.rejectedPhotos, 2);
});

test('Backup mit Passwort', async () => {
  const state = sample();
  const file = await encrypt(exportBackup(state, { p1: PHOTO }), 'geheim-ü');
  const head = JSON.parse(file);
  assert.equal(head.encrypted, 1);
  assert.equal(head.kdf.iterations, 600000);
  assert.ok(!file.includes('Söhne'));
  const result = await importBackup(file, 'geheim-ü');
  assert.deepEqual(result.state, validateState(state));
  assert.deepEqual(result.photos, { p1: PHOTO });
  await assert.rejects(importBackup(file), { code: 'PASSWORD' });
  await assert.rejects(importBackup(file, 'falsch'), { code: 'PASSWORD', message: /Passwort/ });
});

test('Import: altes Format und Unsinn', async () => {
  const result = await importBackup(JSON.stringify(oldData()), undefined, '2026-04-15');
  assert.equal(result.state.schema, 2);
  assert.equal(result.report.entries, 8);
  await assert.rejects(importBackup('kein json'), /gültige Backup-Datei/);
  await assert.rejects(importBackup('{"a":1}'), /gültige Backup-Datei/);
});

test('CSV: Formeln entschärft, Semikolon, BOM', () => {
  const s = state0();
  for (const [i, payee] of ['=HYPERLINK("x")', '+1', '-1', '@sum', ' =1', 'a;b'].entries()) spend(s, 100 + i, '2026-01-02', { payee, note: payee });
  s.tx[0].note = '  =2';
  const csv = toCSV(s);
  assert.ok(csv.includes("'  =2"));
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  for (const safe of ["'+1", "'-1", "'@sum", "'=1", '"a;b"']) assert.ok(csv.includes(safe), safe);
  assert.ok(csv.includes('-1,00'));
  assert.equal(csv.trim().split('\r\n').length, 7);
});

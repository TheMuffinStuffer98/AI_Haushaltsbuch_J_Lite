import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeIDB } from './fake-idb.js';
import { state0, spend } from './helpers.js';

const V1 = JSON.stringify({ entries: [{ id: 'e1', amount: 4, date: '2026-01-05', photo: 'data:image/png;base64,QUJD' }] });
let instance = 0;

/** Frisches Modul + frische Datenbank je Test. */
async function setup({ local = {}, getItemThrows = false } = {}) {
  const fake = createFakeIDB();
  globalThis.indexedDB = fake.indexedDB;
  const storage = { ...local };
  globalThis.localStorage = {
    getItem: (k) => {
      if (getItemThrows) throw new Error('gesperrt');
      return storage[k] ?? null;
    },
    setItem: () => assert.fail('localStorage darf nicht beschrieben werden'),
    removeItem: () => assert.fail('alter Schlüssel darf nie gelöscht werden'),
  };
  const store = await import(`../haushaltsbuch/js/store.js?test=${instance++}`);
  await store.openStore();
  return { store, fake, storage };
}

const withTx = (amount) => {
  const s = state0();
  spend(s, amount, '2026-01-02');
  return s;
};

test('neu, speichern, wieder laden; letzter Stand gewinnt', async () => {
  const { store } = await setup();
  assert.equal((await store.loadState()).status, 'new');
  await Promise.all([store.save(withTx(1)), store.save(withTx(2)), store.save(withTx(3))]);
  const loaded = await store.loadState();
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.state.tx[0].amount, 3);
});

test('vor dem Laden wird nichts geschrieben', async () => {
  const { store } = await setup();
  await assert.rejects(store.save(state0()), /gesperrt/);
});

test('Migration aus localStorage, alter Schlüssel bleibt', async () => {
  const { store, storage } = await setup({ local: { 'assistent.v1': V1 } });
  const first = await store.loadState();
  assert.equal(first.status, 'migrated');
  assert.equal(first.report.entries, 1);
  assert.equal(Object.keys(await store.allPhotos()).length, 1);
  assert.equal((await store.loadState()).status, 'ok');
  assert.equal(storage['assistent.v1'], V1);

  await store.wipe();
  assert.equal((await store.loadState()).status, 'new', 'nach dem Löschen nicht erneut migrieren');
});

test('kaputte Daten: corrupt, nie überschreiben', async () => {
  for (const options of [{ local: { 'assistent.v1': '{kaputt' } }, { local: { 'assistent.v1': '{"x":1}' } }, { getItemThrows: true }]) {
    const { store, fake } = await setup(options);
    assert.equal((await store.loadState()).status, 'corrupt');
    await assert.rejects(store.save(state0()), /gesperrt/);
    assert.equal(fake.data.get('kv').size, 0);
  }

  const { store, fake } = await setup();
  await store.loadState();
  fake.data.get('kv').set('state', { schema: 2, tx: 'nein' });
  const result = await store.loadState();
  assert.equal(result.status, 'corrupt');
  assert.ok(result.error);
  await assert.rejects(store.save(state0()), /gesperrt/);
  assert.equal(fake.data.get('kv').get('state').tx, 'nein');

  await store.replaceAll(withTx(5), {});
  assert.equal(fake.data.get('kv').get('defekt').tx, 'nein');
  await store.save(withTx(6));
  assert.equal((await store.loadState()).state.tx[0].amount, 6);
});

test('Lesefehler und Schreibfehler', async () => {
  const { store, fake } = await setup();
  await store.loadState();
  await store.save(withTx(1));
  fake.fail.commit = true;
  await assert.rejects(store.save(withTx(2)), /Speicher voll/);
  fake.fail.commit = false;
  await store.save(withTx(3));
  fake.fail.read = true;
  assert.equal((await store.loadState()).status, 'corrupt');
  await assert.rejects(store.save(withTx(4)), /gesperrt/);
  assert.equal(fake.data.get('kv').get('state').tx[0].amount, 3);
});

test('Tages-Schnappschuss vor der ersten Änderung, Ersetzen und Fotos', async () => {
  const { store, fake } = await setup();
  await store.loadState();
  await store.save(withTx(1));
  await store.save(withTx(2));
  await store.save(withTx(3));
  let list = await store.listSnapshots();
  assert.equal(list.length, 1);
  assert.equal((await store.loadSnapshot(list[0].id)).tx[0].amount, 1);

  // ältere Tage: höchstens 7 behalten
  for (let d = 1; d <= 9; d++) fake.data.get('snapshots').set(`2020-01-0${d}`, { id: `2020-01-0${d}`, kind: 'daily', date: `2020-01-0${d}`, createdAt: d, state: withTx(d) });
  fake.data.get('snapshots').delete(list[0].id);
  await store.save(withTx(4));
  assert.equal((await store.listSnapshots()).filter((s) => s.kind === 'daily').length, 7);

  await store.putPhoto('p1', 'data:image/webp;base64,QUJD');
  await assert.rejects(store.putPhoto('p2', 'data:text/html;base64,QUJD'));
  assert.equal(await store.getPhoto('p1'), 'data:image/webp;base64,QUJD');
  await store.replaceAll(withTx(9), { p3: 'data:image/png;base64,QUJD' });
  assert.equal(await store.getPhoto('p1'), null);
  assert.deepEqual(Object.keys(await store.allPhotos()), ['p3']);
  list = await store.listSnapshots();
  assert.ok(list.some((s) => s.kind === 'replace'));
  await store.deletePhoto('p3');
  assert.equal(await store.getPhoto('p3'), null);
  assert.equal(await store.requestPersist(), false);
});

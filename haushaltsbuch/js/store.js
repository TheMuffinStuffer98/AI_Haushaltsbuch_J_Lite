// Speicherung in IndexedDB mit Schutz vor Datenverlust.
import { today as localToday } from './core/dates.js';
import { emptyState, validateState } from './core/model.js';
import { PHOTO_PATTERN, isV1, migrateV1 } from './core/migrate.js';

const DB_NAME = 'haushaltsbuch';
const DB_VERSION = 1;
const STORES = ['kv', 'photos', 'snapshots'];
const V1_KEY = 'assistent.v1'; // wird nur gelesen, nie verändert
const KEEP_DAILY = 7;
const KEEP_MANUAL = 3;

let dbPromise = null;
let writable = false; // erst nach erfolgreichem Laden (oder bewusstem Ersetzen)
let queue = Promise.resolve();
let versionChangeHandler = null;

/* ---------- IndexedDB-Grundlagen ---------- */

function connect() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let settled = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, name === 'snapshots' ? { keyPath: 'id' } : undefined);
      }
    };
    request.onblocked = () => {
      settled = true;
      reject(new Error('Die App ist noch in einem anderen Fenster geöffnet. Bitte schließe es und lade neu.'));
    };
    request.onerror = () => {
      settled = true;
      reject(request.error);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        // Neuere App-Version in anderem Fenster: freigeben und nichts mehr schreiben
        db.close();
        dbPromise = null;
        writable = false;
        versionChangeHandler?.();
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
  }).catch((error) => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
}

const result = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Führt work in EINER Transaktion aus und wartet auf deren Abschluss. */
async function transaction(stores, mode, work) {
  const db = await connect();
  const tx = db.transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Speichern abgebrochen.'));
    tx.onerror = () => {};
  });
  let value;
  try {
    value = await work((name) => tx.objectStore(name));
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // bereits beendet
    }
    done.catch(() => {});
    throw error;
  }
  await done;
  return value;
}

function enqueue(job) {
  const next = queue.then(job);
  queue = next.catch(() => {});
  return next;
}

function assertWritable() {
  if (!writable) throw new Error('Speichern ist gesperrt, weil die vorhandenen Daten nicht gelesen werden konnten.');
}

/* ---------- Schnappschüsse ---------- */

async function pruneSnapshots(store) {
  const all = await result(store('snapshots').getAll());
  const newestFirst = all.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  const daily = newestFirst.filter((s) => s.kind === 'daily');
  const manual = newestFirst.filter((s) => s.kind !== 'daily');
  for (const old of [...daily.slice(KEEP_DAILY), ...manual.slice(KEEP_MANUAL)]) store('snapshots').delete(old.id);
}

const snapshot = (id, kind, state) => ({ id, kind, date: id.slice(0, 10), createdAt: Date.now(), state });

/* ---------- Öffentliche Funktionen ---------- */

export async function openStore({ onVersionChange } = {}) {
  versionChangeHandler = onVersionChange ?? versionChangeHandler;
  try {
    await connect();
  } catch {
    // loadState meldet den Fehler als 'corrupt'
  }
  return { loadState, save, listSnapshots, loadSnapshot, putPhoto, getPhoto, deletePhoto, allPhotos, replaceAll, wipe, requestPersist };
}

const corrupt = (error, raw) => ({ status: 'corrupt', state: null, error, raw });

export async function loadState() {
  writable = false;
  let stored;
  let handled;
  try {
    [stored, handled] = await transaction(['kv'], 'readonly', (store) =>
      Promise.all([result(store('kv').get('state')), result(store('kv').get('v1handled'))]));
  } catch (error) {
    return corrupt(error);
  }

  if (stored !== undefined) {
    try {
      const state = validateState(stored);
      writable = true;
      return { status: 'ok', state };
    } catch (error) {
      return corrupt(error, stored);
    }
  }

  let raw = null;
  if (!handled) {
    try {
      raw = globalThis.localStorage?.getItem(V1_KEY) ?? null;
    } catch (error) {
      return corrupt(error);
    }
  }
  if (raw === null) {
    writable = true;
    return { status: 'new', state: emptyState(localToday()) };
  }

  try {
    const old = JSON.parse(raw);
    if (!isV1(old)) throw new Error('Die Daten der alten App haben ein unbekanntes Format.');
    const { state, photos, report } = migrateV1(old, localToday());
    await transaction(['kv', 'photos'], 'readwrite', (store) => {
      store('kv').put(state, 'state');
      store('kv').put(true, 'v1handled');
      for (const [id, url] of Object.entries(photos)) store('photos').put(url, id);
    });
    writable = true;
    return { status: 'migrated', state, report };
  } catch (error) {
    return corrupt(error, raw);
  }
}

/** Speichert den Zustand. Aufrufe laufen nacheinander; der letzte Stand gewinnt. */
export async function save(state) {
  assertWritable();
  const copy = validateState(state); // Kopie zum Zeitpunkt des Aufrufs
  return enqueue(async () => {
    assertWritable();
    const date = localToday();
    await transaction(['kv', 'snapshots'], 'readwrite', async (store) => {
      // Vor der ersten Änderung des Tages den bisherigen Stand sichern
      const [existing, previous] = await Promise.all([
        result(store('snapshots').get(date)),
        result(store('kv').get('state')),
      ]);
      if (!existing && previous !== undefined) {
        store('snapshots').put(snapshot(date, 'daily', previous));
        await pruneSnapshots(store);
      }
      store('kv').put(copy, 'state');
    });
  });
}

export async function listSnapshots() {
  const all = await transaction(['snapshots'], 'readonly', (store) => result(store('snapshots').getAll()));
  return all
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(({ id, date, kind, createdAt, state }) => ({ id, date, kind, createdAt, count: state?.tx?.length ?? 0 }));
}

export async function loadSnapshot(id) {
  const entry = await transaction(['snapshots'], 'readonly', (store) => result(store('snapshots').get(id)));
  if (!entry) throw new Error('Diese Sicherung gibt es nicht mehr.');
  return validateState(entry.state);
}

export async function putPhoto(id, dataURL) {
  assertWritable();
  if (!PHOTO_PATTERN.test(dataURL)) throw new Error('Dieses Bildformat wird nicht unterstützt.');
  return enqueue(() => transaction(['photos'], 'readwrite', (store) => {
    store('photos').put(dataURL, id);
  }));
}

export async function getPhoto(id) {
  return (await transaction(['photos'], 'readonly', (store) => result(store('photos').get(id)))) ?? null;
}

export async function deletePhoto(id) {
  assertWritable();
  return enqueue(() => transaction(['photos'], 'readwrite', (store) => {
    store('photos').delete(id);
  }));
}

/** Entfernt Fotos, die weder im aktuellen Stand noch in einem Schnappschuss vorkommen. */
export async function prunePhotos(state) {
  assertWritable();
  return enqueue(() => transaction(['photos', 'snapshots'], 'readwrite', async (store) => {
    const [keys, snapshots] = await Promise.all([result(store('photos').getAllKeys()), result(store('snapshots').getAll())]);
    const used = new Set([state, ...snapshots.map((s) => s.state)].flatMap((s) => (s?.tx ?? []).map((t) => t.photoId)));
    for (const key of keys) if (!used.has(key)) store('photos').delete(key);
  }));
}

export async function allPhotos() {
  return transaction(['photos'], 'readonly', async (store) => {
    const [keys, values] = await Promise.all([result(store('photos').getAllKeys()), result(store('photos').getAll())]);
    return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  });
}

/** Ersetzt alles atomar (Import, Wiederherstellen). Hebt auch die Schreibsperre auf. */
export async function replaceAll(state, photos = {}) {
  const copy = validateState(state);
  const entries = Object.entries(photos).filter(([, url]) => PHOTO_PATTERN.test(url));
  return enqueue(async () => {
    await transaction(STORES, 'readwrite', async (store) => {
      const previous = await result(store('kv').get('state'));
      if (previous !== undefined) {
        try {
          validateState(previous);
          store('snapshots').put(snapshot(`${localToday()}_${Date.now()}`, 'replace', previous));
          await pruneSnapshots(store);
        } catch {
          // Unlesbaren Stand trotzdem aufheben, zur manuellen Rettung
          store('kv').put(previous, 'defekt');
        }
      }
      store('photos').clear();
      for (const [id, url] of entries) store('photos').put(url, id);
      store('kv').put(copy, 'state');
      store('kv').put(true, 'v1handled');
    });
    writable = true;
  });
}

/** Löscht alle Daten der App. Der alte localStorage-Eintrag bleibt, wird aber nicht erneut übernommen. */
export async function wipe() {
  return enqueue(async () => {
    await transaction(STORES, 'readwrite', (store) => {
      for (const name of STORES) store(name).clear();
      store('kv').put(true, 'v1handled');
    });
    writable = true;
  });
}

export async function requestPersist() {
  try {
    return (await globalThis.navigator?.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

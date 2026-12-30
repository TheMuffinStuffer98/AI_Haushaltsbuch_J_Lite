// Kleines IndexedDB im Speicher, gerade genug für store.js.
export function createFakeIDB() {
  const data = new Map(); // Storename -> Map
  const fail = { read: false, commit: false };
  const later = (fn) => setImmediate(fn);

  function transaction(names) {
    const staged = new Map(names.map((n) => [n, new Map(data.get(n))]));
    let pending = 0;
    let finished = false;
    const tx = {
      error: null,
      abort() {
        finished = true;
        later(() => tx.onabort?.());
      },
      objectStore(name) {
        const store = staged.get(name);
        const run = (operation) => {
          const request = {};
          pending++;
          later(() => {
            pending--;
            if (finished) return;
            try {
              request.result = operation();
              request.onsuccess?.();
            } catch (error) {
              request.error = error;
              request.onerror?.();
            }
            later(commit);
          });
          return request;
        };
        const read = (operation) => run(() => {
          if (fail.read) throw new Error('Lesefehler');
          return structuredClone(operation());
        });
        const sortedKeys = () => [...store.keys()].sort();
        return {
          get: (key) => read(() => store.get(key)),
          getAll: () => read(() => sortedKeys().map((k) => store.get(k))),
          getAllKeys: () => read(() => sortedKeys()),
          put: (value, key) => {
            const copy = structuredClone(value);
            return run(() => void store.set(key ?? copy.id, copy));
          },
          delete: (key) => run(() => void store.delete(key)),
          clear: () => run(() => void store.clear()),
        };
      },
    };
    function commit() {
      if (finished || pending) return;
      finished = true;
      if (fail.commit) {
        tx.error = new Error('Speicher voll');
        tx.onabort?.();
        return;
      }
      for (const [name, map] of staged) data.set(name, map);
      tx.oncomplete?.();
    }
    return tx;
  }

  const db = {
    objectStoreNames: { contains: (name) => data.has(name) },
    createObjectStore: (name) => data.set(name, new Map()),
    transaction,
    close() {},
  };
  const indexedDB = {
    open() {
      const request = { result: db };
      later(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  };
  return { indexedDB, data, fail };
}

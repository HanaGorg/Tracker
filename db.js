// db.js: the lists' storage, using IndexedDB (the browser's built-in database).
//
// Think of it as a filing cabinet:
//   - one "drawer" (object store) per list: anime, films, series, games
//   - one "folder" (record) per entry, labeled by its `id`
//
// IndexedDB answers "a moment later", so every function here returns a Promise:
// use it like `const films = await dbGetAll("films");`.

const DB_NAME = "myTrackerDB";
const DB_VERSION = 1; // raise this (and add steps below) if the structure ever changes
const LIST_STORES = ["anime", "films", "series", "games"];

let dbPromise = null; // the database is opened once and then reused

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      // Runs only the first time (or when DB_VERSION goes up): build the drawers.
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of LIST_STORES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: "id" }); // each entry's `id` is its label
          }
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

// Run one action on one drawer and wait until it is safely saved.
// A "transaction" is all-or-nothing: either the whole change is saved, or none of it.
async function dbRun(store, mode, action) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// All entries of one list, e.g. dbGetAll("films").
function dbGetAll(store) {
  return dbRun(store, "readonly", (s) => s.getAll());
}

// Add a new entry, or replace the one with the same id.
function dbPut(store, item) {
  return dbRun(store, "readwrite", (s) => s.put(item));
}

// Remove one entry by its id.
function dbDelete(store, id) {
  return dbRun(store, "readwrite", (s) => s.delete(id));
}

// Everything in every list, for the backup file: { anime: [...], films: [...], ... }
async function dbExportAll() {
  const result = {};
  for (const name of LIST_STORES) result[name] = await dbGetAll(name);
  return result;
}

// Replace every list with the ones from a backup, in ONE transaction:
// if anything goes wrong, nothing is changed at all.
async function dbReplaceAll(lists) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(LIST_STORES, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Import cancelled"));
    try {
      for (const name of LIST_STORES) {
        const store = tx.objectStore(name);
        store.clear();
        for (const item of lists[name] || []) store.put(item);
      }
    } catch (e) {
      tx.abort(); // a bad entry (e.g. one without an id): undo the clearing too
    }
  });
}

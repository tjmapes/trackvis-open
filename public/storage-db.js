// IndexedDB layer for session media cache and user templates.
// Two stores in one DB: 'media' (SESSION_STORE) and 'my-templates' (MY_TPL_STORE).

const DB_NAME = 'trackvis-session';
const DB_VERSION = 2;
const SESSION_STORE = 'media';
const MY_TPL_STORE = 'my-templates';

let _db = null;
let _opening = null;

function openSessionDb() {
  if (_db) return Promise.resolve(_db);
  if (_opening) return _opening;
  _opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE);
      if (!db.objectStoreNames.contains(MY_TPL_STORE))  db.createObjectStore(MY_TPL_STORE);
    };
    req.onsuccess = (e) => {
      const db = e.target.result;
      // A connection that goes away — the tab evicted under storage pressure,
      // a version bump from another tab, an aborted oversized write — must not
      // stay cached. Without these handlers the dead handle was returned to
      // every later call and threw "The database connection is closing"
      // forever, until a full page reload (Sentry TRACKVIS-M: one session,
      // 19+ identical unhandled rejections in four minutes).
      db.onclose = () => { if (_db === db) _db = null; };
      db.onversionchange = () => {
        try { db.close(); } catch (_) {}
        if (_db === db) _db = null;
      };
      _db = db;
      resolve(db);
    };
    req.onerror = (e) => reject(e.target.error);
  }).finally(() => { _opening = null; });
  return _opening;
}

/** A closed/closing connection surfaces as InvalidStateError, either thrown
 *  synchronously from `db.transaction()` or as a rejected/aborted tx. */
function isConnectionGone(err) {
  if (!err) return false;
  if (err.name === 'InvalidStateError') return true;
  return /closing|current state/i.test(err.message || '');
}

/**
 * Run one transaction against `storeName`. `run(objectStore)` issues the
 * request(s) and its return value's `.result` (if any) becomes the resolved
 * value once the transaction commits.
 *
 * If the cached connection turns out to be dead, drop it, reopen once, and
 * retry the whole transaction a single time. One retry only — a genuinely
 * broken IndexedDB (private-mode quota, disabled storage) should fail fast,
 * not spin.
 */
async function withStore(storeName, mode, run) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const db = await openSessionDb();
    try {
      return await new Promise((resolve, reject) => {
        let tx;
        try {
          tx = db.transaction(storeName, mode);
        } catch (err) {
          reject(err);
          return;
        }
        const req = run(tx.objectStore(storeName));
        let result;
        if (req && typeof req === 'object' && 'onsuccess' in req) {
          req.onsuccess = () => { result = req.result; };
          req.onerror = () => reject(req.error);
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
      });
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && isConnectionGone(err)) {
        try { _db?.close(); } catch (_) {}
        _db = null;
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function sessionPut(key, value) {
  return withStore(SESSION_STORE, 'readwrite', (store) => store.put(value, key));
}

export async function sessionGet(key) {
  return withStore(SESSION_STORE, 'readonly', (store) => store.get(key));
}

/** Every key in the media store — used to find cache orphaned by deleted layers. */
export async function sessionKeys() {
  try {
    return (await withStore(SESSION_STORE, 'readonly', (store) => store.getAllKeys())) || [];
  } catch (_) {
    return [];
  }
}

/**
 * Fire-and-forget by nature — a cache eviction that fails is not something the
 * caller can act on, and dozens of call sites invoke this as `void
 * sessionDelete(...)`. Swallow so a dead connection can't turn every one of
 * those into an unhandled rejection.
 */
export async function sessionDelete(key) {
  try {
    return await withStore(SESSION_STORE, 'readwrite', (store) => store.delete(key));
  } catch (err) {
    console.warn('Could not evict session cache entry:', err?.message || err);
  }
}

export const openMyTplDb = openSessionDb; // same DB, different store

export async function myTplSave(id, data) {
  return withStore(MY_TPL_STORE, 'readwrite', (store) => store.put(data, id));
}

export async function myTplGetAll() {
  return withStore(MY_TPL_STORE, 'readonly', (store) => store.getAll());
}

export async function myTplGet(id) {
  return (await withStore(MY_TPL_STORE, 'readonly', (store) => store.get(id))) ?? null;
}

export async function myTplDelete(id) {
  return withStore(MY_TPL_STORE, 'readwrite', (store) => store.delete(id));
}

// Persistent, origin-scoped cache. Failure or quota exhaustion never blocks the API.
export const CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 200;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ENTRY_BYTES = 2 * 1024 * 1024;
let opening;
let writes = Promise.resolve();

function database() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  return opening ||= new Promise(resolve => {
    const request = indexedDB.open('tv-api-cache', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('entries', { keyPath: 'key' });
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
    request.onerror = request.onblocked = () => { opening = undefined; resolve(null); };
  }).catch(() => { opening = undefined; return null; });
}

export function isUsableCacheEntry(entry, now = Date.now()) {
  return !!entry && Number.isFinite(entry.savedAt) && entry.savedAt <= now
    && now - entry.savedAt <= CACHE_MAX_AGE && entry.data !== undefined;
}

export function cacheEvictions(entries, now = Date.now()) {
  const sorted = [...entries].sort((a, b) => b.savedAt - a.savedAt);
  let bytes = 0, count = 0;
  return sorted.filter(entry => {
    if (!isUsableCacheEntry(entry, now) || !Number.isFinite(entry.bytes) || entry.bytes < 0
        || count >= MAX_ENTRIES || bytes + entry.bytes > MAX_BYTES) return true;
    count++;
    bytes += entry.bytes;
    return false;
  }).map(entry => entry.key);
}

export async function readCache(key) {
  try {
    const db = await database();
    if (!db) return null;
    const entry = await new Promise((resolve, reject) => {
      const request = db.transaction('entries').objectStore('entries').get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return isUsableCacheEntry(entry) ? entry.data : null;
  } catch { return null; }
}

export function writeCache(key, data) {
  // Serialize writes/eviction to keep concurrent source requests within the same budget.
  const run = async () => {
    try {
      const db = await database();
      if (!db) return;
      const bytes = new TextEncoder().encode(JSON.stringify(data)).byteLength;
      if (bytes > MAX_ENTRY_BYTES) return;
      await new Promise((resolve, reject) => {
        const tx = db.transaction('entries', 'readwrite');
        const store = tx.objectStore('entries');
        store.put({ key, data, bytes, savedAt: Date.now() });
        const request = store.getAll();
        request.onsuccess = () => {
          for (const key of cacheEvictions(request.result)) store.delete(key);
        };
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } catch { /* private browsing, quota, or unsupported storage */ }
  };
  writes = writes.then(run, run);
  return writes;
}

export function cachedRequestKey(origin, source, params) {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([name, value]) => [name, String(value)]).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(['vod-v1', origin, source.id, source.url, entries]);
}

export function detailCacheKey(origin, title, year) {
  return JSON.stringify(['detail-v1', origin, title, year]);
}

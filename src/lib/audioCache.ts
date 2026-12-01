/**
 * audioCache.ts — browser-side audio file cache (the working copy)
 *
 * Supabase keeps the master copy of every file; this device keeps a working
 * copy. Playing, editing, enhancing and analysing always read the working
 * copy, so a file costs egress once per device and then nothing until it is
 * replaced (new path = cache miss).
 *
 * Where it lives:
 *   • Cache API "nokashi-audio-v2" — normal case (https or localhost)
 *   • IndexedDB "nokashi-audio" — fallback when the Cache API is missing or
 *     refuses (e.g. opening the app on http://<your-PC's-IP> from a phone)
 * The browser is asked to keep this storage persistent, so it isn't cleared
 * when the disk gets busy.
 *
 * Cache key: the Supabase file path (e.g. "user_id/masters/project_id-timestamp-master.wav")
 */

const CACHE_NAME = "nokashi-audio-v2"; // v2 — absolute normalized keys, valid from any route
const IDB_NAME = "nokashi-audio", IDB_STORE = "files";

// Cache API resolves string keys relative to the CURRENT page URL, so a raw
// filePath cached on /projects/123/daw is invisible from /projects/123.
// Normalizing to one absolute synthetic path makes hits work from every page.
function cacheKey(filePath: string): string {
  return `/__nokashi-audio/${encodeURIComponent(filePath)}`;
}

const hasCacheApi = () => typeof caches !== "undefined";
let persistAsked: Promise<boolean> | null = null;

/** Ask once per page load for persistent storage. Resolves to whether it is persistent. */
export function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return Promise.resolve(false);
  persistAsked ??= (async () => {
    try { return (await navigator.storage.persisted()) || (await navigator.storage.persist()); }
    catch { return false; }
  })();
  return persistAsked;
}

// ── IndexedDB fallback ──
let idbPromise: Promise<IDBDatabase | null> | null = null;
function idb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  idbPromise ??= new Promise(resolve => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return idbPromise;
}
async function idbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await idb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const r = fn(db.transaction(IDB_STORE, mode).objectStore(IDB_STORE));
      r.onsuccess = () => resolve(r.result ?? null);
      r.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

/**
 * Retrieve a cached audio blob by its Supabase file path.
 * Returns null if it isn't on this device.
 */
export async function getCachedAudio(filePath: string): Promise<Blob | null> {
  if (hasCacheApi()) {
    try {
      const cache = await caches.open(CACHE_NAME);
      const response = await cache.match(cacheKey(filePath));
      if (response) return await response.blob();
    } catch (err) {
      console.warn("[AudioCache] Read failed:", err);
    }
  }
  const b = await idbDo<Blob>("readonly", s => s.get(filePath));
  return b instanceof Blob ? b : null;
}

/**
 * Store an audio blob under its Supabase file path.
 * Fire-and-forget safe — errors are logged but never thrown.
 */
export async function setCachedAudio(filePath: string, blob: Blob): Promise<void> {
  if (hasCacheApi()) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(cacheKey(filePath), new Response(blob, {
        headers: { "Content-Type": blob.type || "audio/wav" }
      }));
      console.log(`[AudioCache] Stored: ${filePath} (${(blob.size / 1024 / 1024).toFixed(1)}MB)`);
      return;
    } catch (err) {
      console.warn("[AudioCache] Cache API write failed, using IndexedDB:", err);
    }
  }
  const ok = await idbDo("readwrite", s => s.put(blob, filePath));
  if (ok !== null) console.log(`[AudioCache] Stored (IndexedDB): ${filePath} (${(blob.size / 1024 / 1024).toFixed(1)}MB)`);
}

/**
 * Delete a specific file from the cache — call this when a file is
 * replaced or deleted so stale blobs don't linger unnecessarily.
 */
export async function deleteCachedAudio(filePath: string): Promise<void> {
  if (hasCacheApi()) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.delete(cacheKey(filePath));
    } catch (err) {
      console.warn("[AudioCache] Delete failed:", err);
    }
  }
  await idbDo("readwrite", s => s.delete(filePath));
  console.log(`[AudioCache] Deleted: ${filePath}`);
}

/**
 * Get a cached blob and immediately create a blob URL from it.
 * Returns null if not cached.
 * Remember to revoke the returned URL when done (URL.revokeObjectURL).
 */
export async function getCachedAudioUrl(filePath: string): Promise<string | null> {
  const blob = await getCachedAudio(filePath);
  if (!blob) return null;
  return URL.createObjectURL(blob);
}

/** True when the file is already on this device (no read, no egress). */
export async function hasCachedAudio(filePath: string): Promise<boolean> {
  if (hasCacheApi()) {
    try {
      const cache = await caches.open(CACHE_NAME);
      if (await cache.match(cacheKey(filePath))) return true;
    } catch { /* fall through */ }
  }
  return (await idbDo<IDBValidKey | undefined>("readonly", s => s.getKey(filePath))) != null;
}

// Downloads in flight, by path — two panels asking for the same file at once
// share one download instead of paying for it twice.
const inflight = new Map<string, Promise<Blob | null>>();

/**
 * The one way to get a stored file: this device first; on a miss, run
 * `download` once (shared by simultaneous callers) and keep the result here.
 */
export function cacheFirst(filePath: string, download: () => Promise<Blob | null>): Promise<Blob | null> {
  const running = inflight.get(filePath);
  if (running) return running;
  const p = (async () => {
    const hit = await getCachedAudio(filePath);
    if (hit) return hit;
    const blob = await download();
    if (blob) await setCachedAudio(filePath, blob);
    return blob;
  })().finally(() => inflight.delete(filePath));
  inflight.set(filePath, p);
  return p;
}

/** How much this device holds for the app, and whether it is kept persistently. */
export async function deviceStorageInfo(): Promise<{ usedBytes: number; quotaBytes: number; persistent: boolean } | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  try {
    const e = await navigator.storage.estimate();
    const persistent = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    return { usedBytes: e.usage ?? 0, quotaBytes: e.quota ?? 0, persistent };
  } catch { return null; }
}

// Runs last, once everything above is defined.
if (typeof window !== "undefined") {
  // One-time cleanup of the old route-relative cache
  if (hasCacheApi()) caches.delete("nokashi-audio-v1").catch(() => {});
  // Ask the browser not to evict the working copies (granted silently in most cases)
  void requestPersistentStorage();
}

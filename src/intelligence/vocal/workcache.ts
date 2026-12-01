/**
 * workcache.ts — Vocal Surgeon "where you left off", kept in this browser.
 *
 * Supabase keeps the master copy of a project: the original takes plus the
 * settings and hand edits. Everything the engines worked out from them — the
 * song analysis, each take's timing plan, pitch notes and the corrected audio —
 * is kept here, on this device (IndexedDB), so opening the project again shows
 * the finished work straight away instead of running the engines again.
 *
 * Nothing here is uploaded or downloaded: zero egress.
 *
 * Safety: every record carries a signature of what it was made from (the
 * take's settings + hand edits + file; for the song, its inputs). On open,
 * a record is used only if its signature matches the project as saved —
 * otherwise (edited on another device, older save…) that take is re-made.
 */

const DB = "nokashi-vocal-work", META = "meta", TAKES = "takes", KEEP_PROJECTS = 4;

export interface PackedBuffer { sr: number; ch: Float32Array[] }
export const packBuffer = (b: AudioBuffer | null): PackedBuffer | null =>
  b ? { sr: b.sampleRate, ch: Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice()) } : null;
export function unpackBuffer(p: PackedBuffer | null): AudioBuffer | null {
  if (!p || !p.ch.length) return null;
  const b = new AudioBuffer({ numberOfChannels: p.ch.length, length: p.ch[0].length, sampleRate: p.sr });
  p.ch.forEach((c, i) => b.copyToChannel(new Float32Array(c), i));
  return b;
}

/** JSON with sorted keys and undefined dropped — the same value gives the same text, whatever the key order (Postgres jsonb reorders keys). */
export function stableKey(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === "object") {
      const o = x as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => [k, norm(o[k])]));
    }
    return x;
  };
  return JSON.stringify(norm(v));
}

let dbp: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  dbp ??= new Promise(resolve => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(META); r.result.createObjectStore(TAKES); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbp;
}
function req<T>(r: IDBRequest<T>): Promise<T | null> {
  return new Promise(res => { r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null); });
}

export interface WorkMeta<S> { projectId: string; songSig: string; song: S | null; savedAt: number }
export interface WorkTake<T> { projectId: string; takeId: string; sig: string; data: T; savedAt: number }

/** Everything kept for one project (null when nothing is on this device). */
export async function loadWork<S, T>(projectId: string): Promise<{ meta: WorkMeta<S> | null; takes: WorkTake<T>[] }> {
  const d = await db();
  if (!d) return { meta: null, takes: [] };
  try {
    const tx = d.transaction([META, TAKES], "readonly");
    const meta = await req<WorkMeta<S>>(tx.objectStore(META).get(projectId));
    const takes = await req<WorkTake<T>[]>(tx.objectStore(TAKES).getAll(IDBKeyRange.bound(`${projectId}:`, `${projectId}:￿`)));
    return { meta, takes: takes ?? [] };
  } catch { return { meta: null, takes: [] }; }
}

/**
 * Save the song analysis (pass `undefined` to keep the stored one) and the takes that changed;
 * drop takes no longer in the project; keep only the last few projects.
 */
export async function saveWork<S, T>(projectId: string, songSig: string, song: S | null | undefined, changed: { takeId: string; sig: string; data: T }[], keepIds: string[]): Promise<void> {
  const d = await db();
  if (!d) return;
  const now = Date.now();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction([META, TAKES], "readwrite");
      const ts = tx.objectStore(TAKES), ms = tx.objectStore(META);
      for (const c of changed) ts.put({ projectId, takeId: c.takeId, sig: c.sig, data: c.data, savedAt: now } satisfies WorkTake<T>, `${projectId}:${c.takeId}`);
      // takes removed from the project
      const keys = ts.getAllKeys(IDBKeyRange.bound(`${projectId}:`, `${projectId}:￿`));
      keys.onsuccess = () => { for (const k of keys.result) if (!keepIds.includes(String(k).slice(projectId.length + 1))) ts.delete(k); };
      if (song !== undefined) ms.put({ projectId, songSig, song, savedAt: now } satisfies WorkMeta<S>, projectId);
      else {
        const g = ms.get(projectId);
        g.onsuccess = () => { const m = g.result as WorkMeta<S> | undefined; if (m) ms.put({ ...m, savedAt: now }, projectId); };
      }
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
    await prune(d);
  } catch (e) { console.warn("[VocalWork] save failed (kept working without it):", e); }
}

/** Keep the work of the most recently used projects only (corrected audio is big). */
async function prune(d: IDBDatabase) {
  const tx = d.transaction([META, TAKES], "readwrite");
  const all = await req<WorkMeta<unknown>[]>(tx.objectStore(META).getAll());
  if (!all || all.length <= KEEP_PROJECTS) return;
  for (const m of all.sort((a, b) => b.savedAt - a.savedAt).slice(KEEP_PROJECTS)) {
    tx.objectStore(META).delete(m.projectId);
    tx.objectStore(TAKES).delete(IDBKeyRange.bound(`${m.projectId}:`, `${m.projectId}:￿`));
  }
}

/** Forget a project's work (e.g. when the project is deleted). */
export async function forgetWork(projectId: string) {
  const d = await db();
  if (!d) return;
  try {
    const tx = d.transaction([META, TAKES], "readwrite");
    tx.objectStore(META).delete(projectId);
    tx.objectStore(TAKES).delete(IDBKeyRange.bound(`${projectId}:`, `${projectId}:￿`));
  } catch { /* */ }
}

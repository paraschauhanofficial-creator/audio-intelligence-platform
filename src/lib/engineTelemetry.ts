/**
 * Engine telemetry — one small row per engine run in `engine_runs`, so the
 * admin Engines tab can show live load (runs in progress), health (failures,
 * speed) and how hard each run works the user's device.
 *
 * Never gets in the way of an engine: everything is fire-and-forget, errors
 * are swallowed, and nothing is sent when nobody is signed in. Rows are tiny
 * (~200 bytes); long runs send a heartbeat every 15 s so the dashboard can tell
 * a run in progress from a closed tab.
 *
 * Device load = share of wall time the page's main thread was busy (a 50 ms
 * timer that measures its own lateness), or — for worker engines — threads
 * used ÷ CPU cores, whichever is higher.
 */
import type { EngineId } from "./engines";

const HEARTBEAT_MS = 15000;

// ── main-thread busy sampler (only runs while a run is active) ──
let active = 0, timer: ReturnType<typeof setInterval> | null = null, last = 0;
const busyListeners = new Set<(ms: number) => void>();
function startSampler() {
  if (timer || typeof window === "undefined") return;
  last = performance.now();
  timer = setInterval(() => {
    const now = performance.now(), late = Math.max(0, now - last - 50);
    last = now;
    for (const l of busyListeners) l(late);
  }, 50);
}
function stopSampler() { if (timer && active === 0) { clearInterval(timer); timer = null; } }

type Db = { from: (t: string) => { insert: (r: object) => PromiseLike<unknown>; update: (r: object) => { eq: (c: string, v: string) => PromiseLike<unknown> } } };
let dbPromise: Promise<{ db: Db; userId: string } | null> | null = null;
let authHooked = false;
async function getDb() {
  if (typeof window === "undefined") return null;
  dbPromise ??= (async () => {
    try {
      const { supabase } = await import("./supabase");
      // a different account signing in on this tab must not write runs under the old user id
      if (!authHooked) { authHooked = true; supabase.auth.onAuthStateChange(() => { dbPromise = null; }); }
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user.id;
      return userId ? { db: supabase as unknown as Db, userId } : null;
    } catch { return null; }
  })();
  const r = await dbPromise;
  if (!r) dbPromise = null; // retry after sign-in
  return r;
}

let muted = 0;
/** Run engine self-tests without recording them as user activity. */
export async function withoutTelemetry<T>(fn: () => Promise<T>): Promise<T> {
  muted++;
  try { return await fn(); } finally { muted--; }
}
const NOOP: RunHandle = { setAudio() {}, setThreads() {}, end() {} };

export interface RunHandle {
  /** seconds of audio this run processes (for the speed figure) */
  setAudio(sec: number): void;
  /** worker threads in use (DeMixer, MIDI) */
  setThreads(n: number): void;
  end(status?: "ok" | "error" | "cancelled", error?: unknown): void;
}

/** Start a run by hand (long sessions such as the DAW). */
export function startRun(engine: EngineId, meta: { audioSec?: number; threads?: number } = {}): RunHandle {
  if (muted > 0) return NOOP;
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  let busy = 0, audioSec = meta.audioSec ?? null, threads = meta.threads ?? 1, ended = false;
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 1 : 1;
  const onBusy = (ms: number) => { busy += ms; };
  busyListeners.add(onBusy); active++; startSampler();

  const ready = getDb().then(async c => {
    if (!c) return null;
    try { await c.db.from("engine_runs").insert({ id, user_id: c.userId, engine, status: "running", cores, threads, audio_sec: audioSec }); return c; } catch { return null; }
  });
  const beat = setInterval(() => { ready.then(c => c?.db.from("engine_runs").update({ heartbeat_at: new Date().toISOString() }).eq("id", id)).catch(() => {}); }, HEARTBEAT_MS);

  return {
    setAudio(sec) { audioSec = sec; },
    setThreads(n) { threads = Math.max(threads, n); },
    end(status = "ok", error) {
      if (ended) return;
      ended = true;
      clearInterval(beat); busyListeners.delete(onBusy); active--; stopSampler();
      const wall = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
      const msg = error == null ? null : String(error instanceof Error ? error.message : error).slice(0, 300);
      ready.then(c => c?.db.from("engine_runs").update({
        status, ended_at: new Date().toISOString(), heartbeat_at: new Date().toISOString(),
        wall_ms: wall, busy_ms: Math.min(wall, Math.round(busy)), audio_sec: audioSec, threads, error: msg,
      }).eq("id", id)).catch(() => {});
    },
  };
}

/** Wrap one engine task: records start, finish/failure, duration and device load. */
export async function trackEngine<T>(engine: EngineId, fn: (run: RunHandle) => Promise<T>, meta: { audioSec?: number; threads?: number } = {}): Promise<T> {
  const run = startRun(engine, meta);
  try {
    const out = await fn(run);
    run.end("ok");
    return out;
  } catch (e) {
    run.end("error", e);
    throw e;
  }
}

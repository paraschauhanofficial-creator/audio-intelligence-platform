/**
 * Mix Doctor LIVE — whole-song map. src/intelligence/compare/songmap.ts
 *
 * The first playthrough is stored tick by tick (100 ms of reduced numbers, no
 * audio). After that, whatever part you play is located in the song and its
 * ticks REPLACE the old ones, so the whole-song score is always "the latest
 * reading of every moment" — fix the chorus, play the chorus, and the song
 * score updates without playing the whole song again.
 *
 * Locating: the live feature sequence (level + 1/3-octave bands, dB, 200 ms) is slid over
 * the map's fingerprint. A static EQ / gain change shifts a band by the same
 * amount everywhere, so that offset is removed before comparing — the part is
 * still recognised after you change the mix. The fingerprint is the one taken
 * when the map was recorded and is never overwritten, so tracking can't
 * "confirm itself" with the data it just wrote.
 *
 * With NOKASHI Link on the master, the DAW's own playhead comes with every
 * tick (pushHost): the position is exact and no searching is needed. A map
 * recorded without the plugin is located once by audio, then follows the DAW.
 * Maps are kept per session title, so each project has its own.
 *
 * Stored in IndexedDB (numbers only, ~0.5 MB for a 4-minute song).
 */

export const SONG_DIMS = 32; // level + 31 third-octave bands (fine enough to tell two choruses apart by their notes)
const WIN_MIN = 30, WIN_MAX = 50;      // 3–5 s of audio to locate a part
const STOP_TICKS = 20;                 // 2 s of silence = stopped
// Two plays of the same music never line up to the sample (the 100 ms frames fall
// differently), so even an exact replay differs by a few dB per frame. What tells
// "same place" apart is the contrast with the rest of the song (its median).
const ACCEPT = 0.4, ACCEPT_MAX = 7;   // best < 0.4 × median and < 7 dB
const VERIFY = 0.5;                   // still in step: < 0.5 × that median

export type SongStatus = "empty" | "recording" | "ready";
type F = Float32Array | null;

export interface SongSnapshot<B> {
  status: SongStatus;
  seconds: number;
  position: number | null;   // seconds into the song (null = not located)
  locating: boolean;         // audio playing, position not found yet
  outside: boolean;          // audio playing that isn't in the map
  ambiguous: boolean;        // the matched part repeats in the song
  fresh: number[];           // per second: when it was last re-measured (0 = as recorded, −1 = never played)
  host: boolean;             // positions come from the DAW (NOKASHI Link)
  held: boolean;             // not writing: what's playing doesn't sound like this song (solo / mute?)
  start: number;             // DAW time of the map's first second (0 without the plugin)
  key: string;               // session the map belongs to
  recordedAt: number;
  base: B | null;            // reading kept as "before"
}

export interface SavedSong<B> {
  v: 2; stride: number; len: number; host?: boolean; origin?: number; key?: string;
  rows: Float32Array; ref: Float32Array; fresh: number[];
  recordedAt: number; open: boolean; base: B | null; savedAt: number;
}

/** Offset-removed mean |a−b| over paired ticks (null = silent, skipped). */
function distance(a: F[], b: F[], ao: number, bo: number, n: number): number {
  const off = new Float64Array(SONG_DIMS); let m = 0;
  for (let i = 0; i < n; i++) { const x = a[ao + i], y = b[bo + i]; if (!x || !y) continue; for (let k = 0; k < SONG_DIMS; k++) off[k] += x[k] - y[k]; m++; }
  if (m < n * 0.5) return Infinity;
  for (let k = 0; k < SONG_DIMS; k++) off[k] /= m;
  let d = 0;
  for (let i = 0; i < n; i++) { const x = a[ao + i], y = b[bo + i]; if (!x || !y) continue; for (let k = 0; k < SONG_DIMS; k++) d += Math.abs(x[k] - y[k] - off[k]); }
  return d / (m * SONG_DIMS);
}

/** Mean |per-band offset| between two sequences (how far the overall tone moved). */
function offsetSize(a: F[], b: F[], n: number): number {
  const off = new Float64Array(SONG_DIMS); let m = 0;
  for (let i = 0; i < n; i++) { const x = a[i], y = b[i]; if (!x || !y) continue; for (let k = 0; k < SONG_DIMS; k++) off[k] += x[k] - y[k]; m++; }
  if (!m) return 0;
  let s = 0; for (let k = 0; k < SONG_DIMS; k++) s += Math.abs(off[k] / m);
  return s / SONG_DIMS;
}

export class SongMap<B> {
  rows: Float32Array[] = [];
  ref: F[] = [];              // fingerprint as recorded (never overwritten)
  fresh: number[] = [];
  status: SongStatus = "empty";
  recordedAt = 0;
  open = false;               // the end can still grow (no replay yet)
  base: B | null = null;
  version = 0;                // bumps on every change of the data
  saved = 0;                  // version last written to IndexedDB

  pos = -1;                   // map index of the last live tick (−1 = not located)
  host = false;               // indexed by DAW time (index = DAW tick − origin)
  origin = 0;
  key = "map";
  private hostPlaying = false; private passN = 0; private passOf: number[] = [];
  ambiguous = false;
  private recent: F[] = [];   // live fingerprint of the last WIN_MAX ticks (aligned with pos)
  private run: { row: Float32Array; f: F }[] = []; // unlocated audio since the last stop
  private silentRun = 0;
  private scale = 15;         // the song's median frame distance, from the last locate
  private miss = 0; private fails = 0; private n = 0;
  private lastPos = -1; private lastPosAt = 0;
  onReady: (() => void) | null = null;

  constructor(readonly stride: number, private filler: () => Float32Array) {}

  get seconds() { return this.rows.length / 10; }

  reset() {
    this.rows = []; this.ref = []; this.fresh = []; this.status = "empty"; this.recordedAt = 0; this.open = false; this.base = null;
    this.pos = -1; this.recent = []; this.run = []; this.silentRun = 0; this.miss = this.fails = 0; this.ambiguous = false;
    this.host = false; this.origin = 0; this.passOf = []; this.hostRecent = []; this.held = false; this.undo = [];
    this.version++;
  }

  /** End the first recording now (otherwise 2 s of silence ends it). */
  finish() { if (this.status === "recording") this.endRecording(); }

  snapshot(): SongSnapshot<B> {
    const playing = this.silentRun < STOP_TICKS && this.n > 0;
    return {
      status: this.status, seconds: this.seconds,
      position: this.pos >= 0 ? this.pos / 10 : this.status === "recording" ? this.seconds : null,
      start: this.host ? this.origin / 10 : 0,
      locating: this.status === "ready" && playing && this.pos < 0 && this.run.length > 0 && this.fails < 3,
      outside: this.status === "ready" && playing && this.pos < 0 && this.fails >= 3,
      ambiguous: this.pos >= 0 && this.ambiguous,
      held: this.held,
      fresh: this.fresh, recordedAt: this.recordedAt, base: this.base, host: this.host, key: this.key,
    };
  }

  /** One live 100 ms tick. */
  push(row: Float32Array, f: F, silent: boolean, now: number) {
    this.n++;
    this.recent.push(silent ? null : f); if (this.recent.length > WIN_MAX) this.recent.shift();
    if (silent) {
      this.silentRun++;
      if (this.status === "recording") {
        this.append(row, null, now);
        if (this.silentRun >= STOP_TICKS) this.endRecording();
      } else if (this.status === "ready") {
        if (this.pos >= 0) this.pos++;
        else if (this.run.length) this.run.push({ row, f: null }); // a short gap inside the part
        if (this.silentRun >= STOP_TICKS) { if (this.pos >= 0) { this.lastPos = this.pos; this.lastPosAt = now; } this.pos = -1; this.run = []; this.fails = 0; this.miss = 0; }
      }
      return;
    }
    this.silentRun = 0;
    if (this.status === "empty") { this.status = "recording"; this.recordedAt = now; this.append(row, f, now); return; }
    if (this.status === "recording") { this.append(row, f, now); return; }

    // ready: follow the located position, or look for it
    if (this.pos >= 0) {
      this.pos++;
      if (this.pos < this.rows.length) this.write(this.pos, row, now);
      else if (this.pos === this.rows.length) this.append(row, f, now); // playing on past the end → the song grows
      if (this.n % 10 === 0) this.verify(now);
      return;
    }
    this.run.push({ row, f });
    if (this.run.length > 600) this.run.shift();
    if (this.n % 10 === 0 && this.run.length >= WIN_MIN) this.locate(now);
  }

  /**
   * One tick with the DAW's playhead (NOKASHI Link). `tick` = DAW time × 10,
   * null while the transport is stopped. Every tick is written at its exact
   * place; seconds heard for the first time count as "recorded", seconds heard
   * again in a later play as "re-measured".
   */
  pushHost(row: Float32Array, f: F, silent: boolean, now: number, tick: number | null) {
    if (tick == null) {
      if (this.hostPlaying) { this.hostPlaying = false; this.pos = -1; if (this.status === "ready" && !this.base) this.onReady?.(); }
      this.silentRun++;
      return;
    }
    if (!this.hostPlaying) { this.hostPlaying = true; this.passN++; this.undo = []; this.hostRecent = []; } // a new play: nothing from the last one can be undone
    if (!this.host) {
      if (this.status === "ready" && this.rows.length) {
        // a map recorded from audio: find where we are once, then follow the DAW
        this.push(row, f, silent, now);
        if (this.pos >= 0) { this.host = true; this.origin = tick - this.pos; this.version++; }
        return;
      }
      this.reset(); this.host = true; this.origin = tick; this.recordedAt = now; this.status = "ready";
    }
    this.n++;
    this.silentRun = silent ? this.silentRun + 1 : 0;
    let i = tick - this.origin;
    if (i < 0) {
      // played before the start of the map: grow it at the front, keeping whole seconds aligned
      const k = Math.ceil(-i / 10) * 10;
      this.rows.unshift(...Array.from({ length: k }, () => this.filler()));
      this.ref.unshift(...new Array<F>(k).fill(null));
      this.fresh.unshift(...new Array<number>(k / 10).fill(-1));
      this.passOf.unshift(...new Array<number>(k / 10).fill(0));
      this.origin -= k; i += k;
    }
    while (this.rows.length <= i) {
      this.rows.push(this.filler()); this.ref.push(null);
      const s = Math.floor((this.rows.length - 1) / 10);
      if (this.fresh.length <= s) { this.fresh.push(-1); this.passOf.push(0); }
    }
    // guard: a soloed or muted part played at a known position must not overwrite the mix.
    // Compare the last 3 s with the map's fingerprint there; if it sounds like a different
    // thing altogether, hold the writes until it matches again.
    this.hostRecent.push({ i, f });
    if (this.hostRecent.length > 30) this.hostRecent.shift();
    if (this.n % 10 === 0) this.hostGuard();
    if (this.held) { this.pos = i; return; }
    // keep what this write replaces, so a solo detected a moment later can be undone
    this.undo.push({ i, row: this.rows[i], fresh: this.fresh[Math.floor(i / 10)], pass: this.passOf[Math.floor(i / 10)] });
    if (this.undo.length > 40) this.undo.shift();
    this.rows[i] = row;
    if (!this.ref[i] && f) this.ref[i] = f; // the fingerprint keeps the first take
    const s = Math.floor(i / 10);
    if (this.fresh[s] === -1) { this.fresh[s] = 0; this.passOf[s] = this.passN; }
    else if (this.passOf[s] !== this.passN) { this.fresh[s] = now; this.passOf[s] = this.passN; }
    else if (this.fresh[s] > 0) this.fresh[s] = now;
    this.pos = i;
    this.version++;
  }

  private hostRecent: { i: number; f: F }[] = [];
  private undo: { i: number; row: Float32Array; fresh: number; pass: number }[] = [];
  held = false;               // writes paused: what's playing doesn't sound like the song (solo / mute?)
  private hostGuard() {
    const r = this.hostRecent;
    if (r.length < 30) return;
    const live = r.map(x => x.f), ref = r.map(x => this.ref[x.i] ?? null);
    if (ref.filter(Boolean).length < 20) { this.held = false; return; } // not mapped yet here: it's new material
    const d = distance(live, ref, 0, 0, r.length);
    if (!Number.isFinite(d)) return;
    // shape: ~4–5 dB is normal frame noise on a replay. Tone: an EQ move shifts a few bands by a
    // few dB (mean ≲ 3 dB); a solo takes 20–40 dB out of most of the spectrum.
    const off = offsetSize(live, ref, r.length);
    if ((d > 9 || off > 9) && !this.held) {
      this.held = true;
      // undo the last few seconds written before the guard could judge
      const judged = new Set(this.hostRecent.map(x => x.i)); // only what the guard just listened to
      for (let k = this.undo.length - 1; k >= 0; k--) {
        const u = this.undo[k], s2 = Math.floor(u.i / 10);
        if (!judged.has(u.i)) continue;
        this.rows[u.i] = u.row; this.fresh[s2] = u.fresh; this.passOf[s2] = u.pass;
      }
      this.undo = [];
      this.version++;
    } else if (d < 7 && off < 7) this.held = false;
  }

  private append(row: Float32Array, f: F, now: number) {
    this.rows.push(row); this.ref.push(f);
    const s = Math.floor((this.rows.length - 1) / 10);
    if (this.fresh.length <= s) this.fresh.push(this.status === "recording" ? 0 : now);
    if (this.status === "ready") this.pos = this.rows.length - 1;
    this.version++;
  }

  private write(i: number, row: Float32Array, now: number) {
    this.rows[i] = row;
    this.fresh[Math.floor(i / 10)] = now;
    this.version++;
  }

  private endRecording() {
    // drop the trailing silence
    let len = this.rows.length;
    while (len > 0 && !this.ref[len - 1]) len--;
    this.rows.length = len; this.ref.length = len; this.fresh.length = Math.ceil(len / 10);
    if (len < 50) { this.reset(); return; }
    this.status = "ready"; this.open = true; this.pos = -1; this.run = []; this.fails = 0;
    this.version++;
    this.onReady?.();
  }

  /** Find where the unlocated run sits in the song. */
  private locate(now: number) {
    const W = Math.min(WIN_MAX, this.run.length), L = this.ref.length;
    if (L < W) return this.fail(now);
    const live = this.run.slice(-W).map(r => r.f);
    const ds: { p: number; d: number }[] = [];
    for (let e = W - 1; e < L; e++) ds.push({ p: e, d: distance(live, this.ref, 0, e - W + 1, W) });
    const ok = ds.filter(x => Number.isFinite(x.d));
    if (ok.length < 5) return this.fail(now);
    const med = [...ok].sort((a, b) => a.d - b.d)[ok.length >> 1].d;
    const best = ok.reduce((a, b) => (b.d < a.d ? b : a));
    if (!(best.d < ACCEPT * med && best.d < ACCEPT_MAX)) return this.fail(now);
    // same music elsewhere in the song (a repeated chorus)?
    const rivals = ok.filter(x => Math.abs(x.p - best.p) > 30 && x.d <= best.d * 1.12 + 0.05);
    let pick = best.p;
    this.ambiguous = rivals.length > 0;
    if (this.ambiguous) {
      if (W < WIN_MAX && this.run.length < WIN_MAX) return; // wait for more context
      // prefer the copy that follows on from where you last were
      const exp = this.lastPos >= 0 ? this.lastPos + Math.round((now - this.lastPosAt) / 100) : -1;
      const cands = [best, ...rivals].map(x => x.p);
      pick = exp >= 0 && now - this.lastPosAt < 60_000 ? cands.reduce((a, b) => (Math.abs(b - exp) < Math.abs(a - exp) ? b : a)) : Math.min(...cands);
    }
    this.pos = pick; this.open = false; this.fails = 0; this.miss = 0; this.scale = med;
    // the run that was heard while searching belongs there too
    const run = this.run; this.run = [];
    for (let i = 0; i < run.length; i++) { const at = pick - (run.length - 1 - i); if (at >= 0 && run[i].f) this.write(at, run[i].row, now); }
  }

  private fail(now: number) { this.fails++; void now; }

  /** The audio that wasn't found in the map is new material — add it to the end and follow on. */
  appendRun() {
    if (this.status !== "ready" || !this.run.length) return;
    const now = Date.now();
    for (const r of this.run) this.append(r.row, r.f, now);
    this.run = []; this.fails = 0; this.pos = this.rows.length - 1;
  }

  /** Still in step with the song? Re-sync by a few ticks, or let go. */
  private verify(now: number) {
    const W = WIN_MIN, end = this.pos;
    if (end - W + 1 < 0 || end >= this.ref.length) return;
    const live = this.recent.slice(-W);
    if (live.length < W) return;
    let bestD = Infinity, bestS = 0;
    for (let s = -3; s <= 3; s++) {
      const st = end - W + 1 + s;
      if (st < 0 || st + W > this.ref.length) continue;
      const d = distance(live, this.ref, 0, st, W);
      if (d < bestD - (s === 0 ? 0 : 0.05)) { bestD = d; bestS = s; }
    }
    if (!Number.isFinite(bestD)) return; // mostly quiet — nothing to judge by
    if (bestD < VERIFY * this.scale && bestD < ACCEPT_MAX + 1) { this.miss = 0; if (bestS) this.pos += bestS; return; }
    if (++this.miss >= 2) {
      // jumped elsewhere (or a different song): search again with what was just heard
      this.lastPos = this.pos; this.lastPosAt = now; this.pos = -1; this.miss = 0; this.fails = 0;
      this.run = [];
    }
  }

  // ── persistence ───────────────────────────────────────────────────────────
  toSaved(): SavedSong<B> {
    const len = this.rows.length, rows = new Float32Array(len * this.stride), ref = new Float32Array(len * SONG_DIMS).fill(NaN);
    for (let i = 0; i < len; i++) { rows.set(this.rows[i], i * this.stride); const f = this.ref[i]; if (f) ref.set(f, i * SONG_DIMS); }
    return { v: 2, stride: this.stride, len, rows, ref, fresh: [...this.fresh], recordedAt: this.recordedAt, open: this.open, base: this.base, savedAt: Date.now(), host: this.host, origin: this.origin, key: this.key };
  }
  fromSaved(s: SavedSong<B>) {
    if (s.v !== 2 || s.stride !== this.stride || !s.len) return false;
    this.rows = []; this.ref = [];
    for (let i = 0; i < s.len; i++) {
      this.rows.push(s.rows.slice(i * this.stride, (i + 1) * this.stride));
      const f = s.ref.slice(i * SONG_DIMS, (i + 1) * SONG_DIMS);
      this.ref.push(Number.isNaN(f[0]) ? null : f);
    }
    this.fresh = s.fresh; this.recordedAt = s.recordedAt; this.open = s.open; this.base = s.base;
    this.host = !!s.host; this.origin = s.origin ?? 0; this.passOf = s.fresh.map(() => 0);
    this.status = "ready"; this.pos = -1; this.version++; this.saved = this.version;
    return true;
  }
}

// ── IndexedDB ───────────────────────────────────────────────────────────────
const DB = "nokashi-live", OS = "song";
/** Map key for a session title ("map" when the session isn't known). */
export const songKey = (session?: string | null) => (session ? `map:${session.trim().toLowerCase()}` : "map");
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(OS); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(OS, mode), q = fn(t.objectStore(OS));
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    t.oncomplete = () => d.close();
  });
}
export async function loadSongMap<B>(key = "map"): Promise<SavedSong<B> | null> {
  try { return ((await tx("readonly", s => s.get(key))) as SavedSong<B> | undefined) ?? null; } catch { return null; }
}
export async function saveSongMap<B>(s: SavedSong<B>, key = "map") { try { await tx("readwrite", o => o.put(s, key)); } catch { /* storage full / private mode */ } }
export async function clearSongMap(key = "map") { try { await tx("readwrite", o => o.delete(key)); } catch { /* ignore */ } }

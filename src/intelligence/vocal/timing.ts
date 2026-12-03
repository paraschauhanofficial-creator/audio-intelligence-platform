/**
 * Vocal Surgeon — timing & placement.
 *
 * Two references:
 *  • Grid — tempo and downbeat from the backing track (our tempo engine,
 *    web-audio-beat-detector `guess`) or a BPM typed in, phase estimated from
 *    the vocal's own onsets.
 *  • Guide — another take/lead vocal; the two are aligned with banded DTW on
 *    level-normalised log-band energies (±1.5 s).
 *
 * Every detected onset becomes an anchor with a reference time; the engine
 * sets a global slip (overall placement) and pulls each anchor part-way to its
 * reference. The user can then toggle, drag or reset anchors and re-render.
 */
import { guess } from "web-audio-beat-detector";
import { fft, hann, monoOf, tick } from "./fft";
import type { Onset } from "./onsets";
import type { WarpMap } from "./wsola";

export type Subdivision = "1/4" | "1/8" | "1/16" | "1/8T" | "1/16T";
export const SUBDIVISIONS: Subdivision[] = ["1/4", "1/8", "1/16", "1/8T", "1/16T"];
const SUB_FACTOR: Record<Subdivision, number> = { "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/8T": 1 / 3, "1/16T": 1 / 6 };

export interface Grid { bpm: number; offset: number }
export const gridStep = (g: Grid, sub: Subdivision) => (60 / g.bpm) * SUB_FACTOR[sub];
export function nearestGrid(t: number, g: Grid, sub: Subdivision) {
  const st = gridStep(g, sub);
  return g.offset + Math.round((t - g.offset) / st) * st;
}

/** Strength-weighted circular fit of onsets to a period: phase (s) and coherence 0..1. */
function circularFit(onsets: Onset[], period: number) {
  let c = 0, s = 0, w = 0;
  for (const o of onsets) { const a = (2 * Math.PI * (o.time % period)) / period; c += o.strength * Math.cos(a); s += o.strength * Math.sin(a); w += o.strength; }
  let ph = (Math.atan2(s, c) / (2 * Math.PI)) * period;
  if (ph < 0) ph += period;
  return { phase: ph, coherence: w ? Math.hypot(c, s) / w : 0 };
}

/** Low-band (kick/bass, < ~150 Hz) onset novelty of a backing track, 5 ms hop. */
function lowNovelty(buffer: AudioBuffer): { nov: Float32Array; hop: number; env: Float32Array } {
  const sr = buffer.sampleRate, x = monoOf(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)));
  const a = Math.exp((-2 * Math.PI * 150) / sr), hop = Math.round(sr * 0.005), n = Math.floor(x.length / hop);
  const env = new Float32Array(n);
  let y1 = 0, y2 = 0;
  for (let f = 0; f < n; f++) {
    let e = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) { y1 = (1 - a) * x[i] + a * y1; y2 = (1 - a) * y1 + a * y2; e += y2 * y2; }
    env[f] = 10 * Math.log10(e / hop + 1e-12);
  }
  const nov = new Float32Array(n);
  for (let f = 2; f < n; f++) nov[f] = Math.max(0, env[f] - env[f - 2]);
  return { nov, hop: hop / sr, env };
}

/** Best phase (s) of a beat train of the given BPM on a novelty curve, and its score. */
function fitPhase(nov: Float32Array, hop: number, bpm: number) {
  const P = 60 / bpm, steps = Math.round(P / 0.002);
  let best = { phase: 0, score: -1 };
  for (let k = 0; k < steps; k++) {
    const ph = k * 0.002;
    let sc = 0;
    for (let t = ph; t / hop < nov.length - 1; t += P) { const i = Math.round(t / hop); sc += Math.max(nov[i - 1] ?? 0, nov[i], nov[i + 1]); }
    if (sc > best.score) best = { phase: ph, score: sc };
  }
  return best;
}

/**
 * Tempo + beat phase from a backing track: our tempo engine (web-audio-beat-
 * detector) gives the BPM; we then refine it to ±0.02 BPM and lock the phase
 * on the low band (kick/bass), so bar lines land on the beat, not on hats —
 * a rounded BPM alone drifts a whole beat over a 3-minute song.
 * Pass `bpm` to keep a tempo the user typed and only find the phase.
 */
export async function gridFromBacking(buffer: AudioBuffer, bpm?: number): Promise<Grid | null> {
  const { nov, hop } = lowNovelty(buffer);
  if (bpm) return { bpm, offset: fitPhase(nov, hop, bpm).phase };
  let bpm0 = 0;
  try {
    const r = await guess(buffer, { minTempo: 70, maxTempo: 180 });
    bpm0 = (r as { tempo?: number }).tempo ?? r.bpm; // unrounded when the worker provides it
  } catch { /* no beats found */ }
  if (!bpm0 || !Number.isFinite(bpm0)) return null;
  // beat trackers sometimes lock on 2/3 or 3/2 of the real tempo (3/4 and swung grooves):
  // compare the average hit strength per beat and only switch when clearly better
  const perBeat = (b: number) => { const f = fitPhase(nov, hop, b); return f.score / Math.max(1, (nov.length * hop - f.phase) / (60 / b)); };
  let base = perBeat(bpm0);
  for (const alt of [bpm0 * 1.5, bpm0 / 1.5]) {
    if (alt < 60 || alt > 200) continue;
    const m = perBeat(alt);
    if (m > base * 1.15) { bpm0 = alt; base = m; }
  }
  let best = { bpm: bpm0, ...fitPhase(nov, hop, bpm0) };
  for (let b = bpm0 - 0.5; b <= bpm0 + 0.5; b += 0.02) {
    const f = fitPhase(nov, hop, b);
    if (f.score > best.score * 1.002) best = { bpm: b, ...f };
    if ((Math.round((b - bpm0 + 0.5) / 0.02) & 7) === 0) await tick();
  }
  const rounded = Math.round(best.bpm);
  if (Math.abs(best.bpm - rounded) < 0.08) { const f = fitPhase(nov, hop, rounded); if (f.score >= best.score * 0.98) best = { bpm: rounded, ...f }; }
  return { bpm: Math.round(best.bpm * 100) / 100, offset: best.phase };
}

/**
 * Meter from accents: the kick/bass hits on each beat of the grid, folded by
 * 3 and by 4 beats per bar. The fold with the stronger, more regular downbeat
 * wins; 4/4 unless 3 is clearly better. Our own engine — no model.
 */
export function estimateMeter(buffer: AudioBuffer, grid: Grid): { meter: "4/4" | "3/4"; confidence: number } {
  // accent = loudest low-band level just after each beat (linear power, so a louder downbeat counts)
  const { env, hop } = lowNovelty(buffer), P = 60 / grid.bpm;
  const acc: number[] = [];
  for (let t = grid.offset; t / hop < env.length - 12; t += P) {
    const i = Math.round(t / hop); let m = 0;
    for (let j = Math.max(0, i - 2); j <= i + 10; j++) { const v = Math.pow(10, env[j] / 10); if (v > m) m = v; }
    acc.push(Math.sqrt(m));
  }
  if (acc.length < 24) return { meter: "4/4", confidence: 0 };
  const contrast = (m: number) => {
    let best = 0;
    for (let ph = 0; ph < m; ph++) {
      const prof = new Array(m).fill(0), cnt = new Array(m).fill(0);
      acc.forEach((v, k) => { prof[(k + ph) % m] += v; cnt[(k + ph) % m]++; });
      const avg = prof.map((v, k) => v / Math.max(1, cnt[k]));
      const mean = avg.reduce((a, b) => a + b, 0) / m;
      best = Math.max(best, mean > 0 ? avg[0] / mean : 0);
    }
    return best;
  };
  const c3 = contrast(3), c4 = contrast(4);
  return c3 > c4 * 1.12 ? { meter: "3/4", confidence: Math.min(1, (c3 / c4 - 1) * 3) } : { meter: "4/4", confidence: Math.min(1, Math.max(0, (c4 / Math.max(1e-6, c3) - 1) * 3)) };
}

/**
 * Where bar 1 starts: the beat grid gives the beat phase; the downbeat is the beat
 * in each bar with the strongest kick/bass accent (the same accent fold as
 * estimateMeter). Returns the first downbeat time in seconds, reduced to within
 * the first bar (so bar 1 is the first whole bar of the song).
 */
export function findBarOne(buffer: AudioBuffer, grid: Grid, beatsPerBar: number): { start: number; confidence: number } {
  const { env, hop } = lowNovelty(buffer), P = 60 / grid.bpm, m = Math.max(1, Math.round(beatsPerBar)), bar = P * beatsPerBar;
  const acc: number[] = [];
  for (let t = grid.offset; t / hop < env.length - 12; t += P) {
    const i = Math.round(t / hop); let v = 0;
    for (let j = Math.max(0, i - 2); j <= i + 10; j++) { const w = Math.pow(10, env[j] / 10); if (w > v) v = w; }
    acc.push(Math.sqrt(v));
  }
  if (m === 1 || acc.length < m * 4) return { start: grid.offset % bar, confidence: 0 };
  const prof = new Array(m).fill(0), cnt = new Array(m).fill(0);
  acc.forEach((v, k) => { prof[k % m] += v; cnt[k % m]++; });
  const avg = prof.map((v, k) => v / Math.max(1, cnt[k]));
  let best = 0; for (let k = 1; k < m; k++) if (avg[k] > avg[best]) best = k;
  const sorted = [...avg].sort((a, b) => b - a);
  const confidence = sorted[0] > 0 ? Math.min(1, (sorted[0] / Math.max(1e-9, sorted[1]) - 1) * 2) : 0;
  const first = grid.offset + best * P;
  return { start: ((first % bar) + bar) % bar, confidence };
}

/**
 * Tempo from onsets alone (no backing): autocorrelation of a smoothed onset
 * train, scored at the beat, half-beat and double-beat lags with a prior
 * around 110 BPM, then refined on a 0.02 BPM comb. Vocals give a usable but
 * less certain answer — the UI says so.
 */
export function estimateTempo(onsets: Onset[], duration: number): { bpm: number; confidence: number } | null {
  if (onsets.length < 12) return null;
  const hop = 0.01, n = Math.ceil(duration / hop) + 1, x = new Float64Array(n);
  for (const o of onsets) { const c = Math.round(o.time / hop); for (let k = -3; k <= 3; k++) if (c + k >= 0 && c + k < n) x[c + k] += o.strength * Math.exp(-(k * k) / 4); }
  const ac = (lagSec: number) => { const L = Math.round(lagSec / hop); let s = 0; for (let i = 0; i + L < n; i++) s += x[i] * x[i + L]; return s / Math.max(1, n - L); };
  const zero = ac(0) || 1;
  let best = { bpm: 0, s: -Infinity }, second = -Infinity;
  for (let bpm = 60; bpm <= 180; bpm += 0.5) {
    const T = 60 / bpm, prior = Math.exp(-0.5 * (Math.log2(bpm / 110) / 0.6) ** 2);
    const s = (ac(T) + 0.5 * ac(T / 2) + 0.25 * ac(2 * T)) / zero * (0.6 + 0.4 * prior);
    if (s > best.s) { if (Math.abs(bpm - best.bpm) > 4) second = best.s; best = { bpm, s }; } else if (Math.abs(bpm - best.bpm) > 4 && s > second) second = s;
  }
  let fine = best.bpm, fv = -1;
  for (let b = best.bpm - 1; b <= best.bpm + 1; b += 0.02) { const f = circularFit(onsets, 30 / b); if (f.coherence > fv) { fv = f.coherence; fine = b; } }
  if (Math.abs(fine - Math.round(fine)) < 0.1) fine = Math.round(fine);
  return { bpm: Math.round(fine * 100) / 100, confidence: Math.max(0, Math.min(1, (best.s - Math.max(0, second)) / best.s * 2 + fv * 0.5)) };
}

/** Grid phase from the vocal itself (on the 1/8 grid — vocals rarely sit only on beats). */
export function phaseFromOnsets(onsets: Onset[], bpm: number): number {
  return circularFit(onsets, 30 / bpm).phase;
}

// ─────────────────────────── guide alignment (DTW) ───────────────────────────
export interface Features { hop: number; n: number; dim: number; data: Float32Array }

/**
 * `rhythm` mode keeps mostly loudness and attacks (little spectral shape), so a
 * harmony or ad-lib can be lined up with a lead singing different notes.
 */
export async function dtwFeatures(channels: Float32Array[], sr: number, mode: "full" | "rhythm" = "full"): Promise<Features> {
  const x = monoOf(channels), N = 1024, hop = Math.round(sr * 0.01), dim = 21;
  const n = Math.max(1, Math.floor((x.length - N) / hop) + 1), w = hann(N);
  const re = new Float64Array(N), im = new Float64Array(N), data = new Float32Array(n * dim);
  const edges = Array.from({ length: 21 }, (_, i) => Math.round((80 * Math.pow(8000 / 80, i / 20) / sr) * N));
  for (let f = 0; f < n; f++) {
    if (f % 3000 === 0 && f) await tick();
    const o = f * hop;
    for (let i = 0; i < N; i++) { re[i] = (x[o + i] ?? 0) * w[i]; im[i] = 0; }
    fft(re, im);
    let tot = 0;
    for (let b = 0; b < 20; b++) {
      let e = 1e-10;
      for (let k = edges[b]; k < Math.max(edges[b] + 1, edges[b + 1]); k++) e += re[k] * re[k] + im[k] * im[k];
      data[f * dim + b] = Math.log10(e); tot += e;
    }
    data[f * dim + 20] = Math.log10(tot);
  }
  // per-frame spectral shape (mean removed) + z-scored loudness
  let mu = 0, sd = 0;
  for (let f = 0; f < n; f++) mu += data[f * dim + 20];
  mu /= n;
  for (let f = 0; f < n; f++) sd += (data[f * dim + 20] - mu) ** 2;
  sd = Math.sqrt(sd / n) || 1;
  for (let f = 0; f < n; f++) {
    let m = 0; for (let b = 0; b < 20; b++) m += data[f * dim + b];
    m /= 20;
    const loud = (data[f * dim + 20] - mu) / sd;
    const silent = loud < -1.2;
    for (let b = 0; b < 20; b++) data[f * dim + b] = silent ? 0 : (data[f * dim + b] - m) * (mode === "rhythm" ? 0.12 : 0.6);
    data[f * dim + 20] = loud * (mode === "rhythm" ? 3 : 2);
  }
  return { hop: hop / sr, n, dim, data };
}

/**
 * Global offset (s) of `a` inside `b` from their loudness envelopes: how much
 * later the same material appears in `b`. Small offsets are preferred (most
 * takes are exported from bar 1), so repeated choruses don't fool it.
 */
export function estimateOffset(a: Features, b: Features, maxSec = 30): number {
  const dec = 5, la: number[] = [], lb: number[] = [], k = a.dim - 1;
  for (let i = 0; i < a.n; i += dec) la.push(Math.max(-1.5, a.data[i * a.dim + k]));
  for (let i = 0; i < b.n; i += dec) lb.push(Math.max(-1.5, b.data[i * b.dim + k]));
  const hop = a.hop * dec, maxLag = Math.round(maxSec / hop);
  const score = (lag: number) => {
    let s = 0, c = 0;
    for (let i = 0; i < la.length; i++) { const j = i + lag; if (j < 0 || j >= lb.length) continue; s += la[i] * lb[j]; c++; }
    return c > la.length * 0.3 ? s / c : -Infinity;
  };
  let best = 0, bv = score(0);
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const v = score(lag) - 0.04 * Math.abs(lag * hop); // prior: stay near 0
    if (v > bv * 1.15 + 0.02 && v > bv) { bv = v; best = lag; }
  }
  return best * hop;
}

/**
 * Banded DTW (slope-1 band around `offsetSec`, free start and end so partial
 * takes work); returns, for each frame of `a`, the matching time in `b` (s).
 */
export async function dtwMap(a: Features, b: Features, radiusSec = 1.5, offsetSec = 0): Promise<Float32Array> {
  const n = a.n, m = b.n, R = Math.round(radiusSec / a.hop), W = 2 * R + 1, dim = a.dim, off = Math.round(offsetSec / a.hop);
  const D = new Float32Array(n * W).fill(Infinity), back = new Uint8Array(n * W);
  const centre = (i: number) => i + off;
  const cell = (i: number, j: number) => { const c = j - centre(i) + R; return i >= 0 && c >= 0 && c < W && j >= 0 && j < m ? i * W + c : -1; };
  for (let i = 0; i < n; i++) {
    if (i % 2000 === 0 && i) await tick();
    const ci = centre(i);
    for (let j = Math.max(0, ci - R); j <= Math.min(m - 1, ci + R); j++) {
      let d = 0;
      for (let k = 0; k < dim; k++) { const v = a.data[i * dim + k] - b.data[j * dim + k]; d += v * v; }
      d = Math.sqrt(d);
      const id = i * W + (j - ci + R);
      if (i === 0) { D[id] = d; continue; } // free start
      let best = Infinity, dir = 0;
      const p1 = cell(i - 1, j - 1), p2 = cell(i - 1, j), p3 = cell(i, j - 1);
      if (p1 >= 0 && D[p1] < best) { best = D[p1]; dir = 1; }
      if (p2 >= 0 && D[p2] + d * 0.5 < best) { best = D[p2] + d * 0.5; dir = 2; }
      if (p3 >= 0 && D[p3] + d * 0.5 < best) { best = D[p3] + d * 0.5; dir = 3; }
      if (best === Infinity) continue;
      D[id] = best + d; back[id] = dir;
    }
  }
  // free end: cheapest cell in the last row
  let i = n - 1, j = -1, bv = Infinity;
  for (let q = Math.max(0, centre(i) - R); q <= Math.min(m - 1, centre(i) + R); q++) { const id = cell(i, q); if (id >= 0 && D[id] < bv) { bv = D[id]; j = q; } }
  const out = new Float32Array(n);
  if (j < 0) { for (let k = 0; k < n; k++) out[k] = (k + off) * b.hop; return out; }
  const sumJ = new Float64Array(n), cnt = new Float64Array(n);
  while (i >= 0 && j >= 0) {
    sumJ[i] += j; cnt[i]++;
    if (i === 0) break;
    const id = cell(i, j), dir = id >= 0 ? back[id] : 1;
    if (dir === 2) i--; else if (dir === 3) j--; else { i--; j--; }
  }
  const raw = new Float32Array(n);
  for (let k = 0; k < n; k++) raw[k] = cnt[k] ? sumJ[k] / cnt[k] : k + off;
  const tmp: number[] = [];
  for (let k = 0; k < n; k++) {
    tmp.length = 0;
    for (let q = Math.max(0, k - 4); q <= Math.min(n - 1, k + 4); q++) tmp.push(raw[q]);
    tmp.sort((p, q) => p - q);
    out[k] = tmp[tmp.length >> 1];
    if (k && out[k] < out[k - 1]) out[k] = out[k - 1];
  }
  for (let k = 0; k < n; k++) out[k] *= b.hop;
  return out;
}
export const mapAt = (map: Float32Array, hop: number, t: number) => {
  const p = t / hop, i = Math.floor(p);
  if (i < 0) return map[0] + (t - 0);
  if (i >= map.length - 1) return map[map.length - 1] + (t - (map.length - 1) * hop);
  return map[i] + (map[i + 1] - map[i]) * (p - i);
};

// ─────────────────────────── anchors & warp ───────────────────────────
export interface Anchor {
  id: number;
  /** onset time in the original take (s) */
  src: number;
  /** where the reference says it belongs (s) */
  ref: number;
  /** where it will be placed (s) */
  target: number;
  enabled: boolean;
  /** dragged by hand: engine re-runs keep it */
  manual: boolean;
  strength: number;
}

export interface TimingSettings { sub: Subdivision; strength: number; windowMs: number; slipMs: number }
export const TIMING_DEFAULT: TimingSettings = { sub: "1/16", strength: 0.85, windowMs: 90, slipMs: 0 };

export type RefFn = (t: number) => number;
export const gridRef = (g: Grid, sub: Subdivision): RefFn => t => nearestGrid(t, g, sub);
/**
 * Guide reference: DTW gives the matching moment to ~10 ms; when the guide has
 * an attack within ±70 ms of it, snap to that attack (our onset detector is
 * accurate to ~2 ms) so words land on the guide's consonants, not on a frame.
 */
export const guideRef = (map: Float32Array, hop: number, targetOnsets?: number[]): RefFn => t => {
  const m = mapAt(map, hop, t);
  if (!targetOnsets?.length) return m;
  let lo = 0, hi = targetOnsets.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (targetOnsets[mid] <= m) lo = mid; else hi = mid; }
  const best = Math.abs(targetOnsets[lo] - m) <= Math.abs(targetOnsets[hi] - m) ? targetOnsets[lo] : targetOnsets[hi];
  return Math.abs(best - m) <= 0.07 ? best : m;
};

/** Overall placement: median signed offset (ms) between onsets and their reference. */
export function medianOffsetMs(onsets: Onset[], ref: RefFn, windowMs: number) {
  const d = onsets.map(o => (ref(o.time) - o.time) * 1000).filter(v => Math.abs(v) <= windowMs * 1.5).sort((a, b) => a - b);
  return d.length ? d[d.length >> 1] : 0;
}

export function planAnchors(onsets: Onset[], ref: RefFn, s: TimingSettings, keep: Anchor[] = []): Anchor[] {
  const slip = s.slipMs / 1000;
  return onsets.map((o, id) => {
    const placed = o.time + slip;
    const r = ref(placed), dev = r - placed;
    const kept = keep.find(k => k.manual && Math.abs(k.src - o.time) < 0.003);
    if (kept) return { ...kept, id, ref: r };
    const inWin = Math.abs(dev) * 1000 <= s.windowMs;
    return { id, src: o.time, ref: r, target: inWin ? placed + s.strength * dev : placed, enabled: inWin, manual: false, strength: o.strength };
  });
}

/**
 * Warp map from anchors. Ends follow the slip; disabled anchors still ride the
 * slip so they don't move relative to their neighbours. Each segment keeps at
 * least 40 % and at most 250 % of its original length.
 */
/**
 * A section moved by hand (source seconds a–b of the original take).
 *  • glued    — the section moves inside the warp; a short zone either side
 *               stretches/squeezes so it stays joined (good in tight spots).
 *  • detached — the rendered section is lifted and dropped δ later/earlier;
 *               everything outside it is left exactly as it was.
 */
export interface SectionMove { id: string; a: number; b: number; ms: number; mode: "glued" | "detached" }
/** How far a source moment is pushed by section moves (seconds). */
export const sectionOffset = (moves: SectionMove[] | undefined, s: number) => (moves ?? []).reduce((o, m) => (s >= m.a && s <= m.b ? o + m.ms / 1000 : o), 0);

const interp = (pts: { s: number; d: number }[], s: number) => {
  if (s <= pts[0].s) return pts[0].d + (s - pts[0].s);
  for (let i = 1; i < pts.length; i++) if (s <= pts[i].s) { const p0 = pts[i - 1], p1 = pts[i]; return p1.s > p0.s ? p0.d + ((s - p0.s) / (p1.s - p0.s)) * (p1.d - p0.d) : p1.d; }
  const l = pts[pts.length - 1]; return l.d + (s - l.s);
};

export function buildWarp(anchors: Anchor[], duration: number, slipMs: number, moves: SectionMove[] = []): WarpMap {
  const slip = slipMs / 1000;
  let pts = [{ s: 0, d: slip }, ...anchors.filter(a => a.enabled).map(a => ({ s: a.src, d: a.target })), { s: duration, d: duration + slip }]
    .sort((a, b) => a.s - b.s);
  for (const m of moves) {
    if (m.mode !== "glued" || !m.ms || m.b <= m.a) continue;
    const dl = m.ms / 1000, zone = Math.min(0.6, Math.max(0.15, Math.abs(dl) * 6));
    const pin = (s: number, shift: number) => ({ s, d: interp(pts, s) + shift });
    const extra = [pin(Math.max(0, m.a - zone), 0), pin(m.a, dl), pin(m.b, dl), pin(Math.min(duration, m.b + zone), 0)];
    pts = [...pts.filter(p => p.s < m.a - zone || p.s > m.b + zone), ...pts.filter(p => p.s > m.a && p.s < m.b).map(p => ({ s: p.s, d: p.d + dl })), ...extra]
      .sort((x, y) => x.s - y.s).filter((p, i, arr) => i === 0 || p.s - arr[i - 1].s > 1e-4);
  }
  for (let i = 1; i < pts.length; i++) {
    const ds = pts[i].s - pts[i - 1].s;
    pts[i].d = Math.min(pts[i - 1].d + 2.5 * ds, Math.max(pts[i].d, pts[i - 1].d + 0.4 * ds));
  }
  for (let i = pts.length - 2; i >= 0; i--) {
    const ds = pts[i + 1].s - pts[i].s;
    pts[i].d = Math.max(pts[i + 1].d - 2.5 * ds, Math.min(pts[i].d, pts[i + 1].d - 0.4 * ds));
  }
  return { src: pts.map(p => p.s), dst: pts.map(p => p.d) };
}

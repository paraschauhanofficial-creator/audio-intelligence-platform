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
function lowNovelty(buffer: AudioBuffer): { nov: Float32Array; hop: number } {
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
  return { nov, hop: hop / sr };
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

/** Grid phase from the vocal itself (on the 1/8 grid — vocals rarely sit only on beats). */
export function phaseFromOnsets(onsets: Onset[], bpm: number): number {
  return circularFit(onsets, 30 / bpm).phase;
}

// ─────────────────────────── guide alignment (DTW) ───────────────────────────
export interface Features { hop: number; n: number; dim: number; data: Float32Array }

export async function dtwFeatures(channels: Float32Array[], sr: number): Promise<Features> {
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
    for (let b = 0; b < 20; b++) data[f * dim + b] = silent ? 0 : (data[f * dim + b] - m) * 0.6;
    data[f * dim + 20] = loud * 2;
  }
  return { hop: hop / sr, n, dim, data };
}

/** Banded DTW; returns, for each frame of `a`, the matching time in `b` (s). */
export async function dtwMap(a: Features, b: Features, radiusSec = 1.5): Promise<Float32Array> {
  const n = a.n, m = b.n, R = Math.round(radiusSec / a.hop), W = 2 * R + 1, dim = a.dim;
  const D = new Float32Array(n * W).fill(Infinity), back = new Uint8Array(n * W);
  const centre = (i: number) => Math.round((i * (m - 1)) / Math.max(1, n - 1));
  const cell = (i: number, j: number) => { const c = j - centre(i) + R; return c >= 0 && c < W ? i * W + c : -1; };
  for (let i = 0; i < n; i++) {
    if (i % 2000 === 0 && i) await tick();
    const ci = centre(i);
    for (let j = Math.max(0, ci - R); j <= Math.min(m - 1, ci + R); j++) {
      let d = 0;
      for (let k = 0; k < dim; k++) { const v = a.data[i * dim + k] - b.data[j * dim + k]; d += v * v; }
      d = Math.sqrt(d);
      const id = i * W + (j - ci + R);
      if (i === 0 && j === 0) { D[id] = d; continue; }
      let best = Infinity, dir = 0;
      const p1 = i > 0 && j > 0 ? cell(i - 1, j - 1) : -1, p2 = i > 0 ? cell(i - 1, j) : -1, p3 = j > 0 ? cell(i, j - 1) : -1;
      if (p1 >= 0 && D[p1] < best) { best = D[p1]; dir = 1; }
      if (p2 >= 0 && D[p2] + d * 0.5 < best) { best = D[p2] + d * 0.5; dir = 2; }
      if (p3 >= 0 && D[p3] + d * 0.5 < best) { best = D[p3] + d * 0.5; dir = 3; }
      if (best === Infinity) continue;
      D[id] = best + d; back[id] = dir;
    }
  }
  // backtrack
  const sumJ = new Float64Array(n), cnt = new Float64Array(n);
  let i = n - 1, j = m - 1;
  if (cell(i, j) < 0 || D[cell(i, j)] === Infinity) { // band missed the corner → straight diagonal
    const out = new Float32Array(n); for (let k = 0; k < n; k++) out[k] = (centre(k) * b.hop); return out;
  }
  while (i >= 0 && j >= 0) {
    sumJ[i] += j; cnt[i]++;
    const id = cell(i, j), dir = id >= 0 ? back[id] : 1;
    if (i === 0 && j === 0) break;
    if (dir === 1) { i--; j--; } else if (dir === 2) i--; else if (dir === 3) j--; else { i--; j--; }
  }
  const raw = new Float32Array(n);
  for (let k = 0; k < n; k++) raw[k] = cnt[k] ? sumJ[k] / cnt[k] : centre(k);
  // median-smooth (9 frames) and keep monotonic
  const out = new Float32Array(n), tmp: number[] = [];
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
export const guideRef = (map: Float32Array, hop: number): RefFn => t => mapAt(map, hop, t);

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
export function buildWarp(anchors: Anchor[], duration: number, slipMs: number): WarpMap {
  const slip = slipMs / 1000;
  const pts = [{ s: 0, d: slip }, ...anchors.filter(a => a.enabled).map(a => ({ s: a.src, d: a.target })), { s: duration, d: duration + slip }]
    .sort((a, b) => a.s - b.s);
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

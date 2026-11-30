/**
 * Mix Doctor — track profiling — src/intelligence/compare/analyze.ts
 *
 * Builds a "mix fingerprint" from audio, entirely in the browser with our own
 * engines (priority rule: our engines first):
 *   • loudness, true peak, LRA, momentary / short-term   → loudness/bs1770
 *   • tonal balance: 10 octave bands of the long-term average spectrum
 *     (mid channel), level-independent
 *   • stereo image per band: side-vs-mid energy + correlation, low-end mono check
 *   • dynamics: crest factor, PLR, PSR, short-term loudness curve
 *   • tempo (web-audio-beat-detector, already in the app) and key (ears/keyDetector)
 */
import { measureLoudness, LoudnessAccumulator, KWeighting } from "../loudness/bs1770";
import { trackEngine } from "@/lib/engineTelemetry";
import { computeTimeline, type Timeline } from "./timeline";

export const BANDS = [
  { key: "sub", label: "Sub", lo: 20, hi: 40 },
  { key: "low", label: "Low bass", lo: 40, hi: 80 },
  { key: "bass", label: "Bass", lo: 80, hi: 160 },
  { key: "lowmid", label: "Low mids", lo: 160, hi: 320 },
  { key: "mud", label: "Body", lo: 320, hi: 640 },
  { key: "mid", label: "Mids", lo: 640, hi: 1250 },
  { key: "uppermid", label: "Upper mids", lo: 1250, hi: 2500 },
  { key: "presence", label: "Presence", lo: 2500, hi: 5000 },
  { key: "brilliance", label: "Brilliance", lo: 5000, hi: 10000 },
  { key: "air", label: "Air", lo: 10000, hi: 20000 },
] as const;
export type BandKey = (typeof BANDS)[number]["key"];

export const WIDTH_BANDS = [
  { key: "low", label: "Low end < 150 Hz", lo: 20, hi: 150 },
  { key: "lowmid", label: "Low mids 150–600", lo: 150, hi: 600 },
  { key: "mid", label: "Mids 0.6–3 kHz", lo: 600, hi: 3000 },
  { key: "high", label: "Highs 3–8 kHz", lo: 3000, hi: 8000 },
  { key: "air", label: "Air > 8 kHz", lo: 8000, hi: 20000 },
] as const;
export type WidthKey = (typeof WIDTH_BANDS)[number]["key"];

export interface TrackProfile {
  name: string;
  duration: number;
  sampleRate: number;
  channels: number;
  // loudness
  integrated: number; shortTermMax: number; momentaryMax: number; lra: number | null;
  truePeak: number; samplePeak: number;
  plr: number | null;     // TP − integrated
  psr: number | null;     // TP − median short-term (density / punch)
  crest: number;          // sample peak − RMS (dB)
  rms: number;            // dBFS
  stCurve: number[];      // short-term loudness, 1 value per second (normalised timeline)
  // tone
  bands: Record<BandKey, number>; // dB relative to the track's own total (level-independent)
  tilt: number;           // dB / octave slope 100 Hz → 8 kHz
  centroid: number;       // Hz
  // stereo
  correlation: number;    // −1 … 1
  width: number;          // side/mid energy, dB (−∞ = mono)
  widthBands: Record<WidthKey, number>; // side/mid dB per band
  lowMonoOk: boolean;     // side below 120 Hz at least 12 dB under mid
  // musical
  tempo: number | null;
  key: string | null;
  analysedAt: string;
  /** time-resolved analysis (missing on profiles saved before it existed) */
  timeline?: Timeline;
  /** 1/3-octave spectrum of the mid signal, dB relative to the track's total, at THIRD_OCTAVES (missing on older profiles) */
  third?: number[];
}

/** ISO 1/3-octave centres, 20 Hz … 20 kHz. */
export const THIRD_OCTAVES = [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000];

// ── FFT (radix-2, in place) ────────────────────────────────────────────────
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

const db = (p: number) => (p > 1e-20 ? 10 * Math.log10(p) : -200);

/** Long-term spectra of mid and side (power per FFT bin, averaged). */
function spectra(L: Float32Array, R: Float32Array, sr: number) {
  const N = 4096, hop = 4096;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const mid = new Float64Array(N / 2), side = new Float64Array(N / 2);
  const mr = new Float64Array(N), mi = new Float64Array(N), sr2 = new Float64Array(N), si = new Float64Array(N);
  let frames = 0;
  // skip near-silent frames so intros / fades don't skew the balance
  for (let start = 0; start + N <= L.length; start += hop) {
    let e = 0;
    for (let i = 0; i < N; i += 4) { const m = (L[start + i] + R[start + i]) * 0.5; e += m * m; }
    if (e / (N / 4) < 1e-6) continue;
    for (let i = 0; i < N; i++) {
      const l = L[start + i], r = R[start + i];
      mr[i] = (l + r) * 0.5 * win[i]; mi[i] = 0;
      sr2[i] = (l - r) * 0.5 * win[i]; si[i] = 0;
    }
    fft(mr, mi); fft(sr2, si);
    for (let k = 0; k < N / 2; k++) { mid[k] += mr[k] * mr[k] + mi[k] * mi[k]; side[k] += sr2[k] * sr2[k] + si[k] * si[k]; }
    frames++;
  }
  if (frames > 0) for (let k = 0; k < N / 2; k++) { mid[k] /= frames; side[k] /= frames; }
  return { mid, side, binHz: sr / N };
}

function bandPower(spec: Float64Array, binHz: number, lo: number, hi: number) {
  let p = 0;
  const a = Math.max(1, Math.floor(lo / binHz)), b = Math.min(spec.length - 1, Math.ceil(hi / binHz));
  for (let k = a; k <= b; k++) p += spec[k];
  return p;
}

/** Telemetry wrapper — see lib/engineTelemetry.ts (engine "mix-doctor"). */
export function analyzeTrack(...args: Parameters<typeof analyzeTrackImpl>) {
  return trackEngine("mix-doctor", () => analyzeTrackImpl(...args), { audioSec: args[0].duration });
}
async function analyzeTrackImpl(buffer: AudioBuffer, name: string, file?: File): Promise<TrackProfile> {
  const sr = buffer.sampleRate;
  const L = buffer.getChannelData(0), R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const chans = buffer.numberOfChannels > 1 ? [L, R] : [L];

  // loudness (exact BS.1770)
  const lr = measureLoudness(chans, sr, true);

  // short-term curve, one point per second, + median short-term for PSR
  const acc = new LoudnessAccumulator();
  const kw = chans.map(() => new KWeighting(sr));
  const hop = Math.round(sr * 0.1), ms = new Float64Array(chans.length);
  const curve: number[] = [];
  for (let s = 0, i = 0; s + hop <= L.length; s += hop, i++) {
    for (let c = 0; c < chans.length; c++) ms[c] = kw[c].sumSquares(chans[c], s, s + hop) / hop;
    acc.pushSubBlock(ms);
    if (i % 10 === 9) curve.push(acc.shortTerm);
  }
  const st = acc.shortTermHistory().filter(Number.isFinite).sort((a, b) => a - b);
  const stMedian = st.length ? st[Math.floor(st.length / 2)] : -Infinity;

  // RMS / crest
  let sq = 0, n = 0;
  for (const c of chans) for (let i = 0; i < c.length; i += 2) { sq += c[i] * c[i]; n++; }
  const rms = db(sq / Math.max(1, n));
  const crest = lr.samplePeakDb - rms;

  // spectrum + stereo
  const { mid, side, binHz } = spectra(L, R, sr);
  let total = 0; for (let k = 1; k < mid.length; k++) total += mid[k];
  const bands = {} as Record<BandKey, number>;
  for (const b of BANDS) bands[b.key] = db(bandPower(mid, binHz, b.lo, Math.min(b.hi, sr / 2)) / total);
  // tilt: least-squares slope of octave band levels (bass … brilliance) per octave
  const pts = BANDS.slice(2, 9).map((b, i) => ({ x: i, y: bands[b.key] }));
  const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const tilt = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
  let cw = 0, cs = 0;
  for (let k = 1; k < mid.length; k++) { cw += k * binHz * mid[k]; cs += mid[k]; }

  const third = THIRD_OCTAVES.map(fc => {
    const lo = fc / Math.pow(2, 1 / 6), hi = Math.min(fc * Math.pow(2, 1 / 6), sr / 2);
    return hi <= lo ? -90 : Math.max(-90, Math.round(db(bandPower(mid, binHz, lo, hi) / total) * 10) / 10);
  });

  const widthBands = {} as Record<WidthKey, number>;
  for (const b of WIDTH_BANDS) widthBands[b.key] = db(bandPower(side, binHz, b.lo, Math.min(b.hi, sr / 2)) / Math.max(1e-20, bandPower(mid, binHz, b.lo, Math.min(b.hi, sr / 2))));
  let sideAll = 0; for (let k = 1; k < side.length; k++) sideAll += side[k];
  const lowSide = db(bandPower(side, binHz, 20, 120) / Math.max(1e-20, bandPower(mid, binHz, 20, 120)));

  // correlation (time domain, decimated)
  let sLL = 0, sRR = 0, sLR = 0;
  for (let i = 0; i < L.length; i += 4) { sLL += L[i] * L[i]; sRR += R[i] * R[i]; sLR += L[i] * R[i]; }
  const correlation = sLL > 0 && sRR > 0 ? sLR / Math.sqrt(sLL * sRR) : 1;

  // musical info (existing app engines; failures are non-fatal)
  let tempo: number | null = null, key: string | null = null;
  try {
    const { analyze } = await import("web-audio-beat-detector");
    tempo = Math.round(await analyze(buffer));
  } catch { /* tempo optional */ }
  if (file) {
    try {
      const { detectKey } = await import("../ears/keyDetector");
      const k = await detectKey(file) as { key?: string | null; scale?: string | null } | null;
      if (k?.key) key = `${k.key}${k.scale ? ` ${k.scale}` : ""}`;
    } catch { /* key optional */ }
  }

  let timeline: Timeline | undefined;
  try { timeline = await computeTimeline(buffer); } catch (e) { console.warn("[Mix Doctor] timeline failed", e); }

  const fin = (v: number | null) => (v != null && Number.isFinite(v) ? v : null);
  return {
    name, duration: buffer.duration, sampleRate: sr, channels: buffer.numberOfChannels,
    integrated: lr.integrated, shortTermMax: lr.shortTermMax, momentaryMax: lr.momentaryMax, lra: lr.lra,
    truePeak: lr.truePeakDb, samplePeak: lr.samplePeakDb,
    plr: fin(lr.plr), psr: Number.isFinite(stMedian) ? lr.truePeakDb - stMedian : null,
    crest, rms, stCurve: curve,
    bands, tilt, centroid: cs > 0 ? cw / cs : 0,
    correlation, width: buffer.numberOfChannels > 1 ? db(sideAll / Math.max(1e-20, total)) : -200,
    widthBands, lowMonoOk: buffer.numberOfChannels < 2 || lowSide < -12,
    tempo, key, analysedAt: new Date().toISOString(), timeline, third,
  };
}

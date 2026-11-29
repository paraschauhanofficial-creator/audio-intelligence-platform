/**
 * NOKASHI Loudness Engine — src/intelligence/loudness/bs1770.ts
 *
 * Our own implementation of ITU-R BS.1770-4 / EBU R128 / EBU Tech 3342:
 *   • K-weighting (stage 1 pre-filter + stage 2 RLB high-pass), exact
 *     coefficients for ANY sample rate (bilinear design that reproduces the
 *     ITU 48 kHz table to 1e-12).
 *   • Momentary (400 ms), short-term (3 s), integrated (absolute −70 LUFS +
 *     relative −10 LU gating), loudness range (LRA, −20 LU relative gate,
 *     10th→95th percentile of short-term values).
 *   • True peak via 4× oversampling (48-tap polyphase windowed-sinc FIR,
 *     12 taps per phase as in BS.1770 Annex 2).
 *
 * The same maths runs live in public/worklets/nokashi-dsp.js (nk-meter),
 * which posts 100 ms sub-blocks into LoudnessAccumulator below — so the DAW
 * meter, the AI engines and the export report all agree with each other.
 *
 * Fixes vs the old ears/lufsDetector:
 *   – the −0.691 offset was applied twice and stereo channels were AVERAGED
 *     instead of SUMMED (−3.01 dB); a "+3.8 LU calibration" hid both bugs and
 *     made mono files read ~3 LU too loud. No calibration fudge is needed now.
 */

export const ABS_GATE_LUFS = -70;
export const REL_GATE_LU = -10;
export const LRA_REL_GATE_LU = -20;

export interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

/** K-weighting biquads for a given sample rate (libebur128-style design). */
export function kWeightingCoeffs(sampleRate: number): [Biquad, Biquad] {
  // Stage 1 — high-shelf pre-filter (acoustic effect of the head)
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sampleRate);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s1: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // Stage 2 — RLB high-pass
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sampleRate);
  a0 = 1 + K / Q + K * K;
  const s2: Biquad = {
    b0: 1, b1: -2, b2: 1,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  return [s1, s2];
}

/** Stateful K-weighting filter for one channel (direct form I, float64 state). */
export class KWeighting {
  private s1: Biquad; private s2: Biquad;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  private u1 = 0; private u2 = 0; private z1 = 0; private z2 = 0;
  constructor(sampleRate: number) { [this.s1, this.s2] = kWeightingCoeffs(sampleRate); }
  /** Returns the sum of squares of the K-weighted samples in [from, to). */
  sumSquares(data: Float32Array, from: number, to: number): number {
    const a = this.s1, b = this.s2;
    let { x1, x2, y1, y2, u1, u2, z1, z2 } = this;
    let acc = 0;
    for (let i = from; i < to; i++) {
      const x0 = data[i];
      const y0 = a.b0 * x0 + a.b1 * x1 + a.b2 * x2 - a.a1 * y1 - a.a2 * y2;
      x2 = x1; x1 = x0; y2 = y1; y1 = y0;
      const z0 = b.b0 * y0 + b.b1 * u1 + b.b2 * u2 - b.a1 * z1 - b.a2 * z2;
      u2 = u1; u1 = y0; z2 = z1; z1 = z0;
      acc += z0 * z0;
    }
    Object.assign(this, { x1, x2, y1, y2, u1, u2, z1, z2 });
    return acc;
  }
}

// ── True peak ────────────────────────────────────────────────────────────────

export const TP_TAPS_PER_PHASE = 12;
export const TP_FACTOR = 4;

/** 4 phases × 12 taps windowed-sinc interpolator (phase 0 = original sample). */
export function truePeakFir(): Float64Array[] {
  const L = TP_TAPS_PER_PHASE * TP_FACTOR; // 48
  const centre = L / 2;                    // 24 → phase 0 hits a sample exactly
  const phases: Float64Array[] = [];
  for (let p = 0; p < TP_FACTOR; p++) {
    const taps = new Float64Array(TP_TAPS_PER_PHASE);
    let sum = 0;
    for (let j = 0; j < TP_TAPS_PER_PHASE; j++) {
      const k = j * TP_FACTOR + p;           // index in the long filter
      const t = (k - centre) / TP_FACTOR;    // time in input samples
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      // Kaiser-ish (Blackman) window over the 48-tap span
      const w = 0.42 + 0.5 * Math.cos((Math.PI * (k - centre)) / (centre + 1)) + 0.08 * Math.cos((2 * Math.PI * (k - centre)) / (centre + 1));
      taps[j] = sinc * w;
      sum += taps[j];
    }
    for (let j = 0; j < TP_TAPS_PER_PHASE; j++) taps[j] /= sum; // unity DC per phase
    phases.push(taps);
  }
  return phases;
}

/** Streaming true-peak detector for one channel. Returns linear peaks. */
export class TruePeakDetector {
  private phases = truePeakFir();
  private hist = new Float64Array(TP_TAPS_PER_PHASE);
  private pos = 0;
  /** Max |true peak| over data[from..to). */
  process(data: Float32Array, from = 0, to = data.length): number {
    const h = this.hist, n = TP_TAPS_PER_PHASE, ph = this.phases;
    let pos = this.pos, peak = 0;
    for (let i = from; i < to; i++) {
      h[pos] = data[i];
      for (let p = 0; p < TP_FACTOR; p++) {
        const c = ph[p];
        let acc = 0, idx = pos;
        for (let j = 0; j < n; j++) {
          acc += h[idx] * c[j];
          idx = idx === 0 ? n - 1 : idx - 1;
        }
        const a = acc < 0 ? -acc : acc;
        if (a > peak) peak = a;
      }
      // the raw sample is a valid point on the waveform too
      const s = data[i] < 0 ? -data[i] : data[i];
      if (s > peak) peak = s;
      pos = pos + 1 === n ? 0 : pos + 1;
    }
    this.pos = pos;
    return peak;
  }
}

// ── Loudness accumulator (shared by offline + live metering) ─────────────────

export const powerToLufs = (p: number) => (p > 0 ? -0.691 + 10 * Math.log10(p) : -Infinity);
export const linToDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

/**
 * Feed it 100 ms sub-blocks: for each channel the MEAN of K-weighted squares
 * over that sub-block (weights: L/R/C = 1.0 — stereo music never needs the
 * 1.41 surround weights). Everything else is derived.
 */
export class LoudnessAccumulator {
  private sub: number[] = [];          // Σ channel mean-squares per 100 ms
  private gatingBlocks: number[] = []; // 400 ms block powers (75 % overlap)
  private stBlocks: number[] = [];     // 3 s short-term powers (every 100 ms)
  momentaryMax = -Infinity;
  shortTermMax = -Infinity;
  truePeakMax = 0;   // linear
  samplePeakMax = 0; // linear

  reset() {
    this.sub = []; this.gatingBlocks = []; this.stBlocks = [];
    this.momentaryMax = this.shortTermMax = -Infinity;
    this.truePeakMax = this.samplePeakMax = 0;
  }

  pushSubBlock(channelMeanSquares: ArrayLike<number>, truePeak = 0, samplePeak = 0) {
    let s = 0;
    for (let c = 0; c < channelMeanSquares.length; c++) s += channelMeanSquares[c];
    this.sub.push(s);
    if (truePeak > this.truePeakMax) this.truePeakMax = truePeak;
    if (samplePeak > this.samplePeakMax) this.samplePeakMax = samplePeak;
    const n = this.sub.length;
    if (n >= 4) {
      const p = (this.sub[n - 1] + this.sub[n - 2] + this.sub[n - 3] + this.sub[n - 4]) / 4;
      this.gatingBlocks.push(p);
      const l = powerToLufs(p);
      if (l > this.momentaryMax) this.momentaryMax = l;
    }
    if (n >= 30) {
      let p = 0;
      for (let i = n - 30; i < n; i++) p += this.sub[i];
      p /= 30;
      this.stBlocks.push(p);
      const l = powerToLufs(p);
      if (l > this.shortTermMax) this.shortTermMax = l;
    }
  }

  /** Current momentary loudness (last 400 ms). */
  get momentary(): number {
    const n = this.sub.length;
    if (n === 0) return -Infinity;
    const k = Math.min(4, n);
    let p = 0;
    for (let i = n - k; i < n; i++) p += this.sub[i];
    return powerToLufs(p / 4);
  }

  /** Current short-term loudness (last 3 s). */
  get shortTerm(): number {
    const n = this.sub.length;
    if (n === 0) return -Infinity;
    const k = Math.min(30, n);
    let p = 0;
    for (let i = n - k; i < n; i++) p += this.sub[i];
    return powerToLufs(p / 30);
  }

  get integrated(): number {
    const absPow = Math.pow(10, (ABS_GATE_LUFS + 0.691) / 10);
    const g1 = this.gatingBlocks.filter(p => p > absPow);
    if (g1.length === 0) return -Infinity;
    const mean1 = g1.reduce((a, b) => a + b, 0) / g1.length;
    const relPow = mean1 * Math.pow(10, REL_GATE_LU / 10);
    const g2 = g1.filter(p => p > relPow);
    if (g2.length === 0) return -Infinity;
    return powerToLufs(g2.reduce((a, b) => a + b, 0) / g2.length);
  }

  /** EBU Tech 3342 loudness range in LU (null until enough short-term data). */
  get lra(): number | null {
    const absPow = Math.pow(10, (ABS_GATE_LUFS + 0.691) / 10);
    const g1 = this.stBlocks.filter(p => p > absPow);
    if (g1.length < 2) return null;
    const mean1 = g1.reduce((a, b) => a + b, 0) / g1.length;
    const relPow = mean1 * Math.pow(10, LRA_REL_GATE_LU / 10);
    const g2 = g1.filter(p => p > relPow).map(powerToLufs).sort((a, b) => a - b);
    if (g2.length < 2) return null;
    const pct = (q: number) => g2[Math.min(g2.length - 1, Math.max(0, Math.round(q * (g2.length - 1))))];
    return pct(0.95) - pct(0.10);
  }

  /** Short-term history (LUFS, one value per 100 ms) for graphs. */
  shortTermHistory(): number[] { return this.stBlocks.map(powerToLufs); }
  momentaryHistory(): number[] { return this.gatingBlocks.map(powerToLufs); }
}

export interface LoudnessReport {
  integrated: number;      // LUFS
  momentaryMax: number;    // LUFS
  shortTermMax: number;    // LUFS
  lra: number | null;      // LU
  truePeakDb: number;      // dBTP
  samplePeakDb: number;    // dBFS
  plr: number | null;      // peak-to-loudness ratio (TP − I)
  shortTermHistory: number[];
}

/** Offline, exact measurement of a whole file / buffer. */
export function measureLoudness(channels: Float32Array[], sampleRate: number, withTruePeak = true): LoudnessReport {
  const acc = new LoudnessAccumulator();
  const kw = channels.map(() => new KWeighting(sampleRate));
  const tp = channels.map(() => new TruePeakDetector());
  const hop = Math.round(sampleRate * 0.1);
  const len = channels[0]?.length ?? 0;
  const ms = new Float64Array(channels.length);
  for (let start = 0; start < len; start += hop) {
    const end = Math.min(len, start + hop);
    let tpk = 0, spk = 0;
    for (let c = 0; c < channels.length; c++) {
      ms[c] = kw[c].sumSquares(channels[c], start, end) / hop;
      if (withTruePeak) { const t = tp[c].process(channels[c], start, end); if (t > tpk) tpk = t; }
      const d = channels[c];
      for (let i = start; i < end; i++) { const a = d[i] < 0 ? -d[i] : d[i]; if (a > spk) spk = a; }
    }
    if (end - start === hop) acc.pushSubBlock(ms, tpk, spk);
    else { if (tpk > acc.truePeakMax) acc.truePeakMax = tpk; if (spk > acc.samplePeakMax) acc.samplePeakMax = spk; }
  }
  const integrated = acc.integrated;
  const truePeakDb = linToDb(withTruePeak ? acc.truePeakMax : acc.samplePeakMax);
  return {
    integrated,
    momentaryMax: acc.momentaryMax,
    shortTermMax: acc.shortTermMax,
    lra: acc.lra,
    truePeakDb,
    samplePeakDb: linToDb(acc.samplePeakMax),
    plr: Number.isFinite(integrated) && Number.isFinite(truePeakDb) ? truePeakDb - integrated : null,
    shortTermHistory: acc.shortTermHistory(),
  };
}

export function measureBufferLoudness(buffer: AudioBuffer, withTruePeak = true): LoudnessReport {
  const ch: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) ch.push(buffer.getChannelData(c));
  return measureLoudness(ch, buffer.sampleRate, withTruePeak);
}

/** Integrated loudness only (fast path, no true peak). */
export function integratedLufs(channels: Float32Array[], sampleRate: number): number {
  return measureLoudness(channels, sampleRate, false).integrated;
}

export function truePeakDb(channels: Float32Array[]): number {
  let pk = 0;
  for (const c of channels) { const t = new TruePeakDetector().process(c); if (t > pk) pk = t; }
  return linToDb(pk);
}

// ── Industry loudness targets ───────────────────────────────────────────────
// Sources: Spotify for Artists loudness FAQ (−14 LUFS, −1 dBTP), Apple Sound
// Check (−16), Deezer (−15), EBU R128 (−23), ATSC A/85 (−24), AES streaming.
export interface LoudnessTarget { id: string; label: string; lufs: number; tp: number; note: string }
export const LOUDNESS_TARGETS: LoudnessTarget[] = [
  { id: "streaming", label: "Streaming (Spotify · YouTube · Tidal · Amazon)", lufs: -14, tp: -1, note: "Default. Normalised to −14 on the biggest platforms." },
  { id: "apple",     label: "Apple Music (Sound Check)",                       lufs: -16, tp: -1, note: "Apple plays at −16; −14 masters get turned down 2 dB." },
  { id: "deezer",    label: "Deezer",                                          lufs: -15, tp: -1, note: "" },
  { id: "loud",      label: "Loud streaming (Hip-hop / EDM)",                  lufs: -11, tp: -1, note: "Competitive loudness; platforms turn it down." },
  { id: "club",      label: "Club / DJ / CD",                                  lufs: -9,  tp: -0.3, note: "Very loud, low dynamics. Not for streaming." },
  { id: "podcast",   label: "Podcast / spoken word",                           lufs: -16, tp: -1, note: "Apple Podcasts & AES recommendation." },
  { id: "ebu",       label: "Broadcast EBU R128",                              lufs: -23, tp: -1, note: "European TV / radio delivery spec." },
  { id: "atsc",      label: "Broadcast ATSC A/85 (US TV)",                     lufs: -24, tp: -2, note: "US TV delivery spec." },
];
export const DEFAULT_TARGET_LUFS = -14;

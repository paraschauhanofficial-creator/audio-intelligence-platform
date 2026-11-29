/**
 * Compressor maths — src/intelligence/dsp/compressor.ts
 *
 * Identical algorithm to the `nk-comp` worklet (public/worklets/nokashi-dsp.js).
 * The AI uses it to PLAN: find the threshold that gives a genre's intended
 * amount of gain reduction on this exact audio, before anything is rendered.
 */

export interface CompSettings {
  on: boolean;
  threshold: number; // dBFS
  ratio: number;
  attack: number;    // ms
  release: number;   // ms
  knee: number;      // dB
  makeup: number;    // dB
  mix?: number;      // 0 … 1 parallel blend (1 = fully compressed; default)
  scHpf?: number;    // Hz, detector high-pass (0 = off) — stops the low end pumping the compressor
}

export const COMP_OFF: CompSettings = { on: false, threshold: -18, ratio: 2, attack: 10, release: 120, knee: 6, makeup: 0 };

/**
 * Run the compressor over channel data (in place is NOT done — returns stats).
 * `step` > 1 decimates the detector for fast planning (peak of each block).
 */
/** Detector level in dB per (decimated) step — computed once, reused by the search. */
export function detectorLevels(channels: Float32Array[], step = 1): Float32Array {
  const len = channels[0]?.length ?? 0, n = Math.ceil(len / step), out = new Float32Array(n);
  for (let k = 0, i = 0; k < n; k++, i += step) {
    let pk = 0; const end = Math.min(len, i + step);
    for (const ch of channels) for (let j = i; j < end; j++) { const a = ch[j] < 0 ? -ch[j] : ch[j]; if (a > pk) pk = a; }
    out[k] = 8.685889638065035 * Math.log(pk > 1e-9 ? pk : 1e-9);
  }
  return out;
}

function grFromLevels(lv: Float32Array, fs: number, c: Omit<CompSettings, "on" | "makeup">) {
  const aA = Math.exp(-1 / (Math.max(0.1, c.attack) * 0.001 * fs));
  const aR = Math.exp(-1 / (Math.max(5, c.release) * 0.001 * fs));
  const slope = 1 / Math.max(1, c.ratio) - 1, T = c.threshold, W = c.knee;
  let gs = 0, sum = 0, cnt = 0, maxGr = 0;
  for (let i = 0; i < lv.length; i++) {
    const x = lv[i], d = x - T;
    let gc: number;
    if (2 * d < -W) gc = 0;
    else if (W > 0 && 2 * Math.abs(d) <= W) { const k = d + W / 2; gc = (slope * k * k) / (2 * W); }
    else gc = slope * d;
    gs = gc < gs ? aA * gs + (1 - aA) * gc : aR * gs + (1 - aR) * gc;
    if (x > -50) { sum += -gs; cnt++; }      // average over audible material only
    if (-gs > maxGr) maxGr = -gs;
  }
  return { avgGr: cnt ? sum / cnt : 0, maxGr };
}

/** Average / max gain reduction this compressor would apply to the audio. */
export function simulateGainReduction(channels: Float32Array[], sampleRate: number, c: Omit<CompSettings, "on" | "makeup">, step = 1) {
  return grFromLevels(detectorLevels(channels, step), sampleRate / step, c);
}

/**
 * Binary-search the threshold that yields `targetAvgGr` dB of average gain
 * reduction on this audio. Returns a threshold in dBFS (rounded to 0.5 dB).
 */
export function planThreshold(channels: Float32Array[], sampleRate: number, c: Omit<CompSettings, "on" | "makeup" | "threshold">, targetAvgGr: number): number {
  if (targetAvgGr <= 0) return 0;
  const step = Math.max(1, Math.round(sampleRate / 11025)); // ~11 kHz detector — fast
  const lv = detectorLevels(channels, step), fs = sampleRate / step;
  const search = (target: number) => {
    let lo = -60, hi = 0;
    for (let it = 0; it < 11; it++) {
      const mid = (lo + hi) / 2;
      if (grFromLevels(lv, fs, { ...c, threshold: mid }).avgGr > target) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  };
  let thr = search(targetAvgGr);
  if (step > 1) {
    // The decimated detector sees block peaks and over-reads GR a little.
    // Calibrate on a 20 s excerpt at full rate, then re-plan.
    const len = channels[0].length, ex = Math.min(len, Math.round(sampleRate * 20));
    const start = Math.max(0, Math.floor((len - ex) / 2));
    const seg = channels.map(ch => ch.subarray(start, start + ex));
    const full = simulateGainReduction(seg, sampleRate, { ...c, threshold: thr }, 1).avgGr;
    const fast = simulateGainReduction(seg, sampleRate, { ...c, threshold: thr }, step).avgGr;
    if (full > 0.05 && fast > 0.05) thr = search(targetAvgGr * (fast / full));
  }
  return Math.round(thr * 2) / 2;
}

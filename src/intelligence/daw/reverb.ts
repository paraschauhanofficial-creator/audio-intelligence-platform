/**
 * NOKASHI reverb — src/intelligence/daw/reverb.ts
 *
 * Our own algorithm. It renders an impulse response from the plugin settings
 * and plays it through a ConvolverNode, so the live DAW, the AI render and the
 * export all sound the same.
 *
 *  ┌ early reflections ┐  size → spread of the first reflections (8–90 ms),
 *  │                   │  separate tap patterns for L and R
 *  └ late tail ────────┘  velvet → dense noise (diffusion), three bands that
 *                         decay at different rates:
 *                           lows  (< 500 Hz)  RT60 × mode low factor
 *                           mids             RT60 = decay
 *                           highs (> damping) RT60 × f(damping)
 *                         a build-up swell (size / mode), movement (mod)
 *                         and an M/S width stage
 *
 * Pre-delay, low/high cut, mix and return level run live in the graph (no
 * re-render needed). Everything in here needs a new impulse.
 */

import type { ReverbMode, ReverbSettings } from "./types";

const MODE_CHAR: Record<ReverbMode, { lowMult: number; swell: number; modHz: number; erTaps: number }> = {
  room:    { lowMult: 1.0,  swell: 0,    modHz: 0.6, erTaps: 1.2 },
  chamber: { lowMult: 1.1,  swell: 0.01, modHz: 0.5, erTaps: 1.0 },
  plate:   { lowMult: 0.85, swell: 0,    modHz: 0.8, erTaps: 0.4 },
  hall:    { lowMult: 1.25, swell: 0.04, modHz: 0.35, erTaps: 0.9 },
  airy:    { lowMult: 0.8,  swell: 0.12, modHz: 0.45, erTaps: 0.5 },
  cosmic:  { lowMult: 1.15, swell: 0.6,  modHz: 0.2, erTaps: 0.3 },
};

/** Settings that change the impulse (everything else is live). */
export const irKey = (r: ReverbSettings) => [r.mode, r.size, r.decay, r.damping, r.diffusion, r.early, r.width, r.mod].map(v => (typeof v === "number" ? v.toFixed(3) : v)).join("|");

/** Impulse length (s) for these settings. */
export const irSeconds = (r: ReverbSettings) => Math.min(15, Math.max(0.3, r.decay * 1.15 + 0.1 + r.size * 0.1 + MODE_CHAR[r.mode].swell * 1.5));

/** Calibrated so the default plate sits where the previous reverb did. */
const LEVEL = 0.3;

export function reverbImpulse(r: ReverbSettings, sr: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const ch = MODE_CHAR[r.mode] ?? MODE_CHAR.plate;
  const len = Math.max(1, Math.floor(irSeconds(r) * sr));
  const out: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(len), new Float32Array(len)];
  const decay = Math.max(0.1, r.decay);
  const erSpan = 0.008 + r.size * 0.085;                      // early reflections window
  const lateStart = erSpan * 0.35;
  const att = 0.004 + r.size * 0.05 + ch.swell * Math.min(1, decay / 4); // build-up
  const damp = Math.max(500, Math.min(20000, r.damping));
  const hiMult = Math.max(0.15, Math.min(1, 0.22 + 0.78 * (Math.log(damp / 1000) / Math.log(20))));
  const rt = { low: decay * ch.lowMult, mid: decay, high: decay * hiMult };
  const k = (rt60: number) => -6.907755 / (rt60 * sr);          // ln(0.001) per sample
  const kL = k(rt.low), kM = k(rt.mid), kH = k(rt.high);
  // one-pole coefficients
  const lpA = (f: number) => Math.exp((-2 * Math.PI * f) / sr);
  const aLow = lpA(500), aHigh = lpA(damp);
  // velvet → dense noise
  const dens = Math.min(1, (300 + r.diffusion * r.diffusion * 9000) / sr);
  const ampV = 1 / Math.sqrt(dens);
  const modDepth = r.mod * 0.3, modW = (2 * Math.PI * ch.modHz) / sr;

  for (let c = 0; c < 2; c++) {
    const d = out[c];
    let seed = (c ? 0x5eed1234 : 0x1234567) ^ Math.round(decay * 1000) ^ (Math.round(r.size * 997) << 8);
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
    // late tail
    let lo = 0, hiLp = 0;
    const s0 = Math.floor(lateStart * sr), phase = c * 1.9;
    for (let i = s0; i < len; i++) {
      let n: number;
      if (dens >= 1) n = rnd();
      else n = (rnd() + 1) * 0.5 < dens ? (rnd() < 0 ? -ampV : ampV) * 0.58 : 0;
      lo += (1 - aLow) * (n - lo);
      hiLp += (1 - aHigh) * (n - hiLp);
      const high = n - hiLp, low = lo, mid = n - low - high;
      const t = i - s0;
      let v = low * Math.exp(kL * t) + mid * Math.exp(kM * t) + high * Math.exp(kH * t);
      v *= 1 - Math.exp(-t / (att * sr));
      if (modDepth) v *= 1 + modDepth * Math.sin(modW * t + phase);
      d[i] = v * LEVEL;
    }
    // early reflections
    if (r.early > 0) {
      const taps = Math.round((6 + 18 * r.size) * ch.erTaps) + 2;
      for (let j = 0; j < taps; j++) {
        const tt = 0.0015 + ((rnd() + 1) / 2) ** 1.3 * erSpan;
        const i = Math.floor(tt * sr);
        if (i + 2 >= len) continue;
        const a = r.early * 0.55 * Math.exp((-2.2 * tt) / erSpan) * (rnd() < 0 ? -1 : 1);
        d[i] += a * 0.5; d[i + 1] += a * 0.35; d[i + 2] += a * 0.15; // softened tap
      }
    }
  }
  // width (M/S)
  const w = Math.max(0, Math.min(1.5, r.width));
  if (w !== 1) {
    const [L, R] = out;
    for (let i = 0; i < len; i++) { const m = (L[i] + R[i]) * 0.5, s = (L[i] - R[i]) * 0.5 * w; L[i] = m + s; R[i] = m - s; }
  }
  return out;
}

/** Envelope (dB) of the impulse in `bins` steps — for the plugin display. */
export function impulseEnvelope(r: ReverbSettings, bins = 160): { db: Float32Array; seconds: number } {
  const sr = 8000, [L, R] = reverbImpulse(r, sr), n = L.length, db = new Float32Array(bins), step = Math.max(1, Math.floor(n / bins));
  for (let b = 0; b < bins; b++) {
    let e = 0; const i0 = b * step, i1 = Math.min(n, i0 + step);
    for (let i = i0; i < i1; i++) e += L[i] * L[i] + R[i] * R[i];
    db[b] = 10 * Math.log10(e / Math.max(1, i1 - i0) / 2 + 1e-12);
  }
  return { db, seconds: n / sr };
}

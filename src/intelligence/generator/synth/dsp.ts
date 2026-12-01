/**
 * Small sample-domain DSP kit for the instrument voices (no Web Audio, no assets).
 * Everything works on Float32Arrays at any sample rate.
 */

/** Seeded noise so a re-render of the same clip is sample-identical. */
export function noiseGen(seed: number): () => number {
  let a = seed | 0 || 1;
  return () => { a ^= a << 13; a ^= a >>> 17; a ^= a << 5; return ((a >>> 0) / 4294967296) * 2 - 1; };
}

/** PolyBLEP residual — removes the aliasing of naive saw / square edges. */
export function polyBlep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

/** Band-limited oscillators sharing one phase accumulator. */
export class Osc {
  phase: number;
  constructor(phase = 0) { this.phase = phase; }
  saw(dt: number): number {
    const v = 2 * this.phase - 1 - polyBlep(this.phase, dt);
    this.phase += dt; if (this.phase >= 1) this.phase -= 1;
    return v;
  }
  square(dt: number, width = 0.5): number {
    let v = this.phase < width ? 1 : -1;
    v += polyBlep(this.phase, dt);
    const t2 = (this.phase - width + 1) % 1;
    v -= polyBlep(t2, dt);
    this.phase += dt; if (this.phase >= 1) this.phase -= 1;
    return v;
  }
  sine(dt: number): number {
    const v = Math.sin(2 * Math.PI * this.phase);
    this.phase += dt; if (this.phase >= 1) this.phase -= 1;
    return v;
  }
}

/** Topology-preserving state-variable filter (Zavalishin) — stable under fast cutoff modulation. */
export class Svf {
  private ic1 = 0; private ic2 = 0;
  lp = 0; bp = 0; hp = 0;
  process(x: number, cutoff: number, q: number, sr: number): number {
    const g = Math.tan(Math.PI * Math.min(cutoff, sr * 0.45) / sr), k = 1 / Math.max(0.5, q);
    const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
    const v3 = x - this.ic2, v1 = a1 * this.ic1 + a2 * v3, v2 = this.ic2 + a2 * this.ic1 + a3 * v3;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2;
    this.lp = v2; this.bp = v1; this.hp = x - k * v1 - v2;
    return v2;
  }
}

/** RBJ biquad (fixed coefficients) — peaks for body formants, shelves, band-passes. */
export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  static peak(f: number, q: number, gainDb: number, sr: number) { return new Biquad().set("peak", f, q, gainDb, sr); }
  static bandpass(f: number, q: number, sr: number) { return new Biquad().set("bp", f, q, 0, sr); }
  static highpass(f: number, q: number, sr: number) { return new Biquad().set("hp", f, q, 0, sr); }
  static lowpass(f: number, q: number, sr: number) { return new Biquad().set("lp", f, q, 0, sr); }
  set(type: "peak" | "bp" | "hp" | "lp", f: number, q: number, gainDb: number, sr: number): this {
    const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * q), A = Math.pow(10, gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === "peak") { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
    else if (type === "bp") { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === "hp") { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }
  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** Linear ADSR, sample-accurate. `gate` = seconds the key is held. */
export function adsr(t: number, gate: number, a: number, d: number, s: number, r: number): number {
  if (t < gate) {
    if (t < a) return t / a;
    if (t < a + d) return 1 - (1 - s) * ((t - a) / d);
    return s;
  }
  const held = gate < a ? gate / a : gate < a + d ? 1 - (1 - s) * ((gate - a) / d) : s;
  const k = (t - gate) / r;
  return k >= 1 ? 0 : held * (1 - k) * (1 - k);
}

export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const dbToLin = (db: number) => Math.pow(10, db / 20);

/** Equal-power pan of a mono sample into two output arrays. */
export function addPanned(L: Float32Array, R: Float32Array, i: number, v: number, pan: number) {
  if (i < 0 || i >= L.length) return;
  const p = (Math.max(-1, Math.min(1, pan)) + 1) * Math.PI / 4;
  L[i] += v * Math.cos(p); R[i] += v * Math.sin(p);
}

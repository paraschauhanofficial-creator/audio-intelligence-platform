/**
 * Fast channel-strip simulation — src/intelligence/dsp/stripSim.ts
 *
 * Runs a channel's pre-fader processing (HPF → LPF → 4-band EQ → compressor)
 * in plain JS so the AI can measure its effect on loudness without spinning up
 * an OfflineAudioContext per stem (≈5× faster). Biquad coefficients follow the
 * Web Audio spec formulas exactly (note: lowpass/highpass Q is in dB there),
 * and the compressor is the same maths as the nk-comp worklet.
 */
import type { ChannelSettings } from "../daw/types";

type Co = [number, number, number, number, number]; // b0 b1 b2 a1 a2 (normalised)

function biquad(type: "lowpass" | "highpass" | "lowshelf" | "highshelf" | "peaking", f0: number, Q: number, gain: number, fs: number): Co | null {
  const nyq = fs / 2;
  if (type === "lowpass" && f0 >= nyq) return null;     // spec: passes everything
  if (type === "highpass" && f0 <= 0) return null;
  if ((type === "lowshelf" || type === "highshelf" || type === "peaking") && gain === 0) return null;
  const w0 = (2 * Math.PI * Math.min(f0, nyq * 0.9999)) / fs, cw = Math.cos(w0), sw = Math.sin(w0);
  const A = Math.pow(10, gain / 40);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (type === "lowpass" || type === "highpass") {
    const alpha = sw / (2 * Math.pow(10, Q / 20));   // Web Audio: Q in dB for LP/HP
    if (type === "lowpass") { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; }
    else { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; }
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (type === "peaking") {
    const alpha = sw / (2 * Q);
    b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
  } else {
    const alpha = (sw / 2) * Math.sqrt(2), sA = 2 * Math.sqrt(A) * alpha; // S = 1
    if (type === "lowshelf") {
      b0 = A * ((A + 1) - (A - 1) * cw + sA); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - sA);
      a0 = (A + 1) + (A - 1) * cw + sA; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - sA;
    } else {
      b0 = A * ((A + 1) + (A - 1) * cw + sA); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - sA);
      a0 = (A + 1) - (A - 1) * cw + sA; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - sA;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

function filter(x: Float32Array, c: Co): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const [b0, b1, b2, a1, a2] = c;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o;
  }
  return y;
}

/** Pre-fader output of the strip (one array per input channel). */
export function simulateStrip(channels: Float32Array[], fs: number, s: ChannelSettings): Float32Array[] {
  const chain = [
    biquad("highpass", Math.max(10, s.hpfHz), 0.707, 0, fs),
    s.lpfHz == null ? null : biquad("lowpass", s.lpfHz, 0.707, 0, fs),
    biquad("lowshelf", s.eq.lowFreq, 0, s.eq.lowGain, fs),
    biquad("peaking", s.eq.lowMidFreq, s.eq.lowMidQ, s.eq.lowMidGain, fs),
    biquad("peaking", s.eq.midFreq, s.eq.midQ, s.eq.midGain, fs),
    biquad("highshelf", Math.min(fs * 0.475, s.eq.highFreq), 0, s.eq.highGain, fs),
  ].filter((c): c is Co => c !== null);
  const k = Math.pow(10, (s.trimDb ?? 0) / 20);
  const out = channels.map(ch => {
    const y = chain.reduce((acc, c) => filter(acc, c), ch);
    const r = y === ch ? new Float32Array(ch) : y;
    if (k !== 1) for (let i = 0; i < r.length; i++) r[i] *= k;   // trim is linear: order vs filters doesn't matter
    return r;
  });
  const c = s.comp;
  if (!c.on) return out;
  const aA = Math.exp(-1 / (Math.max(0.1, c.attack) * 0.001 * fs));
  const aR = Math.exp(-1 / (Math.max(5, c.release) * 0.001 * fs));
  const slope = 1 / Math.max(1, c.ratio) - 1, T = c.threshold, W = c.knee, mk = c.makeup;
  let gs = 0;
  const n = out[0].length;
  for (let i = 0; i < n; i++) {
    let pk = 0;
    for (const ch of out) { const a = ch[i] < 0 ? -ch[i] : ch[i]; if (a > pk) pk = a; }
    const x = 8.685889638065035 * Math.log(pk > 1e-9 ? pk : 1e-9), d = x - T;
    let gc: number;
    if (2 * d < -W) gc = 0;
    else if (W > 0 && 2 * Math.abs(d) <= W) { const k = d + W / 2; gc = (slope * k * k) / (2 * W); }
    else gc = slope * d;
    gs = gc < gs ? aA * gs + (1 - aA) * gc : aR * gs + (1 - aR) * gc;
    const lin = Math.exp(0.11512925464970229 * (gs + mk));
    for (const ch of out) ch[i] *= lin;
  }
  return out;
}

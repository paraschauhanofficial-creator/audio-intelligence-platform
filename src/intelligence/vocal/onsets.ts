/**
 * Vocal Surgeon — onset detector (our own): log-magnitude spectral flux with
 * an adaptive median threshold, gated by level, then refined to the steepest
 * point of the 2 ms energy rise so the reported time sits on the attack itself
 * (±2 ms) rather than on the 5 ms analysis grid.
 */
import { fft, hann, monoOf, tick } from "./fft";

export interface Onset { time: number; strength: number }
export interface OnsetOptions { minGapMs?: number; sensitivity?: number; onProgress?: (p: number) => void }

export async function detectOnsets(channels: Float32Array[], sr: number, opt: OnsetOptions = {}): Promise<Onset[]> {
  const x = monoOf(channels), N = 1024, hop = Math.max(1, Math.round(sr * 0.005));
  const nF = Math.max(0, Math.floor((x.length - N) / hop) + 1);
  const win = hann(N), re = new Float64Array(N), im = new Float64Array(N);
  const hiBin = Math.min(N / 2, Math.round((8000 / sr) * N));
  let prev = new Float64Array(hiBin), curr = new Float64Array(hiBin);
  const nov = new Float64Array(nF), rms = new Float64Array(nF);
  for (let f = 0; f < nF; f++) {
    if (f % 4000 === 0 && f) { opt.onProgress?.(f / nF * 0.8); await tick(); }
    const o = f * hop;
    let e = 0;
    for (let i = 0; i < N; i++) { const v = x[o + i]; re[i] = v * win[i]; im[i] = 0; e += v * v; }
    rms[f] = 10 * Math.log10(e / N + 1e-12);
    fft(re, im);
    let flux = 0;
    for (let b = 2; b < hiBin; b++) {
      curr[b] = Math.log(1 + 100 * Math.hypot(re[b], im[b]));
      const d = curr[b] - prev[b];
      if (d > 0) flux += d;
    }
    nov[f] = f ? flux : 0;
    const t = prev; prev = curr; curr = t;
  }
  if (!nF) return [];
  // normalise + smooth
  const sorted = Array.from(nov).sort((a, b) => a - b), p95 = sorted[Math.floor(sorted.length * 0.95)] || 1;
  const sm = new Float64Array(nF);
  for (let i = 0; i < nF; i++) sm[i] = ((nov[i - 1] ?? nov[i]) + 2 * nov[i] + (nov[i + 1] ?? nov[i])) / 4 / p95;
  let maxDb = -120; for (let i = 0; i < nF; i++) maxDb = Math.max(maxDb, rms[i]);
  const sens = opt.sensitivity ?? 0.5, delta = 0.35 - 0.25 * sens; // 0.1..0.35
  const medR = Math.round(0.1 / (hop / sr)), peakR = Math.round(0.05 / (hop / sr));
  const minGap = (opt.minGapMs ?? 100) / 1000;
  const out: Onset[] = [];
  const buf: number[] = [];
  for (let i = 1; i < nF - 1; i++) {
    if (rms[i] < Math.max(-60, maxDb - 40)) continue;
    let isMax = true;
    for (let k = Math.max(0, i - peakR); k <= Math.min(nF - 1, i + peakR); k++) if (sm[k] > sm[i] || (sm[k] === sm[i] && k < i)) { isMax = false; break; }
    if (!isMax) continue;
    buf.length = 0;
    for (let k = Math.max(0, i - medR); k <= Math.min(nF - 1, i + medR); k++) buf.push(sm[k]);
    buf.sort((a, b) => a - b);
    if (sm[i] < buf[buf.length >> 1] + delta) continue;
    const t = (i * hop + N / 2) / sr;
    if (out.length && t - out[out.length - 1].time < minGap) {
      if (sm[i] > out[out.length - 1].strength) out[out.length - 1] = { time: t, strength: sm[i] };
      continue;
    }
    out.push({ time: t, strength: sm[i] });
  }
  // drop weak detections (releases, breaths, render artefacts): < 10 % of a strong onset
  if (out.length > 4) {
    const st = out.map(o => o.strength).sort((a, b) => a - b), strong = st[Math.floor(st.length * 0.9)];
    for (let i = out.length - 1; i >= 0; i--) if (out[i].strength < strong * (0.14 - 0.1 * sens)) out.splice(i, 1);
  }
  // refine: the 8 ms window whose log energy jumps most within −30…+15 ms;
  // its leading edge is where the attack enters (window ≥ one vocal period).
  const W = Math.round(sr * 0.008), step = Math.max(1, Math.round(sr * 0.0005));
  for (const on of out) {
    const c = Math.round(on.time * sr), a = Math.max(0, c - Math.round(0.03 * sr) - W), b = Math.min(x.length - 1, c + Math.round(0.015 * sr)) - W;
    let prevE = NaN, best = c, bd = -Infinity;
    for (let s = a; s <= b; s += step) {
      let e = 0; for (let i = 0; i < W; i += 2) e += x[s + i] * x[s + i];
      const le = 10 * Math.log10(e / (W / 2) + 1e-12);
      if (Number.isFinite(prevE) && le - prevE > bd) { bd = le - prevE; best = s + W; }
      prevE = le;
    }
    on.time = best / sr;
  }
  opt.onProgress?.(1);
  return out;
}

/**
 * Vocal Surgeon — monophonic pitch tracker (our own YIN implementation).
 *
 * de Cheveigné & Kawahara (2002): difference function → cumulative-mean
 * normalised difference → absolute threshold → parabolic interpolation.
 * The difference function's cross term is computed with one packed FFT per
 * frame, on a copy of the vocal decimated to ~11–12 kHz (plenty for 65–1100 Hz
 * fundamentals), so a 3-minute vocal tracks in a second or two.
 */
import { fft, tick } from "./fft";

export interface PitchTrack {
  /** Seconds between frames. */
  hop: number;
  /** Frame centre times (s). */
  times: Float32Array;
  /** Fundamental in Hz; 0 = unvoiced. */
  f0: Float32Array;
  /** MIDI note number (fractional); NaN = unvoiced. */
  midi: Float32Array;
  /** 0..1 periodicity confidence. */
  conf: Float32Array;
  /** Frame RMS in dBFS. */
  rmsDb: Float32Array;
  duration: number;
}

export const MIN_F0 = 65, MAX_F0 = 1100;
export const hzToMidi = (f: number) => 69 + 12 * Math.log2(f / 440);
export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Windowed-sinc low-pass + integer decimation. */
export function decimate(x: Float32Array, sr: number, targetSr = 11025): { y: Float32Array; fs: number } {
  const d = Math.max(1, Math.floor(sr / targetSr));
  if (d === 1) return { y: x, fs: sr };
  const taps = 63, half = (taps - 1) / 2, fc = 0.45 / d, h = new Float64Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const k = i - half, s = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
    h[i] = s * w; sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  const n = Math.floor(x.length / d), y = new Float32Array(n);
  for (let o = 0; o < n; o++) {
    const c = o * d;
    let acc = 0;
    for (let i = 0; i < taps; i++) { const j = c + i - half; if (j >= 0 && j < x.length) acc += h[i] * x[j]; }
    y[o] = acc;
  }
  return { y, fs: sr / d };
}

export interface PitchOptions { minF0?: number; maxF0?: number; threshold?: number; hopSec?: number; onProgress?: (p: number) => void }

export async function trackPitch(mono: Float32Array, sr: number, opt: PitchOptions = {}): Promise<PitchTrack> {
  const minF0 = opt.minF0 ?? MIN_F0, maxF0 = opt.maxF0 ?? MAX_F0, thr = opt.threshold ?? 0.15, hopSec = opt.hopSec ?? 0.01;
  const { y: x, fs } = decimate(mono, sr);
  const W = Math.round(fs * 0.04), tauMin = Math.max(2, Math.floor(fs / maxF0)), tauMax = Math.ceil(fs / minF0);
  let N = 1; while (N < W + tauMax + 1) N <<= 1;
  const hop = Math.max(1, Math.round(fs * hopSec));
  const nFrames = Math.max(0, Math.floor((x.length - W - tauMax) / hop) + 1);
  const cs = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) cs[i + 1] = cs[i] + x[i] * x[i];

  const times = new Float32Array(nFrames), f0 = new Float32Array(nFrames), conf = new Float32Array(nFrames), rmsDb = new Float32Array(nFrames);
  const re = new Float64Array(N), im = new Float64Array(N), pr = new Float64Array(N), pi = new Float64Array(N);
  const dn = new Float64Array(tauMax + 2);

  for (let f = 0; f < nFrames; f++) {
    if (f % 1500 === 0 && f) { opt.onProgress?.(f / nFrames); await tick(); }
    const t = f * hop;
    times[f] = (t + W / 2) / fs;
    const e0 = cs[t + W] - cs[t];
    rmsDb[f] = 10 * Math.log10(e0 / W + 1e-12);
    if (e0 / W < 1e-9) { conf[f] = 0; continue; }
    // pack a (frame) in re, b (frame + lag span) in im
    re.fill(0); im.fill(0);
    for (let j = 0; j < W; j++) re[j] = x[t + j];
    for (let j = 0; j < W + tauMax && t + j < x.length; j++) im[j] = x[t + j];
    fft(re, im);
    // P[k] = conj(A[k]) * B[k], with A/B unpacked from Z
    for (let k = 0; k < N; k++) {
      const nk = (N - k) & (N - 1);
      const ar = (re[k] + re[nk]) / 2, ai = (im[k] - im[nk]) / 2;   // A = (Z + conj Z[-k]) / 2
      const br = (im[k] + im[nk]) / 2, bi = -(re[k] - re[nk]) / 2;  // B = (Z - conj Z[-k]) / 2i
      pr[k] = ar * br + ai * bi; pi[k] = ar * bi - ai * br;
    }
    fft(pr, pi, true);
    // CMNDF
    let run = 0;
    dn[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      const d = Math.max(0, e0 + (cs[t + tau + W] - cs[t + tau]) - 2 * pr[tau]);
      run += d;
      dn[tau] = run > 0 ? (d * tau) / run : 1;
    }
    let best = -1;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (dn[tau] < thr) { while (tau + 1 < tauMax && dn[tau + 1] < dn[tau]) tau++; best = tau; break; }
    }
    if (best < 0) { let m = Infinity; for (let tau = tauMin; tau < tauMax; tau++) if (dn[tau] < m) { m = dn[tau]; best = tau; } }
    // parabolic interpolation on the raw difference function (CMNDF biases flat)
    const raw = (tau: number) => e0 + (cs[t + tau + W] - cs[t + tau]) - 2 * pr[tau];
    const a = raw(best - 1), b = raw(best), c = raw(best + 1);
    const den = a - 2 * b + c, shift = den > 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
    f0[f] = fs / (best + shift);
    conf[f] = Math.max(0, Math.min(1, 1 - dn[best]));
  }

  // voicing gate relative to the loudest material
  let maxDb = -120;
  for (let i = 0; i < nFrames; i++) if (rmsDb[i] > maxDb) maxDb = rmsDb[i];
  const voiced = new Uint8Array(nFrames);
  for (let i = 0; i < nFrames; i++) voiced[i] = conf[i] > 0.7 && rmsDb[i] > Math.max(-60, maxDb - 42) && f0[i] >= minF0 && f0[i] <= maxF0 ? 1 : 0;

  // octave-error repair: 5-point median in log-frequency inside voiced runs
  const lf = new Float64Array(nFrames);
  for (let i = 0; i < nFrames; i++) lf[i] = voiced[i] ? Math.log2(f0[i]) : NaN;
  const med = new Float64Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    if (!voiced[i]) { med[i] = NaN; continue; }
    const w: number[] = [];
    for (let k = -2; k <= 2; k++) if (i + k >= 0 && i + k < nFrames && voiced[i + k]) w.push(lf[i + k]);
    w.sort((p, q) => p - q);
    med[i] = w[w.length >> 1];
  }
  for (let i = 0; i < nFrames; i++) if (voiced[i] && Math.abs(lf[i] - med[i]) > 0.45) lf[i] = lf[i] + Math.round(med[i] - lf[i]); // fold back by octaves
  // drop blips shorter than 4 frames; fill 1–2 frame holes inside a steady line
  for (let i = 0; i < nFrames;) {
    if (!voiced[i]) { i++; continue; }
    let j = i; while (j < nFrames && voiced[j]) j++;
    if (j - i < 4) for (let k = i; k < j; k++) voiced[k] = 0;
    i = j;
  }
  for (let i = 1; i < nFrames - 1; i++) {
    if (voiced[i]) continue;
    let j = i; while (j < nFrames && !voiced[j] && j - i < 3) j++;
    if (j - i <= 2 && j < nFrames && voiced[j] && voiced[i - 1] && Math.abs(lf[j] - lf[i - 1]) < 1 / 12) {
      for (let k = i; k < j; k++) { voiced[k] = 1; lf[k] = lf[i - 1] + ((lf[j] - lf[i - 1]) * (k - i + 1)) / (j - i + 1); }
      i = j;
    }
  }

  const midi = new Float32Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    if (voiced[i]) { f0[i] = Math.pow(2, lf[i]); midi[i] = hzToMidi(f0[i]); } else { f0[i] = 0; midi[i] = NaN; }
  }
  opt.onProgress?.(1);
  return { hop: hop / fs, times, f0, midi, conf, rmsDb, duration: mono.length / sr };
}

/** f0 (Hz, 0 = unvoiced) at an arbitrary time by linear interpolation of the track. */
export function f0At(track: PitchTrack, t: number): number {
  const p = (t - track.times[0]) / track.hop, i = Math.floor(p);
  if (i < 0 || i + 1 >= track.f0.length) return 0;
  const a = track.f0[i], b = track.f0[i + 1];
  if (!a || !b) return 0;
  return a + (b - a) * (p - i);
}

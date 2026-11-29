/**
 * Vocal Surgeon — pitch shifter (our own TD-PSOLA with a time-varying ratio).
 *
 * 1. Pitch marks: in voiced audio one mark per period, snapped to the
 *    waveform's peak near where the previous period predicts it; in unvoiced
 *    audio a mark every 5 ms.
 * 2. Each mark owns a grain windowed by two raised-cosine halves that reach
 *    exactly to its neighbours, so re-placing grains at their own marks
 *    reconstructs the input perfectly (unvoiced audio and untouched notes pass
 *    through bit-for-bit, up to float rounding).
 * 3. Synthesis marks advance by period / ratio. Formants stay put because the
 *    grains themselves are never resampled.
 */
import type { PitchTrack } from "./pitch";
import { monoOf, tick } from "./fft";

export async function psolaShift(
  channels: Float32Array[], sr: number, track: PitchTrack, ratio: Float32Array, onProgress?: (p: number) => void,
): Promise<Float32Array[]> {
  const x = monoOf(channels), len = x.length;
  const frameOf = (s: number) => Math.max(0, Math.min(track.f0.length - 1, Math.round((s / sr - track.times[0]) / track.hop)));
  const f0s = (s: number) => track.f0[frameOf(s)];
  // gentle low-pass for peak picking (3-tap moving average twice)
  const lp = new Float32Array(len);
  for (let i = 1; i < len - 1; i++) lp[i] = (x[i - 1] + 2 * x[i] + x[i + 1]) * 0.25;

  // 1. analysis marks
  const marks: number[] = [];
  const voicedMark: boolean[] = [];
  const unvHop = Math.round(sr * 0.005);
  let pos = 0, prevVoiced = false;
  while (pos < len) {
    const f = f0s(pos);
    if (f > 0) {
      const P = sr / f;
      let lo: number, hi: number;
      if (prevVoiced && marks.length) { const c = marks[marks.length - 1] + P; lo = Math.round(c - 0.25 * P); hi = Math.round(c + 0.25 * P); }
      else { lo = pos; hi = Math.round(pos + P); }
      lo = Math.max(lo, (marks[marks.length - 1] ?? -1) + Math.round(0.5 * P)); hi = Math.min(hi, len - 1);
      if (hi <= lo) { pos = Math.round(pos + P); continue; }
      let best = lo, bv = -Infinity;
      for (let i = lo; i <= hi; i++) if (lp[i] > bv) { bv = lp[i]; best = i; }
      marks.push(best); voicedMark.push(true); prevVoiced = true;
      pos = best + 1;
      // next search starts from the predicted mark; the loop recomputes with the new f0
      pos = Math.round(best + 0.5 * P);
    } else {
      const m = marks.length ? Math.max(pos, marks[marks.length - 1] + unvHop) : pos;
      if (m >= len) break;
      marks.push(m); voicedMark.push(false); prevVoiced = false;
      pos = m + unvHop;
    }
  }
  if (marks.length < 3) return channels.map(c => new Float32Array(c));
  const M = marks.length;
  const left = (k: number) => (k > 0 ? marks[k] - marks[k - 1] : marks[1] - marks[0]);
  const right = (k: number) => (k < M - 1 ? marks[k + 1] - marks[k] : marks[k] - marks[k - 1]);
  const ratioAt = (s: number) => ratio[frameOf(s)] || 1;

  // 2+3. synthesis
  const outs = channels.map(() => new Float32Array(len));
  const wsum = new Float32Array(len);
  let ts = marks[0], k = 0, iter = 0;
  while (ts < len) {
    while (k < M - 1 && Math.abs(marks[k + 1] - ts) <= Math.abs(marks[k] - ts)) k++;
    const L = left(k), R = right(k), a = marks[k], t = Math.round(ts);
    for (let j = -L + 1; j < R; j++) {
      const o = t + j, si = a + j;
      if (o < 0 || o >= len || si < 0 || si >= len) continue;
      const w = j < 0 ? 0.5 - 0.5 * Math.cos((Math.PI * (j + L)) / L) : 0.5 + 0.5 * Math.cos((Math.PI * j) / R);
      for (let c = 0; c < channels.length; c++) outs[c][o] += w * channels[c][si];
      wsum[o] += w;
    }
    const r = ratioAt(ts);
    if (!voicedMark[k] || Math.abs(r - 1) < 1e-4) {
      // re-sync to the next analysis mark → perfect reconstruction
      if (k >= M - 1) break;
      ts = marks[k + 1];
    } else {
      ts += (L + R) / 2 / r;
    }
    if (++iter % 20000 === 0) { onProgress?.(ts / len); await tick(); }
  }
  for (let i = 0; i < len; i++) {
    const w = wsum[i];
    if (w > 1e-6 && Math.abs(w - 1) > 1e-6) { const g = 1 / Math.max(w, 0.35); for (const o of outs) o[i] *= g; }
  }
  onProgress?.(1);
  return outs;
}

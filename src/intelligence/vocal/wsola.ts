/**
 * Vocal Surgeon — time warper (our own WSOLA with a time-varying map).
 *
 * Output frames (1024 samples, 50 % overlap, Hann) are read from the source
 * position the warp map asks for, nudged by up to ±8 ms to the offset whose
 * waveform best continues the previous frame (coarse search on every 4th
 * sample, then a fine search). Where the map is a pure shift the natural
 * continuation is used directly, so untouched stretches are copied exactly.
 */
import { monoOf, tick } from "./fft";

/** Monotonic warp: `src[i]` (seconds in the original) lands at `dst[i]` (seconds in the output). */
export interface WarpMap { src: number[]; dst: number[] }

/** Source time for an output time (piecewise linear, slope 1 beyond the ends). */
export function sourceTime(map: WarpMap, t: number): number {
  const { src, dst } = map, n = dst.length;
  if (!n) return t;
  if (t <= dst[0]) return src[0] + (t - dst[0]);
  if (t >= dst[n - 1]) return src[n - 1] + (t - dst[n - 1]);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (dst[m] <= t) lo = m; else hi = m; }
  const span = dst[hi] - dst[lo];
  return span > 0 ? src[lo] + ((t - dst[lo]) / span) * (src[hi] - src[lo]) : src[lo];
}
/** Output time for a source time (inverse of the above). */
export function outputTime(map: WarpMap, s: number): number {
  return sourceTime({ src: map.dst, dst: map.src }, s);
}

/**
 * `transients` (source seconds, e.g. the vocal onsets) narrow the similarity
 * search to ±1 ms around attacks so they land exactly where the map puts them
 * instead of being smeared toward the preceding silence.
 */
export async function wsolaWarp(channels: Float32Array[], sr: number, map: WarpMap, onProgress?: (p: number) => void, transients: number[] = []): Promise<Float32Array[]> {
  const x = monoOf(channels), len = x.length, N = 1024, H = N / 2, D = Math.round(sr * 0.008);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const outs = channels.map(() => new Float32Array(len));
  const at = (i: number) => (i >= 0 && i < len ? x[i] : 0);
  const tr = transients.map(t => Math.round(t * sr)).sort((a, b) => a - b);
  let ti = 0;
  let prev: number | null = null, k = 0;
  for (let tau = -H; tau < len; tau += H, k++) {
    if (k % 400 === 0 && k) { onProgress?.(tau / len); await tick(); }
    const nominal = Math.round(sourceTime(map, (tau + H) / sr) * sr) - H;
    let chosen = nominal;
    if (prev != null) {
      const natural = prev + H;
      if (Math.abs(natural - nominal) <= 1) chosen = natural;
      else {
        let e = 0; for (let i = 0; i < N; i += 8) e += at(nominal + i) ** 2;
        while (ti < tr.length && tr[ti] < nominal - H) ti++;
        const nearAttack = ti < tr.length && tr[ti] < nominal + N;
        const DD = nearAttack ? Math.round(sr * 0.001) : D;
        if (e / (N / 8) > 1e-8) {
          const search = (from: number, to: number, step: number, istep: number) => {
            let best = from, bv = -Infinity;
            for (let d = from; d <= to; d += step) {
              let c = 0, ec = 0;
              for (let i = 0; i < H; i += istep) { const v = at(nominal + d + i); c += v * at(natural + i); ec += v * v; }
              const score = ec > 0 ? c / Math.sqrt(ec) : 0;
              if (score > bv) { bv = score; best = d; }
            }
            return best;
          };
          const coarse = search(-DD, DD, 4, 4);
          chosen = nominal + search(Math.max(-DD, coarse - 4), Math.min(DD, coarse + 4), 1, 2);
        }
      }
    }
    for (let i = 0; i < N; i++) {
      const o = tau + i, s = chosen + i;
      if (o < 0 || o >= len || s < 0 || s >= len) continue;
      const w = win[i];
      for (let c = 0; c < channels.length; c++) outs[c][o] += w * channels[c][s];
    }
    prev = chosen;
  }
  onProgress?.(1);
  return outs;
}

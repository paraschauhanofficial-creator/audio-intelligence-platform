/**
 * Vocal Surgeon — key/scale detection, note segmentation and the pitch
 * correction curve. Key detection reuses our Krumhansl profiles from
 * `ears/musicTheory`, fed with a pitch-class histogram of the sung notes.
 */
import { NOTES, MAJOR_PROFILE, MINOR_PROFILE } from "@/intelligence/ears/musicTheory";
import type { PitchTrack } from "./pitch";

export type ScaleId = "major" | "minor" | "harmonic" | "majpent" | "minpent" | "blues" | "chromatic";
export const SCALES: Record<ScaleId, { label: string; steps: number[] }> = {
  major: { label: "Major", steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { label: "Natural minor", steps: [0, 2, 3, 5, 7, 8, 10] },
  harmonic: { label: "Harmonic minor", steps: [0, 2, 3, 5, 7, 8, 11] },
  majpent: { label: "Major pentatonic", steps: [0, 2, 4, 7, 9] },
  minpent: { label: "Minor pentatonic", steps: [0, 3, 5, 7, 10] },
  blues: { label: "Blues", steps: [0, 3, 5, 6, 7, 10] },
  chromatic: { label: "Chromatic", steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};
export { NOTES };
export const noteName = (m: number) => `${NOTES[((Math.round(m) % 12) + 12) % 12]}${Math.floor(Math.round(m) / 12) - 1}`;

export interface KeyGuess { tonic: number; scale: ScaleId; confidence: number; histogram: number[] }

function pearson(a: number[], b: number[]) {
  const n = a.length, ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Key from the vocal itself: duration × confidence weighted pitch-class histogram vs Krumhansl profiles. */
export function detectKey(track: PitchTrack): KeyGuess {
  const h = new Array(12).fill(0);
  for (let i = 0; i < track.midi.length; i++) {
    const m = track.midi[i];
    if (!Number.isFinite(m)) continue;
    const pc = ((Math.round(m) % 12) + 12) % 12;
    const frac = 1 - Math.min(1, Math.abs(m - Math.round(m)) * 2); // centred notes count more
    h[pc] += track.conf[i] * (0.4 + 0.6 * frac);
  }
  let best = { tonic: 0, scale: "major" as ScaleId, r: -2 }, second = -2;
  for (let t = 0; t < 12; t++) {
    for (const [scale, prof] of [["major", MAJOR_PROFILE], ["minor", MINOR_PROFILE]] as const) {
      const rot = Array.from({ length: 12 }, (_, pc) => prof[(pc - t + 12) % 12]);
      const r = pearson(h, rot);
      if (r > best.r) { second = best.r; best = { tonic: t, scale, r }; } else if (r > second) second = r;
    }
  }
  const total = h.reduce((s, v) => s + v, 0);
  return { tonic: best.tonic, scale: best.scale, confidence: Math.max(0, Math.min(1, (best.r - second) * 4 + best.r * 0.5)), histogram: total ? h.map(v => v / total) : h };
}

/** Allowed MIDI note numbers (0–127) for a key and scale. */
export function scaleNotes(tonic: number, scale: ScaleId): boolean[] {
  const ok = new Array(128).fill(false), steps = SCALES[scale].steps;
  for (let m = 0; m < 128; m++) ok[m] = steps.includes(((m - tonic) % 12 + 12) % 12);
  return ok;
}
export function nearestAllowed(m: number, allowed: boolean[]): number {
  const r = Math.round(m);
  for (let d = 0; d < 12; d++) {
    const lo = r - d, hi = r + d;
    const cands = [lo, hi].filter(c => c >= 0 && c < 128 && allowed[c]);
    if (cands.length) return cands.sort((a, b) => Math.abs(a - m) - Math.abs(b - m))[0];
  }
  return r;
}

export interface Note {
  id: number;
  /** frame range [start, end) in the pitch track */
  start: number;
  end: number;
  /** engine's target MIDI note */
  target: number;
  /** median sung pitch (fractional MIDI) */
  sung: number;
  /** manual edits */
  shift: number;      // semitones added to target
  amount: number | null; // per-note override 0..1 (null = global)
  bypass: boolean;
  /** where the target came from: the song key, or the reference singer's melody */
  source?: "key" | "melody";
}

/**
 * Split voiced runs into notes: each frame snaps (with hysteresis) to the
 * nearest allowed note; runs of the same note shorter than ~60 ms merge into
 * their neighbour (slides and scoops stay inside one note).
 */
export function segmentNotes(track: PitchTrack, allowed: boolean[]): Note[] {
  const n = track.midi.length, minFrames = Math.max(3, Math.round(0.06 / track.hop));
  // smooth pitch (~50 ms) before snapping so vibrato doesn't flip notes
  const sm = new Float32Array(n).fill(NaN), rad = Math.max(1, Math.round(0.025 / track.hop));
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(track.midi[i])) continue;
    let s = 0, c = 0;
    for (let k = -rad; k <= rad; k++) { const v = track.midi[i + k]; if (Number.isFinite(v)) { s += v; c++; } }
    sm[i] = s / c;
  }
  const lab = new Int16Array(n).fill(-1);
  let cur = -1;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(sm[i])) { cur = -1; continue; }
    const nn = nearestAllowed(sm[i], allowed);
    if (cur < 0 || (nn !== cur && Math.abs(sm[i] - nn) + 0.2 < Math.abs(sm[i] - cur))) cur = nn;
    lab[i] = cur;
  }
  // runs
  type Run = { s: number; e: number; m: number; voicedGap: boolean };
  const runs: Run[] = [];
  for (let i = 0; i < n;) {
    if (lab[i] < 0) { i++; continue; }
    let j = i; while (j < n && lab[j] === lab[i]) j++;
    runs.push({ s: i, e: j, m: lab[i], voicedGap: runs.length > 0 && runs[runs.length - 1].e === i });
    i = j;
  }
  // merge short runs into a touching neighbour
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k];
    if (r.e - r.s >= minFrames) continue;
    const prev = k > 0 && runs[k - 1].e === r.s ? runs[k - 1] : null;
    const next = k + 1 < runs.length && runs[k + 1].s === r.e ? runs[k + 1] : null;
    const into = prev && next ? (prev.e - prev.s >= next.e - next.s ? prev : next) : prev ?? next;
    if (!into) continue;
    if (into === prev) { prev.e = r.e; } else { next!.s = r.s; }
    runs.splice(k, 1); k--;
  }
  return runs.map((r, id) => {
    const vals: number[] = [];
    for (let i = r.s; i < r.e; i++) if (Number.isFinite(track.midi[i])) vals.push(track.midi[i]);
    vals.sort((a, b) => a - b);
    const sung = vals.length ? vals[vals.length >> 1] : r.m;
    return { id, start: r.s, end: r.e, target: nearestAllowed(sung, allowed), sung, shift: 0, amount: null, bypass: false };
  });
}

export interface TuneSettings {
  /** 0..1 how far to pull toward the target */
  amount: number;
  /** retune speed in ms: 0 = instant (hard tune), 50–150 = natural */
  speedMs: number;
  /** 0..1 how much vibrato to flatten */
  flatten: number;
  /** cents left untouched around the target (humanise) */
  tolerance: number;
}
export const TUNE_DEFAULT: TuneSettings = { amount: 1, speedMs: 40, flatten: 0, tolerance: 8 };

/**
 * Corrected pitch curve (fractional MIDI, NaN = unvoiced) and the shift ratio
 * per frame. Vibrato (pitch minus its ~150 ms centre) is preserved unless
 * `flatten` is raised; the centre is pulled toward the note's target through a
 * one-pole glide with the retune-speed time constant.
 */
export function correctionCurve(track: PitchTrack, notes: Note[], s: TuneSettings): { out: Float32Array; ratio: Float32Array; targetOf: Float32Array } {
  const n = track.midi.length, out = new Float32Array(n).fill(NaN), ratio = new Float32Array(n).fill(1), targetOf = new Float32Array(n).fill(NaN);
  const rad = Math.max(1, Math.round(0.075 / track.hop));
  const alpha = s.speedMs <= 0 ? 1 : 1 - Math.exp(-track.hop / (s.speedMs / 1000));
  let prevEnd = -10, corr = 0;
  for (const note of notes) {
    const T = note.target + note.shift, amt = note.bypass ? 0 : (note.amount ?? s.amount);
    const touching = note.start - prevEnd <= 1;
    if (!touching) corr = NaN;
    // humanise: a note already within tolerance (and not moved by hand) is left alone
    const leave = note.shift === 0 && Math.abs(note.sung - T) * 100 <= s.tolerance;
    for (let i = note.start; i < note.end; i++) {
      const m = track.midi[i];
      if (!Number.isFinite(m)) continue;
      targetOf[i] = T;
      // centre = mean of the note's pitch within ±75 ms
      let sum = 0, c = 0;
      for (let k = Math.max(note.start, i - rad); k < Math.min(note.end, i + rad + 1); k++) { const v = track.midi[k]; if (Number.isFinite(v)) { sum += v; c++; } }
      const centre = sum / c, vib = m - centre;
      const want = leave ? 0 : T - centre;
      corr = Number.isFinite(corr) ? corr + alpha * (want - corr) : want;
      const o = centre + amt * corr + vib * (1 - (leave ? 0 : s.flatten * amt));
      out[i] = o;
      ratio[i] = Math.pow(2, (o - m) / 12);
    }
    prevEnd = note.end;
  }
  return { out, ratio, targetOf };
}

/**
 * Melody mode: each note's target becomes the pitch the reference singer holds
 * at the same moment (mapped through `refTime`), folded to the take's octave.
 * Notes the reference doesn't sing (or sings far away — harmony, ad-lib) keep
 * their key target.
 */
export function melodyTargets(notes: Note[], track: PitchTrack, ref: PitchTrack, refTime: (t: number) => number): Note[] {
  return notes.map(n => {
    const a = refTime(track.times[n.start]), b = refTime(track.times[Math.max(n.start, n.end - 1)]);
    const i0 = Math.max(0, Math.floor((a - ref.times[0]) / ref.hop)), i1 = Math.min(ref.midi.length - 1, Math.ceil((b - ref.times[0]) / ref.hop));
    const vals: number[] = [];
    for (let i = i0; i <= i1; i++) if (Number.isFinite(ref.midi[i])) vals.push(ref.midi[i]);
    if (i1 < i0 || vals.length < Math.max(3, (i1 - i0 + 1) * 0.4)) return { ...n, source: "key" as const };
    vals.sort((p, q) => p - q);
    let R = vals[vals.length >> 1];
    R += 12 * Math.round((n.sung - R) / 12);
    if (Math.abs(R - n.sung) > 2.5) return { ...n, source: "key" as const };
    return { ...n, target: Math.round(R), source: "melody" as const };
  });
}

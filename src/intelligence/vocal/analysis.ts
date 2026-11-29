/**
 * Vocal Surgeon — before/after measurement. "After" numbers always come from
 * re-analysing the rendered audio (re-detected onsets, re-tracked pitch), never
 * from the plan, so the report shows what the engine actually achieved.
 */
import type { PitchTrack } from "./pitch";
import type { Note } from "./tune";
import type { Onset } from "./onsets";
import type { RefFn } from "./timing";

export interface TimingStats {
  count: number;
  medianAbsMs: number;
  meanAbsMs: number;
  /** + = late, − = early (median) */
  placementMs: number;
  within20: number;
  within35: number;
  /** per-onset signed offset (ms) for the histogram */
  offsets: number[];
}

export function timingStats(onsets: Onset[], ref: RefFn, maxMs = 150): TimingStats {
  const offs = onsets.map(o => (o.time - ref(o.time)) * 1000).filter(v => Math.abs(v) <= maxMs);
  const abs = offs.map(Math.abs).sort((a, b) => a - b), sorted = [...offs].sort((a, b) => a - b);
  const n = offs.length;
  return {
    count: n,
    medianAbsMs: n ? abs[n >> 1] : 0,
    meanAbsMs: n ? abs.reduce((s, v) => s + v, 0) / n : 0,
    placementMs: n ? sorted[n >> 1] : 0,
    within20: n ? abs.filter(v => v <= 20).length / n : 0,
    within35: n ? abs.filter(v => v <= 35).length / n : 0,
    offsets: offs,
  };
}

export interface NoteStat { id: number; time: number; dur: number; target: number; cents: number }
export interface PitchStats {
  frames: number;
  /** mean |cents| of note centres from their targets */
  meanCents: number;
  /** % of note centres within ±15 cents */
  notesIn15: number;
  /** % of voiced frames within ±25 cents (vibrato counts against this) */
  framesIn25: number;
  perNote: NoteStat[];
}

/** Compare a pitch track against the per-frame targets of the plan. */
export function pitchStats(track: PitchTrack, notes: Note[]): PitchStats {
  const perNote: NoteStat[] = [];
  let frames = 0, fin = 0;
  for (const n of notes) {
    const T = n.target + n.shift, vals: number[] = [];
    for (let i = n.start; i < Math.min(n.end, track.midi.length); i++) {
      const m = track.midi[i];
      if (!Number.isFinite(m)) continue;
      // fold octave slips of the tracker so a doubled reading doesn't count as 1200 c
      let d = (m - T) * 100;
      d -= 1200 * Math.round(d / 1200);
      vals.push(d); frames++; if (Math.abs(d) <= 25) fin++;
    }
    if (vals.length < 3) continue;
    vals.sort((a, b) => a - b);
    perNote.push({ id: n.id, time: track.times[n.start], dur: (n.end - n.start) * track.hop, target: T, cents: vals[vals.length >> 1] });
  }
  const nn = perNote.length;
  return {
    frames,
    meanCents: nn ? perNote.reduce((s, p) => s + Math.abs(p.cents), 0) / nn : 0,
    notesIn15: nn ? perNote.filter(p => Math.abs(p.cents) <= 15).length / nn : 0,
    framesIn25: frames ? fin / frames : 0,
    perNote,
  };
}

/** 0–100 headline scores used on the report cards. */
export const timingScore = (s: TimingStats) => Math.round(Math.max(0, Math.min(100, s.within20 * 70 + s.within35 * 20 + Math.max(0, 10 - s.medianAbsMs / 3))));
export const pitchScore = (s: PitchStats) => Math.round(Math.max(0, Math.min(100, s.notesIn15 * 70 + s.framesIn25 * 20 + Math.max(0, 10 - s.meanCents / 3))));

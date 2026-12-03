/**
 * DAW session model — src/intelligence/daw/types.ts
 *
 * One JSON document (projects.daw_state) holds everything the DAW needs to
 * rebuild a session: what the AI decided, and what the human changed on top.
 * Channel settings are keyed by track id (project_stems.id / project_files.id),
 * never by display name — names can collide ("Guitar", "Guitar").
 */

import { COMP_OFF, type CompSettings } from "../dsp/compressor";
import type { ClipSpec } from "../generator/clip";
import type { MelodyNote, RhythmEvent } from "../generator/patternGenerator";
export type { CompSettings } from "../dsp/compressor";

export type WidthMode = "normal" | "ms" | "haas";

export interface ChannelEq {
  lowGain: number;  lowFreq: number;   // low shelf
  lowMidGain: number; lowMidFreq: number; lowMidQ: number; // bell — mud / body
  midGain: number;  midFreq: number;  midQ: number; // peaking bell
  highGain: number; highFreq: number;  // high shelf
}

export interface ChannelSettings {
  trimDb: number;          // input trim / clip gain (before EQ + comp)
  gainDb: number;          // fader (AI gain staging lands here)
  pan: number;             // −1 … +1
  hpfHz: number;           // 20 = effectively off
  lpfHz: number | null;    // null = off
  width: WidthMode;        // M/S widener / Haas for beds, normal otherwise
  sideBoost: number;       // M/S side gain (width === "ms")
  eq: ChannelEq;
  comp: CompSettings;      // pre-fader channel compressor
  reverbSend: number;      // 0 … 1 (linear send gain)
  delaySend: number;       // 0 … 1
  reverbPre?: boolean;     // send taken before the fader (true) or after it (default)
  delayPre?: boolean;
  mute: boolean;
  solo: boolean;
}

export interface MasterSettings {
  busTrimDb: number;       // mix-bus trim (AI pre-master gain staging)
  inputGain: number;       // dB into the master chain (AI: auto gain to target)
  lowShelfGain: number; lowShelfFreq: number;
  bell1Gain: number; bell1Freq: number; bell1Q: number;   // parametric bells between the shelves
  bell2Gain: number; bell2Freq: number; bell2Q: number;
  highShelfGain: number; highShelfFreq: number;
  saturationDrive: number; // soft-clip threshold, linear 0.5 … 1 (1 = off)
  limiterCeiling: number;  // dBTP
  limiterRelease: number;  // ms
  targetLUFS: number;
  glue: CompSettings;      // mix-bus glue compressor (first in the master chain)
  bypass: { eq: boolean; clip: boolean; limiter: boolean };
}

export type ReverbMode = "room" | "chamber" | "plate" | "hall" | "airy" | "cosmic";
/** Our reverb (send return). Generated impulse — see ../daw/reverb.ts. */
export interface ReverbSettings {
  mode: ReverbMode;
  mix: number;         // 0 dry … 1 wet (on a send keep it at 1)
  preDelayMs: number;  // 0 … 250
  size: number;        // 0 … 1 (early-reflection spread, build-up)
  decay: number;       // RT60 tail, seconds 0.2 … 12
  damping: number;     // Hz — highs above this die faster
  diffusion: number;   // 0 grainy … 1 smooth
  early: number;       // 0 … 1 early reflections level
  lowCut: number;      // Hz on the return
  highCut: number;     // Hz on the return
  width: number;       // 0 mono … 1 natural … 1.5 extra wide
  mod: number;         // 0 … 1 movement in the tail
  returnDb: number;    // return level
}
export type DelayNote = "1/1" | "1/2" | "1/4" | "1/8" | "1/16" | "1/32";
export type DelayFeel = "straight" | "dotted" | "triplet";
/** Our delay (send return) — tempo sync with straight / dotted / triplet, ping-pong, filters, drive, mod. */
export interface DelaySettings {
  sync: boolean;
  bpm: number;
  note: DelayNote;
  feel: DelayFeel;
  ms: number;          // used when sync is off
  feedback: number;    // 0 … 0.95
  pingPong: boolean;
  hpf: number;         // Hz, in the feedback loop
  lpf: number;         // Hz, in the feedback loop
  drive: number;       // 0 … 1 analog-style saturation in the loop
  modRate: number;     // Hz
  modDepth: number;    // ms
  width: number;       // 0 mono … 1 full stereo
  mix: number;         // 0 dry … 1 wet
  returnDb: number;
}

export interface FxSettings {
  reverbSeconds: number;   // legacy summary (= reverb.decay)
  delayMs: number;         // legacy summary (= delay time)
  delayFeedback: number;   // legacy summary
  reverb?: ReverbSettings;
  delay?: DelaySettings;
}

export interface MixDecisionSnapshot {
  genre: string;
  channels: Record<string, ChannelSettings>;
  master: MasterSettings;
  fx: FxSettings;
  createdAt: string;
  engine: string;          // e.g. "aura-mixer-v4 + aura-master-v2"
}

/**
 * A track made by the Generate Instrument engine inside the DAW. Only the
 * recipe + notes are saved (a few KB); the audio is rendered on the device
 * when the session opens — no upload, no download, zero egress.
 */
export interface GeneratedTrack {
  id: string;            // "gen-…" (also the channel key)
  name: string;
  startBar: number;      // 0-based bar where the part starts (the clip's own tempo / meter)
  clip: { spec: ClipSpec; notes?: MelodyNote[]; events?: RhythmEvent[] };
  createdAt: string;
}

export interface DawState {
  version: 1;
  genre: string;           // genre profile id used by the AI (see ../genre/profiles)
  channels: Record<string, ChannelSettings>;
  master: MasterSettings;
  fx: FxSettings;
  ai: MixDecisionSnapshot | null;    // what the AI did — "Reset to AI" target
  lastExport?: { at: string; lufs: number; truePeak: number; lra: number | null; path: string } | null;
  generated?: GeneratedTrack[];      // tracks from "Generate instrument" (see GeneratedTrack)
  /** Where each track's clip starts on the timeline, in seconds (moved in Slip / Grid mode). Missing = 0 for song tracks; generated parts fall back to their bar. */
  clipStart?: Record<string, number>;
  /** The song's bar grid: where bar 1 starts (seconds). Detected from the beat once, or set by the user. */
  grid?: { start: number; src: "detected" | "you" };
  updatedAt: string;
}

export const FLAT_EQ: ChannelEq = {
  lowGain: 0, lowFreq: 120, lowMidGain: 0, lowMidFreq: 350, lowMidQ: 1.2, midGain: 0, midFreq: 1000, midQ: 0.9, highGain: 0, highFreq: 8000,
};

export function defaultChannel(): ChannelSettings {
  return {
    trimDb: 0, gainDb: 0, pan: 0, hpfHz: 20, lpfHz: null, width: "normal", sideBoost: 1,
    eq: { ...FLAT_EQ }, comp: { ...COMP_OFF }, reverbSend: 0, delaySend: 0, mute: false, solo: false,
  };
}

export function defaultMaster(): MasterSettings {
  return {
    busTrimDb: 0, inputGain: 0,
    lowShelfGain: 0, lowShelfFreq: 110,
    bell1Gain: 0, bell1Freq: 350, bell1Q: 0.9, bell2Gain: 0, bell2Freq: 3000, bell2Q: 0.9,
    highShelfGain: 0, highShelfFreq: 9000,
    saturationDrive: 0.95, limiterCeiling: -1, limiterRelease: 120,
    targetLUFS: -14,
    glue: { ...COMP_OFF, ratio: 2, attack: 30, release: 200, knee: 6, threshold: -20 },
    bypass: { eq: false, clip: false, limiter: false },
  };
}

export const REVERB_MODES: Record<ReverbMode, { label: string; hint: string; preset: Omit<ReverbSettings, "mode" | "mix" | "returnDb" | "lowCut" | "highCut"> }> = {
  room:    { label: "Room",    hint: "Small, close, natural",       preset: { preDelayMs: 4,  size: 0.25, decay: 0.7, damping: 6000,  diffusion: 0.7,  early: 0.7,  width: 0.9, mod: 0.05 } },
  chamber: { label: "Chamber", hint: "Dense, warm, vocal-friendly", preset: { preDelayMs: 12, size: 0.45, decay: 1.4, damping: 5500,  diffusion: 0.85, early: 0.5,  width: 1,   mod: 0.1 } },
  plate:   { label: "Plate",   hint: "Bright, smooth, classic",     preset: { preDelayMs: 18, size: 0.35, decay: 2.0, damping: 9000,  diffusion: 1,    early: 0.15, width: 1.1, mod: 0.15 } },
  hall:    { label: "Hall",    hint: "Big, slow build, lush",       preset: { preDelayMs: 30, size: 0.8,  decay: 2.8, damping: 5000,  diffusion: 0.9,  early: 0.45, width: 1.15, mod: 0.2 } },
  airy:    { label: "Airy",    hint: "Open, shimmering top",        preset: { preDelayMs: 25, size: 0.6,  decay: 3.5, damping: 14000, diffusion: 0.95, early: 0.2,  width: 1.3, mod: 0.35 } },
  cosmic:  { label: "Cosmic",  hint: "Huge, swelling, ambient",     preset: { preDelayMs: 60, size: 1,    decay: 8,   damping: 7000,  diffusion: 1,    early: 0.05, width: 1.4, mod: 0.6 } },
};
export function defaultReverb(decay = 2.2): ReverbSettings {
  return { mode: "plate", mix: 1, ...REVERB_MODES.plate.preset, decay, lowCut: 180, highCut: 14000, returnDb: 0 };
}
export function defaultDelay(ms = 375, feedback = 0.32): DelaySettings {
  return { sync: false, bpm: 120, note: "1/8", feel: "dotted", ms, feedback, pingPong: false, hpf: 150, lpf: 5000, drive: 0.1, modRate: 0.4, modDepth: 0, width: 1, mix: 1, returnDb: 0 };
}
export const NOTE_BEATS: Record<DelayNote, number> = { "1/1": 4, "1/2": 2, "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125 };
export const FEEL_MULT: Record<DelayFeel, number> = { straight: 1, dotted: 1.5, triplet: 2 / 3 };
/** Delay time in seconds (tempo-synced or free). */
export function delaySeconds(d: DelaySettings): number {
  const t = d.sync && d.bpm > 0 ? (60 / d.bpm) * NOTE_BEATS[d.note] * FEEL_MULT[d.feel] : d.ms / 1000;
  return Math.max(0.005, Math.min(3.9, t));
}
/** Full reverb/delay settings, filled in from the legacy summary when a session predates them. */
export function reverbOf(fx: FxSettings): ReverbSettings { return fx.reverb ? { ...defaultReverb(), ...fx.reverb } : defaultReverb(fx.reverbSeconds); }
export function delayOf(fx: FxSettings): DelaySettings { return fx.delay ? { ...defaultDelay(), ...fx.delay } : defaultDelay(fx.delayMs, fx.delayFeedback); }
/** Keep the legacy summary fields in step (the AI and older code read them). */
export function withFx(fx: FxSettings, p: { reverb?: ReverbSettings; delay?: DelaySettings }): FxSettings {
  const reverb = p.reverb ?? reverbOf(fx), delay = p.delay ?? delayOf(fx);
  return { reverbSeconds: reverb.decay, delayMs: Math.round(delaySeconds(delay) * 1000), delayFeedback: delay.feedback, reverb, delay };
}

export function defaultFx(): FxSettings { return { reverbSeconds: 2.2, delayMs: 375, delayFeedback: 0.32 }; }

/** Defensive merge for JSON coming back from the database. */
export function normaliseChannel(c: Partial<ChannelSettings> | undefined): ChannelSettings {
  const d = defaultChannel();
  if (!c) return d;
  return { ...d, ...c, eq: { ...d.eq, ...(c.eq ?? {}) }, comp: { ...d.comp, ...(c.comp ?? {}) } };
}
export function normaliseMaster(m: Partial<MasterSettings> | undefined): MasterSettings {
  const d = defaultMaster();
  if (!m) return d;
  return { ...d, ...m, glue: { ...d.glue, ...(m.glue ?? {}) }, bypass: { ...d.bypass, ...(m.bypass ?? {}) } };
}
export function normaliseState(s: any): DawState | null {
  if (!s || typeof s !== "object" || s.version !== 1) return null;
  const channels: Record<string, ChannelSettings> = {};
  for (const [k, v] of Object.entries(s.channels ?? {})) channels[k] = normaliseChannel(v as any);
  let ai: MixDecisionSnapshot | null = null;
  if (s.ai) {
    const ac: Record<string, ChannelSettings> = {};
    for (const [k, v] of Object.entries(s.ai.channels ?? {})) ac[k] = normaliseChannel(v as any);
    ai = { genre: s.ai.genre ?? s.genre ?? "other", channels: ac, master: normaliseMaster(s.ai.master), fx: { ...defaultFx(), ...(s.ai.fx ?? {}) }, createdAt: s.ai.createdAt ?? "", engine: s.ai.engine ?? "" };
  }
  return {
    version: 1, genre: s.genre ?? ai?.genre ?? "other", channels, master: normaliseMaster(s.master), fx: { ...defaultFx(), ...(s.fx ?? {}) }, ai,
    lastExport: s.lastExport ?? null, updatedAt: s.updatedAt ?? new Date().toISOString(),
    generated: Array.isArray(s.generated) ? s.generated.filter((g: GeneratedTrack) => g && typeof g.id === "string" && g.clip?.spec) : [],
    clipStart: Object.fromEntries(Object.entries(s.clipStart ?? {}).filter(([, v]) => typeof v === "number" && Number.isFinite(v))) as Record<string, number>,
    grid: s.grid && typeof s.grid.start === "number" && Number.isFinite(s.grid.start) ? { start: s.grid.start, src: s.grid.src === "you" ? "you" : "detected" } : undefined,
  };
}

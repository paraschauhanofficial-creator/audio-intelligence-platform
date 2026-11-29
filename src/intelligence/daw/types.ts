/**
 * DAW session model — src/intelligence/daw/types.ts
 *
 * One JSON document (projects.daw_state) holds everything the DAW needs to
 * rebuild a session: what the AI decided, and what the human changed on top.
 * Channel settings are keyed by track id (project_stems.id / project_files.id),
 * never by display name — names can collide ("Guitar", "Guitar").
 */

import { COMP_OFF, type CompSettings } from "../dsp/compressor";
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
  reverbSend: number;      // 0 … 1
  delaySend: number;       // 0 … 1
  mute: boolean;
  solo: boolean;
}

export interface MasterSettings {
  busTrimDb: number;       // mix-bus trim (AI pre-master gain staging)
  inputGain: number;       // dB into the master chain (AI: auto gain to target)
  lowShelfGain: number; lowShelfFreq: number;
  highShelfGain: number; highShelfFreq: number;
  saturationDrive: number; // soft-clip threshold, linear 0.5 … 1 (1 = off)
  limiterCeiling: number;  // dBTP
  limiterRelease: number;  // ms
  targetLUFS: number;
  glue: CompSettings;      // mix-bus glue compressor (first in the master chain)
  bypass: { eq: boolean; clip: boolean; limiter: boolean };
}

export interface FxSettings {
  reverbSeconds: number;   // plate/hall decay
  delayMs: number;         // tempo-synced by the AI
  delayFeedback: number;   // 0…0.9
}

export interface MixDecisionSnapshot {
  genre: string;
  channels: Record<string, ChannelSettings>;
  master: MasterSettings;
  fx: FxSettings;
  createdAt: string;
  engine: string;          // e.g. "aura-mixer-v4 + aura-master-v2"
}

export interface DawState {
  version: 1;
  genre: string;           // genre profile id used by the AI (see ../genre/profiles)
  channels: Record<string, ChannelSettings>;
  master: MasterSettings;
  fx: FxSettings;
  ai: MixDecisionSnapshot | null;    // what the AI did — "Reset to AI" target
  lastExport?: { at: string; lufs: number; truePeak: number; lra: number | null; path: string } | null;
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
    highShelfGain: 0, highShelfFreq: 9000,
    saturationDrive: 0.95, limiterCeiling: -1, limiterRelease: 120,
    targetLUFS: -14,
    glue: { ...COMP_OFF, ratio: 2, attack: 30, release: 200, knee: 6, threshold: -20 },
    bypass: { eq: false, clip: false, limiter: false },
  };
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
  };
}

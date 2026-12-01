/**
 * Generated clip — src/intelligence/generator/clip.ts
 *
 * One small description of a generated part (what, in which key, tempo, meter,
 * how many bars, which variation seed) shared by the Generate Instrument page
 * and the DAW. The notes are stored with it, so the audio can always be re-made
 * on the device from a few KB of JSON: no audio upload, no download, zero egress.
 */
import {
  generateMelodyPattern, generateRhythmPattern, seedPatterns, newSeed,
  type MelodyNote, type RhythmEvent, type PlayingStyle, type PianoType, type GrooveId,
} from "./patternGenerator";
import { renderMelodyBuffer, renderRhythmBuffer, audioBufferToWav } from "./wavSynthesis";
import { melodyToMidi, rhythmToMidi } from "./midiExport";

export { newSeed };

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const MELODIC_INSTRUMENTS = ["Piano", "Electric Piano", "Guitar", "Synth Pad", "Synth Lead", "Synth Bass", "808 Bass", "Violin", "Cello", "Flute", "Saxophone", "Sitar", "Sarangi", "Santoor", "Harmonium", "Veena", "Oud"];
export const RHYTHM_INSTRUMENTS = ["Drum Machine", "Kick+Snare+Hat", "Tabla", "Dhol", "Dholak", "Mridangam", "Pakhawaj", "Khol", "Cajon", "Congas", "Djembe"];
export const INDIAN_KITS = ["Tabla", "Mridangam", "Pakhawaj", "Khol"];

/** Western scales + ragas: id → intervals from the root. */
export const SCALE_INTERVALS: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], natural_minor: [0, 2, 3, 5, 7, 8, 10], harmonic_minor: [0, 2, 3, 5, 7, 8, 11], melodic_minor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], locrian: [0, 1, 3, 5, 6, 8, 10],
  pentatonic_major: [0, 2, 4, 7, 9], pentatonic_minor: [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10], whole_tone: [0, 2, 4, 6, 8, 10],
  diminished: [0, 2, 3, 5, 6, 8, 9, 11], phrygian_dom: [0, 1, 4, 5, 7, 8, 10],
  yaman: [0, 2, 4, 6, 7, 9, 11], bhairav: [0, 1, 4, 5, 7, 8, 11], bhairavi: [0, 1, 3, 5, 7, 8, 10], kafi: [0, 2, 3, 5, 7, 9, 10], asavari: [0, 2, 3, 5, 7, 8, 10],
  bilawal: [0, 2, 4, 5, 7, 9, 11], khamaj: [0, 2, 4, 5, 7, 9, 10], todi: [0, 1, 3, 6, 7, 8, 11], purvi: [0, 1, 4, 6, 7, 8, 11], marwa: [0, 1, 4, 6, 7, 9, 11],
  bhupali: [0, 2, 4, 7, 9], darbari: [0, 2, 3, 5, 7, 8, 10], bageshri: [0, 2, 3, 5, 7, 8, 10], des: [0, 2, 4, 5, 7, 9, 10], kedar: [0, 2, 4, 5, 6, 7, 11], hansdhwani: [0, 2, 4, 7, 11],
};
export const RAGA_IDS = ["yaman", "bhairav", "bhairavi", "kafi", "asavari", "bilawal", "khamaj", "todi", "purvi", "marwa", "bhupali", "darbari", "bageshri", "des", "kedar", "hansdhwani"];

export interface ClipSpec {
  kind: "melody" | "rhythm";
  instrument: string;
  style: "western" | "indian";
  tempo: number;
  meter: string;               // "4/4", "6/8"… (Indian rhythm: the taal decides)
  bars: number;                // bars (Indian rhythm: taal cycles)
  seed: number;                // the variation — same seed, same part
  // melody
  root?: string; scaleId?: string; activeNotes?: string[];
  playingStyle?: PlayingStyle; pianoType?: PianoType; octaveRange?: [number, number]; extensions?: boolean;
  // rhythm
  taalId?: string; groove?: GrooveId; elements?: "bass" | "treble" | "all"; swing?: number; humanize?: number;
}
export interface Clip { spec: ClipSpec; notes?: MelodyNote[]; events?: RhythmEvent[] }

/** Quarter-note beats in one bar of a meter: 4/4 → 4, 3/4 → 3, 6/8 → 3, 7/8 → 3.5. */
export function beatsPerBarOf(meter: string | null | undefined): number {
  const [n, d] = (meter ?? "4/4").split("/").map(Number);
  return n > 0 && d > 0 ? (n * 4) / d : 4;
}

/** The song's key text ("A", "minor") → generator root + scale id. */
export function scaleFromSong(key: string | null | undefined, scale: string | null | undefined): { root: string; scaleId: string } {
  const k = (key ?? "C").replace("♯", "#").replace(/b$/, "").trim();
  const flats: Record<string, string> = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#" };
  const root = NOTES.includes(k) ? k : flats[(key ?? "").trim()] ?? "C";
  const sc = (scale ?? "major").toLowerCase();
  const id = /minor|min|aeolian/.test(sc) ? "natural_minor" : Object.keys(SCALE_INTERVALS).find(x => sc.replace(/\s+/g, "_").includes(x)) ?? "major";
  return { root, scaleId: id };
}

/** Make the notes for a spec (seeded, so the same spec always gives the same part). */
export function generateClip(spec: ClipSpec): Clip {
  seedPatterns(spec.seed);
  try {
    if (spec.kind === "rhythm") {
      const indian = spec.style === "indian" && !!spec.taalId;
      const events = generateRhythmPattern({
        style: indian ? "indian" : "western", taalId: indian ? spec.taalId : undefined, timeSignature: indian ? undefined : spec.meter,
        tempo: spec.tempo, elements: spec.elements ?? "all", bars: spec.bars, groove: indian ? undefined : spec.groove, swing: spec.swing, humanize: spec.humanize,
      });
      return { spec, events };
    }
    const root = spec.root ?? "C", scaleId = spec.scaleId ?? "major", intervals = SCALE_INTERVALS[scaleId] ?? SCALE_INTERVALS.major;
    const rIdx = NOTES.indexOf(root);
    const notes = generateMelodyPattern({
      style: RAGA_IDS.includes(scaleId) ? "indian" : "western", rootNote: root,
      activeNotes: spec.activeNotes?.length ? spec.activeNotes : intervals.map(i => NOTES[(rIdx + i) % 12]),
      scaleId, intervals, phraseLength: spec.bars, octaveRange: spec.octaveRange ?? defaultOctaves(spec.instrument, spec.playingStyle),
      instrument: spec.instrument, playingStyle: spec.playingStyle ?? "melody", pianoType: spec.pianoType,
      beatsPerBar: beatsPerBarOf(spec.meter), extensions: spec.extensions, groove: spec.groove,
    });
    return { spec, notes };
  } finally { seedPatterns(null); }
}

/** Sensible register per instrument / role. */
export function defaultOctaves(instrument: string, style?: PlayingStyle): [number, number] {
  if (style === "bassline" || /bass/i.test(instrument)) return [2, 3];
  if (/cello/i.test(instrument)) return [2, 4];
  if (/flute|violin|sarangi|lead|santoor/i.test(instrument)) return [4, 5];
  if (style === "pad" || style === "chords") return [3, 4];
  return [3, 5];
}

/** Length of the written part in seconds (without the instrument's ring-out). */
export function clipSeconds(c: Clip): number {
  const spb = 60 / c.spec.tempo;
  if (c.notes) return c.notes.reduce((a, n) => a + n.duration, 0) * spb;
  if (c.events?.length) return Math.max(...c.events.map(e => e.beat + e.duration)) * spb;
  return 0;
}

/** Render to audio on this device. offsetSec places the part on a timeline (silence before it). */
export function renderClip(c: Clip, opts: { sampleRate?: number; offsetSec?: number; peakDb?: number } = {}): Promise<AudioBuffer> {
  const o = { ...opts, seed: c.spec.seed, pianoType: c.spec.pianoType };
  return c.events ? renderRhythmBuffer(c.events, c.spec.tempo, c.spec.instrument, o) : renderMelodyBuffer(c.notes ?? [], c.spec.tempo, c.spec.instrument, o);
}

export async function clipWav(c: Clip): Promise<Blob> { return audioBufferToWav(await renderClip(c, { offsetSec: 0.05 })); }
export function clipMidi(c: Clip): Blob {
  return c.events ? rhythmToMidi(c.events, c.spec.tempo, c.spec.instrument, c.spec.meter) : melodyToMidi(c.notes ?? [], c.spec.tempo, c.spec.instrument, c.spec.meter);
}

/** Move a rendered part later on the timeline (silence before it) — no re-render. */
export function shiftBuffer(buf: AudioBuffer, offsetSec: number): AudioBuffer {
  const pad = Math.max(0, Math.round(offsetSec * buf.sampleRate));
  if (!pad) return buf;
  const out = new AudioBuffer({ numberOfChannels: buf.numberOfChannels, length: buf.length + pad, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c), c, pad);
  return out;
}

/** Stable id of a part's audio (recipe + notes + sample rate) — the key for keeping its render on this device. */
export function clipHash(c: Clip, sampleRate: number): string {
  const txt = JSON.stringify([c.spec, c.notes ?? null, c.events ?? null, sampleRate, 3]);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < txt.length; i++) { const k = txt.charCodeAt(i); h1 = Math.imul(h1 ^ k, 16777619); h2 = Math.imul(h2 ^ k, 2246822519); }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/** A short readable name: "Guitar · A minor · melody". */
export function clipLabel(s: ClipSpec): string {
  if (s.kind === "rhythm") return `${s.instrument}${s.taalId ? ` · ${s.taalId}` : s.groove ? ` · ${s.groove}` : ""}`;
  const sc = s.scaleId === "natural_minor" ? "minor" : (s.scaleId ?? "").replace(/_/g, " ");
  return `${s.instrument} · ${s.root ?? ""} ${sc}${s.playingStyle && s.playingStyle !== "melody" ? ` · ${s.playingStyle}` : ""}`;
}

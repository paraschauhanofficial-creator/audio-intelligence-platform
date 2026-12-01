import { renderGrandPiano, renderGrandPianoChord } from "./instruments/piano/grand";
import { voiceFor, renderNotes, renderHits, type SynthNote, type SynthHit } from "./synth/voices";
// ─────────────────────────────────────────────────────────────────────────────
// WAV SYNTHESIS ENGINE — V3 (1 Dec 2026)
// V3: renders to AudioBuffer (any offset / sample rate, for the DAW timeline),
// then encodes WAV. Melodic instruments other than the grand piano and all
// drum kits now use our own sample-domain voices (synth/voices.ts): physical-
// model plucks, bowed / reed / wind with formants + vibrato, supersaw pad,
// lead, synth bass, 808, FM electric piano, modern + modal hand-drum kits.
// The V1/V2 Web Audio oscillator profiles were removed.
//
// (V2 notes:)
// OfflineAudioContext-based synthesis — no external dependencies.
// Instrument-specific ADSR envelopes, waveforms, and timbres.
// Gamak (ornament) notes get pitch oscillation to approximate andolan.
//
// V2 changes (wiring for patternGenerator V2.1 performance data):
// - ARTICULATION: each note's sounding length = written duration ×
//   articulationGate(note.articulation) — staccato detaches, legato overlaps.
//   Written duration still advances the clock, so the grid never drifts.
// - PEDAL: note.pedal now drives the grand piano's `sustained` argument
//   instead of hardcoded values — pedal holds through harmonies and lifts
//   at chord changes exactly as the generator decided.
// - ARPEGGIO FIX: V2.1 arpeggios arrive as pre-voiced individual eighth
//   notes; the old renderGrandPianoArpeggio call on top of them played every
//   bar twice. Arpeggiated notes now render as the single notes they are.
// - PIANO TYPE: synthMelodyToWav accepts an optional pianoType (default
//   "grand"). Only the grand module exists today — rhodes / honkytonk /
//   upright fall back to grand until their modules are built.
// - LONGER PIANO TAIL: final pedal-held chords ring up to ~4s in grand.ts;
//   the render buffer now leaves room instead of clipping the ring.
// ─────────────────────────────────────────────────────────────────────────────

import { articulationGate } from "./patternGenerator";
import type { RhythmEvent, MelodyNote, PianoType } from "./patternGenerator";
import { trackEngine } from "@/lib/engineTelemetry";

// ── AudioBuffer → WAV Blob ────────────────────────────────────────────────────
function audioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate  = buffer.sampleRate;
  const length      = buffer.length;
  const arrayBuffer = new ArrayBuffer(44 + length * numChannels * 2);
  const view        = new DataView(arrayBuffer);

  const write = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4,  36 + length * numChannels * 2, true);
  write(8, "WAVE"); write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, length * numChannels * 2, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
      offset += 2;
    }
  }
  return new Blob([arrayBuffer], { type: "audio/wav" });
}

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC API — V3
// Everything renders to an AudioBuffer first (so the DAW can place it on the
// timeline at any offset); the WAV functions just encode that buffer.
//   • Piano / Grand Piano → grand.ts (Web Audio, offline)
//   • Electric Piano (or Piano + pianoType "rhodes") and every other melodic
//     instrument → our sample-domain voices (synth/voices.ts)
//   • Every rhythm kit → synth/voices.ts drum kits (modern + modal hand drums)
// ─────────────────────────────────────────────────────────────────────────────

export interface RenderOpts {
  sampleRate?: number;   // default 44100
  offsetSec?: number;    // where the clip starts in the returned buffer (silence before it) — DAW placement
  pianoType?: PianoType;
  seed?: number;         // makes noise-based parts (breath, hats…) identical on every re-render
  peakDb?: number;       // normalise the clip's peak to this (default −1 dBFS); null-ish = no normalising
}

const NOTE_IDX: Record<string, number> = { C: 0, "C#": 1, D: 2, "D#": 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, A: 9, "A#": 10, B: 11 };
const toMidi = (note: string, octave: number) => (octave + 1) * 12 + (NOTE_IDX[note] ?? 9);

/** Flatten generator notes (chords, two-hand bass, rests, articulation, glides) into timed synth notes. */
function toSynthNotes(notes: MelodyNote[], tempo: number, offset: number): SynthNote[] {
  const spb = 60 / tempo;
  const out: SynthNote[] = [];
  let t = offset, prevMidi: number | null = null;
  for (const n of notes) {
    const dur = n.duration * spb;
    if (n.isRest || n.note === "rest") { t += dur; continue; }
    const sound = dur * articulationGate(n.articulation);
    const chord = (n.playingStyle === "chords" || n.playingStyle === "pad") && n.chordNotes?.length ? n.chordNotes : null;
    if (chord) chord.forEach((c, k) => out.push({ midi: toMidi(c.note, c.octave), start: t + k * 0.006, dur: sound, vel: n.velocity * (k === 0 ? 1 : 0.85) }));
    else {
      const m = toMidi(n.note, n.octave);
      out.push({ midi: m, start: t, dur: sound, vel: n.velocity, gamak: n.isGamak, glideFrom: n.glide && prevMidi !== null ? 440 * Math.pow(2, (prevMidi - 69) / 12) : undefined });
      prevMidi = m;
    }
    if (n.bassNote) out.push({ midi: toMidi(n.bassNote.note, n.bassNote.octave), start: t, dur: Math.max(sound, dur), vel: n.velocity * 0.7 });
    t += dur;
  }
  return out;
}

function makeBuffer(L: Float32Array, R: Float32Array, sr: number, peakDb: number | undefined, from: number): AudioBuffer {
  let pk = 0;
  for (let i = from; i < L.length; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > pk) pk = a; if (b > pk) pk = b; }
  const target = Math.pow(10, (peakDb ?? -1) / 20);
  const g = pk > 0 && peakDb !== Infinity ? target / pk : 1;
  const buf = new AudioBuffer({ numberOfChannels: 2, length: L.length, sampleRate: sr });
  if (g !== 1) for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
  buf.copyToChannel(L as Float32Array<ArrayBuffer>, 0); buf.copyToChannel(R as Float32Array<ArrayBuffer>, 1);
  return buf;
}

/** Render a melodic pattern to a stereo AudioBuffer. */
export async function renderMelodyBuffer(notes: MelodyNote[], tempo: number, instrument: string, opts: RenderOpts = {}): Promise<AudioBuffer> {
  const sr = opts.sampleRate ?? 44100, offset = opts.offsetSec ?? 0.02;
  const pianoType = opts.pianoType ?? "grand";
  const voice = voiceFor(instrument) ?? (["Piano", "Grand Piano"].includes(instrument) && pianoType === "rhodes" ? "epiano" : null);
  const spb = 60 / tempo;
  const bodySecs = notes.reduce((sum, n) => sum + n.duration * spb, 0);
  const tail = voice === null ? 3.5 : voice === "pad" ? 1.6 : ["santoor", "sitar", "veena", "guitar", "epiano"].includes(voice) ? 2.5 : 0.8;
  const length = Math.ceil((offset + bodySecs + tail) * sr);

  if (voice) {
    const L = new Float32Array(length), R = new Float32Array(length);
    renderNotes(voice, toSynthNotes(notes, tempo, offset), sr, L, R, opts.seed ?? 1);
    return makeBuffer(L, R, sr, opts.peakDb, Math.floor(offset * sr));
  }

  // Grand piano — Web Audio offline render (grand.ts), same timing rules
  const ctx = new OfflineAudioContext(2, length, sr);
  let currentTime = offset;
  for (const note of notes) {
    const durSecs = note.duration * spb;
    if (note.isRest || note.note === "rest") { currentTime += durSecs; continue; }
    const soundSecs = durSecs * articulationGate(note.articulation);
    const style = note.playingStyle ?? "melody";
    const pedal = note.pedal ?? (style === "chords" || style === "arpeggiated" || style === "pad");
    if ((style === "chords" || style === "pad") && note.chordNotes && note.chordNotes.length > 0) {
      renderGrandPianoChord(ctx, note.chordNotes, currentTime, soundSecs, note.velocity, pedal);
    } else {
      renderGrandPiano(ctx, note.note, note.octave, currentTime, soundSecs, note.velocity, pedal);
      if (note.bassNote) renderGrandPiano(ctx, note.bassNote.note, note.bassNote.octave, currentTime, Math.max(soundSecs, durSecs), note.velocity * 0.7, pedal);
    }
    currentTime += durSecs;
  }
  const r = await ctx.startRendering();
  return makeBuffer(r.getChannelData(0).slice(), r.getChannelData(1).slice(), sr, opts.peakDb, Math.floor(offset * sr));
}

/** Render a rhythm pattern to a stereo AudioBuffer. */
export async function renderRhythmBuffer(events: RhythmEvent[], tempo: number, instrument: string, opts: RenderOpts = {}): Promise<AudioBuffer> {
  const sr = opts.sampleRate ?? 44100, offset = opts.offsetSec ?? 0.02, spb = 60 / tempo;
  const maxBeat = events.length ? Math.max(...events.map(e => e.beat + e.duration)) : 1;
  const length = Math.ceil((offset + maxBeat * spb + 1.2) * sr);
  const L = new Float32Array(length), R = new Float32Array(length);
  const hits: SynthHit[] = events.map(e => ({
    time: offset + e.beat * spb, vel: e.velocity, bol: e.bol,
    voice: e.voice ?? (e.element === "bass" ? "kick" : e.element === "treble" ? "snare" : "chh"),
  }));
  renderHits(instrument, hits, sr, L, R, opts.seed ?? 1);
  return makeBuffer(L, R, sr, opts.peakDb, Math.floor(offset * sr));
}

/** Telemetry wrapper — see lib/engineTelemetry.ts (engine "generator"). */
export function synthMelodyToWav(...args: Parameters<typeof synthMelodyToWavImpl>) {
  return trackEngine("generator", () => synthMelodyToWavImpl(...args), { audioSec: undefined });
}
async function synthMelodyToWavImpl(notes: MelodyNote[], tempo: number, instrument: string, pianoType: PianoType = "grand", seed?: number): Promise<Blob> {
  return audioBufferToWav(await renderMelodyBuffer(notes, tempo, instrument, { pianoType, seed, offsetSec: 0.05 }));
}

/** Telemetry wrapper — see lib/engineTelemetry.ts (engine "generator"). */
export function synthRhythmToWav(...args: Parameters<typeof synthRhythmToWavImpl>) {
  return trackEngine("generator", () => synthRhythmToWavImpl(...args), { audioSec: undefined });
}
async function synthRhythmToWavImpl(events: RhythmEvent[], tempo: number, instrument: string, seed?: number): Promise<Blob> {
  return audioBufferToWav(await renderRhythmBuffer(events, tempo, instrument, { seed, offsetSec: 0.05 }));
}

export { audioBufferToWav };

// src/intelligence/decoder/midi.ts
// Stem → notes → MIDI, plus the track's tempo and key.
//
// Engines used, in the platform's order of preference:
//   1. Our own: ears/tempoDetector (BPM) and ears/keyDetector (key + scale).
//   2. Built here: pitch tracker for vocals/bass and drum-hit detector
//      (public/midi-worker.js).
//   3. Outside, only where 1–2 can't: Basic Pitch for chords
//      (piano, guitar, other), loaded by the worker on first use.
//
// Everything runs in the browser on audio that's already in memory or in the
// browser cache. Results are cached ("nokashi-midi-v1"), so each stem is only
// transcribed once per device.

import { detectTempo } from "@/intelligence/ears/tempoDetector";
import { detectKey } from "@/intelligence/ears/keyDetector";
import type { StemKey } from "./types";
import { trackEngine } from "@/lib/engineTelemetry";

export interface MidiNote { pitch: number; start: number; duration: number; velocity: number }
export interface StemNotes { notes: MidiNote[]; drums: boolean; duration: number }
export interface TrackAnalysis { bpm: number | null; key: string | null; scale: string | null }

const MIDI_CACHE = "nokashi-midi-v1";
const TRANSCRIBE_SR = 22050;
const PPQ = 480;

// How each stem is transcribed and which instrument it plays in a DAW.
const STEM_MIDI: Record<StemKey, { mode: "mono" | "poly" | "drums"; minMidi: number; maxMidi: number; program: number }> = {
  vocals: { mode: "mono",  minMidi: 40, maxMidi: 84,  program: 53 }, // Voice Oohs
  bass:   { mode: "mono",  minMidi: 24, maxMidi: 67,  program: 33 }, // Electric Bass (finger)
  drums:  { mode: "drums", minMidi: 35, maxMidi: 81,  program: 0 },  // channel 10
  guitar: { mode: "poly",  minMidi: 40, maxMidi: 88,  program: 25 }, // Acoustic Guitar (steel)
  piano:  { mode: "poly",  minMidi: 21, maxMidi: 108, program: 0 },  // Acoustic Grand Piano
  other:  { mode: "poly",  minMidi: 24, maxMidi: 96,  program: 89 }, // Pad 2 (warm)
};

export const DRUM_NAMES: Record<number, string> = { 36: "Kick", 38: "Snare", 42: "Hi-hat" };

// ── Cache helpers ───────────────────────────────────────────────────────────
export const midiCacheKey = (path: string) => `/__nokashi-midi/${encodeURIComponent(path)}`;
export const analysisCacheKey = (path: string) => `/__nokashi-analysis/${encodeURIComponent(path)}`;

async function cacheGet<T>(key: string): Promise<T | null> {
  if (typeof caches === "undefined") return null;
  try {
    const res = await (await caches.open(MIDI_CACHE)).match(key);
    return res ? ((await res.json()) as T) : null;
  } catch { return null; }
}

async function cachePut(key: string, value: unknown): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    await (await caches.open(MIDI_CACHE)).put(key, new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } }));
  } catch { /* cache full / private mode — just recompute next time */ }
}

const memNotes = new Map<string, StemNotes>();
const memAnalysis = new Map<string, TrackAnalysis>();

// ── Tempo + key (our own ears engines) ──────────────────────────────────────
/** `id` is any stable id for the track, e.g. the original's storage path. */
export async function analyseTrack(id: string, audio: Blob): Promise<TrackAnalysis> {
  const hit = memAnalysis.get(id) ?? (await cacheGet<TrackAnalysis>(analysisCacheKey(id)));
  if (hit) { memAnalysis.set(id, hit); return hit; }

  const file = new File([audio], "track", { type: audio.type || "audio/wav" });
  const [tempo, key] = await Promise.all([detectTempo(file), detectKey(file)]);
  const result: TrackAnalysis = { bpm: tempo.tempo ?? null, key: key.key ?? null, scale: key.scale ?? null };
  memAnalysis.set(id, result);
  cachePut(analysisCacheKey(id), result);
  return result;
}

export function getCachedAnalysis(id: string): TrackAnalysis | null {
  return memAnalysis.get(id) ?? null;
}

// ── Transcription worker ────────────────────────────────────────────────────
let worker: Worker | null = null;
let nextId = 1;

function getWorker(): Worker {
  if (!worker) worker = new Worker("/midi-worker.js", { type: "module" });
  return worker;
}

/** 22,050 Hz mono — what the transcription engines expect. */
async function toMono22k(audio: Blob): Promise<{ samples: Float32Array; duration: number }> {
  const ctx = new OfflineAudioContext(1, TRANSCRIBE_SR, TRANSCRIBE_SR);
  const buf = await ctx.decodeAudioData(await audio.arrayBuffer());
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return { samples: out, duration: buf.duration };
}

/** Telemetry wrapper — see lib/engineTelemetry.ts (engine "midi"). */
export function getStemNotes(...args: Parameters<typeof getStemNotesImpl>) {
  return trackEngine("midi", () => getStemNotesImpl(...args), { audioSec: undefined });
}
/**
 * Notes for one stem. `path` is the stem's storage path (cache key).
 * Uses memory → browser cache → transcribes (once per device).
 */
async function getStemNotesImpl(
  key: StemKey,
  path: string,
  audio: () => Promise<Blob>,
  onProgress?: (pct: number) => void,
): Promise<StemNotes> {
  const ck = midiCacheKey(path);
  const hit = memNotes.get(ck) ?? (await cacheGet<StemNotes>(ck));
  if (hit) { memNotes.set(ck, hit); return hit; }

  const cfg = STEM_MIDI[key];
  const { samples, duration } = await toMono22k(await audio());
  const w = getWorker();
  const id = nextId++;

  const notes = await new Promise<MidiNote[]>((resolve, reject) => {
    const onMsg = (e: MessageEvent) => {
      const m = e.data;
      if (m?.id !== id) return;
      if (m.type === "progress") onProgress?.(m.pct);
      else if (m.type === "done") { w.removeEventListener("message", onMsg); resolve(m.notes); }
      else if (m.type === "error") { w.removeEventListener("message", onMsg); reject(new Error(`Couldn't read the notes: ${m.message}`)); }
    };
    w.addEventListener("message", onMsg);
    w.addEventListener("error", (e) => { e.preventDefault(); worker = null; reject(new Error("The MIDI engine stopped unexpectedly.")); }, { once: true });
    w.postMessage({ type: "transcribe", id, mode: cfg.mode, audio: samples, minMidi: cfg.minMidi, maxMidi: cfg.maxMidi }, [samples.buffer]);
  });

  const result: StemNotes = { notes, drums: cfg.mode === "drums", duration };
  memNotes.set(ck, result);
  cachePut(ck, result);
  onProgress?.(100);
  return result;
}

// ── MIDI file writer (Standard MIDI File, format 1) ─────────────────────────
const SHARPS_MAJOR: Record<string, number> = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, "F#": 6, "C#": 7, F: -1, "A#": -2, "D#": -3, "G#": -4,
};
const NOTE_INDEX = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function keySignature(key: string | null, scale: string | null): [number, number] | null {
  if (!key) return null;
  const minor = (scale ?? "").toLowerCase().startsWith("min");
  const idx = NOTE_INDEX.indexOf(key);
  if (idx < 0) return null;
  const relMajor = minor ? NOTE_INDEX[(idx + 3) % 12] : key;
  const sf = SHARPS_MAJOR[relMajor];
  return sf === undefined ? null : [sf, minor ? 1 : 0];
}

const vlq = (v: number) => {
  const bytes = [v & 0x7f];
  while ((v >>= 7) > 0) bytes.unshift((v & 0x7f) | 0x80);
  return bytes;
};
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const text = (s: string) => Array.from(new TextEncoder().encode(s));

function chunk(type: string, data: number[]): number[] {
  return [...text(type), ...u32(data.length), ...data];
}

function trackChunk(events: { tick: number; bytes: number[] }[]): number[] {
  // Events arrive sorted (stable order within a tick is kept).
  const data: number[] = [];
  let last = 0;
  for (const e of events) { data.push(...vlq(Math.max(0, e.tick - last)), ...e.bytes); last = e.tick; }
  data.push(0, 0xff, 0x2f, 0);
  return chunk("MTrk", data);
}

export interface MidiTrackInput { name: string; key: StemKey; notes: MidiNote[] }

/** One .mid with a track per stem (open in any DAW). */
export function buildMidiFile(tracks: MidiTrackInput[], analysis: TrackAnalysis | null): Blob {
  const bpm = analysis?.bpm && analysis.bpm > 30 && analysis.bpm < 300 ? analysis.bpm : 120;
  const toTick = (sec: number) => Math.round(sec * (bpm / 60) * PPQ);

  // Track 0: tempo, time signature, key
  const tempoUs = Math.round(60_000_000 / bpm);
  const meta: { tick: number; bytes: number[] }[] = [
    { tick: 0, bytes: [0xff, 0x51, 3, (tempoUs >> 16) & 255, (tempoUs >> 8) & 255, tempoUs & 255] },
    { tick: 0, bytes: [0xff, 0x58, 4, 4, 2, 24, 8] },
  ];
  const ks = keySignature(analysis?.key ?? null, analysis?.scale ?? null);
  if (ks) meta.push({ tick: 0, bytes: [0xff, 0x59, 2, ks[0] & 255, ks[1]] });

  const chunks: number[][] = [trackChunk(meta)];
  let nextChannel = 0;
  for (const t of tracks) {
    const cfg = STEM_MIDI[t.key];
    let ch: number;
    if (cfg.mode === "drums") ch = 9; // General MIDI drum channel
    else {
      if (nextChannel === 9) nextChannel++;
      ch = nextChannel % 16;
      nextChannel++;
    }
    const name = text(t.name);
    const ev: { tick: number; bytes: number[] }[] = [{ tick: 0, bytes: [0xff, 0x03, ...vlq(name.length), ...name] }];
    if (cfg.mode !== "drums") ev.push({ tick: 0, bytes: [0xc0 | ch, cfg.program] });
    for (const n of t.notes) {
      const p = Math.max(0, Math.min(127, Math.round(n.pitch)));
      const v = Math.max(1, Math.min(127, Math.round(n.velocity)));
      const on = toTick(n.start);
      const off = Math.max(on + 1, toTick(n.start + n.duration));
      ev.push({ tick: on, bytes: [0x90 | ch, p, v] });
      ev.push({ tick: off, bytes: [0x80 | ch, p, 0] });
    }
    // Same tick: name/meta first, then instrument, then note-offs, then note-ons.
    const rank = (b: number[]) => (b[0] === 0xff ? 0 : (b[0] & 0xf0) === 0xc0 ? 1 : (b[0] & 0xf0) === 0x80 ? 2 : 3);
    ev.sort((a, b) => a.tick - b.tick || rank(a.bytes) - rank(b.bytes));
    chunks.push(trackChunk(ev));
  }

  const header = chunk("MThd", [0, 1, ...[(chunks.length >> 8) & 255, chunks.length & 255], (PPQ >> 8) & 255, PPQ & 255]);
  const bytes = new Uint8Array([...header, ...chunks.flat()]);
  return new Blob([bytes], { type: "audio/midi" });
}

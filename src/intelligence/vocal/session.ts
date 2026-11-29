/**
 * Vocal Surgeon — song-level orchestration for one or many takes.
 *
 * A song = an optional reference track (a full song with a singer — a release
 * or a Suno demo — or just the beat), an optional guide vocal, and a batch of
 * takes (lead, doubles, harmonies, ad-libs). `analyseSong` works out tempo,
 * beat grid, key and — when the reference has a singer — separates that vocal
 * with our DeMixer engine (HT-Demucs, in the browser, cached) so it can be the
 * timing guide and the melody to tune to. Each take then gets a timing pass
 * and a pitch pass whose settings depend on its role.
 */
import { decodeForEngine, separateInBrowser } from "@/intelligence/decoder/engine";
import { monoOf, tick } from "./fft";
import { trackPitch, type PitchTrack } from "./pitch";
import { detectKey, scaleNotes, segmentNotes, melodyTargets, correctionCurve, type Note, type ScaleId, type TuneSettings } from "./tune";
import { psolaShift } from "./psola";
import { detectOnsets, type Onset } from "./onsets";
import { wsolaWarp, outputTime } from "./wsola";
import {
  type SectionMove,
  gridFromBacking, estimateTempo, phaseFromOnsets, dtwFeatures, dtwMap, estimateOffset, mapAt, gridRef, guideRef,
  medianOffsetMs, planAnchors, buildWarp, type Grid, type Features, type Anchor, type TimingSettings, type RefFn,
} from "./timing";
import { timingStats, pitchStats, type TimingStats, type PitchStats } from "./analysis";

export type Role = "lead" | "double" | "harmony" | "adlib";
export const ROLE_LABEL: Record<Role, string> = { lead: "Lead", double: "Double", harmony: "Harmony", adlib: "Ad-lib" };
export type TimingRefKind = "refvocal" | "guide" | "lead" | "grid";
export const TIMING_REF_LABEL: Record<TimingRefKind, string> = { refvocal: "Reference singer", guide: "Guide vocal", lead: "Lead take", grid: "Tempo grid" };
export type PitchMode = "melody" | "key";

/** Role from the file name (lead / dbl / harm / adlib …); the first unnamed take is the lead. */
export function guessRole(name: string, hasLead: boolean): Role {
  const n = name.toLowerCase();
  if (/ad[\s_-]?lib/.test(n)) return "adlib";
  if (/harm|hrm|bgv|backing|bv\b|choir|stack/.test(n)) return "harmony";
  if (/dbl|double|dub\b|layer/.test(n)) return "double";
  if (/lead|main|ld\b/.test(n)) return "lead";
  return hasLead ? "double" : "lead";
}

export function defaultTimingRef(role: Role, avail: Record<TimingRefKind, boolean>): TimingRefKind {
  const order: TimingRefKind[] =
    role === "lead" ? ["guide", "refvocal", "grid"]
    : role === "adlib" ? ["grid", "lead"]
    : ["lead", "guide", "refvocal", "grid"];
  return order.find(k => avail[k]) ?? "grid";
}
export const defaultPitchMode = (role: Role, hasRefVocal: boolean): PitchMode => (hasRefVocal && (role === "lead" || role === "double") ? "melody" : "key");

export interface SongKey { tonic: number; scale: ScaleId; source: "reference" | "vocals" | "manual"; confidence: number }
export interface SongContext {
  sr: number;
  grid: Grid | null;
  gridSource: "reference" | "typed" | "vocals" | null;
  tempoConfidence: number;
  refVocal: AudioBuffer | null;
  /** the separated singer as a file (saved with the project so it's never separated twice) */
  refVocalBlob: Blob | null;
  refTrack: PitchTrack | null;
  refFeat: Features | null;
  refOnsets: number[];
  guideOnsets: number[];
  /** why the reference singer couldn't be used (engine/network error) */
  refVocalError?: string;
  guideFeat: Features | null;
  key: SongKey;
}

type Progress = (label: string, pct: number) => void;
const chans = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
export function toBuffer(chs: Float32Array[], sr: number): AudioBuffer {
  const b = new AudioBuffer({ numberOfChannels: chs.length, length: chs[0].length, sampleRate: sr });
  chs.forEach((c, i) => b.copyToChannel(new Float32Array(c), i));
  return b;
}
async function decodeAt(blob: Blob, sr: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(1, 1, sr);
  return ctx.decodeAudioData(await blob.arrayBuffer());
}

// ── reference vocal (DeMixer) ──
const CACHE = "nokashi-vocal-ref-v1";
/** Saved projects pass their storage path so the cache survives re-opening (a re-built File has a new lastModified). */
const legacyKeys = (f: File, key?: string) => [...(key ? [`/vocal-ref/path/${encodeURIComponent(key)}`] : []), `/vocal-ref/${encodeURIComponent(f.name)}-${f.size}-${f.lastModified}`];
/** Keyed by the song's content, so a fresh upload, a restored project or a renamed copy all hit the same entry. */
const hashed = new WeakMap<File, string>();
async function contentKey(f: File): Promise<string | null> {
  if (hashed.has(f)) return hashed.get(f)!;
  try {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()));
    const k = `/vocal-ref/sha256/${Array.from(d, b => b.toString(16).padStart(2, "0")).join("")}`;
    hashed.set(f, k); return k;
  } catch { return null; }
}
async function findCached(cache: Cache | null, f: File, key?: string): Promise<{ hit: Response; at: string } | null> {
  if (!cache) return null;
  const ck = await contentKey(f);
  for (const k of [...(ck ? [ck] : []), ...legacyKeys(f, key)]) { const hit = await cache.match(k); if (hit) return { hit, at: k }; }
  return null;
}
async function putCached(cache: Cache | null, f: File, key: string | undefined, r: () => Response) {
  if (!cache) return;
  const ck = await contentKey(f);
  await cache.put(ck ?? legacyKeys(f, key)[0], r());
}

/** True when this reference's vocal is already separated on this device. */
export async function referenceVocalCached(file: File, key?: string): Promise<boolean> {
  try { return !!(await findCached(await caches.open(CACHE), file, key)); } catch { return false; }
}

/** Put a separated singer (e.g. downloaded with a saved project) in this device's cache. */
export async function rememberReferenceVocal(file: File, blob: Blob) {
  try { await putCached(await caches.open(CACHE), file, undefined, () => new Response(blob, { headers: { "content-type": "audio/wav" } })); } catch { /* private mode */ }
}

/**
 * The singer from a full song, via our DeMixer engine (runs in the browser,
 * model cached after the first use). Cached per file, so re-runs are instant.
 * Returns null when the reference has no vocal (an instrumental/beat).
 */
export async function separateReferenceVocal(file: File, sr: number, progress: (done: number, total: number, stage: string) => void, key?: string): Promise<{ buf: AudioBuffer; blob: Blob } | null> {
  let cache: Cache | null = null;
  try { cache = await caches.open(CACHE); } catch { /* private mode */ }
  const found = await findCached(cache, file, key);
  const hit = found?.hit;
  if (hit) {
    if (hit.headers.get("x-none") === "1") return null;
    const blob = await hit.blob();
    if (!found!.at.includes("/sha256/")) await putCached(cache, file, key, () => new Response(blob, { headers: { "content-type": "audio/wav" } })); // move old entries to the content key
    return { buf: await decodeAt(blob, sr), blob };
  }
  const { left, right } = await decodeForEngine(file);
  const stems = await separateInBrowser(left, right, "wav", p => progress(p.done, p.total, p.stage));
  const v = stems.find(s => s.key === "vocals");
  if (!v || v.silent || v.peak < 0.03) {
    await putCached(cache, file, key, () => new Response(new Blob([]), { headers: { "x-none": "1" } }));
    return null;
  }
  await putCached(cache, file, key, () => new Response(v.blob, { headers: { "content-type": "audio/wav" } }));
  return { buf: await decodeAt(v.blob, sr), blob: v.blob };
}

// ── song analysis ──
export async function analyseSong(o: {
  sr: number;
  reference: { file: File; buf: AudioBuffer; key?: string } | null;
  referenceHasSinger: boolean;
  /** separated singer from a saved project (skips the DeMixer) */
  savedRefVocal?: Blob | null;
  guide: AudioBuffer | null;
  takes: { buf: AudioBuffer; role: Role }[];
  bpm?: number;
  manualKey?: { tonic: number; scale: ScaleId } | null;
  progress: Progress;
}): Promise<SongContext> {
  const ctx: SongContext = { sr: o.sr, grid: null, gridSource: null, tempoConfidence: 0, refVocal: null, refVocalBlob: null, refTrack: null, refFeat: null, refOnsets: [], guideOnsets: [], guideFeat: null, key: { tonic: 0, scale: "major", source: "vocals", confidence: 0 } };
  const lead = o.takes.find(t => t.role === "lead") ?? o.takes[0];

  // 1. reference singer
  if (o.reference && o.referenceHasSinger) {
    if (o.savedRefVocal && o.savedRefVocal.size > 0) {
      o.progress("Loading the reference singer…", 0.05);
      ctx.refVocalBlob = o.savedRefVocal;
      ctx.refVocal = await decodeAt(o.savedRefVocal, o.sr);
    } else {
      const cached = await referenceVocalCached(o.reference.file, o.reference.key);
      o.progress(cached ? "Loading the reference singer…" : "Downloading the DeMixer model (once per device)…", 0.02);
      try {
        const r = await separateReferenceVocal(o.reference.file, o.sr, (done, total, stage) =>
          o.progress(stage === "model" ? "Downloading the DeMixer model (once per device)…" : `Separating the reference singer… part ${Math.min(done + 1, total)} of ${total}`, 0.02 + (stage === "separate" && total ? (done / total) * 0.58 : 0)), o.reference.key);
        if (r) { ctx.refVocal = r.buf; ctx.refVocalBlob = r.blob; }
      } catch (e) {
        // carry on with tempo/key from the mix — the takes still get fixed
        ctx.refVocalError = e instanceof Error ? e.message : String(e);
      }
    }
    if (ctx.refVocal) {
      o.progress("Reading the reference singer's melody…", 0.62);
      ctx.refTrack = await trackPitch(monoOf(chans(ctx.refVocal)), o.sr);
      ctx.refFeat = await dtwFeatures(chans(ctx.refVocal), o.sr);
      ctx.refOnsets = (await detectOnsets(chans(ctx.refVocal), o.sr)).map(x => x.time);
    }
  }
  if (o.guide) {
    o.progress("Reading the guide vocal…", 0.66);
    ctx.guideFeat = await dtwFeatures(chans(o.guide), o.sr);
    ctx.guideOnsets = (await detectOnsets(chans(o.guide), o.sr)).map(x => x.time);
  }

  // 2. tempo + grid
  o.progress("Finding the tempo and the beat…", 0.7);
  if (o.reference) {
    ctx.grid = await gridFromBacking(o.reference.buf, o.bpm);
    if (ctx.grid) { ctx.gridSource = o.bpm ? "typed" : "reference"; ctx.tempoConfidence = o.bpm ? 1 : 0.85; }
  }
  if (!ctx.grid) {
    const ons: Onset[] = [];
    for (const t of o.takes.filter(t => t.role === "lead" || t.role === "double").slice(0, 3)) ons.push(...await detectOnsets(chans(t.buf), o.sr));
    if (!ons.length && lead) ons.push(...await detectOnsets(chans(lead.buf), o.sr));
    ons.sort((a, b) => a.time - b.time);
    if (o.bpm) { ctx.grid = { bpm: o.bpm, offset: phaseFromOnsets(ons, o.bpm) }; ctx.gridSource = "typed"; ctx.tempoConfidence = 1; }
    else {
      const est = estimateTempo(ons, lead?.buf.duration ?? 0);
      if (est) { ctx.grid = { bpm: est.bpm, offset: phaseFromOnsets(ons, est.bpm) }; ctx.gridSource = "vocals"; ctx.tempoConfidence = est.confidence; }
    }
  }

  // 3. key
  o.progress("Finding the key…", 0.85);
  if (o.manualKey) ctx.key = { ...o.manualKey, source: "manual", confidence: 1 };
  else if (ctx.refTrack) { const k = detectKey(ctx.refTrack); ctx.key = { tonic: k.tonic, scale: k.scale, source: "reference", confidence: k.confidence }; }
  else if (lead) { const k = detectKey(await trackPitch(monoOf(chans(lead.buf)), o.sr)); ctx.key = { tonic: k.tonic, scale: k.scale, source: "vocals", confidence: k.confidence }; }
  o.progress("Song analysed", 1);
  return ctx;
}

// ── timing ──
export type RefSpec = { kind: "grid" } | { kind: "guide"; map: Float32Array; hop: number; target: Features; offset: number; mode?: "full" | "rhythm"; targetOnsets: number[] };
export function refFnOf(spec: RefSpec | null, grid: Grid | null, sub: TimingSettings["sub"]): RefFn | null {
  if (!spec) return null;
  if (spec.kind === "guide") return guideRef(spec.map, spec.hop, spec.targetOnsets);
  return grid ? gridRef(grid, sub) : null;
}

export interface TimingPlan { onsets: Onset[]; spec: RefSpec; anchors: Anchor[]; tset: TimingSettings; tBefore: TimingStats }

export async function planTiming(buf: AudioBuffer, kind: TimingRefKind, ctx: SongContext, leadTimed: AudioBuffer | null, tset0: TimingSettings, autoSlip: boolean, progress: Progress, role: Role = "lead"): Promise<TimingPlan> {
  // harmonies/ad-libs sing other notes than the line they follow: match on rhythm only
  const mode = (role === "harmony" || role === "adlib") && kind !== "grid" ? "rhythm" as const : "full" as const;
  const ch = chans(buf), sr = buf.sampleRate;
  const onsets = await detectOnsets(ch, sr, { onProgress: p => progress("Finding every word and syllable…", p * 0.3) });
  if (onsets.length < 2) throw new Error("no clear words found — is this a solo vocal?");
  let spec: RefSpec;
  if (kind === "grid") {
    if (!ctx.grid) throw new Error("no tempo yet — add a reference track or type the BPM");
    spec = { kind: "grid" };
  } else {
    const src = kind === "refvocal" ? ctx.refVocal : kind === "guide" ? null : leadTimed;
    const target = mode === "rhythm" && src ? await dtwFeatures(chans(src), sr, "rhythm")
      : kind === "refvocal" ? ctx.refFeat : kind === "guide" ? ctx.guideFeat : leadTimed ? await dtwFeatures(chans(leadTimed), sr) : null;
    if (!target) throw new Error(kind === "lead" ? "fix the lead take first" : kind === "refvocal" ? "the reference has no singer to follow" : "add a guide vocal");
    progress("Lining the words up…", 0.35);
    const mine = await dtwFeatures(ch, sr, mode);
    const offset = estimateOffset(mine, target);
    const targetOnsets = kind === "refvocal" ? ctx.refOnsets : kind === "guide" ? ctx.guideOnsets : leadTimed ? (await detectOnsets(chans(leadTimed), sr)).map(x => x.time) : [];
    spec = { kind: "guide", map: await dtwMap(mine, target, 1.5, offset), hop: mine.hop, target, offset, mode, targetOnsets };
  }
  const ref = refFnOf(spec, ctx.grid, tset0.sub)!;
  const auto = Math.round(medianOffsetMs(onsets, ref, tset0.windowMs));
  const tset = { ...tset0, slipMs: autoSlip ? (Math.abs(auto) >= 4 ? auto : 0) : tset0.slipMs };
  return { onsets, spec, anchors: planAnchors(onsets, ref, tset), tset, tBefore: timingStats(onsets, ref) };
}

export async function renderTiming(buf: AudioBuffer, anchors: Anchor[], tset: TimingSettings, spec: RefSpec, grid: Grid | null, progress: Progress, moves: SectionMove[] = []): Promise<{ timed: AudioBuffer; tAfter: TimingStats }> {
  const sr = buf.sampleRate;
  const warp = buildWarp(anchors, buf.duration, tset.slipMs, moves);
  const out = await wsolaWarp(chans(buf), sr, warp, p => progress("Moving words into place…", 0.4 + p * 0.35), anchors.filter(a => a.enabled).map(a => a.src));
  for (const m of moves) if (m.mode === "detached" && m.ms) spliceSection(out, sr, outputTime(warp, m.a), outputTime(warp, m.b), m.ms / 1000);
  progress("Checking the result…", 0.8);
  const ons2 = await detectOnsets(out, sr);
  let after = refFnOf(spec, grid, tset.sub)!;
  if (spec.kind === "guide") {
    const of = await dtwFeatures(out, sr, spec.mode ?? "full");
    after = guideRef(await dtwMap(of, spec.target, 1.5, estimateOffset(of, spec.target)), of.hop, spec.targetOnsets);
  }
  return { timed: toBuffer(out, sr), tAfter: timingStats(ons2, after) };
}

/**
 * Detached move: lift output A–B and drop it δ away. Outside A–B nothing is
 * touched except where the section lands (5 ms crossfades at its edges).
 */
export function spliceSection(out: Float32Array[], sr: number, A: number, B: number, d: number) {
  const a = Math.max(0, Math.round(A * sr)), b = Math.min(out[0].length, Math.round(B * sr)), n = b - a, f = Math.min(Math.round(sr * 0.005), n >> 2);
  if (n <= 2 * f || !d) return;
  const shift = Math.round(d * sr);
  for (const ch of out) {
    const seg = ch.slice(a, b);
    for (let i = 0; i < n; i++) { // vacate (tiny fades at the cut points)
      const g = i < f ? 1 - i / f : i >= n - f ? (i - (n - f)) / f : 0;
      ch[a + i] *= g;
    }
    for (let i = 0; i < n; i++) { // drop it in place
      const j = a + shift + i; if (j < 0 || j >= ch.length) continue;
      const w = i < f ? i / f : i >= n - f ? (n - 1 - i) / f : 1;
      ch[j] = ch[j] * (1 - w) + seg[i] * w;
    }
  }
}

/** How much singing sits where a detached section would land (0–1, RMS of the overlap). */
export function landingLoad(fixed: AudioBuffer, A: number, B: number, d: number) {
  const x = fixed.getChannelData(0), sr = fixed.sampleRate;
  const [s, e] = d > 0 ? [B, B + d] : [A + d, A];
  const i0 = Math.max(0, Math.round(s * sr)), i1 = Math.min(x.length, Math.round(e * sr));
  if (i1 <= i0) return 0;
  let sum = 0; for (let i = i0; i < i1; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / (i1 - i0));
}

// ── pitch ──
export interface PitchPlan { track: PitchTrack; notes: Note[]; melodyFound: number }

export async function planPitch(src: AudioBuffer, mode: PitchMode, key: { tonic: number; scale: ScaleId }, ctx: SongContext, progress: Progress): Promise<PitchPlan> {
  const sr = src.sampleRate;
  const track = await trackPitch(monoOf(chans(src)), sr, { onProgress: p => progress("Tracking every note's pitch…", p * 0.3) });
  if (track.midi.filter(Number.isFinite).length < 20) throw new Error("no sung notes found — is this a solo vocal?");
  let notes: Note[] = segmentNotes(track, scaleNotes(key.tonic, key.scale)).map(n => ({ ...n, source: "key" as const }));
  let melodyFound = 0;
  if (mode === "melody" && ctx.refTrack && ctx.refFeat) {
    progress("Matching notes to the reference singer…", 0.32);
    const mine = await dtwFeatures(chans(src), sr);
    const map = await dtwMap(mine, ctx.refFeat, 1.5, estimateOffset(mine, ctx.refFeat));
    notes = melodyTargets(notes, track, ctx.refTrack, t => mapAt(map, mine.hop, t));
    melodyFound = notes.filter(n => n.source === "melody").length;
  }
  await tick();
  return { track, notes, melodyFound };
}

export async function renderPitch(src: AudioBuffer, track: PitchTrack, notes: Note[], tune: TuneSettings, progress: Progress): Promise<{ tuned: AudioBuffer; afterTrack: PitchTrack; pAfter: PitchStats }> {
  const sr = src.sampleRate, c = correctionCurve(track, notes, tune);
  const out = await psolaShift(chans(src), sr, track, c.ratio, p => progress("Tuning the notes…", 0.4 + p * 0.3));
  const afterTrack = await trackPitch(monoOf(out), sr, { onProgress: p => progress("Measuring the result…", 0.72 + p * 0.28) });
  return { tuned: toBuffer(out, sr), afterTrack, pAfter: pitchStats(afterTrack, notes) };
}

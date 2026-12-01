/**
 * pickOut.ts — get one instrument out of a full-mix capture, in the browser.
 *
 * Engine priority: our own engines first.
 *   1. Decoder stem engine (HT-Demucs 6 stems, runs here, model cached on this
 *      device): drums / bass / vocals / guitar / piano / other.
 *   2. For kick, snare and hi-hats: our own drum detector (Decoder MIDI engine)
 *      finds each hit in the drum stem, and only those hits are kept.
 * Nothing is uploaded and nothing is downloaded from Supabase (the model comes
 * from its public host once and is then cached).
 */
import { separateInBrowser, type EngineProgress } from "@/intelligence/decoder/engine";
import { getStemNotes } from "@/intelligence/decoder/midi";
import type { StemKey } from "@/intelligence/decoder/types";
import type { InstrumentId } from "./instruments";
import type { BandKey } from "./analyze";

const SR = 44100; // the stem engine's rate

/** Which stem holds each instrument, and for drums which hits to keep. */
// `unsure`: bands where the other drums that hit at the same moment leak in (hats on the kick's top end,
// kick under the snare / hats) — reported as "not judged" instead of giving advice about the wrong drum.
export const PICK: Record<InstrumentId, { stem: StemKey; hit?: 36 | 38 | 42; keep?: number; unsure?: BandKey[]; label: string; exact: boolean }> = {
  kick:      { stem: "drums", hit: 36, keep: 0.2,  unsure: ["brilliance", "air"], label: "drum stem, kick hits only", exact: false },
  snare:     { stem: "drums", hit: 38, keep: 0.22, unsure: ["sub", "low", "air"], label: "drum stem, snare hits only", exact: false },
  hats:      { stem: "drums", hit: 42, keep: 0.08, unsure: ["sub", "low", "bass", "lowmid"], label: "drum stem, hi-hat hits only", exact: false },
  perc:      { stem: "drums", label: "whole drum stem", exact: false },
  sub808:    { stem: "bass", label: "bass stem", exact: true },
  bass:      { stem: "bass", label: "bass stem", exact: true },
  leadvox:   { stem: "vocals", label: "vocal stem (lead and backing together)", exact: false },
  bgvox:     { stem: "vocals", label: "vocal stem (lead and backing together)", exact: false },
  keys:      { stem: "piano", label: "piano / keys stem", exact: true },
  guitar:    { stem: "guitar", label: "guitar stem", exact: true },
  pad:       { stem: "other", label: "\"other\" stem (synths, pads, strings, FX together)", exact: false },
  leadsynth: { stem: "other", label: "\"other\" stem (synths, pads, strings, FX together)", exact: false },
  strings:   { stem: "other", label: "\"other\" stem (synths, pads, strings, FX together)", exact: false },
  brass:     { stem: "other", label: "\"other\" stem (synths, pads, strings, FX together)", exact: false },
  fx:        { stem: "other", label: "\"other\" stem (synths, pads, strings, FX together)", exact: false },
};

export interface PickProgress { stage: "model" | "separate" | "hits" | "measure"; pct: number; text: string }

async function resample(left: Float32Array, right: Float32Array, from: number, to: number): Promise<[Float32Array, Float32Array]> {
  if (from === to) return [left, right];
  const ctx = new OfflineAudioContext(2, Math.ceil((left.length / from) * to), to);
  const b = ctx.createBuffer(2, left.length, from);
  b.copyToChannel(new Float32Array(left), 0); b.copyToChannel(new Float32Array(right), 1);
  const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start();
  const out = await ctx.startRendering();
  return [out.getChannelData(0).slice(), out.getChannelData(1).slice()];
}

async function decode(blob: Blob): Promise<[Float32Array, Float32Array]> {
  const ctx = new OfflineAudioContext(2, 1, SR);
  const b = await ctx.decodeAudioData(await blob.arrayBuffer());
  const l = b.getChannelData(0).slice(), r = (b.numberOfChannels > 1 ? b.getChannelData(1) : b.getChannelData(0)).slice();
  return [l, r];
}

/**
 * Pick `type` out of a full-mix recording. Returns the instrument's audio at 44.1 kHz.
 * Throws a plain-language error when the instrument isn't in this part of the song.
 */
export async function pickOut(type: InstrumentId, left: Float32Array, right: Float32Array, sr: number, onProgress: (p: PickProgress) => void): Promise<{ left: Float32Array; right: Float32Array; sr: number; label: string; hits?: number; unsure?: BandKey[] }> {
  const plan = PICK[type];
  const [l, r] = await resample(left, right, sr, SR);
  const stems = await separateInBrowser(l, r, "wav", (p: EngineProgress) => {
    if (p.stage === "model") onProgress({ stage: "model", pct: p.total ? Math.round((p.done / p.total) * 100) : 0, text: p.cached ? "Loading the stem engine (already on this device)…" : "Downloading the stem engine once (~136 MB, then kept on this device)…" });
    else if (p.stage === "separate") onProgress({ stage: "separate", pct: p.total ? Math.round((p.done / p.total) * 100) : 0, text: "Separating the mix into stems…" });
  });
  const stem = stems.find(s => s.key === plan.stem);
  if (!stem || stem.silent) throw new Error(`No ${plan.stem} found in what you played — play a part of the song where it's audible.`);
  let [sl, srr] = await decode(stem.blob);
  let hits: number | undefined;

  if (plan.hit) {
    onProgress({ stage: "hits", pct: 0, text: "Finding each hit in the drum stem…" });
    const notes = (await getStemNotes("drums", `pick:${Date.now()}`, async () => stem.blob)).notes.filter(n => n.pitch === plan.hit);
    hits = notes.length;
    if (notes.length < 3) throw new Error(`Couldn't hear enough ${type === "kick" ? "kick" : type === "snare" ? "snare" : "hi-hat"} hits (${notes.length}) — play a part where it plays steadily.`);
    // keep only the hits: a gate that opens 5 ms before each hit and closes after `keep` seconds (3 ms fades)
    const g = new Float32Array(sl.length), fade = Math.round(SR * 0.003);
    for (const n of notes) {
      const a = Math.max(0, Math.round((n.start - 0.005) * SR)), b = Math.min(g.length, Math.round((n.start + (plan.keep ?? 0.2)) * SR));
      for (let i = a; i < b; i++) g[i] = Math.max(g[i], Math.min(1, (i - a) / fade, (b - i) / fade));
    }
    sl = sl.map((v, i) => v * g[i]); srr = srr.map((v, i) => v * g[i]);
  }
  onProgress({ stage: "measure", pct: 100, text: "Measuring it…" });
  return { left: sl, right: srr, sr: SR, label: plan.label, hits, unsure: plan.unsure };
}

export interface PickedPart { type: InstrumentId | "bassstem" | "otherstem"; left: Float32Array; right: Float32Array; sr: number; label: string; hits?: number; unsure?: BandKey[] }

/**
 * Split a whole-mix recording into every part we can find, in one go:
 * drums → kick / snare / hi-hats (each hit kept), bass stem, vocals, guitar,
 * piano / keys and the rest (synths, pads…). Silent stems are skipped.
 * The bass and "other" stems are typed by sound afterwards (808 vs bass, pad vs lead synth…).
 */
export async function pickAll(left: Float32Array, right: Float32Array, sr: number, onProgress: (p: PickProgress) => void): Promise<PickedPart[]> {
  const [l, r] = await resample(left, right, sr, SR);
  const stems = await separateInBrowser(l, r, "wav", (p: EngineProgress) => {
    if (p.stage === "model") onProgress({ stage: "model", pct: p.total ? Math.round((p.done / p.total) * 100) : 0, text: p.cached ? "Loading the stem engine (already on this device)…" : "Downloading the stem engine once (~136 MB, then kept on this device)…" });
    else if (p.stage === "separate") onProgress({ stage: "separate", pct: p.total ? Math.round((p.done / p.total) * 100) : 0, text: "Separating the mix into stems…" });
  });
  const out: PickedPart[] = [];
  for (const st of stems) {
    if (st.silent) continue;
    const [sl, srr] = await decode(st.blob);
    if (st.key === "drums") {
      onProgress({ stage: "hits", pct: 0, text: "Finding each kick, snare and hi-hat hit…" });
      const notes = (await getStemNotes("drums", `pickall:${Date.now()}`, async () => st.blob)).notes;
      const kicks = notes.filter(n => n.pitch === 36).map(n => n.start);
      for (const id of ["kick", "snare", "hats"] as const) {
        const plan = PICK[id];
        // a snare hit at the same moment as a kick can't be measured apart from it: use the snare's own hits only
        const hitsOf = notes.filter(n => n.pitch === plan.hit && (id !== "snare" || !kicks.some(k => Math.abs(k - n.start) < 0.03)));
        if (hitsOf.length < 3) continue;
        const g = new Float32Array(sl.length), fade = Math.round(SR * 0.003);
        for (const n of hitsOf) {
          const a = Math.max(0, Math.round((n.start - 0.005) * SR)), b = Math.min(g.length, Math.round((n.start + (plan.keep ?? 0.2)) * SR));
          for (let i = a; i < b; i++) g[i] = Math.max(g[i], Math.min(1, (i - a) / fade, (b - i) / fade));
        }
        out.push({ type: id, left: sl.map((v, i) => v * g[i]), right: srr.map((v, i) => v * g[i]), sr: SR, label: `${plan.label} (${hitsOf.length} hits)`, hits: hitsOf.length, unsure: plan.unsure });
      }
    } else if (st.key === "bass") out.push({ type: "bassstem", left: sl, right: srr, sr: SR, label: "bass stem" });
    else if (st.key === "vocals") out.push({ type: "leadvox", left: sl, right: srr, sr: SR, label: PICK.leadvox.label });
    else if (st.key === "guitar") out.push({ type: "guitar", left: sl, right: srr, sr: SR, label: PICK.guitar.label });
    else if (st.key === "piano") out.push({ type: "keys", left: sl, right: srr, sr: SR, label: PICK.keys.label });
    else out.push({ type: "otherstem", left: sl, right: srr, sr: SR, label: PICK.pad.label });
  }
  onProgress({ stage: "measure", pct: 100, text: "Measuring every part…" });
  return out;
}

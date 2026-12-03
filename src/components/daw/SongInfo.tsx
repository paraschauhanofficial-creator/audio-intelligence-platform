"use client";
// Song info — tempo · key · time signature — src/components/daw/SongInfo.tsx
//
// One source of truth for the DAW, fed by the engines we already run:
//   1. the song's analysis (projects.tempo / musical_key / scale / time_signature)
//   2. the stems' analysis (Aura Ears on each stem: tempo + key per stem)
//   3. if still missing, detected here from the loaded audio with our own
//      engines (tempo grid + meter from timing.ts, key from ears/keyDetector)
// The result drives the AI mixer (tempo-synced delay) and the delay plugin.

import { useState } from "react";
import { Music2 } from "lucide-react";
import { gridFromBacking, estimateMeter, findBarOne } from "@/intelligence/vocal/timing";
import { beatsPerBarOf } from "@/intelligence/generator/clip";
import { detectKeyFromBuffer } from "@/intelligence/ears/keyDetector";
import { DAW } from "./ui";

export type InfoSource = "analysis" | "stems" | "detected" | "you";
export interface SongInfo {
  tempo: number | null; key: string | null; scale: string | null; meter: string | null;
  src: { tempo?: InfoSource; key?: InfoSource; meter?: InfoSource };
}
interface StemRow { tempo?: number | null; musical_key?: string | null; scale?: string | null; time_signature?: string | null; key_confidence?: number | null; section?: string | null; slot?: string | null }

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const METERS = ["2/4", "3/4", "4/4", "5/4", "6/8", "7/8", "9/8", "12/8"];
const isDrum = (r: { section?: string | null; slot?: string | null; name?: string }) => /drum|perc|kick|beat/i.test(`${r.section ?? ""} ${r.slot ?? ""} ${r.name ?? ""}`);
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };
const mode = <T,>(v: T[]) => { const m = new Map<T, number>(); v.forEach(x => m.set(x, (m.get(x) ?? 0) + 1)); return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; };

/** Combine the project's analysis with the stems' analysis. */
export function songInfoFrom(proj: StemRow, stems: StemRow[]): SongInfo {
  const info: SongInfo = { tempo: null, key: null, scale: null, meter: null, src: {} };
  if (proj.tempo) { info.tempo = Math.round(proj.tempo * 100) / 100; info.src.tempo = "analysis"; }
  if (proj.musical_key) { info.key = proj.musical_key; info.scale = proj.scale ?? null; info.src.key = "analysis"; }
  if (proj.time_signature) { info.meter = proj.time_signature; info.src.meter = "analysis"; }
  if (!info.tempo) {
    // drums know the tempo best; otherwise the stems' median (beat trackers love half/double — median irons it out)
    const drums = stems.filter(s => isDrum(s) && s.tempo).map(s => s.tempo!);
    const t = median(drums.length ? drums : stems.filter(s => s.tempo).map(s => s.tempo!));
    if (t) { info.tempo = Math.round(t * 100) / 100; info.src.tempo = "stems"; }
  }
  if (!info.key) {
    // melodic stems vote (drums have no key); confidence breaks ties
    const voters = stems.filter(s => s.musical_key && !isDrum(s));
    const votes = new Map<string, number>();
    voters.forEach(s => { const k = `${s.musical_key}|${s.scale ?? ""}`; votes.set(k, (votes.get(k) ?? 0) + 1 + (s.key_confidence ?? 0)); });
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best) { const [k, sc] = best.split("|"); info.key = k; info.scale = sc || null; info.src.key = "stems"; }
  }
  if (!info.meter) {
    const m = mode(stems.map(s => s.time_signature).filter((x): x is string => !!x));
    if (m) { info.meter = m; info.src.meter = "stems"; }
  }
  return info;
}

/** Mono sum of some tracks (first 90 s) — what the detectors listen to. */
function sumOf(bufs: AudioBuffer[]): AudioBuffer | null {
  if (!bufs.length) return null;
  const sr = bufs[0].sampleRate, n = Math.min(Math.max(...bufs.map(b => b.length)), sr * 90);
  const out = new AudioBuffer({ numberOfChannels: 1, length: n, sampleRate: sr }), x = out.getChannelData(0);
  for (const b of bufs) for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c), g = 1 / b.numberOfChannels; for (let i = 0; i < Math.min(n, d.length); i++) x[i] += d[i] * g; }
  return out;
}

/**
 * Where bar 1 starts in the song (seconds), from the drums (or the whole song):
 * the beat phase at the song's tempo, then the downbeat from the kick/bass accents.
 * Our own engine; nothing is uploaded.
 */
export async function detectBarOne(tracks: { buffer: AudioBuffer; section: string; name: string }[], tempo: number, meter: string | null): Promise<number | null> {
  const drums = tracks.filter(t => isDrum(t)).map(t => t.buffer);
  const rhythm = sumOf(drums.length ? drums : tracks.map(t => t.buffer));
  if (!rhythm) return null;
  try {
    const grid = await gridFromBacking(rhythm, tempo);
    if (!grid) return null;
    const r = findBarOne(rhythm, grid, beatsPerBarOf(meter)); // quarter-note beats per bar (6/8 → 3)
    return Math.round(r.start * 1000) / 1000;
  } catch { return null; }
}

/** Fill whatever is still missing, from the audio already in the DAW. */
export async function detectSongInfo(info: SongInfo, tracks: { buffer: AudioBuffer; section: string; name: string }[]): Promise<SongInfo> {
  const out: SongInfo = { ...info, src: { ...info.src } };
  const drums = tracks.filter(t => isDrum(t)).map(t => t.buffer);
  const rhythm = sumOf(drums.length ? drums : tracks.map(t => t.buffer));
  if (rhythm && (!out.tempo || !out.meter)) {
    try {
      const grid = await gridFromBacking(rhythm, out.tempo ?? undefined);
      if (grid) {
        if (!out.tempo) { out.tempo = grid.bpm; out.src.tempo = "detected"; }
        if (!out.meter) { out.meter = estimateMeter(rhythm, grid).meter; out.src.meter = "detected"; }
      }
    } catch { /* no clear beat */ }
  }
  if (!out.key) {
    const tonal = sumOf(tracks.filter(t => !isDrum(t)).map(t => t.buffer)) ?? rhythm;
    if (tonal) { const k = await detectKeyFromBuffer(tonal); if (k.key) { out.key = k.key; out.scale = k.scale; out.src.key = "detected"; } }
  }
  return out;
}

const SRC_LABEL: Record<InfoSource, string> = { analysis: "from the song analysis", stems: "from the stems analysis", detected: "detected in the DAW", you: "set by you" };

export function SongInfoChip({ info, onSave }: { info: SongInfo; onSave: (i: SongInfo) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(info);
  const keyText = info.key ? `${info.key}${info.scale ? ` ${info.scale.toLowerCase().startsWith("min") ? "min" : info.scale.toLowerCase().startsWith("maj") ? "maj" : info.scale}` : ""}` : "—";
  const title = [
    `Tempo ${info.tempo ?? "—"} BPM${info.src.tempo ? ` (${SRC_LABEL[info.src.tempo]})` : ""}`,
    `Key ${info.key ?? "—"} ${info.scale ?? ""}${info.src.key ? ` (${SRC_LABEL[info.src.key]})` : ""}`,
    `Time ${info.meter ?? "—"}${info.src.meter ? ` (${SRC_LABEL[info.src.meter]})` : ""}`,
    "Click to correct",
  ].join("\n");
  const sel = "h-8 rounded-md border px-2 text-xs";
  const st = { borderColor: "var(--border)", background: "var(--card)", color: "var(--text)" };
  return (
    <div className="relative shrink-0">
      <button onClick={() => { setDraft(info); setOpen(o => !o); }} title={title} aria-label={`Song: ${info.tempo ?? "unknown"} BPM, key ${keyText}, ${info.meter ?? "unknown"} time. Click to correct.`}
        className="daw-screen flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-mono" style={{ borderColor: "var(--border)" }}>
        <Music2 size={13} style={{ color: DAW.accent }} />
        <span style={{ color: DAW.accent }}>{info.tempo ? `${Math.round(info.tempo * 10) / 10}` : "—"}<span className="text-[9px] ml-0.5" style={{ color: "var(--text-muted)" }}>BPM</span></span>
        <span style={{ color: "var(--text-muted)" }}>·</span><span>{keyText}</span>
        <span style={{ color: "var(--text-muted)" }}>·</span><span>{info.meter ?? "—"}</span>
        {Object.values(info.src).includes("detected") && <span className="w-1.5 h-1.5 rounded-full" style={{ background: DAW.ai }} title="Some values were detected in the DAW" />}
      </button>
      {open && (
        <div className="absolute z-[70] mt-1 left-0 w-64 rounded-xl border p-3 shadow-2xl flex flex-col gap-2" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
          <p className="text-[11px] font-bold">Song tempo, key &amp; time</p>
          <label className="flex items-center justify-between gap-2 text-[11px]" style={{ color: "var(--text-muted)" }}>Tempo (BPM)
            <input type="number" min={30} max={300} step={0.01} value={draft.tempo ?? ""} onChange={e => setDraft({ ...draft, tempo: e.target.value ? Math.max(30, Math.min(300, +e.target.value)) : null })} className={`${sel} w-24 font-mono`} style={st} />
          </label>
          <div className="flex gap-1.5">
            <button onClick={() => draft.tempo && setDraft({ ...draft, tempo: Math.round(draft.tempo * 50) / 100 })} className="flex-1 h-7 rounded-md border text-[10px]" style={st}>÷2</button>
            <button onClick={() => draft.tempo && setDraft({ ...draft, tempo: Math.round(draft.tempo * 200) / 100 })} className="flex-1 h-7 rounded-md border text-[10px]" style={st}>×2</button>
          </div>
          <label className="flex items-center justify-between gap-2 text-[11px]" style={{ color: "var(--text-muted)" }}>Key
            <span className="flex gap-1">
              <select value={draft.key ?? ""} onChange={e => setDraft({ ...draft, key: e.target.value || null })} className={sel} style={st}><option value="">—</option>{NOTES.map(n => <option key={n}>{n}</option>)}</select>
              <select value={draft.scale ?? ""} onChange={e => setDraft({ ...draft, scale: e.target.value || null })} className={sel} style={st}><option value="">—</option><option>Major</option><option>Minor</option></select>
            </span>
          </label>
          <label className="flex items-center justify-between gap-2 text-[11px]" style={{ color: "var(--text-muted)" }}>Time signature
            <select value={draft.meter ?? ""} onChange={e => setDraft({ ...draft, meter: e.target.value || null })} className={sel} style={st}><option value="">—</option>{METERS.map(m => <option key={m}>{m}</option>)}</select>
          </label>
          <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>Saved to the project. A tempo-synced delay follows the new tempo.</p>
          <div className="flex gap-1.5 justify-end">
            <button onClick={() => setOpen(false)} className="h-8 px-3 rounded-md border text-xs" style={st}>Cancel</button>
            <button onClick={() => { onSave({ ...draft, src: { tempo: "you", key: "you", meter: "you" } }); setOpen(false); }} className="h-8 px-3 rounded-md text-xs font-semibold" style={{ background: DAW.accent, color: "#111" }}>Save</button>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";
/**
 * Generate an instrument track in the DAW — src/components/daw/GenerateTrack.tsx
 *
 * Same engine as /projects/generate (src/intelligence/generator/clip.ts),
 * locked to the song: its BPM, key/scale and time signature come from the
 * session's song info. Pick a role, an instrument and where it starts; preview
 * it, try other variations, then add it to the timeline as a new track.
 */
import { useEffect, useRef, useState } from "react";
import { Dices, Play, Square, Plus, Loader2, Music2 } from "lucide-react";
import { PluginWindow } from "./plugins/PluginWindow";
import { DAW } from "./ui";
import {
  generateClip, renderClip, newSeed, scaleFromSong, beatsPerBarOf, defaultOctaves, clipLabel,
  SCALE_INTERVALS, RAGA_IDS, RHYTHM_INSTRUMENTS, INDIAN_KITS, type Clip, type ClipSpec,
} from "@/intelligence/generator/clip";
import { GROOVES, type GrooveId, type PlayingStyle } from "@/intelligence/generator/patternGenerator";

type Role = "melody" | "chords" | "bass" | "pad" | "drums";
const ROLES: { id: Role; label: string; hint: string; instruments: string[]; style?: PlayingStyle }[] = [
  { id: "melody", label: "Melody / lead", hint: "A line that sings over the song", instruments: ["Piano", "Electric Piano", "Guitar", "Synth Lead", "Flute", "Violin", "Saxophone", "Sitar", "Sarangi", "Santoor", "Veena", "Oud", "Cello", "Harmonium"], style: "melody" },
  { id: "chords", label: "Chords", hint: "Harmony that follows the key", instruments: ["Electric Piano", "Piano", "Guitar", "Synth Pad", "Harmonium", "Santoor"], style: "chords" },
  { id: "bass", label: "Bass / 808", hint: "Follows the chord roots", instruments: ["808 Bass", "Synth Bass", "Cello"], style: "bassline" },
  { id: "pad", label: "Pad", hint: "Long sustained chords under everything", instruments: ["Synth Pad", "Violin", "Cello", "Harmonium", "Electric Piano"], style: "pad" },
  { id: "drums", label: "Drums / percussion", hint: "A groove at the song's tempo", instruments: RHYTHM_INSTRUMENTS },
];
const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const TAALS = [["teentaal", "Teentaal 16"], ["keherwa", "Keherwa 8"], ["dadra", "Dadra 6"], ["rupak", "Rupak 7"], ["jhaptaal", "Jhaptaal 10"], ["ektal", "Ektal 12"]] as const;
const SCALE_LABEL = (id: string) => (id === "natural_minor" ? "Minor" : id.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase()));

export interface GenerateTrackProps {
  song: { tempo: number | null; key: string | null; scale: string | null; meter: string | null };
  playheadSec: number;
  /** Where bar 1 of the song starts (seconds) — parts are placed on this grid. */
  gridStart?: number;
  sampleRate: number;
  onAdd: (clip: Clip, startBar: number, buffer: AudioBuffer) => void;
  onClose: () => void;
}

export function GenerateTrack({ song, playheadSec, gridStart = 0, sampleRate, onAdd, onClose }: GenerateTrackProps) {
  const songKey = scaleFromSong(song.key, song.scale);
  const [role, setRole] = useState<Role>("chords");
  const [instrument, setInstrument] = useState("Electric Piano");
  const [root, setRoot] = useState(songKey.root);
  const [scaleId, setScaleId] = useState(songKey.scaleId);
  const [tempo, setTempo] = useState(song.tempo ? Math.round(song.tempo * 100) / 100 : 120);
  const meter = song.meter ?? "4/4";
  const bpb = beatsPerBarOf(meter);
  const barSec = (bpb * 60) / tempo;
  const [bars, setBars] = useState(8);
  const [startBar, setStartBar] = useState(Math.max(0, Math.floor((playheadSec - gridStart) / barSec + 1e-6)));
  const [groove, setGroove] = useState<GrooveId>("pop");
  const [taal, setTaal] = useState("teentaal");
  const [ext, setExt] = useState(false);
  const [arp, setArp] = useState(false);
  const [seed, setSeed] = useState(() => newSeed());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [preview, setPreview] = useState<{ clip: Clip; buf: AudioBuffer } | null>(null);
  const [playingPrev, setPlayingPrev] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  useEffect(() => () => { try { srcRef.current?.stop(); } catch { /* */ } void ctxRef.current?.close(); }, []);

  const roleDef = ROLES.find(r => r.id === role)!;
  const indianKit = role === "drums" && INDIAN_KITS.includes(instrument);
  const fourFour = meter === "4/4";

  const spec = (s: number): ClipSpec => role === "drums"
    ? { kind: "rhythm", instrument, style: indianKit ? "indian" : "western", tempo, meter, bars, seed: s, taalId: indianKit ? taal : undefined, groove: indianKit || !fourFour ? undefined : groove, elements: "all" }
    : {
      kind: "melody", instrument, style: RAGA_IDS.includes(scaleId) ? "indian" : "western", tempo, meter, bars, seed: s, root, scaleId,
      playingStyle: role === "chords" && arp ? "arpeggiated" : roleDef.style, extensions: (role === "chords" || role === "pad") && ext,
      groove: role === "bass" ? groove : undefined, octaveRange: defaultOctaves(instrument, role === "bass" ? "bassline" : roleDef.style),
    };

  const stopPrev = () => { try { srcRef.current?.stop(); } catch { /* */ } srcRef.current = null; setPlayingPrev(false); };
  const play = (buf: AudioBuffer) => {
    stopPrev();
    const ctx = ctxRef.current ?? (ctxRef.current = new AudioContext());
    void ctx.resume();
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    src.onended = () => setPlayingPrev(false);
    src.start(); srcRef.current = src; setPlayingPrev(true);
  };
  /** Make (or re-make) the part and play it on its own. */
  const make = async (s: number, andPlay = true) => {
    setBusy(true); setErr("");
    try {
      const clip = generateClip(spec(s));
      if (!(clip.notes?.length || clip.events?.length)) throw new Error("Nothing was generated — try another scale or instrument.");
      const buf = await renderClip(clip, { sampleRate, offsetSec: 0 });
      setPreview({ clip, buf });
      if (andPlay) play(buf);
      return { clip, buf };
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return null; }
    finally { setBusy(false); }
  };
  const variation = () => { const s = newSeed(); setSeed(s); void make(s); };
  const add = async () => {
    stopPrev();
    // the preview is only reused if it was made from exactly these settings
    const p = preview && JSON.stringify(preview.clip.spec) === JSON.stringify(spec(seed)) ? preview : await make(seed, false);
    if (!p) return;
    onAdd(p.clip, startBar, p.buf); // the preview's audio; the DAW places it on its bar — no second render
  };
  const changed = () => setPreview(null);

  const chip = (on: boolean) => ({ borderColor: on ? DAW.accent : "var(--border)", background: on ? `${DAW.accent}1A` : "transparent", color: on ? DAW.accent : "var(--text)" });
  const sel = "w-full px-2 py-1.5 rounded-lg border text-xs bg-transparent";
  const selStyle = { borderColor: "var(--border)", background: "var(--card)", color: "var(--text)" };

  return (
    <PluginWindow title="Generate instrument" sub={`Locked to the song · ${tempo} BPM · ${meter} · ${root} ${SCALE_LABEL(scaleId)}`} color={DAW.accent} onClose={() => { stopPrev(); onClose(); }} width={600}>
      <div className="p-4 flex flex-col gap-4 overflow-y-auto">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider mb-1.5" style={{ color: "var(--text-muted)" }}>What should it play?</p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
            {ROLES.map(r => (
              <button key={r.id} onClick={() => { setRole(r.id); setInstrument(r.instruments[0]); changed(); }} className="rounded-lg border px-2 py-1.5 text-left" style={chip(role === r.id)} title={r.hint}>
                <span className="block text-xs font-semibold">{r.label}</span>
                <span className="block text-[10px] leading-tight" style={{ color: "var(--text-muted)" }}>{r.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-[11px]" style={{ color: "var(--text-muted)" }}>Instrument
            <select value={instrument} onChange={e => { setInstrument(e.target.value); changed(); }} className={sel} style={selStyle}>
              {roleDef.instruments.map(i => <option key={i}>{i}</option>)}
            </select>
          </label>
          {role === "drums" ? (
            indianKit ? (
              <label className="text-[11px]" style={{ color: "var(--text-muted)" }}>Taal
                <select value={taal} onChange={e => { setTaal(e.target.value); changed(); }} className={sel} style={selStyle}>{TAALS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select>
              </label>
            ) : (
              <label className="text-[11px]" style={{ color: "var(--text-muted)" }}>Groove{!fourFour && " (4/4 only)"}
                <select value={groove} disabled={!fourFour} onChange={e => { setGroove(e.target.value as GrooveId); changed(); }} className={sel} style={selStyle}>
                  {(Object.keys(GROOVES) as GrooveId[]).map(g => <option key={g} value={g}>{GROOVES[g].label}</option>)}
                </select>
              </label>
            )
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px]" style={{ color: "var(--text-muted)" }}>Key
                <select value={root} onChange={e => { setRoot(e.target.value); changed(); }} className={sel} style={selStyle}>{NOTES.map(n => <option key={n}>{n}</option>)}</select>
              </label>
              <label className="text-[11px]" style={{ color: "var(--text-muted)" }}>Scale / raga
                <select value={scaleId} onChange={e => { setScaleId(e.target.value); changed(); }} className={sel} style={selStyle}>
                  <optgroup label="Western">{Object.keys(SCALE_INTERVALS).filter(k => !RAGA_IDS.includes(k)).map(k => <option key={k} value={k}>{SCALE_LABEL(k)}</option>)}</optgroup>
                  <optgroup label="Raga">{RAGA_IDS.map(k => <option key={k} value={k}>{SCALE_LABEL(k)}</option>)}</optgroup>
                </select>
              </label>
            </div>
          )}
        </div>

        {(role === "chords" || role === "pad" || role === "bass") && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            {(role === "chords" || role === "pad") && <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={ext} onChange={e => { setExt(e.target.checked); changed(); }} style={{ accentColor: DAW.accent }} />7th chords{role === "pad" ? " (9ths)" : ""}</label>}
            {role === "chords" && <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={arp} onChange={e => { setArp(e.target.checked); changed(); }} style={{ accentColor: DAW.accent }} />Arpeggiate</label>}
            {role === "bass" && (
              <label className="flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}>Bass groove
                <select value={groove} onChange={e => { setGroove(e.target.value as GrooveId); changed(); }} className="px-2 py-1 rounded-lg border text-xs" style={selStyle}>
                  {(Object.keys(GROOVES) as GrooveId[]).map(g => <option key={g} value={g}>{GROOVES[g].label}</option>)}
                </select>
              </label>
            )}
          </div>
        )}

        <div className="grid grid-cols-3 gap-3">
          <label className="text-[11px]" style={{ color: "var(--text-muted)" }}>Tempo (BPM){song.tempo ? " · song" : ""}
            <input type="number" min={40} max={240} value={tempo} onChange={e => { setTempo(Math.max(40, Math.min(240, +e.target.value || 120))); changed(); }} className={sel} style={selStyle} />
          </label>
          <label className="text-[11px]" style={{ color: "var(--text-muted)" }}>{role === "drums" && indianKit ? "Cycles" : "Bars"}
            <select value={bars} onChange={e => { setBars(+e.target.value); changed(); }} className={sel} style={selStyle}>{[2, 4, 8, 16, 32].map(n => <option key={n} value={n}>{n}</option>)}</select>
          </label>
          <label className="text-[11px]" style={{ color: "var(--text-muted)" }}>Starts at bar
            <input type="number" min={1} value={startBar + 1} onChange={e => setStartBar(Math.max(0, (+e.target.value || 1) - 1))} className={sel} style={selStyle} />
          </label>
        </div>
        <p className="text-[11px] -mt-2" style={{ color: "var(--text-muted)" }}>
          Starts at {(gridStart + startBar * barSec).toFixed(2)} s, on bar {startBar + 1} of the song&rsquo;s grid (the playhead&rsquo;s bar by default){song.tempo ? "" : " · set the song's BPM in the song info so bars line up"}. You can drag it anywhere afterwards.
          Saved as notes in this session and played on this computer — nothing is uploaded.
        </p>

        {err && <p className="text-xs" style={{ color: DAW.bad }}>{err}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => (playingPrev ? stopPrev() : preview ? play(preview.buf) : void make(seed))} disabled={busy}
            className="h-9 px-3 rounded-lg border text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50" style={{ borderColor: DAW.accent, color: DAW.accent }}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : playingPrev ? <Square size={13} /> : <Play size={14} />}{busy ? "Making it…" : playingPrev ? "Stop" : "Preview"}
          </button>
          <button onClick={variation} disabled={busy} className="h-9 px-3 rounded-lg border text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50" style={{ borderColor: "var(--border)", color: "var(--text)" }}>
            <Dices size={14} />New variation
          </button>
          <span className="text-[11px] flex items-center gap-1" style={{ color: "var(--text-muted)" }}><Music2 size={12} />{clipLabel(spec(seed))}</span>
          <button onClick={() => void add()} disabled={busy} className="h-9 px-4 rounded-lg text-sm font-bold flex items-center gap-1.5 ml-auto disabled:opacity-50" style={{ background: DAW.accent, color: "#04211e" }}>
            <Plus size={15} />Add to timeline
          </button>
        </div>
      </div>
    </PluginWindow>
  );
}

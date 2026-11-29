"use client";
/**
 * Vocal Surgeon — src/app/projects/vocal-surgeon/page.tsx  (Pro)
 *
 * Two surgeons, one workflow each:  load → engine pass → analysis → fine-tune → export.
 *  • Timing Surgeon: lines a vocal up with the song's grid (tempo + phase from
 *    the backing track, or a typed BPM) or with a guide vocal (DTW), fixes the
 *    overall placement, then tightens every word. Rendered with our WSOLA.
 *  • Pitch Surgeon: tracks pitch (our YIN), finds the key, splits notes and
 *    tunes them with retune speed / vibrato / humanise controls. Rendered with
 *    our TD-PSOLA, formants preserved.
 * After each engine pass the result is re-analysed (before vs after), and every
 * anchor and note can be adjusted by hand before re-rendering.
 * Everything runs in the browser — nothing is uploaded, zero egress.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  MicVocal, Clock3, Music4, Upload, Loader2, Play, Pause, Download, Wand2, RotateCcw, ArrowRight, Check, Disc3, Users,
  ChevronLeft, ChevronRight, Magnet, Power, Info,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import { encodeWAV } from "@/intelligence/master/auraMaster";
import {
  trackPitch, detectKey, scaleNotes, segmentNotes, correctionCurve, psolaShift, pitchStats, pitchScore, noteName,
  detectOnsets, gridFromBacking, phaseFromOnsets, dtwFeatures, dtwMap, gridRef, guideRef, medianOffsetMs, planAnchors,
  buildWarp, wsolaWarp, timingStats, timingScore, monoOf, SCALES, NOTES, SUBDIVISIONS, TIMING_DEFAULT, TUNE_DEFAULT,
  type PitchTrack, type Note, type ScaleId, type TuneSettings, type Onset, type Anchor, type Grid, type TimingSettings,
  type TimingStats, type PitchStats, type Features, type RefFn, type KeyGuess,
} from "@/intelligence/vocal";
import { TimingEditor, PitchEditor, clampView, ROSE, GOOD, WARN, BAD, ORIG, GUIDE, type View } from "@/components/vocal/Editors";
import { VocalPlayer, type Layer } from "@/components/vocal/player";

const STORE = "nokashi-vocal-surgeon-v1";
const BACKING = "#00B7FF";
type Tab = "timing" | "pitch";
type RefMode = "grid" | "guide";
interface Loaded { name: string; buf: AudioBuffer }

const chans = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
function toBuffer(chs: Float32Array[], sr: number): AudioBuffer {
  const b = new AudioBuffer({ numberOfChannels: chs.length, length: chs[0].length, sampleRate: sr });
  chs.forEach((c, i) => b.copyToChannel(new Float32Array(c), i));
  return b;
}
async function decode(file: File, sr?: number): Promise<AudioBuffer> {
  const ctx = sr ? new OfflineAudioContext(1, 1, sr) : new AudioContext();
  try { return await ctx.decodeAudioData(await file.arrayBuffer()); } finally { if ("close" in ctx) (ctx as AudioContext).close(); }
}
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const fmtMs = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(0)} ms`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const scoreCol = (s: number) => (s >= 85 ? GOOD : s >= 65 ? WARN : BAD);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const base = (n: string) => n.replace(/\.[^.]+$/, "");

// ─────────────────────────── small UI parts ───────────────────────────
function DropCard({ label, hint, color, loaded, onPick, disabled, icon, optional }: {
  label: string; hint: string; color: string; loaded: Loaded | null; onPick: (f: File) => void; disabled?: boolean; icon: React.ReactNode; optional?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f && !disabled) onPick(f); }}
      onClick={() => !disabled && input.current?.click()}
      onKeyDown={e => { if ((e.key === "Enter" || e.key === " ") && !disabled) { e.preventDefault(); input.current?.click(); } }}
      className="rounded-2xl p-3.5 sm:p-4 cursor-pointer transition border-2 border-dashed flex items-center gap-3 min-w-0"
      style={{ borderColor: over || loaded ? color : "var(--border)", backgroundColor: over ? `${color}12` : "var(--surface)", opacity: disabled ? 0.6 : 1 }}
      role="button" tabIndex={0} aria-label={`Choose ${label}`}>
      <input ref={input} type="file" accept="audio/*,.wav,.mp3,.flac,.aiff,.aif,.m4a,.ogg" className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ""; }} />
      <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: `${color}20`, color }}>{icon}</div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color }}>{label}{optional && <span className="font-medium normal-case tracking-normal" style={{ color: "var(--text-muted)" }}> · optional</span>}</p>
        <p className="text-sm font-semibold truncate">{loaded?.name ?? "Drop a file or click to choose"}</p>
        <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>
          {loaded ? `${fmtTime(loaded.buf.duration)} · ${loaded.buf.numberOfChannels === 1 ? "mono" : "stereo"} · ${(loaded.buf.sampleRate / 1000).toFixed(1)} kHz` : hint}
        </p>
      </div>
      <Upload size={16} style={{ color: "var(--text-muted)" }} className="shrink-0" />
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange, display, hint }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; display: string; hint?: string;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2 text-xs mb-1">
        <span className="font-semibold">{label}</span>
        <span className="font-mono tabular-nums" style={{ color: ROSE }}>{display}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(+e.target.value)} className="w-full" style={{ accentColor: ROSE }} />
      {hint && <span className="block text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>{hint}</span>}
    </label>
  );
}

function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map(o => (
        <button key={o.id} role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition"
          style={value === o.id ? { backgroundColor: `${ROSE}22`, borderColor: ROSE, color: ROSE } : { borderColor: "var(--border)", color: "var(--text-muted)" }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl p-4 sm:p-5 ${className}`} style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>{children}</section>;
}

function Stepper({ steps }: { steps: { label: string; done: boolean; active: boolean }[] }) {
  return (
    <ol className="flex items-center gap-1 sm:gap-2 overflow-x-auto pb-1 mb-4" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center gap-1 sm:gap-2 shrink-0">
          <span className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-semibold"
            style={s.done ? { backgroundColor: `${GOOD}1f`, color: GOOD } : s.active ? { backgroundColor: `${ROSE}22`, color: ROSE } : { backgroundColor: "var(--card)", color: "var(--text-muted)" }}>
            {s.done ? <Check size={12} /> : <span className="font-mono">{i + 1}</span>}{s.label}
          </span>
          {i < steps.length - 1 && <ChevronRight size={13} style={{ color: "var(--text-muted)" }} />}
        </li>
      ))}
    </ol>
  );
}

function Score({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex flex-col items-center gap-1 min-w-0">
      <span className="text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--text-muted)" }}>{label}</span>
      <span className="text-3xl sm:text-4xl font-bold tabular-nums" style={{ color: value == null ? "var(--text-muted)" : scoreCol(value) }}>{value ?? "—"}</span>
    </div>
  );
}

function BeforeAfter({ title, before, after, rows, stale }: {
  title: string; before: number | null; after: number | null; stale: boolean;
  rows: { label: string; b: string; a: string; better: boolean | null }[];
}) {
  return (
    <div>
      <div className="flex items-center justify-center gap-4 sm:gap-6 mb-4">
        <Score label="Before" value={before} />
        <ArrowRight size={20} style={{ color: "var(--text-muted)" }} />
        <Score label="After" value={after} />
      </div>
      <p className="text-center text-xs mb-3" style={{ color: "var(--text-muted)" }}>{title}{stale && <span style={{ color: WARN }}> · you changed the plan — re-render to update “After”</span>}</p>
      <table className="w-full text-sm">
        <thead><tr className="text-[11px] uppercase tracking-wider text-left" style={{ color: "var(--text-muted)" }}>
          <th className="py-1.5 font-semibold">Measure</th><th className="py-1.5 font-semibold text-right">Before</th><th className="py-1.5 font-semibold text-right">After</th>
        </tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.label} style={{ borderTop: "1px solid var(--border)" }}>
              <td className="py-1.5 pr-2" style={{ color: "var(--text-muted)" }}>{r.label}</td>
              <td className="py-1.5 text-right font-mono">{r.b}</td>
              <td className="py-1.5 text-right font-mono" style={{ color: r.better == null ? undefined : r.better ? GOOD : WARN }}>{r.a}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Offsets histogram (ms), before vs after. */
function OffsetHistogram({ before, after }: { before: number[]; after: number[] | null }) {
  const bins = 21, span = 105, w = 2 * span / bins;
  const count = (arr: number[]) => { const h = new Array(bins).fill(0); for (const v of arr) { const i = Math.floor((v + span) / w); if (i >= 0 && i < bins) h[i]++; } return h; };
  const hb = count(before), ha = after ? count(after) : null;
  const max = Math.max(1, ...hb, ...(ha ?? []));
  const W = 420, H = 110;
  return (
    <svg viewBox={`0 0 ${W} ${H + 16}`} className="w-full h-auto" role="img" aria-label="How early or late each word lands, before and after">
      <rect x={((-20 + span) / (2 * span)) * W} y="0" width={(40 / (2 * span)) * W} height={H} fill={GOOD} opacity="0.08" />
      {hb.map((v, i) => <rect key={`b${i}`} x={(i / bins) * W + 1} y={H - (v / max) * H} width={W / bins / 2 - 1} height={(v / max) * H} fill={ORIG} rx="1.5" />)}
      {ha?.map((v, i) => <rect key={`a${i}`} x={(i / bins) * W + W / bins / 2} y={H - (v / max) * H} width={W / bins / 2 - 1} height={(v / max) * H} fill={ROSE} rx="1.5" />)}
      <line x1={W / 2} x2={W / 2} y1="0" y2={H} stroke="var(--text-muted)" strokeDasharray="3 3" />
      {[-100, -50, 0, 50, 100].map(t => <text key={t} x={((t + span) / (2 * span)) * W} y={H + 13} textAnchor="middle" fontSize="10" fill="var(--text-muted)">{t === 0 ? "on time" : `${t > 0 ? "+" : ""}${t}`}</text>)}
    </svg>
  );
}

function Legend({ items }: { items: { color: string; label: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs" style={{ color: "var(--text-muted)" }}>
      {items.map(i => (
        <span key={i.label} className="flex items-center gap-1.5">
          <span className="w-4 h-0.5 rounded" style={{ backgroundColor: i.dashed ? "transparent" : i.color, borderTop: i.dashed ? `2px dashed ${i.color}` : undefined }} />{i.label}
        </span>
      ))}
    </div>
  );
}

// ─────────────────────────── page ───────────────────────────
export default function VocalSurgeonPage() {
  const router = useRouter();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [vocal, setVocal] = useState<Loaded | null>(null);
  const [backing, setBacking] = useState<Loaded | null>(null);
  const [guide, setGuide] = useState<Loaded | null>(null);
  const [tab, setTab] = useState<Tab>("timing");
  const [busy, setBusy] = useState<{ label: string; pct: number } | null>(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState<false | "A" | "B">(false);
  const [listen, setListen] = useState<"A" | "B">("B");
  const [withBacking, setWithBacking] = useState(true);
  const [exported, setExported] = useState<{ timing: boolean; pitch: boolean }>({ timing: false, pitch: false });

  // timing
  const [refMode, setRefMode] = useState<RefMode>("grid");
  const [bpmText, setBpmText] = useState("");
  const [grid, setGrid] = useState<Grid | null>(null);
  const [tset, setTset] = useState<TimingSettings>(TIMING_DEFAULT);
  const [autoSlip, setAutoSlip] = useState(true);
  const [onsets, setOnsets] = useState<Onset[]>([]);
  const [guideFeat, setGuideFeat] = useState<Features | null>(null);
  const [guideMap, setGuideMap] = useState<{ map: Float32Array; hop: number } | null>(null);
  const [anchors, setAnchors] = useState<Anchor[]>([]);
  const [tSel, setTSel] = useState<number | null>(null);
  const [tView, setTView] = useState<View>({ start: 0, span: 8 });
  const [timed, setTimed] = useState<AudioBuffer | null>(null);
  const [tBefore, setTBefore] = useState<TimingStats | null>(null);
  const [tAfter, setTAfter] = useState<TimingStats | null>(null);
  const [tDirty, setTDirty] = useState(false);

  // pitch
  const [pSource, setPSource] = useState<"original" | "timed">("original");
  const [pSrc, setPSrc] = useState<AudioBuffer | null>(null);
  const [track, setTrack] = useState<PitchTrack | null>(null);
  const [keyGuess, setKeyGuess] = useState<KeyGuess | null>(null);
  const [keyAuto, setKeyAuto] = useState(true);
  const [tonic, setTonic] = useState(0);
  const [scale, setScale] = useState<ScaleId>("major");
  const [tune, setTune] = useState<TuneSettings>(TUNE_DEFAULT);
  const [notes, setNotes] = useState<Note[]>([]);
  const [pSel, setPSel] = useState<number | null>(null);
  const [pView, setPView] = useState<View>({ start: 0, span: 8 });
  const [tuned, setTuned] = useState<AudioBuffer | null>(null);
  const [afterTrack, setAfterTrack] = useState<PitchTrack | null>(null);
  const [pAfter, setPAfter] = useState<PitchStats | null>(null);
  const [pDirty, setPDirty] = useState(false);

  const player = useRef<VocalPlayer | null>(null);

  // Pro gate (admin / super_user always in)
  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      const { data: profile } = await supabase.from("profiles").select("plan,role").eq("id", user.id).single();
      const unrestricted = profile?.role === "admin" || profile?.role === "super_user";
      if (!unrestricted && (profile?.plan ?? "free") === "free") { router.replace("/projects/upgrade"); return; }
      setAllowed(true);
    })();
  }, [router]);

  // remembered preferences (settings only — audio never leaves memory)
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) ?? "null");
      if (s) { /* eslint-disable react-hooks/set-state-in-effect */
        if (s.tset) setTset({ ...TIMING_DEFAULT, ...s.tset, slipMs: 0 });
        if (s.tune) setTune({ ...TUNE_DEFAULT, ...s.tune });
        if (typeof s.autoSlip === "boolean") setAutoSlip(s.autoSlip);
        if (typeof s.withBacking === "boolean") setWithBacking(s.withBacking);
      } /* eslint-enable react-hooks/set-state-in-effect */
    } catch { /* ignore */ }
    return () => player.current?.dispose();
  }, []);
  const remember = (patch: Record<string, unknown>) => {
    try { const s = JSON.parse(localStorage.getItem(STORE) ?? "{}"); localStorage.setItem(STORE, JSON.stringify({ ...s, ...patch })); } catch { /* quota */ }
  };

  const progress = (label: string, from = 0, to = 1) => (p: number) => setBusy({ label, pct: from + (to - from) * p });

  // ── playback ──
  const layersFor = (which: "A" | "B"): Layer[] => {
    const a = tab === "timing" ? vocal?.buf : pSrc, b = tab === "timing" ? timed : tuned;
    const v = which === "B" && b ? b : a;
    const out: Layer[] = v ? [{ buffer: v, gain: 1 }] : [];
    if (withBacking && backing) out.push({ buffer: backing.buf, gain: 0.55 });
    return out;
  };
  const getP = () => (player.current ??= new VocalPlayer());
  const play = (which: "A" | "B" = listen) => {
    const ls = layersFor(which);
    if (!ls.length) return;
    const pl = getP();
    pl.onEnd = () => setPlaying(false);
    pl.play(ls);
    setPlaying(which); setListen(which);
  };
  const stop = () => { player.current?.pause(); setPlaying(false); };
  const switchTo = (which: "A" | "B") => { setListen(which); if (playing) play(which); };
  const seek = (t: number) => { const pl = getP(); pl.seek(t, playing ? layersFor(playing) : undefined); };
  const getPos = () => player.current?.pos() ?? 0;

  // ── loading ──
  const resetTiming = () => { setOnsets([]); setAnchors([]); setTimed(null); setTBefore(null); setTAfter(null); setTDirty(false); setTSel(null); setGuideMap(null); setGrid(null); setExported(e => ({ ...e, timing: false })); };
  const resetPitch = () => { setTrack(null); setNotes([]); setTuned(null); setAfterTrack(null); setPAfter(null); setPDirty(false); setPSel(null); setPSrc(null); setExported(e => ({ ...e, pitch: false })); };
  const pick = async (kind: "vocal" | "backing" | "guide", f: File) => {
    setError("");
    try {
      setBusy({ label: `Reading ${f.name}…`, pct: 0 });
      const sr = kind === "vocal" ? undefined : vocal?.buf.sampleRate;
      const buf = await decode(f, sr);
      if (buf.duration > 15 * 60) throw new Error("longer than 15 minutes");
      stop();
      const l = { name: f.name, buf };
      if (kind === "vocal") {
        setVocal(l); resetTiming(); resetPitch();
        const span0 = Math.min(window.innerWidth < 640 ? 5 : 10, buf.duration);
        setTView({ start: 0, span: span0 }); setPView({ start: 0, span: span0 });
        if (backing && backing.buf.sampleRate !== buf.sampleRate) setBacking(null);
        if (guide && guide.buf.sampleRate !== buf.sampleRate) setGuide(null);
      } else if (kind === "backing") { setBacking(l); setGrid(null); }
      else { setGuide(l); setGuideFeat(null); setGuideMap(null); setRefMode("guide"); }
    } catch (e: unknown) {
      setError(`Couldn't read that file (${errMsg(e)}). Try WAV, MP3, FLAC or M4A.`);
    } finally { setBusy(null); }
  };

  // ── timing engine ──
  const refFor = (g: Grid | null, gm: { map: Float32Array; hop: number } | null, mode: RefMode, sub = tset.sub): RefFn | null =>
    mode === "guide" ? (gm ? guideRef(gm.map, gm.hop) : null) : g ? gridRef(g, sub) : null;
  const tRef = refFor(grid, guideMap, refMode);

  const renderTiming = async (an: Anchor[], st: TimingSettings, ref: RefFn, gf: Features | null, from = 0) => {
    if (!vocal) return;
    const sr = vocal.buf.sampleRate;
    const warp = buildWarp(an, vocal.buf.duration, st.slipMs);
    const out = await wsolaWarp(chans(vocal.buf), sr, warp, progress("Moving words into place…", from, from + (1 - from) * 0.6), an.filter(a => a.enabled).map(a => a.src));
    setBusy({ label: "Checking the result…", pct: from + (1 - from) * 0.65 });
    const ons2 = await detectOnsets(out, sr, { onProgress: progress("Checking the result…", from + (1 - from) * 0.65, from + (1 - from) * 0.85) });
    let afterRef = ref;
    if (refMode === "guide" && gf) {
      const of = await dtwFeatures(out, sr);
      afterRef = guideRef(await dtwMap(of, gf), of.hop);
    }
    setTAfter(timingStats(ons2, afterRef));
    setTimed(toBuffer(out, sr));
    setTDirty(false);
    setExported(e => ({ ...e, timing: false }));
    if (pSource === "timed") { resetPitch(); }
  };

  const runTiming = async () => {
    if (!vocal) return;
    setError(""); stop();
    try {
      const sr = vocal.buf.sampleRate, ch = chans(vocal.buf);
      const ons = await detectOnsets(ch, sr, { onProgress: progress("Finding every word and syllable…", 0, 0.25) });
      if (ons.length < 2) throw new Error("no clear words found — is this a solo vocal?");
      let g: Grid | null = null, gm: { map: Float32Array; hop: number } | null = null, gf = guideFeat;
      if (refMode === "grid") {
        const typed = parseFloat(bpmText);
        if (backing) {
          setBusy({ label: "Reading the song's tempo and beat…", pct: 0.3 });
          g = await gridFromBacking(backing.buf, typed >= 40 && typed <= 240 ? typed : undefined);
        }
        if (!g) {
          if (!(typed >= 40 && typed <= 240)) throw new Error(backing ? "couldn't find a steady beat in the backing — type the BPM" : "type the song's BPM or add the backing track");
          g = { bpm: typed, offset: phaseFromOnsets(ons, typed) };
        }
        setGrid(g); setBpmText(String(g.bpm));
      } else {
        if (!guide) throw new Error("add a guide vocal or switch to the tempo grid");
        setBusy({ label: "Lining your take up with the guide…", pct: 0.3 });
        gf = gf ?? await dtwFeatures(chans(guide.buf), sr);
        const vf = await dtwFeatures(ch, sr);
        setBusy({ label: "Lining your take up with the guide…", pct: 0.4 });
        gm = { map: await dtwMap(vf, gf), hop: vf.hop };
        setGuideFeat(gf); setGuideMap(gm);
      }
      const ref = refFor(g, gm, refMode)!;
      const auto = Math.round(medianOffsetMs(ons, ref, tset.windowMs));
      const st = { ...tset, slipMs: autoSlip ? (Math.abs(auto) >= 4 ? auto : 0) : tset.slipMs };
      setTset(st);
      const an = planAnchors(ons, ref, st);
      setOnsets(ons); setAnchors(an); setTBefore(timingStats(ons, ref));
      await renderTiming(an, st, ref, gf, 0.45);
      setTimeout(() => document.getElementById("timing-results")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    } catch (e: unknown) {
      console.error(e); setError(`Timing: ${errMsg(e)}`);
    } finally { setBusy(null); }
  };

  const reRenderTiming = async () => {
    if (!tRef) return;
    stop(); setError("");
    try { await renderTiming(anchors, tset, tRef, guideFeat); } catch (e: unknown) { setError(`Timing: ${errMsg(e)}`); } finally { setBusy(null); }
  };

  const changeTset = (patch: Partial<TimingSettings>) => {
    const st = { ...tset, ...patch };
    setTset(st);
    remember({ tset: { sub: st.sub, strength: st.strength, windowMs: st.windowMs } });
    const ref = refFor(grid, guideMap, refMode, st.sub);
    if (ref && onsets.length) { setAnchors(planAnchors(onsets, ref, st, anchors)); setTDirty(true); }
  };
  const editAnchor = (id: number, patch: Partial<Anchor>) => { setAnchors(as => as.map(a => (a.id === id ? { ...a, ...patch } : a))); setTDirty(true); };
  const resetAnchor = (id: number) => {
    if (!tRef) return;
    const o = onsets[id];
    const [fresh] = planAnchors([o], tRef, tset);
    editAnchor(id, { ...fresh, id });
  };
  const selA = anchors.find(a => a.id === tSel) ?? null;
  const stepAnchor = (dir: 1 | -1) => {
    if (!anchors.length) return;
    const i = tSel == null ? (dir > 0 ? 0 : anchors.length - 1) : Math.max(0, Math.min(anchors.length - 1, anchors.findIndex(a => a.id === tSel) + dir));
    const a = anchors[i];
    setTSel(a.id);
    if (vocal && (a.target < tView.start || a.target > tView.start + tView.span)) setTView(clampView({ ...tView, start: a.target - tView.span / 2 }, vocal.buf.duration));
  };
  const manualCount = anchors.filter(a => a.manual).length;
  const outside = anchors.filter(a => !a.enabled && !a.manual).length;

  // ── pitch engine ──
  const scaleOk = scaleNotes(tonic, scale);
  const curve = track ? correctionCurve(track, notes, tune) : null;
  const pBefore = track ? pitchStats(track, notes) : null;

  const renderPitch = async (src: AudioBuffer, tr: PitchTrack, ns: Note[], ts: TuneSettings, from = 0) => {
    const sr = src.sampleRate, c = correctionCurve(tr, ns, ts);
    const out = await psolaShift(chans(src), sr, tr, c.ratio, progress("Tuning the notes…", from, from + (1 - from) * 0.45));
    const at = await trackPitch(monoOf(out), sr, { onProgress: progress("Measuring the result…", from + (1 - from) * 0.5, 1) });
    setAfterTrack(at); setPAfter(pitchStats(at, ns)); setTuned(toBuffer(out, sr)); setPDirty(false);
    setExported(e => ({ ...e, pitch: false }));
  };
  const runPitch = async () => {
    if (!vocal) return;
    setError(""); stop();
    try {
      const src = pSource === "timed" && timed ? timed : vocal.buf, sr = src.sampleRate;
      const tr = await trackPitch(monoOf(chans(src)), sr, { onProgress: progress("Tracking every note's pitch…", 0, 0.3) });
      const voiced = tr.midi.filter(Number.isFinite).length;
      if (voiced < 20) throw new Error("no sung notes found — is this a solo vocal?");
      const kg = detectKey(tr);
      const tn = keyAuto ? kg.tonic : tonic, sc = keyAuto ? kg.scale : scale;
      if (keyAuto) { setTonic(tn); setScale(sc); }
      const ns = segmentNotes(tr, scaleNotes(tn, sc));
      setKeyGuess(kg); setTrack(tr); setNotes(ns); setPSrc(src); setPSel(null);
      await renderPitch(src, tr, ns, tune, 0.35);
      setTimeout(() => document.getElementById("pitch-results")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    } catch (e: unknown) {
      console.error(e); setError(`Pitch: ${errMsg(e)}`);
    } finally { setBusy(null); }
  };

  const reRenderPitch = async () => {
    if (!track || !pSrc) return;
    stop(); setError("");
    try { await renderPitch(pSrc, track, notes, tune); } catch (e: unknown) { setError(`Pitch: ${errMsg(e)}`); } finally { setBusy(null); }
  };
  const changeTune = (patch: Partial<TuneSettings>) => { const t = { ...tune, ...patch }; setTune(t); remember({ tune: t }); if (track) setPDirty(true); };
  const changeKey = (tn: number, sc: ScaleId) => {
    const edits = notes.some(n => n.shift || n.bypass || n.amount != null);
    if (edits && !window.confirm("Changing the key re-splits the notes and clears your note edits. Continue?")) return;
    setKeyAuto(false); setTonic(tn); setScale(sc);
    if (track) { setNotes(segmentNotes(track, scaleNotes(tn, sc))); setPSel(null); setPDirty(true); }
  };
  const changeKeyAuto = () => {
    if (!track || !keyGuess) return;
    setTonic(keyGuess.tonic); setScale(keyGuess.scale);
    setNotes(segmentNotes(track, scaleNotes(keyGuess.tonic, keyGuess.scale))); setPSel(null); setPDirty(true);
  };
  const editNote = (id: number, patch: Partial<Note>) => { setNotes(ns => ns.map(n => (n.id === id ? { ...n, ...patch } : n))); setPDirty(true); };
  const selN = notes.find(n => n.id === pSel) ?? null;
  const focusNote = (id: number) => {
    const n = notes.find(q => q.id === id);
    if (!n || !track) return;
    setPSel(id);
    setPView(clampView({ ...pView, start: track.times[n.start] - pView.span / 3 }, track.duration));
  };
  const worst = (pAfter && !pDirty ? pAfter : pBefore)?.perNote.slice().sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents)).slice(0, 8) ?? [];

  // ── export ──
  const exportWav = (kind: Tab) => {
    const b = kind === "timing" ? timed : tuned;
    if (!b || !vocal) return;
    const tag = kind === "timing" ? "timing-fixed" : pSrc === timed && timed ? "vocal-surgeon" : "pitch-fixed";
    const url = URL.createObjectURL(encodeWAV(b, 24));
    const a = document.createElement("a");
    a.href = url; a.download = `${base(vocal.name)}-${tag}.wav`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setExported(e => ({ ...e, [kind]: true }));
  };

  if (allowed !== true) {
    return (
      <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
        <div className="relative z-20"><Navbar accentColor={ROSE} /></div>
        <div className="flex items-center justify-center py-32"><Loader2 className="animate-spin" style={{ color: ROSE }} /></div>
      </div>
    );
  }

  const steps = tab === "timing"
    ? [{ label: "Load", done: !!vocal, active: !vocal }, { label: "Engine pass", done: !!timed, active: !!vocal && !timed },
      { label: "Analysis", done: !!tAfter, active: false }, { label: "Fine-tune", done: !!timed && manualCount > 0 && !tDirty, active: !!timed && tDirty },
      { label: "Export", done: exported.timing, active: !!timed && !tDirty && !exported.timing }]
    : [{ label: "Load", done: !!vocal, active: !vocal }, { label: "Engine pass", done: !!tuned, active: !!vocal && !tuned },
      { label: "Analysis", done: !!pAfter, active: false }, { label: "Fine-tune", done: !!tuned && notes.some(n => n.shift || n.bypass || n.amount != null) && !pDirty, active: !!tuned && pDirty },
      { label: "Export", done: exported.pitch, active: !!tuned && !pDirty && !exported.pitch }];

  const hasB = tab === "timing" ? !!timed : !!tuned;
  const transport = (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={() => (playing ? stop() : play())} disabled={!vocal}
        className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold disabled:opacity-50" style={{ backgroundColor: ROSE, color: "#fff" }}
        aria-label={playing ? "Pause" : "Play"}>
        {playing ? <Pause size={16} /> : <Play size={16} />}{playing ? "Pause" : "Play"}
      </button>
      <div role="radiogroup" aria-label="Listen to" className="flex rounded-xl overflow-hidden border" style={{ borderColor: "var(--border)" }}>
        {(["A", "B"] as const).map(w => (
          <button key={w} role="radio" aria-checked={listen === w} disabled={w === "B" && !hasB} onClick={() => switchTo(w)}
            className="px-3 py-2 text-xs font-bold disabled:opacity-40"
            style={listen === w ? { backgroundColor: w === "A" ? `${ORIG}33` : `${ROSE}2a`, color: w === "A" ? "var(--text)" : ROSE } : { color: "var(--text-muted)" }}>
            {w === "A" ? "A · Original" : "B · Fixed"}
          </button>
        ))}
      </div>
      {backing && (
        <label className="flex items-center gap-1.5 text-xs cursor-pointer px-2 py-2" style={{ color: "var(--text-muted)" }}>
          <input type="checkbox" checked={withBacking} style={{ accentColor: BACKING }}
            onChange={e => { setWithBacking(e.target.checked); remember({ withBacking: e.target.checked }); if (playing) { stop(); } }} />
          With backing
        </label>
      )}
      <span className="text-[11px] ml-auto" style={{ color: "var(--text-muted)" }}>Tip: switch A/B while it plays · click the editor to jump</span>
    </div>
  );

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <div className="relative z-20"><Navbar accentColor={ROSE} /></div>

      <main className="relative z-10 w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8 md:py-12">
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-2">
            <MicVocal size={22} style={{ color: ROSE }} />
            <h1 className="text-2xl md:text-3xl xl:text-4xl font-bold">Vocal Surgeon</h1>
          </div>
          <p className="text-sm xl:text-base max-w-3xl" style={{ color: "var(--text-muted)" }}>
            Fix a vocal’s timing and pitch. The engine does the first pass, shows you what changed and by how much, then hands you every word and every note
            to adjust by hand. Everything runs in your browser — nothing is uploaded.
          </p>
        </div>

        <section className="grid md:grid-cols-3 gap-3 mb-4">
          <DropCard label="Vocal" hint="A solo vocal take (WAV is best)" color={ROSE} loaded={vocal} onPick={f => pick("vocal", f)} disabled={!!busy} icon={<MicVocal size={20} />} />
          <DropCard label="Backing track" optional hint="For the tempo grid and to listen in context" color={BACKING} loaded={backing} onPick={f => pick("backing", f)} disabled={!!busy || !vocal} icon={<Disc3 size={20} />} />
          <DropCard label="Guide vocal" optional hint="A take with the timing you want" color={GUIDE} loaded={guide} onPick={f => pick("guide", f)} disabled={!!busy || !vocal} icon={<Users size={20} />} />
        </section>
        {!vocal && <p className="text-xs mb-4 flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}><Info size={13} />Load the vocal first. Backing and guide must start at the same point in the song as the vocal.</p>}

        {busy && (
          <div className="mb-4 rounded-xl p-3 flex items-center gap-3" style={{ backgroundColor: "var(--surface)", border: `1px solid ${ROSE}55` }} role="status" aria-live="polite">
            <Loader2 size={16} className="animate-spin shrink-0" style={{ color: ROSE }} />
            <span className="text-sm flex-1 min-w-0 truncate">{busy.label}</span>
            <div className="w-28 sm:w-40 h-1.5 rounded-full overflow-hidden shrink-0" style={{ backgroundColor: "var(--card)" }}>
              <div className="h-full rounded-full transition-[width]" style={{ width: `${Math.round(busy.pct * 100)}%`, backgroundColor: ROSE }} />
            </div>
          </div>
        )}
        {error && <p className="mb-4 text-sm" style={{ color: BAD }} role="alert">{error}</p>}

        {/* tabs */}
        <div role="tablist" aria-label="Surgeon" className="grid grid-cols-2 gap-2 mb-4">
          {([["timing", "Timing Surgeon", "Time & placement", Clock3], ["pitch", "Pitch Surgeon", "Notes & tuning", Music4]] as const).map(([id, t, s, Icon]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => { stop(); setTab(id); }}
              className="rounded-2xl p-3 sm:p-4 text-left flex items-center gap-3 border-2 transition"
              style={tab === id ? { borderColor: ROSE, backgroundColor: `${ROSE}14` } : { borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
              <Icon size={22} style={{ color: tab === id ? ROSE : "var(--text-muted)" }} className="shrink-0" />
              <span className="min-w-0">
                <span className="block font-bold text-sm sm:text-base">{t}</span>
                <span className="block text-xs truncate" style={{ color: "var(--text-muted)" }}>{s}</span>
              </span>
              {(id === "timing" ? timed : tuned) && <Check size={16} className="ml-auto shrink-0" style={{ color: GOOD }} />}
            </button>
          ))}
        </div>

        <Stepper steps={steps} />

        {/* ───────────── TIMING ───────────── */}
        {tab === "timing" && (
          <div className="flex flex-col gap-4">
            <Card>
              <h2 className="text-lg font-bold mb-1">Engine settings</h2>
              <p className="text-xs mb-4" style={{ color: "var(--text-muted)" }}>Choose what “on time” means, then run the first pass. You can change all of this afterwards.</p>
              <div className="grid lg:grid-cols-2 gap-5">
                <div className="flex flex-col gap-4">
                  <div>
                    <p className="text-xs font-semibold mb-1.5">Line the vocal up with</p>
                    <Chips label="Timing reference" value={refMode} onChange={v => { setRefMode(v); resetTiming(); }}
                      options={[{ id: "grid", label: "The song's tempo grid" }, { id: "guide", label: "A guide vocal" }]} />
                  </div>
                  {refMode === "grid" ? (
                    <div className="grid grid-cols-[7rem_1fr] gap-3 items-end">
                      <label className="block">
                        <span className="text-xs font-semibold block mb-1">BPM</span>
                        <input inputMode="decimal" value={bpmText} onChange={e => setBpmText(e.target.value.replace(/[^\d.]/g, ""))}
                          placeholder={backing ? "Auto" : "e.g. 92"} className="w-full px-3 py-2 rounded-lg text-sm font-mono border bg-transparent"
                          style={{ borderColor: "var(--border)" }} aria-label="Song tempo in BPM" />
                      </label>
                      <p className="text-[11px] pb-1.5" style={{ color: "var(--text-muted)" }}>
                        {grid ? `Grid: ${grid.bpm} BPM, first beat at ${(grid.offset * 1000).toFixed(0)} ms.` : backing ? "Read from the backing track. Type a BPM to override it." : "No backing track — type the BPM; the beat position is found from the vocal."}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs" style={{ color: guide ? "var(--text-muted)" : WARN }}>
                      {guide ? `Each word in your take is matched to the same word in “${guide.name}”.` : "Add a guide vocal above (the lead or a double you want this take to follow)."}
                    </p>
                  )}
                  {refMode === "grid" && (
                    <div>
                      <p className="text-xs font-semibold mb-1.5">Snap to</p>
                      <Chips label="Grid subdivision" value={tset.sub} onChange={v => changeTset({ sub: v })} options={SUBDIVISIONS.map(s => ({ id: s, label: s }))} />
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-4">
                  <Slider label="Strength" value={tset.strength} min={0} max={1} step={0.05} onChange={v => changeTset({ strength: v })} display={pct(tset.strength)}
                    hint="100% lands every word exactly on its reference; 70–90% keeps some human feel." />
                  <Slider label="Catch window" value={tset.windowMs} min={20} max={250} step={5} onChange={v => changeTset({ windowMs: v })} display={`±${tset.windowMs} ms`}
                    hint="Words further off than this are left alone (likely intentional, or a different rhythm)." />
                  <label className="flex items-start gap-2 text-xs cursor-pointer">
                    <input type="checkbox" checked={autoSlip} onChange={e => { setAutoSlip(e.target.checked); remember({ autoSlip: e.target.checked }); }} style={{ accentColor: ROSE }} className="mt-0.5" />
                    <span><span className="font-semibold">Fix overall placement</span><span style={{ color: "var(--text-muted)" }}> — if the whole take sits early or late, slide it into place first.</span></span>
                  </label>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 mt-5">
                <button onClick={runTiming} disabled={!vocal || !!busy || (refMode === "guide" && !guide)}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50" style={{ backgroundColor: ROSE, color: "#fff" }}>
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />}{timed ? "Run the engine again" : "Run the Timing Surgeon"}
                </button>
                {timed && <span className="text-xs" style={{ color: "var(--text-muted)" }}>Running again re-plans every word except the ones you moved by hand.</span>}
              </div>
            </Card>

            {timed && tBefore && tAfter && (
              <div id="timing-results" className="flex flex-col gap-4 scroll-mt-4">
                <div className="grid lg:grid-cols-2 gap-4">
                  <Card>
                    <h2 className="text-lg font-bold mb-3">Analysis</h2>
                    <BeforeAfter title={`Timing tightness · ${refMode === "grid" ? `${tset.sub} grid at ${grid?.bpm} BPM` : "against the guide vocal"}`}
                      before={timingScore(tBefore)} after={timingScore(tAfter)} stale={tDirty}
                      rows={[
                        { label: "Words found", b: String(tBefore.count), a: String(tAfter.count), better: null },
                        { label: "Typical offset", b: `${tBefore.medianAbsMs.toFixed(1)} ms`, a: `${tAfter.medianAbsMs.toFixed(1)} ms`, better: tAfter.medianAbsMs <= tBefore.medianAbsMs },
                        { label: "Within ±20 ms", b: pct(tBefore.within20), a: pct(tAfter.within20), better: tAfter.within20 >= tBefore.within20 },
                        { label: "Within ±35 ms", b: pct(tBefore.within35), a: pct(tAfter.within35), better: tAfter.within35 >= tBefore.within35 },
                        { label: "Overall placement", b: tBefore.placementMs ? `${fmtMs(tBefore.placementMs)} ${tBefore.placementMs > 0 ? "late" : "early"}` : "on time", a: Math.abs(tAfter.placementMs) < 1 ? "on time" : `${fmtMs(tAfter.placementMs)} ${tAfter.placementMs > 0 ? "late" : "early"}`, better: Math.abs(tAfter.placementMs) <= Math.abs(tBefore.placementMs) },
                      ]} />
                  </Card>
                  <Card>
                    <h2 className="text-lg font-bold mb-1">Where the words land</h2>
                    <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>How early (−) or late (+) each word starts, in ms. The green band is ±20 ms — tight enough to sound locked in.</p>
                    <OffsetHistogram before={tBefore.offsets} after={tDirty ? null : tAfter.offsets} />
                    <Legend items={[{ color: ORIG, label: "Before" }, { color: ROSE, label: "After" }]} />
                    {tset.slipMs !== 0 && <p className="text-xs mt-3">Whole take moved <span className="font-mono" style={{ color: ROSE }}>{fmtMs(tset.slipMs)}</span> ({tset.slipMs > 0 ? "later" : "earlier"}) before tightening.</p>}
                  </Card>
                </div>

                <Card>
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <h2 className="text-lg font-bold mr-auto">Fine-tune by hand</h2>
                    <button onClick={reRenderTiming} disabled={!tDirty || !!busy}
                      className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: ROSE, color: "#fff" }}>
                      <Wand2 size={15} />Apply changes
                    </button>
                  </div>
                  <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
                    Each line on the original is a word, coloured by how far off it was (<span style={{ color: GOOD }}>≤20 ms</span>, <span style={{ color: WARN }}>≤40</span>, <span style={{ color: BAD }}>more</span>).
                    The pink handle is where it will land — drag it. Drag empty space to scroll; Ctrl/⌘ + scroll to zoom.
                  </p>
                  <TimingEditor duration={vocal!.buf.duration} sr={vocal!.buf.sampleRate} original={vocal!.buf.getChannelData(0)} fixed={timed.getChannelData(0)}
                    guide={refMode === "guide" && guide ? guide.buf.getChannelData(0) : null} grid={refMode === "grid" ? grid : null} sub={tset.sub}
                    anchors={anchors} selected={tSel} onSelect={setTSel} onMove={(id, t) => editAnchor(id, { target: t, enabled: true, manual: true })}
                    onSeek={seek} view={tView} onView={setTView} getPos={getPos} playing={!!playing} />
                  <div className="mt-4">{transport}</div>

                  <div className="grid lg:grid-cols-[1fr_1fr] gap-4 mt-5">
                    <div className="rounded-xl p-3 sm:p-4" style={{ backgroundColor: "var(--card)" }}>
                      <div className="flex items-center gap-2 mb-2">
                        <p className="text-sm font-bold mr-auto">{selA ? `Word ${selA.id + 1} of ${anchors.length}` : "No word selected"}</p>
                        <button onClick={() => stepAnchor(-1)} className="w-8 h-8 rounded-lg border flex items-center justify-center" style={{ borderColor: "var(--border)" }} aria-label="Previous word"><ChevronLeft size={15} /></button>
                        <button onClick={() => stepAnchor(1)} className="w-8 h-8 rounded-lg border flex items-center justify-center" style={{ borderColor: "var(--border)" }} aria-label="Next word"><ChevronRight size={15} /></button>
                      </div>
                      {selA ? (
                        <>
                          <p className="text-xs font-mono mb-3" style={{ color: "var(--text-muted)" }}>
                            sung {fmtTime(selA.src)} · was {fmtMs((selA.src - selA.ref) * 1000)} · now lands {fmtMs((selA.target - selA.ref) * 1000)}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {[-10, -1, 1, 10].map(d => (
                              <button key={d} onClick={() => editAnchor(selA.id, { target: selA.target + d / 1000, enabled: true, manual: true })}
                                className="px-2.5 py-1.5 rounded-lg text-xs font-mono border" style={{ borderColor: "var(--border)" }}>{d > 0 ? "+" : "−"}{Math.abs(d)} ms</button>
                            ))}
                            <button onClick={() => editAnchor(selA.id, { target: selA.ref, enabled: true, manual: true })} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: ROSE, color: ROSE }}><Magnet size={12} />Snap</button>
                            <button onClick={() => editAnchor(selA.id, { enabled: !selA.enabled, manual: true, target: selA.enabled ? selA.src + tset.slipMs / 1000 : selA.target })}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: "var(--border)" }}><Power size={12} />{selA.enabled ? "Leave as sung" : "Fix this word"}</button>
                            <button onClick={() => resetAnchor(selA.id)} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: "var(--border)" }}><RotateCcw size={12} />Engine’s choice</button>
                          </div>
                        </>
                      ) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>Click a handle in the editor, or step through the words with the arrows.</p>}
                    </div>
                    <div className="rounded-xl p-3 sm:p-4 flex flex-col gap-3" style={{ backgroundColor: "var(--card)" }}>
                      <Slider label="Overall placement" value={tset.slipMs} min={-150} max={150} step={1} onChange={v => changeTset({ slipMs: v })}
                        display={fmtMs(tset.slipMs)} hint="Slides the whole take; individual words are tightened on top of this." />
                      <div className="flex flex-wrap gap-2 text-xs">
                        <span className="px-2 py-1 rounded-md" style={{ backgroundColor: "var(--surface)" }}>{anchors.filter(a => a.enabled).length} fixed</span>
                        <span className="px-2 py-1 rounded-md" style={{ backgroundColor: "var(--surface)" }}>{outside} left as sung</span>
                        <span className="px-2 py-1 rounded-md" style={{ backgroundColor: "var(--surface)" }}>{manualCount} moved by hand</span>
                        {manualCount > 0 && (
                          <button onClick={() => { if (tRef) { setAnchors(planAnchors(onsets, tRef, tset)); setTDirty(true); } }} className="px-2 py-1 rounded-md border flex items-center gap-1" style={{ borderColor: "var(--border)" }}>
                            <RotateCcw size={11} />Clear hand edits
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </Card>

                <Card className="flex flex-wrap items-center gap-3">
                  <div className="mr-auto min-w-0">
                    <h2 className="text-lg font-bold">Export</h2>
                    <p className="text-xs" style={{ color: "var(--text-muted)" }}>24-bit WAV, same length and start as your take — drop it straight back into your session.</p>
                  </div>
                  <button onClick={() => exportWav("timing")} disabled={tDirty || !!busy} className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border disabled:opacity-40" style={{ borderColor: ROSE, color: ROSE }}>
                    <Download size={15} />Download timing-fixed WAV
                  </button>
                  <button onClick={() => { stop(); setPSource("timed"); resetPitch(); setTab("pitch"); window.scrollTo({ top: 0, behavior: "smooth" }); }} disabled={tDirty || !!busy}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: ROSE, color: "#fff" }}>
                    Tune it next<ArrowRight size={15} />
                  </button>
                </Card>
              </div>
            )}
          </div>
        )}

        {/* ───────────── PITCH ───────────── */}
        {tab === "pitch" && (
          <div className="flex flex-col gap-4">
            <Card>
              <h2 className="text-lg font-bold mb-1">Engine settings</h2>
              <p className="text-xs mb-4" style={{ color: "var(--text-muted)" }}>The key is detected from the vocal itself. Settings change the plan instantly; press Apply to hear it.</p>
              <div className="grid lg:grid-cols-2 gap-5">
                <div className="flex flex-col gap-4">
                  <div>
                    <p className="text-xs font-semibold mb-1.5">Tune</p>
                    <Chips label="Source" value={pSource} onChange={v => { setPSource(v); resetPitch(); }}
                      options={[{ id: "original", label: "The original take" }, ...(timed ? [{ id: "timed" as const, label: "The timing-fixed take" }] : [])]} />
                  </div>
                  <div>
                    <p className="text-xs font-semibold mb-1.5">Key</p>
                    <div className="flex flex-wrap gap-2 items-center">
                      <select value={keyAuto ? "auto" : String(tonic)} aria-label="Key tonic"
                        onChange={e => { if (e.target.value === "auto") { setKeyAuto(true); if (keyGuess) changeKeyAuto(); } else changeKey(+e.target.value, scale); }}
                        className="px-3 py-2 rounded-lg text-sm border" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)" }}>
                        <option value="auto">Auto{keyGuess ? ` (${NOTES[keyGuess.tonic]} ${keyGuess.scale})` : ""}</option>
                        {NOTES.map((n, i) => <option key={n} value={i}>{n}</option>)}
                      </select>
                      <select value={scale} aria-label="Scale" onChange={e => changeKey(tonic, e.target.value as ScaleId)}
                        className="px-3 py-2 rounded-lg text-sm border" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)" }}>
                        {(Object.keys(SCALES) as ScaleId[]).map(s => <option key={s} value={s}>{SCALES[s].label}</option>)}
                      </select>
                      {track && <span className="text-xs" style={{ color: "var(--text-muted)" }}>Tuning to {NOTES[tonic]} {SCALES[scale].label.toLowerCase()}{keyGuess && keyAuto ? ` · ${Math.round(keyGuess.confidence * 100)}% sure` : ""}</span>}
                    </div>
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <Slider label="Amount" value={tune.amount} min={0} max={1} step={0.05} onChange={v => changeTune({ amount: v })} display={pct(tune.amount)} hint="How far each note is pulled to pitch." />
                  <Slider label="Retune speed" value={tune.speedMs} min={0} max={200} step={5} onChange={v => changeTune({ speedMs: v })}
                    display={tune.speedMs === 0 ? "Instant" : `${tune.speedMs} ms`} hint="0 = hard-tune effect; 30–80 ms = natural." />
                  <Slider label="Flatten vibrato" value={tune.flatten} min={0} max={1} step={0.05} onChange={v => changeTune({ flatten: v })} display={pct(tune.flatten)} hint="0% keeps the singer’s vibrato." />
                  <Slider label="Humanise" value={tune.tolerance} min={0} max={30} step={1} onChange={v => changeTune({ tolerance: v })} display={`±${tune.tolerance} c`} hint="Notes already this close are left alone." />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 mt-5">
                <button onClick={runPitch} disabled={!vocal || !!busy}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50" style={{ backgroundColor: ROSE, color: "#fff" }}>
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />}{tuned ? "Run the engine again" : "Run the Pitch Surgeon"}
                </button>
                {tuned && <span className="text-xs" style={{ color: "var(--text-muted)" }}>Running again re-detects the notes and clears note edits.</span>}
              </div>
            </Card>

            {track && tuned && pBefore && pAfter && curve && (
              <div id="pitch-results" className="flex flex-col gap-4 scroll-mt-4">
                <div className="grid lg:grid-cols-2 gap-4">
                  <Card>
                    <h2 className="text-lg font-bold mb-3">Analysis</h2>
                    <BeforeAfter title={`Pitch accuracy · ${NOTES[tonic]} ${SCALES[scale].label.toLowerCase()} · ${notes.length} notes`}
                      before={pitchScore(pBefore)} after={pitchScore(pAfter)} stale={pDirty}
                      rows={[
                        { label: "Average note off-pitch", b: `${pBefore.meanCents.toFixed(1)} c`, a: `${pAfter.meanCents.toFixed(1)} c`, better: pAfter.meanCents <= pBefore.meanCents },
                        { label: "Notes within ±15 c", b: pct(pBefore.notesIn15), a: pct(pAfter.notesIn15), better: pAfter.notesIn15 >= pBefore.notesIn15 },
                        { label: "Time within ±25 c", b: pct(pBefore.framesIn25), a: pct(pAfter.framesIn25), better: pAfter.framesIn25 >= pBefore.framesIn25 },
                      ]} />
                    <p className="text-[11px] mt-3" style={{ color: "var(--text-muted)" }}>“After” is measured by re-tracking the rendered audio. 100 cents = one semitone; most listeners hear 10–15 c.</p>
                  </Card>
                  <Card>
                    <h2 className="text-lg font-bold mb-1">Notes to check</h2>
                    <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Furthest from their target {pDirty ? "(before)" : "after tuning"}. Click to jump there.</p>
                    <div className="flex flex-col gap-1">
                      {worst.map(w => (
                        <button key={w.id} onClick={() => focusNote(w.id)} className="flex items-center gap-3 text-sm px-2 py-1.5 rounded-lg text-left"
                          style={{ backgroundColor: pSel === w.id ? `${ROSE}1a` : "transparent" }}>
                          <span className="font-mono w-14 shrink-0" style={{ color: "var(--text-muted)" }}>{fmtTime(w.time)}</span>
                          <span className="font-semibold w-10 shrink-0">{noteName(w.target)}</span>
                          <span className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--card)" }}>
                            <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.abs(w.cents) * 2)}%`, backgroundColor: Math.abs(w.cents) <= 15 ? GOOD : Math.abs(w.cents) <= 30 ? WARN : BAD }} />
                          </span>
                          <span className="font-mono text-xs w-14 text-right shrink-0">{w.cents > 0 ? "+" : ""}{w.cents.toFixed(0)} c</span>
                        </button>
                      ))}
                    </div>
                  </Card>
                </div>

                <Card>
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <h2 className="text-lg font-bold mr-auto">Fine-tune by hand</h2>
                    <button onClick={reRenderPitch} disabled={!pDirty || !!busy}
                      className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: ROSE, color: "#fff" }}>
                      <Wand2 size={15} />Apply changes
                    </button>
                  </div>
                  <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
                    Pink blocks are the notes the engine is tuning to; shaded rows are in the key. Drag a block up or down to change its note, or select it for more options.
                  </p>
                  <PitchEditor track={track} planned={curve.out} after={pDirty ? null : afterTrack} notes={notes} allowed={scaleOk}
                    selected={pSel} onSelect={setPSel} onShift={(id, s) => editNote(id, { shift: s })} onSeek={seek}
                    view={pView} onView={setPView} getPos={getPos} playing={!!playing} />
                  <Legend items={[{ color: ORIG, label: "As sung" }, { color: ROSE, label: "Corrected (plan)" }, { color: GOOD, label: "Measured result", dashed: true }]} />
                  <div className="mt-4">{transport}</div>

                  <div className="rounded-xl p-3 sm:p-4 mt-5" style={{ backgroundColor: "var(--card)" }}>
                    {selN ? (
                      <div className="grid md:grid-cols-[1fr_1fr] gap-4 items-start">
                        <div>
                          <p className="text-sm font-bold">Note {selN.id + 1} · {noteName(selN.target + selN.shift)}{selN.shift ? <span style={{ color: WARN }}> (moved {selN.shift > 0 ? "+" : ""}{selN.shift})</span> : null}</p>
                          <p className="text-xs font-mono mt-0.5 mb-3" style={{ color: "var(--text-muted)" }}>
                            {fmtTime(track.times[selN.start])} · {((selN.end - selN.start) * track.hop).toFixed(2)} s · sung {((selN.sung - selN.target - selN.shift) * 100).toFixed(0)} c from target
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            <button onClick={() => editNote(selN.id, { shift: Math.max(-12, selN.shift - 1) })} className="px-2.5 py-1.5 rounded-lg text-xs font-mono border" style={{ borderColor: "var(--border)" }}>−1 semitone</button>
                            <button onClick={() => editNote(selN.id, { shift: Math.min(12, selN.shift + 1) })} className="px-2.5 py-1.5 rounded-lg text-xs font-mono border" style={{ borderColor: "var(--border)" }}>+1 semitone</button>
                            <button onClick={() => editNote(selN.id, { bypass: !selN.bypass })} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1"
                              style={{ borderColor: selN.bypass ? WARN : "var(--border)", color: selN.bypass ? WARN : undefined }}><Power size={12} />{selN.bypass ? "Bypassed — leave as sung" : "Leave as sung"}</button>
                            <button onClick={() => editNote(selN.id, { shift: 0, bypass: false, amount: null })} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: "var(--border)" }}><RotateCcw size={12} />Engine’s choice</button>
                          </div>
                        </div>
                        <Slider label="Amount for this note" value={selN.amount ?? tune.amount} min={0} max={1} step={0.05}
                          onChange={v => editNote(selN.id, { amount: v })} display={selN.amount == null ? `${pct(tune.amount)} (global)` : pct(selN.amount)}
                          hint="Pull this note less (or more) than the rest — useful for slides and expressive notes." />
                      </div>
                    ) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>Click a note block to select it, or pick one from “Notes to check”.</p>}
                  </div>
                </Card>

                <Card className="flex flex-wrap items-center gap-3">
                  <div className="mr-auto min-w-0">
                    <h2 className="text-lg font-bold">Export</h2>
                    <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                      24-bit WAV, same length and start as your take{pSrc === timed && timed ? " — with both timing and pitch fixes" : ""}.
                    </p>
                  </div>
                  <button onClick={() => exportWav("pitch")} disabled={pDirty || !!busy} className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: ROSE, color: "#fff" }}>
                    <Download size={15} />Download {pSrc === timed && timed ? "fixed vocal" : "pitch-fixed WAV"}
                  </button>
                </Card>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );

}

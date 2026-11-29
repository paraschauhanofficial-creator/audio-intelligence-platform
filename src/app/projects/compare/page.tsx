"use client";
/**
 * Mix Doctor — src/app/projects/compare/page.tsx
 *
 * Upload a reference song and your mix; our engines profile both (loudness,
 * true peak, dynamics, tonal balance, stereo image, tempo, key) and the
 * comparison model rates your mix out of 10 with prioritised fixes. Upload a
 * new version of your mix any time for a fresh analysis against the same
 * reference. Everything runs in the browser — no uploads, zero egress.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { GitCompareArrows, Stethoscope, BadgeCheck, History, Upload, Loader2, RefreshCw, Music2, Disc3, ArrowUpRight, ArrowDownRight, Minus, Trash2, Lightbulb } from "lucide-react";
import Navbar from "@/components/Navbar";
import { analyzeTrack, BANDS, WIDTH_BANDS, type TrackProfile } from "@/intelligence/compare/analyze";
import { compareTracks, CATEGORY_LABEL, type Category, type Comparison } from "@/intelligence/compare/compare";
import { industryCheck, INDUSTRY_LABEL, STANDARD_GENRES, type IndustryCategory, type IndustryCheck, type BandGap } from "@/intelligence/compare/industry";
import type { Advice } from "@/intelligence/compare/compare";
import TimelinePanel from "@/components/compare/TimelinePanel";

const ACCENT = "#FF6B4A";
const REF = "#14D8C4";
const MINE = "#00B7FF";
const STORE = "nokashi-compare-v1";
const GENRE_STORE = "nokashi-compare-genre";

interface Attempt { profile: TrackProfile; result: Comparison; /** stable version number (kept when old versions roll off) */ v?: number }
interface Saved { ref: TrackProfile; attempts: Attempt[] }

const fmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`);
const fmtDelta = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(d)}`;
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const scoreColor = (s: number) => (s >= 8 ? "#22C55E" : s >= 6 ? "#F59E0B" : "#EF4444");
const IND = "#F0A500";
const fmtWhen = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(+d) ? "" : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

async function decode(file: File): Promise<AudioBuffer> {
  const ctx = new AudioContext();
  try { return await ctx.decodeAudioData(await file.arrayBuffer()); } finally { ctx.close(); }
}

function DropCard({ label, hint, color, file, profile, onPick, disabled }: {
  label: string; hint: string; color: string; file: File | null; profile: TrackProfile | null; onPick: (f: File) => void; disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const name = file?.name ?? profile?.name;
  return (
    <div
      onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f && !disabled) onPick(f); }}
      onClick={() => !disabled && input.current?.click()}
      className="rounded-2xl p-4 sm:p-5 cursor-pointer transition border-2 border-dashed flex items-center gap-4 min-w-0"
      style={{ borderColor: over || name ? color : "var(--border)", backgroundColor: over ? `${color}12` : "var(--surface)", opacity: disabled ? 0.6 : 1 }}
      role="button" tabIndex={0} aria-label={`Choose ${label}`}>
      <input ref={input} type="file" accept="audio/*,.wav,.mp3,.flac,.aiff,.aif,.m4a,.ogg" className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ""; }} />
      <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: `${color}20`, color }}>
        {label.startsWith("Reference") ? <Disc3 size={22} /> : <Music2 size={22} />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color }}>{label}</p>
        <p className="text-sm font-semibold truncate">{name ?? "Drop a file or click to choose"}</p>
        <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>
          {profile ? `${fmtTime(profile.duration)} · ${fmt(profile.integrated)} LUFS${profile.tempo ? ` · ${profile.tempo} BPM` : ""}${profile.key ? ` · ${profile.key}` : ""}` : hint}
        </p>
      </div>
      <Upload size={16} style={{ color: "var(--text-muted)" }} className="shrink-0" />
    </div>
  );
}

function Ring({ value, small = false }: { value: number; small?: boolean }) {
  const r = 52, c = 2 * Math.PI * r, col = scoreColor(value);
  return (
    <svg viewBox="0 0 130 130" className={small ? "w-20 h-20 shrink-0" : "w-32 h-32 sm:w-36 sm:h-36 shrink-0"} role="img" aria-label={`Rating ${value} out of 10`}>
      <circle cx="65" cy="65" r={r} fill="none" stroke="var(--border)" strokeWidth="10" />
      <circle cx="65" cy="65" r={r} fill="none" stroke={col} strokeWidth="10" strokeLinecap="round"
        strokeDasharray={`${(value / 10) * c} ${c}`} transform="rotate(-90 65 65)" />
      <text x="65" y="66" textAnchor="middle" fontSize="32" fontWeight="700" fill="var(--text)">{value.toFixed(1)}</text>
      <text x="65" y="88" textAnchor="middle" fontSize="12" fill="var(--text-muted)">out of 10</text>
    </svg>
  );
}

/** Grouped bars: reference vs mine per band (level-matched dB). */
function BandChart({ refVals: ref, mine, keys, labels, unit, floor = -40 }: {
  refVals: Record<string, number>; mine: Record<string, number>; keys: string[]; labels: string[]; unit: string; floor?: number;
}) {
  const vals = keys.flatMap(k => [Math.max(floor, ref[k]), Math.max(floor, mine[k])]);
  const lo = Math.min(...vals) - 2, hi = Math.max(...vals) + 2;
  const W = 640, H = 220, padL = 34, padB = 40, bw = (W - padL) / keys.length;
  const y = (v: number) => 8 + (1 - (Math.max(floor, v) - lo) / (hi - lo)) * (H - padB - 8);
  const ticks = 4, step = (hi - lo) / ticks;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Reference versus your mix by frequency band">
      {Array.from({ length: ticks + 1 }, (_, i) => lo + i * step).map(t => (
        <g key={t}><line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth="1" />
          <text x={padL - 4} y={y(t) + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)">{Math.round(t)}</text></g>
      ))}
      {keys.map((k, i) => {
        const x = padL + i * bw, d = mine[k] - ref[k];
        return (
          <g key={k}>
            <rect x={x + bw * 0.14} y={y(ref[k])} width={bw * 0.34} height={H - padB - y(ref[k])} rx="2" fill={REF} opacity="0.85" />
            <rect x={x + bw * 0.52} y={y(mine[k])} width={bw * 0.34} height={H - padB - y(mine[k])} rx="2" fill={MINE} opacity="0.85" />
            <text x={x + bw / 2} y={H - padB + 14} textAnchor="middle" fontSize="10" fill="var(--text-muted)">{labels[i]}</text>
            <text x={x + bw / 2} y={H - padB + 28} textAnchor="middle" fontSize="10" fontWeight="600"
              fill={Math.abs(d) < 1 ? "#22C55E" : Math.abs(d) < 2.5 ? "#F59E0B" : "#EF4444"}>{fmtDelta(d)}{unit}</text>
          </g>
        );
      })}
    </svg>
  );
}

function LoudnessCurves({ refTrack: ref, mine }: { refTrack: TrackProfile; mine: TrackProfile }) {
  const all = [...ref.stCurve, ...mine.stCurve].filter(Number.isFinite);
  const lo = all.length ? Math.max(-60, Math.floor((Math.min(...all) - 3) / 3) * 3) : -40;
  const hi = all.length ? Math.min(0, Math.ceil((Math.max(...all) + 2) / 3) * 3) : 0;
  const W = 640, H = 180;
  const path = (c: number[]) => c.map((v, i) => `${i ? "L" : "M"}${(i / Math.max(1, c.length - 1)) * W},${(1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * H}`).join(" ");
  const clean = (c: number[]) => c.map(v => (Number.isFinite(v) ? v : lo));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Short-term loudness over the song, reference and your mix">
      {Array.from({ length: 5 }, (_, i) => Math.round(hi - ((hi - lo) * (i + 0.5)) / 5)).map(t => <g key={t}><line x1="0" x2={W} y1={(1 - (t - lo) / (hi - lo)) * H} y2={(1 - (t - lo) / (hi - lo)) * H} stroke="var(--border)" />
        <text x="2" y={(1 - (t - lo) / (hi - lo)) * H - 2} fontSize="10" fill="var(--text-muted)">{t}</text></g>)}
      <path d={path(clean(ref.stCurve))} fill="none" stroke={REF} strokeWidth="2" />
      <path d={path(clean(mine.stCurve))} fill="none" stroke={MINE} strokeWidth="2" />
    </svg>
  );
}

/** Frequency bands: the standard's window (green), your mix (marker), how much EQ each band needs. */
function StandardsChart({ gaps, refGaps }: { gaps: BandGap[]; refGaps?: BandGap[] }) {
  const vals = gaps.flatMap(g => [g.target - g.tol, g.target + g.tol, Math.max(-45, g.mine)]).concat(refGaps?.map(g => Math.max(-45, g.mine)) ?? []);
  const lo = Math.floor(Math.min(...vals) / 5) * 5 - 2, hi = Math.ceil(Math.max(...vals) / 5) * 5 + 1;
  const W = 700, H = 260, padL = 34, padB = 48, bw = (W - padL) / gaps.length;
  const y = (v: number) => 6 + (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (H - padB - 6);
  const ticks = Array.from({ length: Math.floor((hi - lo) / 5) + 1 }, (_, i) => Math.ceil(lo / 5) * 5 + i * 5).filter(t => t <= hi);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Your energy per frequency band against the industry standard range, with the change each band needs">
      {ticks.map(t => <g key={t}><line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--border)" /><text x={padL - 4} y={y(t) + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)">{t}</text></g>)}
      {/* standard curve */}
      <path d={gaps.map((g, i) => `${i ? "L" : "M"}${padL + (i + 0.5) * bw},${y(g.target)}`).join(" ")} fill="none" stroke="#22C55E" strokeWidth="1.5" strokeDasharray="4 3" opacity="0.8" />
      {gaps.map((g, i) => {
        const cx = padL + (i + 0.5) * bw, ok = g.need === 0, far = Math.abs(g.mine - g.target) > g.tol * 2;
        const col = ok ? "#22C55E" : far ? "#EF4444" : "#F59E0B";
        const r = refGaps?.[i];
        return (
          <g key={g.key}>
            <rect x={cx - bw * 0.3} y={y(g.target + g.tol)} width={bw * 0.6} height={y(g.target - g.tol) - y(g.target + g.tol)} rx="3" fill="#22C55E" opacity="0.18" />
            {!ok && <line x1={cx} x2={cx} y1={y(g.mine)} y2={y(g.mine + g.need)} stroke={col} strokeWidth="2" markerEnd="url(#arrow)" opacity="0.9" />}
            {r && <line x1={cx - bw * 0.28} x2={cx + bw * 0.28} y1={y(r.mine)} y2={y(r.mine)} stroke={REF} strokeWidth="2" />}
            <circle cx={cx} cy={y(g.mine)} r="5.5" fill={col} stroke="var(--surface)" strokeWidth="2" />
            <text x={cx} y={H - padB + 15} textAnchor="middle" fontSize="10" fill="var(--text-muted)">{g.label.replace("Low bass", "Low").replace("Low mids", "Lo-mid").replace("Upper mids", "Up-mid").replace("Brilliance", "Brill")}</text>
            <text x={cx} y={H - padB + 29} textAnchor="middle" fontSize="10.5" fontWeight="700" fill={col}>{ok ? "OK" : `${g.need > 0 ? "+" : "−"}${Math.abs(g.need).toFixed(1)} dB`}</text>
            <text x={cx} y={H - padB + 42} textAnchor="middle" fontSize="9" fill="var(--text-muted)">{g.range.replace(" Hz", "").replace(" kHz", "k")}</text>
          </g>
        );
      })}
      <defs><marker id="arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--text-muted)" /></marker></defs>
    </svg>
  );
}

/** Loudness: where the standard sits and where your mix is, with the gain needed. */
function LoudnessScale({ mine, refV, lo, hi, target, need, genre }: { mine: number; refV?: number; lo: number; hi: number; target: number; need: number; genre: string }) {
  const min = -24, max = -4, pos = (v: number) => `${Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100))}%`;
  const inside = mine >= lo && mine <= hi;
  const col = inside ? "#22C55E" : Math.abs(need) > 4 ? "#EF4444" : "#F59E0B";
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-2">
        <span className="text-sm font-semibold">Integrated loudness</span>
        <span className="text-xs" style={{ color: "var(--text-muted)" }}>{genre} standard {lo} … {hi} LUFS · target {target}</span>
        <span className="text-sm font-mono ml-auto" style={{ color: col }}>
          {fmt(mine)} LUFS → {Math.abs(need) < 0.3 ? "on target" : `${need > 0 ? "+" : "−"}${Math.abs(need).toFixed(1)} dB needed`}
        </span>
      </div>
      <div className="relative h-3 rounded-full" style={{ backgroundColor: "var(--card)" }}>
        <div className="absolute top-0 bottom-0 rounded-full" style={{ left: pos(lo), width: `calc(${pos(hi)} - ${pos(lo)})`, backgroundColor: "#22C55E", opacity: 0.3 }} />
        <div className="absolute -top-1 w-0.5 h-5" style={{ left: pos(target), backgroundColor: "#22C55E" }} title={`Target ${target} LUFS`} />
        <div className="absolute -top-1 w-0.5 h-5" style={{ left: pos(-14), backgroundColor: "var(--text-muted)", opacity: 0.6 }} title="Streaming normalisation (−14 LUFS)" />
        {refV != null && <div className="absolute -top-1.5 w-1 h-6 rounded" style={{ left: pos(refV), backgroundColor: REF }} title={`Reference ${fmt(refV)} LUFS`} />}
        <div className="absolute -top-1.5 w-4 h-6 rounded-sm -translate-x-1/2 border-2" style={{ left: pos(mine), backgroundColor: col, borderColor: "var(--surface)" }} />
      </div>
      <div className="relative h-4 text-[10px] font-mono mt-1" style={{ color: "var(--text-muted)" }}>
        {[-24, -20, -16, -14, -12, -8, -4].map(t => <span key={t} className="absolute -translate-x-1/2" style={{ left: pos(t) }}>{t}</span>)}
      </div>
    </div>
  );
}

function AdviceList({ items, empty }: { items: Advice[]; empty: string }) {
  if (!items.length) return <p className="text-sm">{empty}</p>;
  return (
    <ol className="flex flex-col gap-3">
      {items.map((a, i) => (
        <li key={i} className="rounded-xl p-3 sm:p-4" style={{ backgroundColor: "var(--card)", borderLeft: `3px solid ${a.severity === "high" ? "#EF4444" : a.severity === "medium" ? "#F59E0B" : "#22C55E"}` }}>
          <div className="flex items-start gap-2 flex-wrap">
            <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded" style={{ backgroundColor: "var(--surface)", color: "var(--text-muted)" }}>{CATEGORY_LABEL[a.category]}</span>
            <span className="text-sm font-semibold flex-1 min-w-0">{a.title}</span>
            <span className="text-[11px] font-mono" style={{ color: "#22C55E" }}>+{a.gain.toFixed(1)}</span>
          </div>
          <p className="text-xs mt-1.5" style={{ color: "var(--text-muted)" }}>{a.detail}</p>
          <p className="text-sm mt-1.5"><span className="font-semibold" style={{ color: ACCENT }}>Do: </span>{a.action}</p>
        </li>
      ))}
    </ol>
  );
}

/** One industry measure: shaded commercial range, your marker, reference tick. */
function Gauge({ c, refCheck }: { c: IndustryCheck; refCheck?: IndustryCheck }) {
  const span = c.max - c.min, pos = (v: number) => `${Math.max(0, Math.min(100, ((v - c.min) / span) * 100))}%`;
  const col = c.status === "in" ? "#22C55E" : c.status === "near" ? "#F59E0B" : "#EF4444";
  const isBool = c.label.startsWith("Mono low end");
  const show = (v: number) => (isBool ? (v ? "Yes" : "No") : `${fmt(v, c.unit === "" ? 2 : 1)}${c.unit ? ` ${c.unit}` : ""}`);
  return (
    <div className="rounded-xl p-3" style={{ backgroundColor: "var(--card)" }}>
      <div className="flex items-baseline gap-2 mb-2">
        <span className="text-sm font-semibold flex-1 min-w-0 truncate">{c.label}</span>
        <span className="text-sm font-mono" style={{ color: col }}>{show(c.value)}</span>
      </div>
      {!isBool && (
        <div className="relative h-2 rounded-full mb-1" style={{ backgroundColor: "var(--surface)" }}>
          <div className="absolute top-0 bottom-0 rounded-full" style={{ left: pos(c.lo), width: `calc(${pos(c.hi)} - ${pos(c.lo)})`, backgroundColor: "#22C55E", opacity: 0.35 }} />
          {refCheck && <div className="absolute -top-1 w-0.5 h-4 rounded" style={{ left: pos(refCheck.value), backgroundColor: REF }} title={`Reference: ${show(refCheck.value)}`} />}
          <div className="absolute -top-1 w-3 h-4 rounded-sm -translate-x-1/2 border-2" style={{ left: pos(c.value), backgroundColor: col, borderColor: "var(--surface)" }} />
        </div>
      )}
      {!isBool && <div className="flex justify-between text-[10px] font-mono mb-1.5" style={{ color: "var(--text-muted)" }}>
        <span>{c.min}</span><span>standard {c.lo} … {c.hi}{c.unit ? ` ${c.unit}` : ""}</span><span>{c.max}</span>
      </div>}
      <p className="text-xs" style={{ color: "var(--text-muted)" }}>{c.note}</p>
    </div>
  );
}

export default function ComparePage() {
  const router = useRouter();
  const [refFile, setRefFile] = useState<File | null>(null);
  const [mixFile, setMixFile] = useState<File | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const reupload = useRef<HTMLInputElement>(null);
  // which version is on screen (null = the newest)
  const [viewIdx, setViewIdx] = useState<number | null>(null);
  const [genre, setGenre] = useState("other");
  const [fixTab, setFixTab] = useState<"reference" | "standards">("reference");

  useEffect(() => {
    try { const raw = localStorage.getItem(STORE); if (raw) setSaved(JSON.parse(raw)); } catch { /* ignore */ } // eslint-disable-line react-hooks/set-state-in-effect
    try { const g = localStorage.getItem(GENRE_STORE); if (g) setGenre(g); } catch { /* ignore */ }
  }, []);
  const persist = (s: Saved | null) => {
    setSaved(s);
    try { if (s) localStorage.setItem(STORE, JSON.stringify(s)); else localStorage.removeItem(STORE); } catch { /* quota */ }
  };

  const ref = saved?.ref ?? null;
  const attempts = saved?.attempts ?? [];
  const verOf = (a: Attempt, i: number) => a.v ?? i + 1;
  const sel = viewIdx != null && viewIdx < attempts.length ? viewIdx : attempts.length - 1;
  const latest = attempts[sel] ?? null;
  const prev = sel > 0 ? attempts[sel - 1] : null;

  const analyse = async (file: File, label: string) => {
    setBusy(`Analysing ${label}…`);
    const buf = await decode(file);
    return analyzeTrack(buf, file.name, file);
  };

  const run = async (newMix?: File) => {
    setError("");
    try {
      let r = ref;
      if (refFile && (!r || r.name !== refFile.name || newMix === undefined)) r = await analyse(refFile, "the reference");
      if (!r) { setError("Choose a reference song first."); return; }
      const mf = newMix ?? mixFile;
      if (!mf) { setError("Choose your mix."); return; }
      const mine = await analyse(mf, "your mix");
      setBusy("Comparing…");
      const result = compareTracks(r, mine);
      const sameRef = saved?.ref && saved.ref.name === r.name && saved.ref.duration === r.duration;
      const nextV = sameRef && attempts.length ? verOf(attempts[attempts.length - 1], attempts.length - 1) + 1 : 1;
      const list = sameRef ? [...attempts, { profile: mine, result, v: nextV }] : [{ profile: mine, result, v: 1 }];
      persist({ ref: r, attempts: list.slice(-10) });
      setViewIdx(null);
      setRefFile(null); setMixFile(null);
      setTimeout(() => document.getElementById("results")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e: unknown) {
      console.error(e);
      setError(`Couldn't read that file (${e instanceof Error ? e.message : "unknown error"}). Try WAV, MP3, FLAC or M4A.`);
    } finally { setBusy(""); }
  };

  const canRun = !busy && (!!refFile || !!ref) && !!mixFile;
  const L = latest?.profile, R = ref, C = latest?.result;
  const trend = latest && prev ? latest.result.rating - prev.result.rating : null;
  const ind = L ? industryCheck(L, genre) : null, refInd = R ? industryCheck(R, genre) : null;
  const indPrev = prev ? industryCheck(prev.profile, genre) : null;
  const gLabel = STANDARD_GENRES.find(g => g.id === genre)?.label ?? "General";
  const pickGenre = (g: string) => { setGenre(g); try { localStorage.setItem(GENRE_STORE, g); } catch { /* quota */ } };
  const isNewest = sel === attempts.length - 1;
  const selV = latest ? verOf(latest, sel) : 0, prevV = prev ? verOf(prev, sel - 1) : 0, totalV = attempts.length ? verOf(attempts[attempts.length - 1], attempts.length - 1) : 0;

  const rows: { label: string; r: string; m: string; d?: string; good?: boolean | null }[] = L && R ? [
    { label: "Integrated loudness", r: `${fmt(R.integrated)} LUFS`, m: `${fmt(L.integrated)} LUFS`, d: `${fmtDelta(L.integrated - R.integrated)} LU`, good: Math.abs(L.integrated - R.integrated) <= 0.5 },
    { label: "True peak", r: `${fmt(R.truePeak)} dBTP`, m: `${fmt(L.truePeak)} dBTP`, d: fmtDelta(L.truePeak - R.truePeak), good: L.truePeak <= -1 },
    { label: "Loudness range (LRA)", r: `${fmt(R.lra)} LU`, m: `${fmt(L.lra)} LU`, d: R.lra != null && L.lra != null ? fmtDelta(L.lra - R.lra) : undefined, good: R.lra != null && L.lra != null ? Math.abs(L.lra - R.lra) <= 2 : null },
    { label: "Peak-to-loudness (PLR)", r: `${fmt(R.plr)} LU`, m: `${fmt(L.plr)} LU`, d: R.plr != null && L.plr != null ? fmtDelta(L.plr - R.plr) : undefined, good: R.plr != null && L.plr != null ? Math.abs(L.plr - R.plr) <= 1.5 : null },
    { label: "Punch (PSR)", r: `${fmt(R.psr)} LU`, m: `${fmt(L.psr)} LU`, d: R.psr != null && L.psr != null ? fmtDelta(L.psr - R.psr) : undefined, good: R.psr != null && L.psr != null ? Math.abs(L.psr - R.psr) <= 1.5 : null },
    { label: "Crest factor", r: `${fmt(R.crest)} dB`, m: `${fmt(L.crest)} dB`, d: fmtDelta(L.crest - R.crest), good: Math.abs(L.crest - R.crest) <= 2 },
    { label: "Tonal tilt", r: `${fmt(R.tilt)} dB/oct`, m: `${fmt(L.tilt)} dB/oct`, d: fmtDelta(L.tilt - R.tilt), good: Math.abs(L.tilt - R.tilt) <= 0.8 },
    { label: "Brightness (centroid)", r: `${Math.round(R.centroid)} Hz`, m: `${Math.round(L.centroid)} Hz`, d: `${fmtDelta(L.centroid - R.centroid, 0)} Hz`, good: Math.abs(L.centroid - R.centroid) / R.centroid < 0.15 },
    { label: "Stereo width (side/mid)", r: `${fmt(R.width)} dB`, m: `${fmt(L.width)} dB`, d: fmtDelta(L.width - R.width), good: Math.abs(L.width - R.width) <= 3 },
    { label: "Stereo correlation", r: R.correlation.toFixed(2), m: L.correlation.toFixed(2), d: fmtDelta(L.correlation - R.correlation, 2), good: Math.abs(L.correlation - R.correlation) <= 0.15 },
    { label: "Low end mono (< 120 Hz)", r: R.lowMonoOk ? "Yes" : "No", m: L.lowMonoOk ? "Yes" : "No", good: L.lowMonoOk || !R.lowMonoOk },
    { label: "Tempo", r: R.tempo ? `${R.tempo} BPM` : "—", m: L.tempo ? `${L.tempo} BPM` : "—", good: null },
    { label: "Key", r: R.key ?? "—", m: L.key ?? "—", good: null },
    { label: "Length", r: fmtTime(R.duration), m: fmtTime(L.duration), good: null },
  ] : [];

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <div className="relative z-20"><Navbar accentColor={ACCENT} /></div>

      <main className="relative z-10 w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8 md:py-12">
        <div className="mb-6 md:mb-8">
          <div className="flex items-center gap-2 mb-2">
            <Stethoscope size={22} style={{ color: ACCENT }} />
            <h1 className="text-2xl md:text-3xl xl:text-4xl font-bold">Mix Doctor</h1>
          </div>
          <p className="text-sm xl:text-base max-w-3xl" style={{ color: "var(--text-muted)" }}>
            Compare your mix and master with a track you love. You get a rating out of 10, a side-by-side of loudness, dynamics,
            tone and stereo image, and exact fixes to get closer. Both files are analysed right here in your browser — nothing is uploaded.
          </p>
        </div>

        {/* Inputs */}
        <section className="grid md:grid-cols-2 gap-3 md:gap-4 mb-4">
          <DropCard label="Reference song" hint="A released track in the sound you want" color={REF}
            file={refFile} profile={refFile ? null : ref} onPick={f => setRefFile(f)} disabled={!!busy} />
          <DropCard label="Your mix" hint={ref && attempts.length ? `Your next upload becomes version ${totalV + 1}` : "Your mix or master (WAV is best)"} color={MINE}
            file={mixFile} profile={null} onPick={f => setMixFile(f)} disabled={!!busy} />
        </section>
        <div className="flex flex-wrap items-center gap-3 mb-8">
          <button onClick={() => run()} disabled={!canRun}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50"
            style={{ backgroundColor: ACCENT, color: "#111" }}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <GitCompareArrows size={16} />}
            {busy || (ref && !refFile ? "Compare with this reference" : "Compare")}
          </button>
          <label className="flex items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>
            Genre for industry standards
            <select value={genre} onChange={e => pickGenre(e.target.value)} className="px-2.5 py-2 rounded-lg text-xs border font-semibold"
              style={{ borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" }} aria-label="Genre for industry standards">
              {STANDARD_GENRES.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
            </select>
          </label>
          {ref && !busy && (
            <button onClick={() => { if (window.confirm("Clear the reference and your previous results?")) persist(null); }}
              className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg border" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
              <Trash2 size={13} />Start over
            </button>
          )}
          {error && <p className="text-sm" style={{ color: "#EF4444" }}>{error}</p>}
          {!ref && !refFile && <p className="text-xs" style={{ color: "var(--text-muted)" }}>Tip: pick a reference in the same genre and tempo range as your song.</p>}
        </div>

        {/* Results */}
        {L && R && C && (
          <div id="results" className="flex flex-col gap-4 md:gap-5 scroll-mt-4">
            <section className="rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3" style={{ backgroundColor: `${ACCENT}10`, border: `1px solid ${ACCENT}55` }} aria-live="polite">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <History size={18} style={{ color: ACCENT }} className="shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color: ACCENT }}>
                    Now comparing · version {selV} of {totalV}{isNewest ? " (latest upload)" : ""}
                  </p>
                  <p className="text-sm font-semibold truncate"><span style={{ color: MINE }}>{L.name}</span><span style={{ color: "var(--text-muted)" }}> against </span><span style={{ color: REF }}>{R.name}</span></p>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>Uploaded {fmtWhen(L.analysedAt)}{!isNewest && <> · <button className="underline" onClick={() => setViewIdx(null)}>show the latest</button></>}</p>
                </div>
              </div>
              {attempts.length > 1 && (
                <div role="radiogroup" aria-label="Choose a version to view" className="flex flex-wrap gap-1.5">
                  {attempts.map((a, i) => (
                    <button key={i} role="radio" aria-checked={i === sel} onClick={() => setViewIdx(i)} title={a.profile.name}
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold border"
                      style={i === sel ? { backgroundColor: ACCENT, borderColor: ACCENT, color: "#111" } : { borderColor: "var(--border)", color: "var(--text-muted)" }}>
                      V{verOf(a, i)} · {a.result.rating.toFixed(1)}
                    </button>
                  ))}
                </div>
              )}
            </section>
            <section className="rounded-2xl p-4 sm:p-6 grid lg:grid-cols-[auto_1fr] gap-5 items-center" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
              <div className="flex items-center gap-4">
                <Ring value={C.rating} />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color: ACCENT }}>Match to reference · version {selV}</p>
                  <p className="text-base sm:text-lg font-semibold">{C.verdict}</p>
                  {trend != null && (
                    <p className="text-xs flex items-center gap-1 mt-1" style={{ color: trend > 0.05 ? "#22C55E" : trend < -0.05 ? "#EF4444" : "var(--text-muted)" }}>
                      {trend > 0.05 ? <ArrowUpRight size={14} /> : trend < -0.05 ? <ArrowDownRight size={14} /> : <Minus size={14} />}
                      {fmtDelta(trend)} vs version {prevV}
                    </p>
                  )}
                  <input ref={reupload} type="file" accept="audio/*,.wav,.mp3,.flac,.aiff,.aif,.m4a,.ogg" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) run(f); }} />
                  <button onClick={() => reupload.current?.click()} disabled={!!busy}
                    className="mt-3 flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50"
                    style={{ backgroundColor: MINE, color: "#111" }}>
                    {busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
                    Upload a new version of your mix
                  </button>
                </div>
              </div>
              <div className="grid gap-2.5">
                {(Object.keys(CATEGORY_LABEL) as Category[]).map(c => (
                  <div key={c} className="grid grid-cols-[8.5rem_1fr_2.5rem] sm:grid-cols-[10rem_1fr_3rem] items-center gap-3">
                    <span className="text-xs sm:text-sm" style={{ color: "var(--text-muted)" }}>{CATEGORY_LABEL[c]}</span>
                    <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: "var(--card)" }}>
                      <div className="h-full rounded-full" style={{ width: `${C.scores[c] * 10}%`, backgroundColor: scoreColor(C.scores[c]) }} />
                    </div>
                    <span className="text-sm font-mono text-right" style={{ color: scoreColor(C.scores[c]) }}>{C.scores[c].toFixed(1)}</span>
                  </div>
                ))}
              </div>
            </section>

            {ind && (
              <section className="rounded-2xl p-4 sm:p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
                <div className="grid lg:grid-cols-[auto_1fr] gap-5 items-center mb-5">
                  <div className="flex items-center gap-4">
                    <Ring value={ind.rating} />
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold uppercase tracking-[0.16em] flex items-center gap-1.5" style={{ color: IND }}><BadgeCheck size={14} />Industry standard · version {selV}</p>
                      <p className="text-base sm:text-lg font-semibold">{ind.verdict}</p>
                      <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Your track on its own against {genre === "other" ? "commercial release norms" : `${gLabel} release norms`} — no reference needed.</p>
                      {indPrev && (() => { const d = ind.rating - indPrev.rating; return (
                        <p className="text-xs flex items-center gap-1 mt-1" style={{ color: d > 0.05 ? "#22C55E" : d < -0.05 ? "#EF4444" : "var(--text-muted)" }}>
                          {d > 0.05 ? <ArrowUpRight size={14} /> : d < -0.05 ? <ArrowDownRight size={14} /> : <Minus size={14} />}{fmtDelta(d)} vs version {prevV}
                        </p>); })()}
                      {refInd && <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Reference scores <span className="font-mono font-semibold" style={{ color: REF }}>{refInd.rating.toFixed(1)}</span> on the same scale.</p>}
                    </div>
                  </div>
                  <div className="grid gap-2.5">
                    {(Object.keys(INDUSTRY_LABEL) as IndustryCategory[]).map(c => (
                      <div key={c} className="grid grid-cols-[8.5rem_1fr_2.5rem] sm:grid-cols-[10rem_1fr_3rem] items-center gap-3">
                        <span className="text-xs sm:text-sm" style={{ color: "var(--text-muted)" }}>{INDUSTRY_LABEL[c]}</span>
                        <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: "var(--card)" }}>
                          <div className="h-full rounded-full" style={{ width: `${ind.scores[c] * 10}%`, backgroundColor: scoreColor(ind.scores[c]) }} />
                        </div>
                        <span className="text-sm font-mono text-right" style={{ color: scoreColor(ind.scores[c]) }}>{ind.scores[c].toFixed(1)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl p-3 sm:p-4 mb-5" style={{ border: "1px solid var(--border)" }}>
                  <h3 className="text-sm font-bold mb-1">Standard vs your mix</h3>
                  <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
                    Green boxes = where {genre === "other" ? "commercial" : gLabel} releases sit in each frequency band (energy per octave, level-matched on the mids; dashed line = the target).
                    Dot = your mix, teal line = the reference, and the number under each band is the EQ change that lands it in the standard.
                  </p>
                  <LoudnessScale mine={L.integrated} refV={R.integrated} lo={ind.standards.lufs.lo} hi={ind.standards.lufs.hi} target={ind.standards.lufs.target} need={ind.lufsNeed}
                    genre={genre === "other" ? "Commercial" : gLabel} />
                  <div className="mt-4 overflow-x-auto"><div className="min-w-[520px]"><StandardsChart gaps={ind.bandGaps} refGaps={refInd?.bandGaps} /></div></div>
                  <div className="flex flex-wrap gap-4 mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
                    <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: "#22C55E", opacity: 0.35 }} />Standard range</span>
                    <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full" style={{ backgroundColor: "#F59E0B" }} />Your mix</span>
                    <span className="flex items-center gap-1.5"><span className="w-3 h-0.5" style={{ backgroundColor: REF }} />Reference</span>
                  </div>
                </div>
                <h3 className="text-sm font-bold mb-1">Where your track lies</h3>
                <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Green band = where {genre === "other" ? "commercial" : gLabel} releases sit. Coloured marker = your mix; thin teal line = the reference.</p>
                <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {ind.checks.map(c => <Gauge key={c.label} c={c} refCheck={refInd?.checks.find(k => k.label === c.label)} />)}
                </div>
              </section>
            )}

            {/* Fixes */}
            <section className="rounded-2xl p-4 sm:p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
              <div className="flex flex-wrap items-center gap-3 mb-1">
                <h2 className="text-lg font-bold flex items-center gap-2 mr-auto"><Lightbulb size={18} style={{ color: ACCENT }} />What to do next</h2>
                <div role="tablist" aria-label="Aim for" className="flex rounded-xl overflow-hidden border text-xs font-semibold" style={{ borderColor: "var(--border)" }}>
                  <button role="tab" aria-selected={fixTab === "reference"} onClick={() => setFixTab("reference")} className="px-3 py-2"
                    style={fixTab === "reference" ? { backgroundColor: `${REF}22`, color: REF } : { color: "var(--text-muted)" }}>Match the reference · {C.advice.length}</button>
                  <button role="tab" aria-selected={fixTab === "standards"} onClick={() => setFixTab("standards")} className="px-3 py-2"
                    style={fixTab === "standards" ? { backgroundColor: `${IND}22`, color: IND } : { color: "var(--text-muted)" }}>Reach industry standard · {ind?.advice.length ?? 0}</button>
                </div>
              </div>
              <p className="text-xs mb-4" style={{ color: "var(--text-muted)" }}>
                {fixTab === "reference" ? "Moves that bring your mix closer to the reference track." : `Moves that bring your mix inside ${genre === "other" ? "commercial" : gLabel} release standards — useful when the reference itself is unusual.`}
                {" "}Biggest wins first. Settings refer to the NOKASHI DAW controls.
              </p>
              {fixTab === "reference"
                ? <AdviceList items={C.advice} empty="Nothing significant to change — your mix matches the reference on every measure we check." />
                : <AdviceList items={ind?.advice ?? []} empty="Nothing to change — your mix sits inside the industry standard on every measure we check." />}
              <div className="flex flex-wrap gap-2 mt-4">
                <button onClick={() => router.push("/projects/daw")} className="text-xs px-3 py-2 rounded-lg border" style={{ borderColor: "var(--border)" }}>Open the DAW</button>
                <button onClick={() => reupload.current?.click()} className="text-xs px-3 py-2 rounded-lg border" style={{ borderColor: MINE, color: MINE }}>Re-check a new version</button>
              </div>
            </section>

            {/* Side by side */}
            <section className="rounded-2xl p-4 sm:p-6 overflow-x-auto" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
              <h2 className="text-lg font-bold mb-3">Reference vs your mix</h2>
              <table className="w-full text-sm min-w-[520px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                    <th className="py-2 pr-3 font-semibold">Measure</th>
                    <th className="py-2 pr-3 font-semibold" style={{ color: REF }}>Reference</th>
                    <th className="py-2 pr-3 font-semibold" style={{ color: MINE }}>Your mix</th>
                    <th className="py-2 font-semibold">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.label} style={{ borderTop: "1px solid var(--border)" }}>
                      <td className="py-2 pr-3" style={{ color: "var(--text-muted)" }}>{row.label}</td>
                      <td className="py-2 pr-3 font-mono">{row.r}</td>
                      <td className="py-2 pr-3 font-mono">{row.m}</td>
                      <td className="py-2 font-mono" style={{ color: row.good == null ? "var(--text-muted)" : row.good ? "#22C55E" : "#F59E0B" }}>{row.d ?? (row.good == null ? "" : row.good ? "OK" : "Differs")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] mt-3 truncate" style={{ color: "var(--text-muted)" }}>Reference: {R.name} · Your mix: {L.name}</p>
            </section>

            <div className="grid lg:grid-cols-2 gap-4 md:gap-5">
              <section className="rounded-2xl p-4 sm:p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
                <h2 className="text-lg font-bold">Tonal balance</h2>
                <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Level-matched share of energy per octave (dB). The number under each band is your difference.</p>
                <BandChart refVals={R.bands} mine={L.bands} keys={BANDS.map(b => b.key)} labels={["Sub", "Low", "Bass", "Lo-mid", "Body", "Mid", "Up-mid", "Pres", "Brill", "Air"]} unit="" />
                <Legend />
              </section>
              <section className="rounded-2xl p-4 sm:p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
                <h2 className="text-lg font-bold">Stereo image</h2>
                <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Side vs mid energy per range (dB). Higher = wider; the low end should stay low.</p>
                <BandChart refVals={R.widthBands} mine={L.widthBands} keys={WIDTH_BANDS.map(b => b.key)} labels={["Low", "Low mid", "Mid", "High", "Air"]} unit="" floor={-40} />
                <Legend />
              </section>
            </div>

            <section className="rounded-2xl p-4 sm:p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
              <h2 className="text-lg font-bold">Loudness through the song</h2>
              <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Short-term loudness (LUFS), each song stretched to the same width so sections line up.</p>
              <LoudnessCurves refTrack={R} mine={L} />
              <Legend />
            </section>

            <TimelinePanel key={`${selV}-${L.analysedAt}`} mine={L} reference={R} genre={genre} version={selV} mineColor={MINE} refColor={REF} />

            {attempts.length > 1 && (
              <section className="rounded-2xl p-4 sm:p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
                <h2 className="text-lg font-bold mb-3">Your versions</h2>
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] uppercase tracking-wider px-2" style={{ color: "var(--text-muted)" }}>
                    <span className="hidden sm:block w-20 shrink-0">Version</span>
                    <span className="flex items-center gap-1.5"><span className="w-4 h-2 rounded-full" style={{ backgroundColor: REF }} />Match to reference</span>
                    <span className="flex items-center gap-1.5"><span className="w-4 h-2 rounded-full" style={{ backgroundColor: IND }} />Industry standard{genre === "other" ? "" : ` · ${gLabel}`}</span>
                    <span className="hidden sm:block ml-auto w-48">File</span>
                  </div>
                  {attempts.map((a, i) => {
                    const indR = industryCheck(a.profile, genre).rating;
                    const bar = (v: number, color: string, label: string, title: string) => (
                      <div className="flex items-center gap-2" title={title}>
                        <span className="w-8 shrink-0 text-[10px] font-semibold uppercase" style={{ color }}>{label}</span>
                        <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ backgroundColor: "var(--card)" }}>
                          <div className="h-full rounded-full" style={{ width: `${v * 10}%`, backgroundColor: scoreColor(v), boxShadow: `inset 0 0 0 1px ${color}55` }} />
                        </div>
                        <span className="font-mono w-9 text-right text-xs" style={{ color: scoreColor(v) }}>{v.toFixed(1)}</span>
                      </div>
                    );
                    return (
                      <button key={i} onClick={() => setViewIdx(i)} aria-current={i === sel}
                        className="flex items-center gap-3 text-sm text-left rounded-lg px-2 py-2" style={{ backgroundColor: i === sel ? `${ACCENT}18` : "transparent", outline: i === sel ? `1px solid ${ACCENT}66` : "none" }}>
                        <span className="w-16 sm:w-20 shrink-0" style={{ color: i === sel ? ACCENT : "var(--text-muted)" }}>Version {verOf(a, i)}{i === sel ? " ●" : ""}</span>
                        <div className="flex-1 min-w-0 flex flex-col gap-1">
                          {bar(a.result.rating, REF, "Ref", `Match to reference: ${a.result.rating.toFixed(1)} / 10`)}
                          {bar(indR, IND, "Std", `Industry standard (${gLabel}): ${indR.toFixed(1)} / 10`)}
                        </div>
                        <span className="hidden sm:block text-xs truncate w-48" style={{ color: "var(--text-muted)" }}>{a.profile.name}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex gap-4 mt-2 text-xs" style={{ color: "var(--text-muted)" }}>
      <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: REF }} />Reference</span>
      <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: MINE }} />Your mix</span>
    </div>
  );
}

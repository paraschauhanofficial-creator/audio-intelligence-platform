"use client";
/**
 * Match a Reference — src/app/projects/compare/page.tsx
 *
 * Upload a reference song and your mix; our engines profile both (loudness,
 * true peak, dynamics, tonal balance, stereo image, tempo, key) and the
 * comparison model rates your mix out of 10 with prioritised fixes. Upload a
 * new version of your mix any time for a fresh analysis against the same
 * reference. Everything runs in the browser — no uploads, zero egress.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { GitCompareArrows, Upload, Loader2, RefreshCw, Music2, Disc3, ArrowUpRight, ArrowDownRight, Minus, Trash2, Lightbulb } from "lucide-react";
import Navbar from "@/components/Navbar";
import { analyzeTrack, BANDS, WIDTH_BANDS, type TrackProfile } from "@/intelligence/compare/analyze";
import { compareTracks, CATEGORY_LABEL, type Category, type Comparison } from "@/intelligence/compare/compare";

const ACCENT = "#FF6B4A";
const REF = "#14D8C4";
const MINE = "#00B7FF";
const STORE = "nokashi-compare-v1";

interface Attempt { profile: TrackProfile; result: Comparison }
interface Saved { ref: TrackProfile; attempts: Attempt[] }

const fmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`);
const fmtDelta = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(d)}`;
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const scoreColor = (s: number) => (s >= 8 ? "#22C55E" : s >= 6 ? "#F59E0B" : "#EF4444");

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

function Ring({ value }: { value: number }) {
  const r = 52, c = 2 * Math.PI * r, col = scoreColor(value);
  return (
    <svg viewBox="0 0 130 130" className="w-32 h-32 sm:w-36 sm:h-36 shrink-0" role="img" aria-label={`Rating ${value} out of 10`}>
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

export default function ComparePage() {
  const router = useRouter();
  const [refFile, setRefFile] = useState<File | null>(null);
  const [mixFile, setMixFile] = useState<File | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const reupload = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try { const raw = localStorage.getItem(STORE); if (raw) setSaved(JSON.parse(raw)); } catch { /* ignore */ } // eslint-disable-line react-hooks/set-state-in-effect
  }, []);
  const persist = (s: Saved | null) => {
    setSaved(s);
    try { if (s) localStorage.setItem(STORE, JSON.stringify(s)); else localStorage.removeItem(STORE); } catch { /* quota */ }
  };

  const ref = saved?.ref ?? null;
  const attempts = saved?.attempts ?? [];
  const latest = attempts[attempts.length - 1] ?? null;
  const prev = attempts.length > 1 ? attempts[attempts.length - 2] : null;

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
      const list = sameRef ? [...attempts, { profile: mine, result }] : [{ profile: mine, result }];
      persist({ ref: r, attempts: list.slice(-10) });
      setRefFile(null); setMixFile(null);
      setTimeout(() => document.getElementById("results")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e: any) {
      console.error(e);
      setError(`Couldn't read that file (${e?.message ?? "unknown error"}). Try WAV, MP3, FLAC or M4A.`);
    } finally { setBusy(""); }
  };

  const canRun = !busy && (!!refFile || !!ref) && !!mixFile;
  const L = latest?.profile, R = ref, C = latest?.result;
  const trend = latest && prev ? latest.result.rating - prev.result.rating : null;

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
            <GitCompareArrows size={22} style={{ color: ACCENT }} />
            <h1 className="text-2xl md:text-3xl xl:text-4xl font-bold">Match a Reference</h1>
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
          <DropCard label="Your mix" hint="Your mix or master (WAV is best)" color={MINE}
            file={mixFile} profile={null} onPick={f => setMixFile(f)} disabled={!!busy} />
        </section>
        <div className="flex flex-wrap items-center gap-3 mb-8">
          <button onClick={() => run()} disabled={!canRun}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50"
            style={{ backgroundColor: ACCENT, color: "#111" }}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <GitCompareArrows size={16} />}
            {busy || (ref && !refFile ? "Compare with this reference" : "Compare")}
          </button>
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
            <section className="rounded-2xl p-4 sm:p-6 grid lg:grid-cols-[auto_1fr] gap-5 items-center" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
              <div className="flex items-center gap-4">
                <Ring value={C.rating} />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color: ACCENT }}>Your mix · version {attempts.length}</p>
                  <p className="text-base sm:text-lg font-semibold">{C.verdict}</p>
                  {trend != null && (
                    <p className="text-xs flex items-center gap-1 mt-1" style={{ color: trend > 0.05 ? "#22C55E" : trend < -0.05 ? "#EF4444" : "var(--text-muted)" }}>
                      {trend > 0.05 ? <ArrowUpRight size={14} /> : trend < -0.05 ? <ArrowDownRight size={14} /> : <Minus size={14} />}
                      {fmtDelta(trend)} vs version {attempts.length - 1}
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

            {/* Fixes */}
            <section className="rounded-2xl p-4 sm:p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
              <h2 className="text-lg font-bold mb-1 flex items-center gap-2"><Lightbulb size={18} style={{ color: ACCENT }} />How to get closer</h2>
              <p className="text-xs mb-4" style={{ color: "var(--text-muted)" }}>Biggest wins first. Settings refer to the NOKASHI DAW controls.</p>
              {C.advice.length === 0 ? (
                <p className="text-sm">Nothing significant to change — your mix matches the reference on every measure we check.</p>
              ) : (
                <ol className="flex flex-col gap-3">
                  {C.advice.map((a, i) => (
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
              )}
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

            {attempts.length > 1 && (
              <section className="rounded-2xl p-4 sm:p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
                <h2 className="text-lg font-bold mb-3">Your versions</h2>
                <div className="flex flex-col gap-2">
                  {attempts.map((a, i) => (
                    <div key={i} className="flex items-center gap-3 text-sm">
                      <span className="w-20 shrink-0" style={{ color: "var(--text-muted)" }}>Version {i + 1}</span>
                      <div className="flex-1 h-2 rounded-full overflow-hidden" style={{ backgroundColor: "var(--card)" }}>
                        <div className="h-full rounded-full" style={{ width: `${a.result.rating * 10}%`, backgroundColor: scoreColor(a.result.rating) }} />
                      </div>
                      <span className="font-mono w-10 text-right" style={{ color: scoreColor(a.result.rating) }}>{a.result.rating.toFixed(1)}</span>
                      <span className="hidden sm:block text-xs truncate w-48" style={{ color: "var(--text-muted)" }}>{a.profile.name}</span>
                    </div>
                  ))}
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

"use client";
/**
 * Mix Doctor — track timeline: waveform coloured by how busy each moment is,
 * heat rows for busyness, mud, dullness, harshness, boom, buried kick and
 * clarity along the song, and time-stamped tips. Reads the stored timeline of
 * a profile (no audio needed) against the selected genre's standard curve.
 */
import { useState } from "react";
import { Activity, Lightbulb, MapPin } from "lucide-react";
import type { TrackProfile } from "@/intelligence/compare/analyze";
import { timelineInsights, fmtT, type TimelineRows, type Tip } from "@/intelligence/compare/timeline";
import { standardsFor } from "@/intelligence/compare/industry";

const ROWS: { key: keyof TimelineRows; label: string; hint: string; color: string }[] = [
  { key: "busy", label: "Busy", hint: "Lightest → busiest moments (relative to this song)", color: "" },
  { key: "mud", label: "Mud", hint: "Too much 160–640 Hz", color: "#D97706" },
  { key: "dull", label: "Dull", hint: "Missing 5–20 kHz", color: "#A5B4FC" },
  { key: "harsh", label: "Harsh", hint: "Too much 1.2–10 kHz", color: "#F43F5E" },
  { key: "boom", label: "Boomy", hint: "Too much below 160 Hz", color: "#8B5CF6" },
  { key: "kick", label: "Kick vs bass", hint: "Kick losing punch under the bass", color: "#F59E0B" },
  { key: "clarity", label: "Clarity", hint: "Brighter green = clearer", color: "#22C55E" },
];

/** light (cool blue) → busy (red) */
function heat(v: number) {
  const stops = [[56, 189, 248], [163, 230, 53], [249, 115, 22], [239, 68, 68]];
  const p = Math.max(0, Math.min(1, v)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(p)), f = p - i;
  const c = stops[i].map((a, k) => Math.round(a + (stops[i + 1][k] - a) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

const TIP_COLOR: Record<Tip["kind"], string> = { mud: "#D97706", dull: "#A5B4FC", harsh: "#F43F5E", boom: "#8B5CF6", kick: "#F59E0B", busy: "#F97316", clear: "#22C55E", light: "#38BDF8" };

export default function TimelinePanel({ mine, reference, genre, version, mineColor, refColor }: {
  mine: TrackProfile; reference: TrackProfile | null; genre: string; version: number; mineColor: string; refColor: string;
}) {
  const [which, setWhich] = useState<"mine" | "ref">("mine");
  const [hover, setHover] = useState<number | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const p = which === "ref" && reference ? reference : mine;
  const tl = p.timeline;

  const head = (
    <div className="flex flex-wrap items-center gap-3 mb-1">
      <h2 className="text-lg font-bold flex items-center gap-2 mr-auto"><Activity size={18} style={{ color: mineColor }} />Track timeline</h2>
      {reference?.timeline && (
        <div role="radiogroup" aria-label="Track" className="flex rounded-xl overflow-hidden border text-xs font-semibold" style={{ borderColor: "var(--border)" }}>
          <button role="radio" aria-checked={which === "mine"} onClick={() => { setWhich("mine"); setFocus(null); }} className="px-3 py-1.5" style={which === "mine" ? { backgroundColor: `${mineColor}22`, color: mineColor } : { color: "var(--text-muted)" }}>Your mix · v{version}</button>
          <button role="radio" aria-checked={which === "ref"} onClick={() => { setWhich("ref"); setFocus(null); }} className="px-3 py-1.5" style={which === "ref" ? { backgroundColor: `${refColor}22`, color: refColor } : { color: "var(--text-muted)" }}>Reference</button>
        </div>
      )}
    </div>
  );
  const card = { backgroundColor: "var(--surface)", borderWidth: 1, borderStyle: "solid", borderColor: "var(--border)" } as const;  // longhands: panels override borderColor
  if (!tl) {
    return (
      <section className="rounded-2xl p-4 sm:p-6" style={card}>
        {head}
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>This {which === "ref" ? "reference" : "version"} was analysed before the timeline existed — upload it again to see where it gets busy, muddy, dull or harsh.</p>
      </section>
    );
  }

  const ins = timelineInsights(tl, standardsFor(genre));
  const n = tl.rms.length, W = 1000, cellW = W / n;
  const segAt = (t: number) => Math.max(0, Math.min(n - 1, Math.floor(t / tl.seg)));
  const focusRegions = focus != null ? ins.tips[focus]?.regions ?? [] : [];
  const xOf = (t: number) => (t / tl.duration) * W;
  const hs = hover != null ? segAt(hover) : null;
  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(tl.duration, ((e.clientX - r.left) / r.width) * tl.duration)));
  };
  const overlay = (h: number) => (
    <>
      {focusRegions.map((r, i) => <rect key={i} x={xOf(r.start)} y={0} width={Math.max(2, xOf(r.end) - xOf(r.start))} height={h} fill="var(--text)" opacity="0.12" />)}
      {hover != null && <line x1={xOf(hover)} x2={xOf(hover)} y1={0} y2={h} stroke="var(--text)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
    </>
  );
  const marks = [
    ins.busiest && { at: ins.busiest, label: "Busiest", color: "#EF4444" },
    ins.lightest && { at: ins.lightest, label: "Lightest", color: "#38BDF8" },
    ins.clearest && { at: ins.clearest, label: "Clearest", color: "#22C55E" },
  ].filter(Boolean) as { at: { start: number; end: number }; label: string; color: string }[];
  const ticks = Array.from({ length: 7 }, (_, i) => (tl.duration * i) / 6);
  // stack marker labels that would overlap
  const placed: (typeof marks[number] & { x: number; lane: number })[] = [];
  for (const m of [...marks].sort((a, b) => a.at.start - b.at.start)) {
    const x = (m.at.start + m.at.end) / 2 / tl.duration;
    let lane = 0;
    while (placed.some(q => q.lane === lane && Math.abs(q.x - x) < 0.2)) lane++;
    placed.push({ ...m, x: Math.min(0.96, Math.max(0.04, x)), lane });
  }
  const P = tl.waveMax.length;

  return (
    <section className="rounded-2xl p-4 sm:p-6" style={card}>
      {head}
      <p className="text-xs mb-4" style={{ color: "var(--text-muted)" }}>
        The whole song, left to right. The waveform is coloured from <span style={{ color: heat(0) }}>lightest</span> to <span style={{ color: heat(1) }}>busiest</span>; the rows below light up where
        the mix drifts from the {genre === "other" ? "commercial" : standardsFor(genre).genre.label} standard. Hover to read a moment; click a tip to highlight where it happens.
      </p>

      <div className="grid grid-cols-[4.75rem_1fr] sm:grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 items-center">
        {/* markers */}
        <span />
        <div className="relative" style={{ height: `${Math.max(1, ...placed.map(m => m.lane + 1)) * 16}px` }}>
          {placed.map(m => (
            <span key={m.label} className="absolute -translate-x-1/2 flex items-center gap-0.5 text-[10px] font-semibold whitespace-nowrap" style={{ left: `${m.x * 100}%`, top: m.lane * 16, color: m.color }}
              title={`${m.label}: ${fmtT(m.at.start)}–${fmtT(m.at.end)}`}>
              <MapPin size={11} />{m.label}
            </span>
          ))}
        </div>
        {/* waveform */}
        <span className="text-[11px] font-semibold" style={{ color: "var(--text-muted)" }}>Waveform</span>
        <div className="relative" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} 100`} preserveAspectRatio="none" className="w-full h-24 sm:h-28 block rounded-md" style={{ backgroundColor: "var(--card)" }} role="img" aria-label="Waveform of the track coloured by how busy each moment is">
            {tl.waveMax.map((hi, i) => {
              const t = ((i + 0.5) / P) * tl.duration, b = ins.rows.busy[segAt(t)];
              return <line key={i} x1={(i / P) * W} x2={(i / P) * W} y1={50 - Math.min(1, hi) * 48} y2={50 - Math.max(-1, tl.waveMin[i]) * 48} stroke={b == null ? "var(--border)" : heat(b)} strokeWidth={W / P + 0.3} />;
            })}
            {overlay(100)}
          </svg>
        </div>
        {/* heat rows */}
        {ROWS.map(row => (
          <div key={row.key} className="contents">
            <span className="text-[11px] font-semibold leading-tight" title={row.hint}>{row.label}</span>
            <div onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
              <svg viewBox={`0 0 ${W} 10`} preserveAspectRatio="none" className="w-full h-4 block rounded-sm" style={{ backgroundColor: "var(--card)" }} role="img" aria-label={`${row.label}: ${row.hint}`}>
                {ins.rows[row.key].map((v, i) => v == null || (row.key !== "busy" && row.key !== "clarity" && v < 0.05) ? null : (
                  <rect key={i} x={i * cellW} y={0} width={cellW + 0.4} height={10}
                    fill={row.key === "busy" ? heat(v) : row.color} opacity={row.key === "busy" ? 0.95 : row.key === "clarity" ? 0.15 + v * 0.85 : 0.25 + v * 0.75} />
                ))}
                {overlay(10)}
              </svg>
            </div>
          </div>
        ))}
        {/* axis */}
        <span />
        <div className="relative h-4 text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>
          {ticks.map((t, i) => <span key={i} className={`absolute ${i % 2 ? "hidden sm:inline" : ""} ${i === 0 ? "" : i === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${(t / tl.duration) * 100}%` }}>{fmtT(t)}</span>)}
        </div>
      </div>

      {/* hover readout */}
      <div className="mt-2 min-h-[2.25rem] text-xs rounded-lg px-3 py-2 flex flex-wrap gap-x-4 gap-y-1" style={{ backgroundColor: "var(--card)" }} aria-live="polite">
        {hs == null ? <span style={{ color: "var(--text-muted)" }}>Hover the timeline to read any moment.</span> : (
          <>
            <span className="font-mono font-semibold">{fmtT(hover!)}</span>
            {ins.rows.busy[hs] == null ? <span style={{ color: "var(--text-muted)" }}>silence</span> : (
              <>
                <span>Busy <b className="font-mono">{Math.round(ins.rows.busy[hs]! * 100)}%</b></span>
                {ROWS.slice(1, 6).map(r => (ins.rows[r.key][hs] ?? 0) >= 0.25 && <span key={r.key} style={{ color: r.color }}>{r.label} <b className="font-mono">{Math.round(ins.rows[r.key][hs]! * 100)}%</b></span>)}
                <span style={{ color: "#22C55E" }}>Clarity <b className="font-mono">{Math.round((ins.rows.clarity[hs] ?? 0) * 100)}%</b></span>
                <span style={{ color: "var(--text-muted)" }}>{tl.rms[hs].toFixed(1)} dB RMS</span>
              </>
            )}
          </>
        )}
      </div>

      {/* tips */}
      <h3 className="text-sm font-bold mt-5 mb-2 flex items-center gap-2"><Lightbulb size={16} style={{ color: mineColor }} />What the timeline says {which === "ref" ? "about the reference" : ""}</h3>
      {ins.tips.filter(t => t.kind !== "busy" && t.kind !== "clear").length === 0 && (
        <p className="text-sm mb-3">No muddy, dull, harsh, boomy or buried-kick passages against the standard — nice.</p>
      )}
      <ol className="grid lg:grid-cols-2 gap-3">
        {ins.tips.map((t, i) => (
          <li key={i}>
            <button onClick={() => setFocus(focus === i ? null : i)} className="w-full text-left rounded-xl p-3 sm:p-4 h-full" aria-pressed={focus === i}
              style={{ backgroundColor: focus === i ? `${TIP_COLOR[t.kind]}18` : "var(--card)", borderLeft: `3px solid ${TIP_COLOR[t.kind]}`, outline: focus === i ? `1px solid ${TIP_COLOR[t.kind]}88` : "none" }}>
              <p className="text-sm font-semibold">{t.title}</p>
              <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>{t.detail}</p>
              <ul className="mt-2 flex flex-col gap-1">
                {t.actions.map((a, k) => <li key={k} className="text-xs flex gap-1.5"><span style={{ color: TIP_COLOR[t.kind] }}>•</span><span>{a}</span></li>)}
              </ul>
              <p className="text-[10px] mt-2" style={{ color: "var(--text-muted)" }}>{focus === i ? "Highlighted on the timeline — click again to clear" : "Click to highlight on the timeline"}</p>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

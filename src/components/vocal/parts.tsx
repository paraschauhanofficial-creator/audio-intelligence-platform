"use client";
/** Vocal Surgeon — shared UI parts (cards, sliders, chips, before/after table, offset histogram). */
import { useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, Upload } from "lucide-react";
import { ROSE, GOOD, WARN, BAD, ORIG } from "./Editors";

export interface Loaded { name: string; buf: AudioBuffer; file: File }
export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
export const fmtMs = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(0)} ms`;
export const pct = (v: number) => `${Math.round(v * 100)}%`;
export const scoreCol = (s: number) => (s >= 85 ? GOOD : s >= 65 ? WARN : BAD);

// ─────────────────────────── small UI parts ───────────────────────────
export function DropCard({ label, hint, color, loaded, onPick, disabled, icon, optional, multiple, children }: {
  label: string; hint: string; color: string; loaded: { name: string; buf: AudioBuffer } | null; onPick: (f: File[]) => void; disabled?: boolean; icon: React.ReactNode; optional?: boolean; multiple?: boolean; children?: React.ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const fs = Array.from(e.dataTransfer.files ?? []); if (fs.length && !disabled) onPick(multiple ? fs : fs.slice(0, 1)); }}
      onClick={() => !disabled && input.current?.click()}
      onKeyDown={e => { if ((e.key === "Enter" || e.key === " ") && !disabled) { e.preventDefault(); input.current?.click(); } }}
      className="rounded-2xl p-3.5 sm:p-4 cursor-pointer transition border-2 border-dashed flex items-center gap-3 min-w-0"
      style={{ borderColor: over || loaded ? color : "var(--border)", backgroundColor: over ? `${color}12` : "var(--surface)", opacity: disabled ? 0.6 : 1 }}
      role="button" tabIndex={0} aria-label={`Choose ${label}`}>
      <input ref={input} type="file" multiple={multiple} accept="audio/*,.wav,.mp3,.flac,.aiff,.aif,.m4a,.ogg" className="hidden"
        onChange={e => { const fs = Array.from(e.target.files ?? []); if (fs.length) onPick(fs); e.target.value = ""; }} />
      <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: `${color}20`, color }}>{icon}</div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color }}>{label}{optional && <span className="font-medium normal-case tracking-normal" style={{ color: "var(--text-muted)" }}> · optional</span>}</p>
        <p className="text-sm font-semibold truncate">{loaded?.name ?? "Drop a file or click to choose"}</p>
        <p className="text-xs truncate" style={{ color: "var(--text-muted)" }}>
          {loaded ? `${fmtTime(loaded.buf.duration)} · ${loaded.buf.numberOfChannels === 1 ? "mono" : "stereo"} · ${(loaded.buf.sampleRate / 1000).toFixed(1)} kHz` : hint}
        </p>
        {children}
      </div>
      <Upload size={16} style={{ color: "var(--text-muted)" }} className="shrink-0" />
    </div>
  );
}

export function Slider({ label, value, min, max, step, onChange, display, hint }: {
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

export function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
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

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl p-4 sm:p-5 ${className}`} style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>{children}</section>;
}

export function Stepper({ steps }: { steps: { label: string; done: boolean; active: boolean }[] }) {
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

export function Score({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex flex-col items-center gap-1 min-w-0">
      <span className="text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--text-muted)" }}>{label}</span>
      <span className="text-3xl sm:text-4xl font-bold tabular-nums" style={{ color: value == null ? "var(--text-muted)" : scoreCol(value) }}>{value ?? "—"}</span>
    </div>
  );
}

export function BeforeAfter({ title, before, after, rows, stale }: {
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
export function OffsetHistogram({ before, after }: { before: number[]; after: number[] | null }) {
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

export function Legend({ items }: { items: { color: string; label: string; dashed?: boolean }[] }) {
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


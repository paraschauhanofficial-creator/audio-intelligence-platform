"use client";
// Loudness meter (Youlean-style) — src/components/daw/LoudnessPanel.tsx
// Momentary bar + short-term pointer, integrated / LRA / true peak / PLR / PSR
// readouts, loudness history, industry target presets.

import { useEffect, useRef, useState } from "react";
import { LOUDNESS_TARGETS, type LoudnessReport } from "@/intelligence/loudness/bs1770";
import type { MasterLevel } from "@/intelligence/daw/engine";
import { DAW, fitCanvas, fmtLufs } from "./ui";

const L_MIN = -42, L_MAX = 0;
const yOf = (l: number, H: number) => H - ((Math.max(L_MIN, Math.min(L_MAX, l)) - L_MIN) / (L_MAX - L_MIN)) * H;

function deltaColor(d: number) {
  const a = Math.abs(d);
  return a <= 1 ? DAW.ok : a <= 2.5 ? DAW.warn : DAW.bad;
}

export default function LoudnessPanel({ read, history, target, ceiling, onTarget, onReset, onMeasure, measuring, fullReport, compact = false, genreTarget }: {
  read: () => MasterLevel | null;
  history: () => { st: number[]; m: number[] };
  target: number; ceiling: number;
  onTarget: (lufs: number, tp?: number) => void;
  onReset: () => void;
  onMeasure: () => void; measuring: boolean;
  fullReport: (LoudnessReport & { at: number }) | null;
  compact?: boolean;
  genreTarget?: { lufs: number; label: string };
}) {
  const [lv, setLv] = useState<MasterLevel | null>(null);
  const barRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<HTMLCanvasElement>(null);
  const readRef = useRef(read); const histFn = useRef(history);
  const tgtRef = useRef(target);
  useEffect(() => { readRef.current = read; histFn.current = history; tgtRef.current = target; });

  useEffect(() => {
    const id = setInterval(() => setLv(readRef.current()), 100);
    let raf = 0;
    const tick = () => {
      const v = readRef.current();
      const tgt = tgtRef.current;
      const b = barRef.current;
      if (b) {
        const g = fitCanvas(b);
        if (g) {
          const W = b.width, H = b.height;
          g.fillStyle = DAW.meterBg; g.fillRect(0, 0, W, H);
          // target band ±1 LU
          g.fillStyle = "#22c55e22"; g.fillRect(0, yOf(tgt + 1, H), W, yOf(tgt - 1, H) - yOf(tgt + 1, H));
          if (v && Number.isFinite(v.momentary)) {
            const y = yOf(v.momentary, H), d = v.momentary - tgt;
            g.fillStyle = d > 2.5 ? "#ef4444" : d > 1 ? "#f59e0b" : d >= -1 ? "#22c55e" : "#14D8C4";
            g.fillRect(W * 0.18, y, W * 0.5, H - y);
          }
          if (v && Number.isFinite(v.shortTerm)) {
            const y = yOf(v.shortTerm, H);
            g.fillStyle = "#e5e7eb";
            g.beginPath(); g.moveTo(W * 0.72, y); g.lineTo(W * 0.98, y - W * 0.14); g.lineTo(W * 0.98, y + W * 0.14); g.closePath(); g.fill();
          }
          g.fillStyle = "#ffffff70"; g.fillRect(0, yOf(tgt, H), W, Math.max(1, H * 0.004));
        }
      }
      const hc = histRef.current;
      if (hc) {
        const g = fitCanvas(hc);
        if (g) {
          const W = hc.width, H = hc.height, { st, m } = histFn.current();
          g.fillStyle = DAW.meterBg; g.fillRect(0, 0, W, H);
          g.fillStyle = "#22c55e18"; g.fillRect(0, yOf(tgt + 1, H), W, yOf(tgt - 1, H) - yOf(tgt + 1, H));
          g.fillStyle = "#ffffff14";
          for (let l = -36; l <= 0; l += 6) g.fillRect(0, yOf(l, H), W, 1);
          const n = Math.max(st.length, 1), span = Math.max(600, n); // ≥ 60 s window
          const plot = (arr: number[], col: string, lw: number) => {
            g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
            let started = false;
            const off = span - arr.length;
            for (let i = 0; i < arr.length; i++) {
              const v = arr[i]; if (!Number.isFinite(v)) { started = false; continue; }
              const x = ((i + off) / span) * W, y = yOf(v, H);
              if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
            }
            g.stroke();
          };
          plot(m, "#14D8C455", Math.max(1, W / 600));
          plot(st, "#14D8C4", Math.max(1.5, W / 300));
          g.fillStyle = "#ffffff80"; g.fillRect(0, yOf(tgt, H), W, 1);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { clearInterval(id); cancelAnimationFrame(raf); };
  }, []);

  const I = lv?.integrated ?? -Infinity;
  const dI = Number.isFinite(I) ? I - target : null;
  const tpMax = lv && lv.truePeakMax > -100 ? lv.truePeakMax : -Infinity;
  const plr = Number.isFinite(I) && Number.isFinite(tpMax) ? tpMax - I : null;
  const psr = lv && Number.isFinite(lv.shortTerm) && Number.isFinite(Math.max(lv.tpL, lv.tpR)) ? Math.max(lv.tpL, lv.tpR) - lv.shortTerm : null;
  const preset = LOUDNESS_TARGETS.find(t => t.lufs === target && t.tp === ceiling) ?? LOUDNESS_TARGETS.find(t => t.lufs === target);

  const read_ = ({ k, v, unit, col, big = false }: { k: string; v: string; unit: string; col?: string; big?: boolean }) => (
    <div className="rounded-lg px-2 py-1.5 min-w-0" style={{ background: "#0b0e13", border: "1px solid var(--border)" }}>
      <div className="text-[8px] uppercase tracking-[0.14em] truncate" style={{ color: "var(--text-muted)" }}>{k}</div>
      <div className={`font-mono leading-tight ${big ? "text-2xl" : "text-sm"}`} style={{ color: col ?? "var(--text)" }}>
        {v}<span className="text-[9px] ml-1" style={{ color: "var(--text-muted)" }}>{unit}</span>
      </div>
    </div>
  );

  return (
    <section className="rounded-xl border p-3 flex flex-col gap-2 min-w-0" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Loudness meter">
      <header className="flex items-center gap-2 flex-wrap">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: DAW.master }}>Loudness</h3>
        <span className="text-[9px] px-1.5 py-0.5 rounded border font-mono" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>BS.1770-4 · EBU R128</span>
        <button onClick={onReset} className="ml-auto text-[10px] px-2 py-1 rounded border" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>Reset</button>
      </header>

      <div className="flex gap-2 items-center">
        <label className="text-[9px] uppercase tracking-wider shrink-0" style={{ color: "var(--text-muted)" }}>Target</label>
        <select
          value={preset?.id ?? (genreTarget && genreTarget.lufs === target ? "genre" : "custom")}
          onChange={e => {
            if (e.target.value === "genre" && genreTarget) { onTarget(genreTarget.lufs, -1); return; }
            const t = LOUDNESS_TARGETS.find(x => x.id === e.target.value); if (t) onTarget(t.lufs, t.tp);
          }}
          className="flex-1 min-w-0 text-[11px] rounded-md px-2 py-1 border bg-transparent"
          style={{ borderColor: "var(--border)", color: "var(--text)", background: "var(--card)" }}>
          {LOUDNESS_TARGETS.map(t => <option key={t.id} value={t.id}>{t.lufs} LUFS · {t.label}</option>)}
          {genreTarget && <option value="genre">{genreTarget.lufs} LUFS · {genreTarget.label} commercial loudness</option>}
          {!preset && !(genreTarget && genreTarget.lufs === target) && <option value="custom">{target} LUFS · Custom</option>}
        </select>
        <input type="number" step={0.5} min={-30} max={-5} value={target}
          onChange={e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onTarget(Math.max(-30, Math.min(-5, v))); }}
          className="w-16 text-[11px] font-mono rounded-md px-1.5 py-1 border" aria-label="Custom target LUFS"
          style={{ borderColor: "var(--border)", color: "var(--text)", background: "var(--card)" }} />
      </div>
      {preset?.note ? <p className="text-[10px] -mt-1" style={{ color: "var(--text-muted)" }}>{preset.note}</p>
        : genreTarget && genreTarget.lufs === target ? <p className="text-[10px] -mt-1" style={{ color: "var(--text-muted)" }}>Median loudness of commercial {genreTarget.label} releases. Streaming will turn it down to −14.</p> : null}

      <div className="flex gap-2 min-w-0">
        <div className="flex gap-1 shrink-0">
          <div className="relative w-5 text-[8px] font-mono" style={{ color: "var(--text-muted)", height: compact ? 150 : 190 }}>
            {[0, -6, -12, -18, -24, -30, -36].map(l => (
              <span key={l} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - (l - L_MIN) / (L_MAX - L_MIN)) * 100}%` }}>{l}</span>
            ))}
          </div>
          <canvas ref={barRef} className="rounded" style={{ width: 30, height: compact ? 150 : 190 }} aria-hidden />
        </div>
        <div className="grid grid-cols-2 gap-1.5 flex-1 min-w-0 content-start">
          <div className="col-span-2">
            {read_({k: "Integrated", v: fmtLufs(I), unit: "LUFS", big: true, col: dI == null ? undefined : deltaColor(dI), })}
          </div>
          {read_({k: "Short-term", v: fmtLufs(lv?.shortTerm), unit: "LUFS", })}
          {read_({k: "Momentary", v: fmtLufs(lv?.momentary), unit: "LUFS", })}
          {read_({ k: "Δ to target", v: dI == null ? "—" : `${dI > 0 ? "+" : dI < 0 ? "−" : ""}${Math.abs(dI).toFixed(1)}`, unit: "LU", col: dI == null ? undefined : deltaColor(dI) })}
          {read_({k: "True peak max", v: fmtLufs(tpMax), unit: "dBTP", col: tpMax > ceiling + 0.05 ? DAW.bad : undefined, })}
          {read_({k: "LRA", v: lv?.lra == null ? "—" : lv.lra.toFixed(1), unit: "LU", })}
          {read_({k: "PLR", v: plr == null ? "—" : plr.toFixed(1), unit: "LU", })}
          {read_({k: "M max", v: fmtLufs(lv?.momentaryMax), unit: "LUFS", })}
          {read_({ k: "S max · PSR", v: `${fmtLufs(lv?.shortTermMax)}${psr == null ? "" : ` · ${psr.toFixed(1)}`}`, unit: "" })}
        </div>
      </div>

      <div className="relative">
        <canvas ref={histRef} className="w-full rounded" style={{ height: compact ? 70 : 90 }} aria-label="Loudness history" />
        <span className="absolute top-1 left-2 text-[8px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>Short-term history</span>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={onMeasure} disabled={measuring}
          className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md border disabled:opacity-60"
          style={{ borderColor: DAW.master, color: DAW.master }}>
          {measuring ? "Measuring…" : "Measure full track"}
        </button>
        <span className="text-[10px] leading-tight" style={{ color: "var(--text-muted)" }}>
          {fullReport
            ? <>Export render: <b style={{ color: deltaColor(fullReport.integrated - target) }}>{fmtLufs(fullReport.integrated)} LUFS</b> · TP {fmtLufs(fullReport.truePeakDb)} dBTP · LRA {fullReport.lra?.toFixed(1) ?? "—"} LU</>
            : "Live values cover what has played. Measure renders the whole track exactly as export will."}
        </span>
      </div>
    </section>
  );
}

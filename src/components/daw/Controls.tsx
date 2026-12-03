"use client";
// DAW controls — fader, knob, level meter — src/components/daw/Controls.tsx
// Meters draw on <canvas> from their own rAF loop (no React re-render per frame).

import { useEffect, useId, useRef } from "react";
import { DAW, clamp, dbToFader, dbToMeter, faderToDb, fitCanvas, FADER_MIN_DB, fmtDb } from "./ui";

// ── Fader ───────────────────────────────────────────────────────────────────

const FADER_TICKS = [6, 0, -6, -12, -20, -30, -40, -60];

export function Fader({ value, onChange, aiValue, color = DAW.accent, height = 200, label = "Volume", showScale = true }: {
  value: number; onChange: (db: number) => void; aiValue?: number | null; color?: string; height?: number | string;
  label?: string; showScale?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; p: number; h: number } | null>(null);
  const pos = dbToFader(value);

  const onDown = (e: React.PointerEvent) => {
    const el = ref.current; if (!el) return;
    el.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    const onThumb = Math.abs((1 - pos) * r.height - (e.clientY - r.top)) < 14;
    if (!onThumb) { // click on the track → jump there
      const p = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
      onChange(Math.max(FADER_MIN_DB, Math.round(faderToDb(p) * 10) / 10));
      drag.current = { y: e.clientY, p, h: r.height };
    } else drag.current = { y: e.clientY, p: pos, h: r.height };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const fine = e.shiftKey ? 0.2 : 1;
    const p = clamp(d.p - ((e.clientY - d.y) / d.h) * fine, 0, 1);
    const db = faderToDb(p);
    onChange(Number.isFinite(db) ? Math.round(db * 10) / 10 : FADER_MIN_DB);
  };
  const onUp = () => { drag.current = null; };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.5;
    if (e.key === "ArrowUp") { e.preventDefault(); onChange(Math.min(6, Math.round((value + step) * 10) / 10)); }
    if (e.key === "ArrowDown") { e.preventDefault(); onChange(Math.max(FADER_MIN_DB, Math.round((value - step) * 10) / 10)); }
  };

  return (
    <div className="flex items-stretch gap-1 select-none" style={{ height }}>
      {showScale && (
        <div className="relative w-5 text-[8px] font-mono leading-none" style={{ color: "var(--text-muted)" }}>
          {FADER_TICKS.map(t => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - dbToFader(t)) * 100}%` }}>
              {t > 0 ? `+${t}` : t === -60 ? "∞" : t}
            </span>
          ))}
        </div>
      )}
      <div
        ref={ref} role="slider" tabIndex={0} aria-label={label}
        aria-valuemin={FADER_MIN_DB} aria-valuemax={6} aria-valuenow={value} aria-valuetext={`${fmtDb(value)} dB`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onDoubleClick={() => onChange(aiValue ?? 0)} onKeyDown={onKey}
        className="relative w-7 cursor-ns-resize touch-none outline-none focus-visible:ring-1 rounded"
        style={{ ["--tw-ring-color" as string]: color }}
        title="Drag · Shift = fine · double-click = AI value"
      >
        {/* slot */}
        <div className="absolute left-1/2 -translate-x-1/2 top-0 bottom-0 w-[4px] rounded-full" style={{ background: "var(--fader-slot)", boxShadow: "inset 0 0 0 1px var(--border)" }} />
        {/* unity line */}
        <div className="absolute left-0 right-0 h-px" style={{ top: `${(1 - dbToFader(0)) * 100}%`, background: "var(--text-muted)", opacity: 0.45 }} />
        {/* AI marker */}
        {aiValue != null && Number.isFinite(aiValue) && (
          <div className="absolute -left-0.5 w-2 h-[3px] rounded-sm" title={`AI: ${fmtDb(aiValue)} dB`}
            style={{ top: `calc(${(1 - dbToFader(aiValue)) * 100}% - 1.5px)`, background: DAW.ai }} />
        )}
        {/* cap */}
        <div className="absolute left-1/2 -translate-x-1/2 w-7 h-[22px] rounded-[4px] pointer-events-none"
          style={{
            top: `calc(${(1 - pos) * 100}% - 11px)`,
            background: "var(--fader-cap)",                       // brushed metal: dark or silver (console.css)
            boxShadow: "var(--fader-cap-shadow)",
          }}>
          <div className="absolute left-1 right-1 top-1/2 h-[2px] -translate-y-1/2 rounded" style={{ background: color }} />
        </div>
      </div>
    </div>
  );
}

// ── Knob ────────────────────────────────────────────────────────────────────

export function Knob({ value, min, max, onChange, aiValue, size = 34, color = DAW.accent, label, display, step = 0.01, bipolar = false, log = false }: {
  value: number; min: number; max: number; onChange: (v: number) => void; aiValue?: number | null; size?: number;
  color?: string; label?: string; display?: string; step?: number; bipolar?: boolean; log?: boolean;
}) {
  const drag = useRef<{ y: number; n: number } | null>(null);
  const toN = (v: number) => log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
  const fromN = (n: number) => log ? min * Math.pow(max / min, n) : min + n * (max - min);
  const n = clamp(toN(value), 0, 1);
  const quant = (v: number) => Math.round(v / step) * step;
  const A0 = -135, A1 = 135;
  const ang = A0 + n * (A1 - A0);
  const r = size / 2 - 3, c = size / 2;
  const arc = (a: number, b: number) => {
    const p = (deg: number) => { const t = ((deg - 90) * Math.PI) / 180; return [c + r * Math.cos(t), c + r * Math.sin(t)]; };
    const [x0, y0] = p(a), [x1, y1] = p(b);
    return `M${x0} ${y0} A${r} ${r} 0 ${Math.abs(b - a) > 180 ? 1 : 0} ${b > a ? 1 : 0} ${x1} ${y1}`;
  };
  const zeroAng = bipolar ? A0 + clamp(toN(0), 0, 1) * (A1 - A0) : A0;
  const gid = `kf${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div className="flex flex-col items-center gap-0.5 select-none">
      <svg
        width={size} height={size} role="slider" tabIndex={0} aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
        className="cursor-ns-resize touch-none outline-none"
        onPointerDown={e => { (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { y: e.clientY, n }; }}
        onPointerMove={e => {
          const d = drag.current; if (!d) return;
          const nn = clamp(d.n - (e.clientY - d.y) / (e.shiftKey ? 600 : 160), 0, 1);
          onChange(quant(fromN(nn)));
        }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        onDoubleClick={() => onChange(aiValue ?? (bipolar ? 0 : min))}
        onKeyDown={e => {
          if (e.key === "ArrowUp" || e.key === "ArrowRight") { e.preventDefault(); onChange(quant(fromN(clamp(n + 0.02, 0, 1)))); }
          if (e.key === "ArrowDown" || e.key === "ArrowLeft") { e.preventDefault(); onChange(quant(fromN(clamp(n - 0.02, 0, 1)))); }
        }}
      >
        <title>{`${label ?? ""} ${display ?? value} · double-click = AI value`}</title>
        {/* knob face: dark metal in the dark theme, brushed silver in the light theme (console.css) */}
        <defs>
          <radialGradient id={gid} cx="38%" cy="30%" r="78%">
            <stop offset="0" style={{ stopColor: "var(--knob-hi)" }} />
            <stop offset="1" style={{ stopColor: "var(--knob-lo)" }} />
          </radialGradient>
        </defs>
        <circle cx={c} cy={c} r={r} fill={`url(#${gid})`} style={{ stroke: "var(--knob-rim)" }} />
        <path d={arc(A0, A1)} style={{ stroke: "var(--knob-track)" }} strokeWidth={3} fill="none" strokeLinecap="round" />
        {Math.abs(ang - zeroAng) > 0.5 && (
          <path d={ang > zeroAng ? arc(zeroAng, ang) : arc(ang, zeroAng)} stroke={color} strokeWidth={3} fill="none" strokeLinecap="round" />
        )}
        {aiValue != null && Number.isFinite(aiValue) && (() => {
          const a = ((A0 + clamp(toN(aiValue), 0, 1) * (A1 - A0) - 90) * Math.PI) / 180;
          return <circle cx={c + (r + 0.5) * Math.cos(a)} cy={c + (r + 0.5) * Math.sin(a)} r={1.8} fill={DAW.ai} />;
        })()}
        <line x1={c} y1={c} x2={c + (r - 4) * Math.cos(((ang - 90) * Math.PI) / 180)} y2={c + (r - 4) * Math.sin(((ang - 90) * Math.PI) / 180)}
          style={{ stroke: "var(--knob-pointer)" }} strokeWidth={2} strokeLinecap="round" />
      </svg>
      {label && <span className="text-[8px] uppercase tracking-wider leading-none" style={{ color: "var(--text-muted)" }}>{label}</span>}
      {display != null && <span className="text-[9px] font-mono leading-none" style={{ color }}>{display}</span>}
    </div>
  );
}

// ── Level meter (stereo, peak + RMS + hold) ─────────────────────────────────

export interface MeterReading { l: number; r: number; rl?: number; rr?: number } // dBFS

export function LevelMeter({ read, height = 200, width = 14, clipAt = 0, showScale = false }: {
  read: () => MeterReading; height?: number | string; width?: number; clipAt?: number; showScale?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const readRef = useRef(read);
  useEffect(() => { readRef.current = read; });
  useEffect(() => {
    let raf = 0, last = performance.now();
    const disp = [-120, -120], hold = [-120, -120], holdT = [0, 0];
    let clip = -1e9;
    const tick = (now: number) => {
      const c = ref.current;
      if (c) {
        const g = fitCanvas(c);
        if (g) {
          const dt = Math.min(0.1, (now - last) / 1000);
          const v = readRef.current();
          const vals = [v.l, v.r];
          for (let i = 0; i < 2; i++) {
            // ballistics: instant attack, 24 dB/s release; 1.5 s peak hold
            disp[i] = vals[i] > disp[i] ? vals[i] : Math.max(vals[i], disp[i] - 24 * dt);
            if (vals[i] >= hold[i]) { hold[i] = vals[i]; holdT[i] = now; }
            else if (now - holdT[i] > 1500) hold[i] = Math.max(vals[i], hold[i] - 30 * dt);
            if (vals[i] > clipAt) clip = now;
          }
          const W = c.width, H = c.height, gap = Math.max(1, Math.round(W * 0.12)), bw = (W - gap) / 2;
          g.fillStyle = DAW.meterBg; g.fillRect(0, 0, W, H);
          const grad = g.createLinearGradient(0, H, 0, 0);
          grad.addColorStop(0, "#0f9f7a"); grad.addColorStop(dbToMeter(-18), "#22c55e");
          grad.addColorStop(dbToMeter(-6), "#eab308"); grad.addColorStop(dbToMeter(-1), "#f97316"); grad.addColorStop(dbToMeter(0), "#ef4444"); grad.addColorStop(1, "#ef4444");
          for (let i = 0; i < 2; i++) {
            const x = i * (bw + gap), h = dbToMeter(disp[i]) * H;
            g.fillStyle = grad; g.fillRect(x, H - h, bw, h);
            const rms = i === 0 ? v.rl : v.rr;
            if (rms != null && Number.isFinite(rms)) { g.fillStyle = "#ffffff40"; const rh = dbToMeter(rms) * H; g.fillRect(x, H - rh, bw, Math.max(1, Math.round(H * 0.004))); }
            const hy = H - dbToMeter(hold[i]) * H;
            if (hold[i] > -100) { g.fillStyle = hold[i] > clipAt ? "#ef4444" : "#e5e7eb"; g.fillRect(x, hy, bw, Math.max(1, Math.round(H * 0.006))); }
          }
          // scale ticks
          g.fillStyle = "#ffffff22";
          for (const t of [0, -6, -12, -24, -40]) g.fillRect(0, H - dbToMeter(t) * H, W, 1);
          if (now - clip < 2500) { g.fillStyle = "#ef4444"; g.fillRect(0, 0, W, Math.max(2, Math.round(H * 0.02))); }
          last = now;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clipAt]);
  return (
    <div className="flex items-stretch gap-0.5" style={{ height }}>
      <canvas ref={ref} className="rounded-sm" style={{ width, height: "100%" }} />
      {showScale && (
        <div className="relative w-4 text-[8px] font-mono leading-none" style={{ color: "var(--text-muted)" }}>
          {[6, 0, -6, -12, -24, -40, -60].map(t => (
            <span key={t} className="absolute left-0 -translate-y-1/2" style={{ top: `${(1 - dbToMeter(t)) * 100}%` }}>{t > 0 ? `+${t}` : t}</span>
          ))}
        </div>
      )}
    </div>
  );
}

// ── small toggle button ─────────────────────────────────────────────────────

export function Toggle({ on, onClick, children, color, title, className = "" }: {
  on: boolean; onClick: () => void; children: React.ReactNode; color: string; title?: string; className?: string;
}) {
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={on}
      className={`text-[10px] font-bold leading-none rounded px-1.5 py-1 border transition ${className}`}
      style={on ? { background: color, borderColor: color, color: "#0a0a0a" } : { borderColor: "var(--border)", color: "var(--text-muted)", background: "transparent" }}>
      {children}
    </button>
  );
}

// ── gain-reduction bar (rAF-driven) ─────────────────────────────────────────

export function GrMeter({ read, max = 12, color = DAW.master, label = true, className = "" }: {
  read: () => number; max?: number; color?: string; label?: boolean; className?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const txt = useRef<HTMLSpanElement>(null);
  const fn = useRef(read);
  useEffect(() => { fn.current = read; });
  useEffect(() => {
    let raf = 0, disp = 0;
    const t = () => {
      const gr = Math.max(0, fn.current());
      disp = gr > disp ? gr : Math.max(gr, disp - 0.35);
      if (bar.current) bar.current.style.width = `${Math.min(100, (disp / max) * 100)}%`;
      if (txt.current) txt.current.textContent = disp > 0.05 ? `−${disp.toFixed(1)}` : "0.0";
      raf = requestAnimationFrame(t);
    };
    raf = requestAnimationFrame(t);
    return () => cancelAnimationFrame(raf);
  }, [max]);
  return (
    <div className={`flex items-center gap-1.5 min-w-0 ${className}`} title="Gain reduction (dB)">
      <div className="h-1.5 flex-1 rounded-full overflow-hidden" style={{ background: DAW.meterBg }}>
        <div ref={bar} className="h-full rounded-full" style={{ width: 0, background: color }} />
      </div>
      {label && <span ref={txt} className="text-[9px] font-mono w-7 text-right shrink-0" style={{ color }}>0.0</span>}
    </div>
  );
}

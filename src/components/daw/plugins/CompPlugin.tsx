"use client";
// Compressor — src/components/daw/plugins/CompPlugin.tsx
// Transfer curve (input → output dB) with the live input level riding it,
// gain-reduction history, in / GR / out meters, and every control of the
// nk-comp worklet (incl. parallel mix and sidechain high-pass).

import { useEffect, useRef } from "react";
import type { CompSettings } from "@/intelligence/daw/types";
import { Knob, Toggle } from "../Controls";
import { DAW, clamp, fitCanvas, fmtDb, fmtHz } from "../ui";

const LO = -60;

/** Static gain-computer curve (same maths as the worklet). */
export function compOut(c: CompSettings, x: number): number {
  const T = c.threshold, R = Math.max(1, c.ratio), W = c.knee, slope = 1 / R - 1, d = x - T;
  let gc: number;
  if (2 * d < -W) gc = 0;
  else if (W > 0 && 2 * Math.abs(d) <= W) { const k = d + W / 2; gc = (slope * k * k) / (2 * W); }
  else gc = slope * d;
  const mix = c.mix ?? 1, lin = Math.pow(10, (gc + c.makeup) / 20) * mix + (1 - mix);
  return x + 20 * Math.log10(Math.max(1e-6, lin));
}

export const COMP_PRESETS: { id: string; label: string; c: Partial<CompSettings> }[] = [
  { id: "vocal", label: "Vocal", c: { threshold: -22, ratio: 3.5, attack: 5, release: 90, knee: 6, mix: 1, scHpf: 100 } },
  { id: "drums", label: "Punchy drums", c: { threshold: -18, ratio: 4, attack: 25, release: 80, knee: 3, mix: 1, scHpf: 0 } },
  { id: "bass", label: "Bass control", c: { threshold: -20, ratio: 4, attack: 15, release: 150, knee: 6, mix: 1, scHpf: 0 } },
  { id: "glue", label: "Gentle glue", c: { threshold: -16, ratio: 2, attack: 30, release: 250, knee: 8, mix: 1, scHpf: 90 } },
  { id: "ny", label: "Parallel smash", c: { threshold: -35, ratio: 10, attack: 1, release: 60, knee: 0, mix: 0.35, scHpf: 0 } },
  { id: "level", label: "Leveler", c: { threshold: -24, ratio: 1.8, attack: 60, release: 600, knee: 12, mix: 1, scHpf: 0 } },
];

export function CompPlugin({ c, onChange, readGr, readIn, color, ai, compact = false }: {
  c: CompSettings; onChange: (c: CompSettings) => void; readGr: () => number; readIn: () => number; color: string; ai?: CompSettings | null; compact?: boolean;
}) {
  const set = (p: Partial<CompSettings>) => onChange({ ...c, ...p });
  const curve = useRef<HTMLCanvasElement>(null), hist = useRef<HTMLCanvasElement>(null), meters = useRef<HTMLCanvasElement>(null);
  const live = useRef({ c, readGr, readIn });
  useEffect(() => { live.current = { c, readGr, readIn }; });

  useEffect(() => {
    let raf = 0, gDisp = 0, inDisp = LO, last = performance.now();
    const H: number[] = [];
    const tick = (now: number) => {
      const { c: cs, readGr: rg, readIn: ri } = live.current;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const gr = cs.on ? Math.max(0, rg()) : 0, inp = ri();
      gDisp = gr > gDisp ? gr : Math.max(gr, gDisp - 20 * dt);
      inDisp = inp > inDisp ? inp : Math.max(inp, inDisp - 30 * dt);
      H.push(gr); if (H.length > 240) H.shift();
      // transfer curve
      const cv = curve.current, g = cv && fitCanvas(cv);
      if (cv && g) {
        const W = cv.width, Hh = cv.height, px = (db: number) => ((db - LO) / -LO) * W, py = (db: number) => Hh - ((db - LO) / -LO) * Hh;
        g.fillStyle = DAW.meterBg; g.fillRect(0, 0, W, Hh);
        g.fillStyle = "#ffffff10"; for (let d = -50; d < 0; d += 10) { g.fillRect(px(d), 0, 1, Hh); g.fillRect(0, py(d), W, 1); }
        g.setLineDash([4, 4]); g.strokeStyle = "#ffffff30"; g.beginPath(); g.moveTo(0, Hh); g.lineTo(W, 0); g.stroke(); g.setLineDash([]);
        // threshold + knee zone
        g.fillStyle = `${color}18`; g.fillRect(px(cs.threshold - cs.knee / 2), 0, px(cs.threshold + cs.knee / 2) - px(cs.threshold - cs.knee / 2), Hh);
        g.fillStyle = `${color}aa`; g.fillRect(px(cs.threshold), 0, 1, Hh);
        g.beginPath();
        for (let i = 0; i <= 120; i++) { const x = LO + (i / 120) * -LO, y = compOut(cs, x); const X = px(x), Y = py(clamp(y, LO - 6, 6)); if (i) g.lineTo(X, Y); else g.moveTo(X, Y); }
        g.strokeStyle = cs.on ? color : "#ffffff55"; g.lineWidth = 2 * (W / cv.getBoundingClientRect().width); g.stroke();
        if (cs.on && inDisp > LO) { // the live level riding the curve
          const yv = compOut(cs, inDisp);
          g.beginPath(); g.arc(px(inDisp), py(clamp(yv, LO, 6)), 5 * (W / cv.getBoundingClientRect().width), 0, Math.PI * 2); g.fillStyle = "#fff"; g.fill();
        }
        const f = 9 * (W / cv.getBoundingClientRect().width);
        g.font = `${f}px ui-monospace, monospace`; g.fillStyle = "#ffffff70";
        g.fillText("IN →", W - 4.2 * f, Hh - 0.6 * f); g.fillText("OUT", 0.5 * f, 1.3 * f);
      }
      // GR history
      const hc = hist.current, h = hc && fitCanvas(hc);
      if (hc && h) {
        const W = hc.width, Hh = hc.height, max = 20;
        h.fillStyle = DAW.meterBg; h.fillRect(0, 0, W, Hh);
        h.fillStyle = "#ffffff10"; for (const d of [3, 6, 10, 15]) h.fillRect(0, (d / max) * Hh, W, 1);
        h.beginPath(); h.moveTo(W, 0);
        for (let i = H.length - 1, k = 0; i >= 0; i--, k++) h.lineTo(W - (k / 239) * W, (Math.min(max, H[i]) / max) * Hh);
        h.lineTo(W - ((H.length - 1) / 239) * W, 0); h.closePath(); h.fillStyle = `${color}66`; h.fill();
      }
      // meters: in · GR · out
      const mc = meters.current, m = mc && fitCanvas(mc);
      if (mc && m) {
        const W = mc.width, Hh = mc.height, bw = W / 3 - 4, lv = (db: number) => clamp((db - LO) / -LO, 0, 1);
        m.fillStyle = DAW.meterBg; m.fillRect(0, 0, W, Hh);
        const out = cs.on ? inDisp - gDisp + cs.makeup : inDisp;
        m.fillStyle = "#94A3B8"; m.fillRect(0, Hh * (1 - lv(inDisp)), bw, Hh * lv(inDisp));
        m.fillStyle = color; m.fillRect(W / 3 + 2, 0, bw, Hh * Math.min(1, gDisp / 20));
        m.fillStyle = "#22C55E"; m.fillRect((2 * W) / 3 + 4, Hh * (1 - lv(out)), bw, Hh * lv(out));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [color]);

  const autoGain = () => set({ makeup: Math.round(clamp(-(c.threshold * (1 - 1 / c.ratio)) * 0.35, 0, 12) * 10) / 10 });
  const off = { opacity: c.on ? 1 : 0.5 };
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <Toggle on={c.on} onClick={() => set({ on: !c.on })} color={color} title={c.on ? "Bypass" : "Turn on"}>{c.on ? "ON" : "OFF"}</Toggle>
        {COMP_PRESETS.map(p => (
          <button key={p.id} onClick={() => set({ ...p.c, on: true })} className="h-7 px-2 rounded-md border text-[10px] font-semibold" style={{ borderColor: "var(--border)" }}>{p.label}</button>
        ))}
        {ai && <button onClick={() => onChange({ ...ai })} className="h-7 px-2 rounded-md border text-[10px] ml-auto" style={{ borderColor: DAW.ai, color: DAW.ai }}>AI</button>}
      </div>
      <div className={`grid gap-2 ${compact ? "grid-cols-[1fr_auto]" : "grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto]"}`} style={off}>
        <canvas ref={curve} className="w-full aspect-square rounded-lg" style={{ maxHeight: compact ? 150 : 210 }} aria-label="Compressor transfer curve" />
        {!compact && (
          <div className="flex flex-col gap-1 min-w-0">
            <canvas ref={hist} className="w-full flex-1 rounded-lg" style={{ minHeight: 90 }} aria-label="Gain reduction over time" />
            <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>Gain reduction, last 4 s</p>
          </div>
        )}
        <div className="flex flex-col items-center gap-1">
          <canvas ref={meters} className="rounded" style={{ width: 42, height: compact ? 130 : 180 }} aria-label="Input, gain reduction and output meters" />
          <div className="flex gap-1.5 text-[8px] font-bold" style={{ color: "var(--text-muted)" }}><span>IN</span><span style={{ color }}>GR</span><span style={{ color: "#22C55E" }}>OUT</span></div>
        </div>
      </div>
      <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 justify-items-center" style={off}>
        <Knob label="Thresh" value={c.threshold} min={-60} max={0} step={0.5} color={color} display={`${c.threshold.toFixed(1)}`} aiValue={ai?.threshold} onChange={v => set({ threshold: v })} />
        <Knob label="Ratio" value={c.ratio} min={1} max={20} step={0.1} log color={color} display={`${c.ratio.toFixed(1)}:1`} aiValue={ai?.ratio} onChange={v => set({ ratio: v })} />
        <Knob label="Knee" value={c.knee} min={0} max={24} step={0.5} color={color} display={`${c.knee.toFixed(1)} dB`} aiValue={ai?.knee} onChange={v => set({ knee: v })} />
        <Knob label="Attack" value={c.attack} min={0.1} max={200} step={0.1} log color={color} display={`${c.attack < 10 ? c.attack.toFixed(1) : Math.round(c.attack)} ms`} aiValue={ai?.attack} onChange={v => set({ attack: v })} />
        <Knob label="Release" value={c.release} min={5} max={2000} step={1} log color={color} display={`${Math.round(c.release)} ms`} aiValue={ai?.release} onChange={v => set({ release: v })} />
        <Knob label="Makeup" value={c.makeup} min={-12} max={12} step={0.1} bipolar color={color} display={`${fmtDb(c.makeup)} dB`} aiValue={ai?.makeup} onChange={v => set({ makeup: v })} />
        <Knob label="Mix" value={c.mix ?? 1} min={0} max={1} step={0.01} color={color} display={`${Math.round((c.mix ?? 1) * 100)}%`} aiValue={ai ? ai.mix ?? 1 : null} onChange={v => set({ mix: v })} />
        <Knob label="SC HPF" value={Math.max(20, c.scHpf ?? 0)} min={20} max={500} step={1} log color={color} display={(c.scHpf ?? 0) <= 20 ? "off" : `${fmtHz(c.scHpf ?? 0)} Hz`} aiValue={ai ? Math.max(20, ai.scHpf ?? 0) : null} onChange={v => set({ scHpf: v <= 21 ? 0 : Math.round(v) })} />
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={autoGain} className="h-7 px-2 rounded-md border text-[10px] font-semibold" style={{ borderColor: "var(--border)" }}>Auto makeup</button>
        <p className="text-[10px] flex-1 min-w-[12rem]" style={{ color: "var(--text-muted)" }}>
          The white dot is the signal right now. Mix below 100% blends in the dry signal (parallel compression); SC HPF stops bass from pumping it.
        </p>
      </div>
    </div>
  );
}

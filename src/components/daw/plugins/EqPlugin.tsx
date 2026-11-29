"use client";
// Graphical EQ — src/components/daw/plugins/EqPlugin.tsx
// Pro-Q style: the live spectrum behind, the exact response curve on top
// (computed with the same BiquadFilterNodes the DAW uses), and a draggable
// node per band. Drag = frequency + gain, wheel / pinch = Q (bells),
// double-click a node = reset (filters: on/off). Works for channels and the
// master; adapters map the bands onto ChannelSettings / MasterSettings.

import { useEffect, useMemo, useRef, useState } from "react";
import type { ChannelSettings, MasterSettings } from "@/intelligence/daw/types";
import { FLAT_EQ } from "@/intelligence/daw/types";
import { Knob, Toggle } from "../Controls";
import { DAW, clamp, fitCanvas, fmtDb, fmtHz } from "../ui";

export type BandType = "hp" | "lp" | "lowshelf" | "highshelf" | "bell";
export interface Band { key: string; label: string; type: BandType; freq: number; gain: number; q: number; on: boolean; color: string }
type Patch = Partial<Pick<Band, "freq" | "gain" | "q" | "on">>;

const BAND_COLORS = ["#60A5FA", "#F59E0B", "#F43F5E", "#A78BFA", "#22C55E", "#14D8C4"];
const F_MIN = 20, F_MAX = 20000;
const xOf = (f: number, W: number) => (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * W;
const fOf = (x: number, W: number) => F_MIN * Math.pow(F_MAX / F_MIN, clamp(x / W, 0, 1));

// ── adapters ────────────────────────────────────────────────────────────────
export function channelBands(s: ChannelSettings): Band[] {
  return [
    { key: "hp", label: "High-pass", type: "hp", freq: Math.max(20, s.hpfHz), gain: 0, q: 0.707, on: s.hpfHz > 20, color: BAND_COLORS[0] },
    { key: "low", label: "Low shelf", type: "lowshelf", freq: s.eq.lowFreq, gain: s.eq.lowGain, q: 0.707, on: true, color: BAND_COLORS[1] },
    { key: "lowmid", label: "Low-mid", type: "bell", freq: s.eq.lowMidFreq, gain: s.eq.lowMidGain, q: s.eq.lowMidQ, on: true, color: BAND_COLORS[2] },
    { key: "mid", label: "Mid", type: "bell", freq: s.eq.midFreq, gain: s.eq.midGain, q: s.eq.midQ, on: true, color: BAND_COLORS[3] },
    { key: "high", label: "High shelf", type: "highshelf", freq: s.eq.highFreq, gain: s.eq.highGain, q: 0.707, on: true, color: BAND_COLORS[4] },
    { key: "lp", label: "Low-pass", type: "lp", freq: s.lpfHz ?? 20000, gain: 0, q: 0.707, on: s.lpfHz != null, color: BAND_COLORS[5] },
  ];
}
export function patchChannel(s: ChannelSettings, key: string, p: Patch): ChannelSettings {
  const eq = { ...s.eq };
  switch (key) {
    case "hp": return { ...s, hpfHz: p.on === false ? 20 : Math.round(p.freq ?? (s.hpfHz > 20 ? s.hpfHz : 80)) };
    case "lp": return { ...s, lpfHz: p.on === false ? null : Math.round(p.freq ?? s.lpfHz ?? 12000) };
    case "low": if (p.freq != null) eq.lowFreq = p.freq; if (p.gain != null) eq.lowGain = p.gain; break;
    case "lowmid": if (p.freq != null) eq.lowMidFreq = p.freq; if (p.gain != null) eq.lowMidGain = p.gain; if (p.q != null) eq.lowMidQ = p.q; break;
    case "mid": if (p.freq != null) eq.midFreq = p.freq; if (p.gain != null) eq.midGain = p.gain; if (p.q != null) eq.midQ = p.q; break;
    case "high": if (p.freq != null) eq.highFreq = p.freq; if (p.gain != null) eq.highGain = p.gain; break;
  }
  return { ...s, eq };
}
export const resetChannelEq = (s: ChannelSettings): ChannelSettings => ({ ...s, eq: { ...FLAT_EQ }, hpfHz: 20, lpfHz: null });

export function masterBands(m: MasterSettings): Band[] {
  const on = !m.bypass.eq;
  return [
    { key: "low", label: "Low shelf", type: "lowshelf", freq: m.lowShelfFreq, gain: m.lowShelfGain, q: 0.707, on, color: BAND_COLORS[1] },
    { key: "bell1", label: "Bell 1", type: "bell", freq: m.bell1Freq ?? 350, gain: m.bell1Gain ?? 0, q: m.bell1Q ?? 0.9, on, color: BAND_COLORS[2] },
    { key: "bell2", label: "Bell 2", type: "bell", freq: m.bell2Freq ?? 3000, gain: m.bell2Gain ?? 0, q: m.bell2Q ?? 0.9, on, color: BAND_COLORS[3] },
    { key: "high", label: "High shelf", type: "highshelf", freq: m.highShelfFreq, gain: m.highShelfGain, q: 0.707, on, color: BAND_COLORS[4] },
  ];
}
export function patchMaster(m: MasterSettings, key: string, p: Patch): MasterSettings {
  const n = { ...m };
  if (key === "low") { if (p.freq != null) n.lowShelfFreq = p.freq; if (p.gain != null) n.lowShelfGain = p.gain; }
  if (key === "high") { if (p.freq != null) n.highShelfFreq = p.freq; if (p.gain != null) n.highShelfGain = p.gain; }
  if (key === "bell1") { if (p.freq != null) n.bell1Freq = p.freq; if (p.gain != null) n.bell1Gain = p.gain; if (p.q != null) n.bell1Q = p.q; }
  if (key === "bell2") { if (p.freq != null) n.bell2Freq = p.freq; if (p.gain != null) n.bell2Gain = p.gain; if (p.q != null) n.bell2Q = p.q; }
  return n;
}

// ── exact response, from real BiquadFilterNodes ─────────────────────────────
const N_PTS = 320;
const FREQS = new Float32Array(N_PTS).map((_, i) => F_MIN * Math.pow(F_MAX / F_MIN, i / (N_PTS - 1)));
const ctxCache = new Map<number, OfflineAudioContext>();
function responseDb(bands: Band[], sr: number, bypass: boolean): Float32Array {
  const total = new Float32Array(N_PTS);
  if (bypass || typeof OfflineAudioContext === "undefined") return total;
  let ctx = ctxCache.get(sr);
  if (!ctx) { ctx = new OfflineAudioContext(1, 128, sr); ctxCache.set(sr, ctx); }
  const mag = new Float32Array(N_PTS), ph = new Float32Array(N_PTS);
  for (const b of bands) {
    if (!b.on) continue;
    const f = ctx.createBiquadFilter();
    f.type = b.type === "hp" ? "highpass" : b.type === "lp" ? "lowpass" : b.type === "bell" ? "peaking" : b.type;
    f.frequency.value = Math.min(sr * 0.49, b.freq); f.gain.value = b.gain; f.Q.value = b.type === "bell" ? b.q : 0.707;
    f.getFrequencyResponse(FREQS, mag, ph);
    for (let i = 0; i < N_PTS; i++) total[i] += 20 * Math.log10(Math.max(1e-6, mag[i]));
  }
  return total;
}

export function EqPlugin({ bands, onBand, onReset, sampleRate, readSpectrum, range = 18, bypassed = false, onBypass, aiBands, compact = false }: {
  bands: Band[]; onBand: (key: string, p: Patch) => void; onReset?: () => void; sampleRate: number;
  readSpectrum?: () => { db: Float32Array; sampleRate: number } | null; range?: number; bypassed?: boolean; onBypass?: () => void;
  aiBands?: Band[] | null; compact?: boolean;
}) {
  const [selKey, setSelKey] = useState(bands.find(b => b.type === "bell")?.key ?? bands[0].key);
  const sel = bands.find(b => b.key === selKey) ?? bands[0];
  const curve = useMemo(() => responseDb(bands, sampleRate, bypassed), [bands, sampleRate, bypassed]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ bands, curve, selKey, readSpectrum, range, bypassed });
  useEffect(() => { live.current = { bands, curve, selKey, readSpectrum, range, bypassed }; });
  const H = compact ? 150 : 230;

  // draw loop (spectrum animates while playing; otherwise it's cheap to redraw anyway)
  useEffect(() => {
    let raf = 0; const smooth = new Float32Array(400).fill(-140);
    const draw = () => {
      const c = canvas.current; const g = c && fitCanvas(c);
      if (c && g) {
        const { bands: bs, curve: cv, selKey: sk, readSpectrum: rs, range: R, bypassed: byp } = live.current;
        const W = c.width, Hh = c.height, dpr = W / c.getBoundingClientRect().width;
        const yOf = (db: number) => Hh / 2 - (db / R) * (Hh / 2 - 8 * dpr);
        g.fillStyle = DAW.meterBg; g.fillRect(0, 0, W, Hh);
        // grid
        g.font = `${9 * dpr}px ui-monospace, monospace`; g.fillStyle = "#ffffff55";
        for (const f of [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
          const x = xOf(f, W); g.fillStyle = "#ffffff10"; g.fillRect(x, 0, 1, Hh);
          g.fillStyle = "#ffffff55"; g.fillText(fmtHz(f), x + 3 * dpr, Hh - 4 * dpr);
        }
        for (const d of [-12, -6, 0, 6, 12].filter(v => Math.abs(v) < R)) {
          const y = yOf(d); g.fillStyle = d === 0 ? "#ffffff30" : "#ffffff10"; g.fillRect(0, y, W, 1);
          g.fillStyle = "#ffffff55"; g.fillText(`${d > 0 ? "+" : ""}${d}`, 3 * dpr, y - 2 * dpr);
        }
        // spectrum (post-EQ, what you hear)
        const sp = rs?.();
        if (sp) {
          const nb = sp.db.length, nyq = sp.sampleRate / 2, cols = smooth.length;
          for (let k = 0; k < cols; k++) {
            const f0 = F_MIN * Math.pow(F_MAX / F_MIN, k / cols), f1 = F_MIN * Math.pow(F_MAX / F_MIN, (k + 1) / cols);
            const i0 = Math.max(1, Math.floor((f0 / nyq) * nb)), i1 = Math.min(nb - 1, Math.max(i0, Math.ceil((f1 / nyq) * nb)));
            let m = -140; for (let i = i0; i <= i1; i++) if (sp.db[i] > m) m = sp.db[i];
            smooth[k] = m > smooth[k] ? m : smooth[k] - 1.2;
          }
        } else for (let k = 0; k < smooth.length; k++) smooth[k] = Math.max(-140, smooth[k] - 2);
        g.beginPath(); g.moveTo(0, Hh);
        for (let k = 0; k < smooth.length; k++) { const x = (k / (smooth.length - 1)) * W; const y = Hh - clamp((smooth[k] + 100) / 90, 0, 1) * (Hh - 14 * dpr); g.lineTo(x, y); }
        g.lineTo(W, Hh); g.closePath(); g.fillStyle = "#ffffff16"; g.fill();
        // per-band tint for the selected band
        const s = bs.find(b => b.key === sk);
        if (s && s.on && !byp && (s.type === "bell" || s.type.endsWith("shelf"))) {
          const one = responseDb([s], sampleRate, false);
          g.beginPath(); g.moveTo(0, yOf(0));
          for (let i = 0; i < N_PTS; i++) g.lineTo((i / (N_PTS - 1)) * W, yOf(clamp(one[i], -R, R)));
          g.lineTo(W, yOf(0)); g.closePath(); g.fillStyle = `${s.color}30`; g.fill();
        }
        // total curve
        g.beginPath();
        for (let i = 0; i < N_PTS; i++) { const x = (i / (N_PTS - 1)) * W, y = yOf(clamp(cv[i], -R - 6, R + 6)); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
        g.strokeStyle = byp ? "#ffffff50" : "#ffffffdd"; g.lineWidth = 2 * dpr; g.stroke();
        // nodes
        for (const b of bs) {
          const x = xOf(b.freq, W), y = b.type === "hp" || b.type === "lp" ? yOf(0) : yOf(clamp(b.gain, -R, R));
          g.beginPath(); g.arc(x, y, (b.key === sk ? 9 : 7) * dpr, 0, Math.PI * 2);
          g.fillStyle = b.on && !byp ? b.color : "#555"; g.globalAlpha = b.on ? 1 : 0.6; g.fill(); g.globalAlpha = 1;
          if (b.key === sk) { g.strokeStyle = "#fff"; g.lineWidth = 2 * dpr; g.stroke(); }
          g.fillStyle = "#0b0e13"; g.font = `bold ${8 * dpr}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle";
          g.fillText(String(bs.indexOf(b) + 1), x, y + 0.5); g.textAlign = "left"; g.textBaseline = "alphabetic";
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [sampleRate]);

  const drag = useRef<{ key: string; fine: boolean } | null>(null);
  const pinch = useRef<{ d: number; q: number; pts: Map<number, { x: number; y: number }> }>({ d: 0, q: 1, pts: new Map() });
  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, W: r.width, H: r.height };
  };
  const hit = (x: number, y: number, W: number, Hh: number, touch: boolean) => {
    let best: Band | null = null, bd = touch ? 26 : 14;
    for (const b of bands) {
      const bx = xOf(b.freq, W), by = b.type === "hp" || b.type === "lp" ? Hh / 2 : Hh / 2 - (clamp(b.gain, -range, range) / range) * (Hh / 2 - 8);
      const d = Math.hypot(bx - x, by - y); if (d < bd) { bd = d; best = b; }
    }
    return best;
  };
  // wheel = Q; a native, non-passive listener so the page doesn't scroll while you shape a band
  const wheelFn = useRef<(e: WheelEvent) => void>(() => {});
  useEffect(() => {
    wheelFn.current = (e: WheelEvent) => {
      const r = canvas.current!.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const b = hit(x, y, r.width, r.height, false) ?? sel;
      if (b.type !== "bell") return;
      e.preventDefault(); setSelKey(b.key);
      onBand(b.key, { q: Math.round(clamp(b.q * Math.exp(-e.deltaY * 0.0015), 0.2, 12) * 100) / 100 });
    };
  });
  useEffect(() => {
    const c = canvas.current; if (!c) return;
    const h = (e: WheelEvent) => wheelFn.current(e);
    c.addEventListener("wheel", h, { passive: false });
    return () => c.removeEventListener("wheel", h);
  }, []);
  const gainAt = (y: number, Hh: number) => Math.round(clamp(((Hh / 2 - y) / (Hh / 2 - 8)) * range, -range, range) * 10) / 10;
  const freqLimits = (b: Band) => (b.type === "hp" ? [20, 1000] : b.type === "lp" ? [1000, 20000] : [20, 20000]);

  return (
    <div className="flex flex-col gap-2">
      <canvas ref={canvas} className="w-full rounded-lg touch-none" style={{ height: H, cursor: "crosshair" }}
        aria-label="EQ curve. Drag a numbered node to change its frequency and gain; scroll on it to change the width (Q)."
        onPointerDown={e => {
          const { x, y, W, H: Hh } = local(e);
          pinch.current.pts.set(e.pointerId, { x, y });
          if (pinch.current.pts.size === 2) { const [a, b] = [...pinch.current.pts.values()]; pinch.current.d = Math.hypot(a.x - b.x, a.y - b.y); pinch.current.q = sel.q; drag.current = null; return; }
          const b = hit(x, y, W, Hh, e.pointerType === "touch");
          if (!b) return;
          setSelKey(b.key); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { key: b.key, fine: e.shiftKey };
          if (!b.on && (b.type === "hp" || b.type === "lp")) onBand(b.key, { on: true, freq: b.freq });
        }}
        onPointerMove={e => {
          const { x, y, W, H: Hh } = local(e);
          if (pinch.current.pts.has(e.pointerId)) pinch.current.pts.set(e.pointerId, { x, y });
          if (pinch.current.pts.size === 2 && sel.type === "bell") {
            const [a, b] = [...pinch.current.pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
            if (pinch.current.d > 10) onBand(sel.key, { q: Math.round(clamp(pinch.current.q * (pinch.current.d / d), 0.2, 12) * 100) / 100 });
            return;
          }
          const d = drag.current; if (!d) return;
          const b = bands.find(v => v.key === d.key)!; const [lo, hi] = freqLimits(b);
          const freq = Math.round(clamp(fOf(x, W), lo, hi));
          onBand(b.key, b.type === "hp" || b.type === "lp" ? { freq, on: true } : { freq, gain: gainAt(y, Hh) });
        }}
        onPointerUp={e => { drag.current = null; pinch.current.pts.delete(e.pointerId); }}
        onPointerCancel={e => { drag.current = null; pinch.current.pts.delete(e.pointerId); }}
        onDoubleClick={e => {
          const { x, y, W, H: Hh } = local(e); const b = hit(x, y, W, Hh, false); if (!b) return;
          if (b.type === "hp" || b.type === "lp") onBand(b.key, { on: !b.on, freq: b.freq }); else onBand(b.key, { gain: 0 });
        }}
 />
      <div className="flex flex-wrap items-center gap-1.5">
        {bands.map((b, i) => (
          <button key={b.key} onClick={() => setSelKey(b.key)} className="h-7 px-2 rounded-md border text-[10px] font-semibold flex items-center gap-1.5"
            style={{ borderColor: b.key === sel.key ? b.color : "var(--border)", background: b.key === sel.key ? `${b.color}22` : undefined, opacity: b.on ? 1 : 0.55 }}>
            <span className="w-4 h-4 rounded-full text-[9px] flex items-center justify-center" style={{ background: b.color, color: "#0b0e13" }}>{i + 1}</span>{b.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1">
          {onReset && <button onClick={onReset} className="h-7 px-2 rounded-md border text-[10px]" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>Flat</button>}
          {onBypass && <Toggle on={!bypassed} onClick={onBypass} color={DAW.master} title={bypassed ? "Turn on" : "Bypass"}>{bypassed ? "OFF" : "ON"}</Toggle>}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-lg border px-3 py-2" style={{ borderColor: `${sel.color}55` }}>
        <span className="text-[11px] font-bold self-center" style={{ color: sel.color }}>{sel.label}</span>
        {(sel.type === "hp" || sel.type === "lp") && (
          <Toggle on={sel.on} onClick={() => onBand(sel.key, { on: !sel.on, freq: sel.freq })} color={sel.color} title="Filter on/off">{sel.on ? "ON" : "OFF"}</Toggle>
        )}
        <Knob label="Freq" value={sel.freq} min={freqLimits(sel)[0]} max={freqLimits(sel)[1]} step={1} log color={sel.color} display={`${fmtHz(sel.freq)} Hz`}
          aiValue={aiBands?.find(b => b.key === sel.key)?.freq} onChange={v => onBand(sel.key, sel.type === "hp" || sel.type === "lp" ? { freq: Math.round(v), on: true } : { freq: Math.round(v) })} />
        {sel.type !== "hp" && sel.type !== "lp" && (
          <Knob label="Gain" value={sel.gain} min={-range} max={range} step={0.1} bipolar color={sel.color} display={`${fmtDb(sel.gain)} dB`}
            aiValue={aiBands?.find(b => b.key === sel.key)?.gain} onChange={v => onBand(sel.key, { gain: v })} />
        )}
        {sel.type === "bell" && (
          <Knob label="Q (width)" value={sel.q} min={0.2} max={12} step={0.01} log color={sel.color} display={sel.q.toFixed(2)}
            aiValue={aiBands?.find(b => b.key === sel.key)?.q} onChange={v => onBand(sel.key, { q: v })} />
        )}
        <p className="text-[10px] leading-snug flex-1 min-w-[10rem]" style={{ color: "var(--text-muted)" }}>
          Drag a node · scroll or pinch = width · double-click = reset{sel.type === "hp" || sel.type === "lp" ? " / on-off" : ""} · the shaded spectrum is what you hear.
        </p>
      </div>
    </div>
  );
}

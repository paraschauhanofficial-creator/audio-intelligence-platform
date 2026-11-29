"use client";
// Reverb + Delay plugins — src/components/daw/plugins/SpacePlugins.tsx
// Both are send returns shared by the whole mix (like an aux in Pro Tools).
// Opened from a channel, the window also shows that channel's send (level in
// dB, pre / post fader).

import { useEffect, useMemo, useRef } from "react";
import type { DelayFeel, DelayNote, DelaySettings, ReverbMode, ReverbSettings } from "@/intelligence/daw/types";
import { REVERB_MODES, delaySeconds } from "@/intelligence/daw/types";
import { impulseEnvelope } from "@/intelligence/daw/reverb";
import { Knob, Toggle } from "../Controls";
import { DAW, clamp, fitCanvas, fmtDb, fmtHz } from "../ui";
import { Group, Seg, dbToLinSend, linToDb } from "./PluginWindow";

export const REVERB_COLOR = "#38BDF8";
export const DELAY_COLOR = "#FB923C";

// ── channel send block (shown when opened from a channel) ───────────────────
export function SendBlock({ name, color, level, pre, onLevel, onPre }: {
  name: string; color: string; level: number; pre: boolean; onLevel: (v: number) => void; onPre: (pre: boolean) => void;
}) {
  const db = linToDb(level);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2" style={{ borderColor: `${color}66`, background: `${color}10` }}>
      <Knob label="Send" value={Number.isFinite(db) ? Math.max(-60, db) : -60} min={-60} max={6} step={0.1} color={color}
        display={Number.isFinite(db) && db > -60 ? `${fmtDb(db)} dB` : "−∞"} onChange={v => onLevel(v <= -59.9 ? 0 : dbToLinSend(v))} size={38} />
      <div className="min-w-0">
        <p className="text-xs font-bold truncate">Send from {name}</p>
        <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>{pre ? "Pre-fader: level ignores the channel fader" : "Post-fader: follows the channel fader"}</p>
      </div>
      <div className="ml-auto"><Seg value={pre ? "pre" : "post"} color={color} onChange={v => onPre(v === "pre")} options={[{ id: "post", label: "Post" }, { id: "pre", label: "Pre" }]} /></div>
    </div>
  );
}

// ── Reverb ──────────────────────────────────────────────────────────────────
export function ReverbPlugin({ r, onChange, ai }: { r: ReverbSettings; onChange: (r: ReverbSettings) => void; ai?: ReverbSettings | null }) {
  const set = (p: Partial<ReverbSettings>) => onChange({ ...r, ...p });
  const env = useMemo(() => impulseEnvelope(r), [r]);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current, g = c && fitCanvas(c); if (!c || !g) return;
    const W = c.width, H = c.height, dpr = W / c.getBoundingClientRect().width;
    const total = r.preDelayMs / 1000 + env.seconds, px = (t: number) => (t / total) * W;
    g.fillStyle = DAW.meterBg; g.fillRect(0, 0, W, H);
    g.font = `${9 * dpr}px ui-monospace, monospace`;
    const step = total > 6 ? 2 : total > 2.5 ? 1 : 0.5;
    for (let t = step; t < total; t += step) { g.fillStyle = "#ffffff12"; g.fillRect(px(t), 0, 1, H); g.fillStyle = "#ffffff55"; g.fillText(`${t}s`, px(t) + 3 * dpr, H - 4 * dpr); }
    // dry hit + pre-delay gap
    g.fillStyle = "#ffffffaa"; g.fillRect(0, H * 0.1, 2 * dpr, H * 0.9);
    const x0 = px(r.preDelayMs / 1000), n = env.db.length, top = Math.max(...env.db);
    g.beginPath(); g.moveTo(x0, H);
    for (let i = 0; i < n; i++) { const v = clamp((env.db[i] - top + 60) / 60, 0, 1); g.lineTo(x0 + (i / n) * (W - x0), H - v * H * 0.88); }
    g.lineTo(W, H); g.closePath();
    const grad = g.createLinearGradient(0, 0, 0, H); grad.addColorStop(0, `${REVERB_COLOR}cc`); grad.addColorStop(1, `${REVERB_COLOR}22`);
    g.fillStyle = grad; g.fill();
    // RT60 marker
    const rt = px(r.preDelayMs / 1000 + r.decay);
    if (rt < W) { g.setLineDash([4, 4]); g.strokeStyle = "#ffffff80"; g.beginPath(); g.moveTo(rt, 0); g.lineTo(rt, H); g.stroke(); g.setLineDash([]); g.fillStyle = "#ffffffaa"; g.fillText("−60 dB", rt + 3 * dpr, 12 * dpr); }
  }, [env, r.preDelayMs, r.decay]);

  const K = (p: { label: string; k: keyof ReverbSettings; min: number; max: number; step?: number; log?: boolean; fmt: (v: number) => string }) => (
    <Knob label={p.label} value={r[p.k] as number} min={p.min} max={p.max} step={p.step ?? 0.01} log={p.log} color={REVERB_COLOR}
      display={p.fmt(r[p.k] as number)} aiValue={ai ? (ai[p.k] as number) : null} onChange={v => set({ [p.k]: v } as Partial<ReverbSettings>)} />
  );
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Reverb type">
        {(Object.keys(REVERB_MODES) as ReverbMode[]).map(m => (
          <button key={m} role="radio" aria-checked={r.mode === m} title={REVERB_MODES[m].hint}
            onClick={() => onChange({ ...r, mode: m, ...REVERB_MODES[m].preset })}
            className="h-9 px-3 rounded-lg border text-xs font-semibold flex flex-col items-start justify-center leading-tight"
            style={r.mode === m ? { borderColor: REVERB_COLOR, background: `${REVERB_COLOR}22`, color: REVERB_COLOR } : { borderColor: "var(--border)" }}>
            {REVERB_MODES[m].label}<span className="text-[9px] font-normal hidden sm:block" style={{ color: "var(--text-muted)" }}>{REVERB_MODES[m].hint}</span>
          </button>
        ))}
        {ai && <button onClick={() => onChange({ ...ai })} className="h-9 px-2 rounded-lg border text-[10px] ml-auto" style={{ borderColor: DAW.ai, color: DAW.ai }}>AI</button>}
      </div>
      <canvas ref={cv} className="w-full rounded-lg" style={{ height: 110 }} aria-label="Reverb tail: pre-delay, build-up and decay" />
      <div className="grid sm:grid-cols-3 gap-2">
        <Group title="Space" color={REVERB_COLOR}>
          <div className="grid grid-cols-3 gap-1 justify-items-center">
            {K({ label: "Size", k: "size", min: 0, max: 1, fmt: v => `${Math.round(v * 100)}%` })}
            {K({ label: "Pre-delay", k: "preDelayMs", min: 0, max: 250, step: 1, fmt: v => `${Math.round(v)} ms` })}
            {K({ label: "Early", k: "early", min: 0, max: 1, fmt: v => `${Math.round(v * 100)}%` })}
          </div>
        </Group>
        <Group title="Tail" color={REVERB_COLOR}>
          <div className="grid grid-cols-3 gap-1 justify-items-center">
            {K({ label: "Decay", k: "decay", min: 0.2, max: 12, step: 0.05, log: true, fmt: v => `${v.toFixed(v < 10 ? 2 : 1)} s` })}
            {K({ label: "Damping", k: "damping", min: 1000, max: 20000, step: 50, log: true, fmt: v => `${fmtHz(v)} Hz` })}
            {K({ label: "Diffusion", k: "diffusion", min: 0, max: 1, fmt: v => `${Math.round(v * 100)}%` })}
          </div>
        </Group>
        <Group title="Colour & output" color={REVERB_COLOR}>
          <div className="grid grid-cols-3 gap-1 justify-items-center">
            {K({ label: "Low cut", k: "lowCut", min: 20, max: 1000, step: 1, log: true, fmt: v => `${fmtHz(v)} Hz` })}
            {K({ label: "High cut", k: "highCut", min: 1500, max: 20000, step: 50, log: true, fmt: v => `${fmtHz(v)} Hz` })}
            {K({ label: "Width", k: "width", min: 0, max: 1.5, fmt: v => `${Math.round(v * 100)}%` })}
          </div>
        </Group>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border px-3 py-2" style={{ borderColor: "var(--border)" }}>
        {K({ label: "Movement", k: "mod", min: 0, max: 1, fmt: v => `${Math.round(v * 100)}%` })}
        {K({ label: "Dry / Wet", k: "mix", min: 0, max: 1, fmt: v => `${Math.round((1 - v) * 100)}/${Math.round(v * 100)}` })}
        {K({ label: "Return", k: "returnDb", min: -24, max: 6, step: 0.1, fmt: v => `${fmtDb(v)} dB` })}
        <p className="text-[10px] flex-1 min-w-[12rem]" style={{ color: "var(--text-muted)" }}>
          This reverb is a send return shared by every channel, like an aux track. Keep Dry/Wet at 100% wet on a send and set the amount with each channel&rsquo;s send.
        </p>
      </div>
    </div>
  );
}

// ── Delay ───────────────────────────────────────────────────────────────────
const NOTES: DelayNote[] = ["1/1", "1/2", "1/4", "1/8", "1/16", "1/32"];
export function DelayPlugin({ d, onChange, ai, songBpm }: { d: DelaySettings; onChange: (d: DelaySettings) => void; ai?: DelaySettings | null; songBpm?: number | null }) {
  const set = (p: Partial<DelaySettings>) => onChange({ ...d, ...p });
  const t = delaySeconds(d);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current, g = c && fitCanvas(c); if (!c || !g) return;
    const W = c.width, H = c.height, dpr = W / c.getBoundingClientRect().width, span = Math.max(2, t * 6), mid = H / 2;
    g.fillStyle = DAW.meterBg; g.fillRect(0, 0, W, H);
    g.fillStyle = "#ffffff20"; g.fillRect(0, mid, W, 1);
    g.font = `${9 * dpr}px ui-monospace, monospace`; g.fillStyle = "#ffffff70"; g.fillText("L", 4 * dpr, 12 * dpr); g.fillText("R", 4 * dpr, H - 5 * dpr);
    // the dry hit
    g.fillStyle = "#ffffffcc"; g.fillRect(14 * dpr, mid - H * 0.42, 3 * dpr, H * 0.84);
    const fb = Math.min(0.95, d.feedback), tone = Math.min(1, Math.log(d.lpf / Math.max(20, d.hpf)) / Math.log(1000));
    let a = 1;
    for (let k = 1; k * t < span && a > 0.01; k++, a *= fb * (0.7 + 0.3 * tone)) {
      const x = 14 * dpr + ((k * t) / span) * (W - 20 * dpr), h = a * H * 0.42 * (0.4 + 0.6 * d.mix);
      g.fillStyle = DELAY_COLOR; g.globalAlpha = 0.35 + 0.65 * a;
      if (!d.pingPong) g.fillRect(x, mid - h, 3 * dpr, 2 * h);
      else if (k % 2) g.fillRect(x, mid - h, 3 * dpr, h); else g.fillRect(x, mid, 3 * dpr, h);
      g.globalAlpha = 1;
      if (fb < 0.01) break;
    }
  }, [d, t]);
  const K = (p: { label: string; k: keyof DelaySettings; min: number; max: number; step?: number; log?: boolean; fmt: (v: number) => string }) => (
    <Knob label={p.label} value={d[p.k] as number} min={p.min} max={p.max} step={p.step ?? 0.01} log={p.log} color={DELAY_COLOR}
      display={p.fmt(d[p.k] as number)} aiValue={ai ? (ai[p.k] as number) : null} onChange={v => set({ [p.k]: v } as Partial<DelaySettings>)} />
  );
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Seg value={d.sync ? "sync" : "ms"} color={DELAY_COLOR} onChange={v => set({ sync: v === "sync", ...(v === "ms" ? { ms: Math.round(t * 1000) } : {}) })}
          options={[{ id: "sync", label: "Tempo sync" }, { id: "ms", label: "Free (ms)" }]} />
        <Toggle on={d.pingPong} onClick={() => set({ pingPong: !d.pingPong })} color={DELAY_COLOR} title="Echoes bounce left ↔ right">PING-PONG</Toggle>
        <span className="text-sm font-mono font-bold ml-auto" style={{ color: DELAY_COLOR }}>{(t * 1000).toFixed(t < 0.1 ? 1 : 0)} ms</span>
        {ai && <button onClick={() => onChange({ ...ai })} className="h-7 px-2 rounded-md border text-[10px]" style={{ borderColor: DAW.ai, color: DAW.ai }}>AI</button>}
      </div>
      {d.sync ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2" style={{ borderColor: "var(--border)" }}>
          <label className="flex items-center gap-1.5 text-[11px]" style={{ color: "var(--text-muted)" }}>BPM
            <input type="number" min={30} max={300} step={0.1} value={d.bpm} onChange={e => set({ bpm: clamp(+e.target.value || 120, 30, 300) })}
              className="w-20 h-8 rounded-md border px-2 font-mono text-sm" style={{ borderColor: "var(--border)", background: "var(--card)", color: "var(--text)" }} />
          </label>
          {songBpm ? <button onClick={() => set({ bpm: Math.round(songBpm * 100) / 100 })} className="h-8 px-2 rounded-md border text-[10px] font-semibold" style={{ borderColor: "var(--border)" }}>Song {Math.round(songBpm)}</button> : null}
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Note value">
            {NOTES.map(n => (
              <button key={n} role="radio" aria-checked={d.note === n} onClick={() => set({ note: n })} className="h-8 min-w-9 px-2 rounded-md border text-xs font-mono font-semibold"
                style={d.note === n ? { borderColor: DELAY_COLOR, background: `${DELAY_COLOR}22`, color: DELAY_COLOR } : { borderColor: "var(--border)" }}>{n}</button>
            ))}
          </div>
          <Seg value={d.feel} color={DELAY_COLOR} onChange={(v: DelayFeel) => set({ feel: v })}
            options={[{ id: "straight", label: "Straight" }, { id: "dotted", label: "D", title: "Dotted (× 1.5)" }, { id: "triplet", label: "T", title: "Triplet (× 2/3)" }]} />
        </div>
      ) : null}
      <canvas ref={cv} className="w-full rounded-lg" style={{ height: 96 }} aria-label="Echo pattern" />
      <div className="grid sm:grid-cols-3 gap-2">
        <Group title="Time & repeats" color={DELAY_COLOR}>
          <div className="grid grid-cols-3 gap-1 justify-items-center">
            {d.sync ? <Knob label="Time" value={t * 1000} min={5} max={3900} log color="#ffffff55" display={`${Math.round(t * 1000)} ms`} onChange={v => set({ sync: false, ms: Math.round(v) })} />
              : K({ label: "Time", k: "ms", min: 5, max: 3900, step: 1, log: true, fmt: v => `${Math.round(v)} ms` })}
            {K({ label: "Feedback", k: "feedback", min: 0, max: 0.95, fmt: v => `${Math.round(v * 100)}%` })}
            {K({ label: "Width", k: "width", min: 0, max: 1, fmt: v => `${Math.round(v * 100)}%` })}
          </div>
        </Group>
        <Group title="Tone (in the loop)" color={DELAY_COLOR}>
          <div className="grid grid-cols-3 gap-1 justify-items-center">
            {K({ label: "Low cut", k: "hpf", min: 20, max: 2000, step: 1, log: true, fmt: v => `${fmtHz(v)} Hz` })}
            {K({ label: "High cut", k: "lpf", min: 500, max: 20000, step: 10, log: true, fmt: v => `${fmtHz(v)} Hz` })}
            {K({ label: "Analog", k: "drive", min: 0, max: 1, fmt: v => `${Math.round(v * 100)}%` })}
          </div>
        </Group>
        <Group title="Modulation & output" color={DELAY_COLOR}>
          <div className="grid grid-cols-3 gap-1 justify-items-center">
            {K({ label: "Mod rate", k: "modRate", min: 0.05, max: 8, step: 0.01, log: true, fmt: v => `${v.toFixed(2)} Hz` })}
            {K({ label: "Mod depth", k: "modDepth", min: 0, max: 20, step: 0.1, fmt: v => `${v.toFixed(1)} ms` })}
            {K({ label: "Return", k: "returnDb", min: -24, max: 6, step: 0.1, fmt: v => `${fmtDb(v)} dB` })}
          </div>
        </Group>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border px-3 py-2" style={{ borderColor: "var(--border)" }}>
        {K({ label: "Dry / Wet", k: "mix", min: 0, max: 1, fmt: v => `${Math.round((1 - v) * 100)}/${Math.round(v * 100)}` })}
        <p className="text-[10px] flex-1 min-w-[12rem]" style={{ color: "var(--text-muted)" }}>
          D = dotted (× 1.5), T = triplet (× 2/3). Low/High cut and Analog act inside the feedback loop, so each repeat gets darker and warmer.
        </p>
      </div>
    </div>
  );
}

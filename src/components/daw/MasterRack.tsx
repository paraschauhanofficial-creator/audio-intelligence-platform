"use client";
// Master chain rack — src/components/daw/MasterRack.tsx
// GAIN → EQ → CLIP → LIMITER, every control live, AI values marked in violet.

import { useEffect, useRef } from "react";
import type { FxSettings, MasterSettings } from "@/intelligence/daw/types";
import { GrMeter, Knob, Toggle } from "./Controls";
import { DAW, fitCanvas, fmtDb, fmtHz } from "./ui";

/** RBJ shelf magnitude (dB) — what BiquadFilterNode does (S = 1). */
function shelfDb(type: "low" | "high", f0: number, gain: number, f: number, fs = 48000) {
  const A = Math.pow(10, gain / 40), w0 = (2 * Math.PI * f0) / fs, cw = Math.cos(w0), sw = Math.sin(w0);
  const alpha = (sw / 2) * Math.sqrt(2), sA = 2 * Math.sqrt(A) * alpha;
  let b0, b1, b2, a0, a1, a2;
  if (type === "low") {
    b0 = A * ((A + 1) - (A - 1) * cw + sA); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - sA);
    a0 = (A + 1) + (A - 1) * cw + sA; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - sA;
  } else {
    b0 = A * ((A + 1) + (A - 1) * cw + sA); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - sA);
    a0 = (A + 1) - (A - 1) * cw + sA; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - sA;
  }
  const w = (2 * Math.PI * f) / fs, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2), dr = a0 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

function EqCurve({ m }: { m: MasterSettings }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const g = fitCanvas(c); if (!g) return;
    const W = c.width, H = c.height, R = 6;
    g.fillStyle = DAW.meterBg; g.fillRect(0, 0, W, H);
    g.fillStyle = "#ffffff12";
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) g.fillRect((Math.log(f / 20) / Math.log(1000)) * W, 0, 1, H);
    g.fillRect(0, H / 2, W, 1);
    g.strokeStyle = m.bypass.eq ? "#ffffff40" : DAW.master; g.lineWidth = Math.max(1.5, W / 220); g.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const f = 20 * Math.pow(1000, x / W);
      const db = m.bypass.eq ? 0 : shelfDb("low", m.lowShelfFreq, m.lowShelfGain, f) + shelfDb("high", m.highShelfFreq, m.highShelfGain, f);
      const y = H / 2 - (db / R) * (H / 2);
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }, [m]);
  return <canvas ref={ref} className="w-full rounded" style={{ height: 54 }} aria-label="Master EQ curve" />;
}

function Card({ title, sub, bypassed, onBypass, children, aiChanged, onResetAi }: {
  title: string; sub?: string; bypassed?: boolean; onBypass?: () => void; children: React.ReactNode; aiChanged?: boolean; onResetAi?: () => void;
}) {
  return (
    <div className="rounded-lg border p-2.5 flex flex-col gap-2" style={{ background: "var(--card)", borderColor: "var(--border)", opacity: bypassed ? 0.6 : 1 }}>
      <div className="flex items-center gap-1.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: DAW.master }}>{title}</span>
        {sub && <span className="text-[9px] truncate" style={{ color: "var(--text-muted)" }}>{sub}</span>}
        <div className="ml-auto flex items-center gap-1">
          {aiChanged && onResetAi && (
            <button onClick={onResetAi} className="text-[9px] px-1.5 py-0.5 rounded border" style={{ borderColor: DAW.ai, color: DAW.ai }} title="Back to the AI's setting">AI</button>
          )}
          {onBypass && <Toggle on={!bypassed} onClick={onBypass} color={DAW.master} title={bypassed ? "Turn on" : "Bypass"}>{bypassed ? "OFF" : "ON"}</Toggle>}
        </div>
      </div>
      {children}
    </div>
  );
}

export default function MasterRack({ m, ai, onChange, onMatchTarget, matching, readGr, fx, aiFx, onFx, readGlueGr }: {
  m: MasterSettings; ai: MasterSettings | null; onChange: (m: MasterSettings) => void;
  onMatchTarget: () => void; matching: boolean; readGr: () => number;
  fx: FxSettings; aiFx: FxSettings | null; onFx: (fx: FxSettings) => void; readGlueGr: () => number;
}) {
  const gl = (p: Partial<MasterSettings["glue"]>) => onChange({ ...m, glue: { ...m.glue, ...p } });
  const glueChanged = !!ai && JSON.stringify(ai.glue) !== JSON.stringify(m.glue);
  const fxChanged = !!aiFx && JSON.stringify(aiFx) !== JSON.stringify(fx);
  const set = (p: Partial<MasterSettings>) => onChange({ ...m, ...p });
  const bp = (k: keyof MasterSettings["bypass"]) => onChange({ ...m, bypass: { ...m.bypass, [k]: !m.bypass[k] } });
  const diff = (keys: (keyof MasterSettings)[]) => !!ai && keys.some(k => Math.abs((m[k] as number) - (ai[k] as number)) > 0.01);
  const back = (keys: (keyof MasterSettings)[]) => ai && set(Object.fromEntries(keys.map(k => [k, ai[k]])) as Partial<MasterSettings>);

  const grRef = useRef<HTMLDivElement>(null);
  const grFn = useRef(readGr);
  useEffect(() => { grFn.current = readGr; });
  useEffect(() => {
    let raf = 0, disp = 0;
    const t = () => {
      const gr = grFn.current();
      disp = gr > disp ? gr : Math.max(gr, disp - 0.4);
      if (grRef.current) {
        grRef.current.style.width = `${Math.min(100, (disp / 12) * 100)}%`;
        const lab = grRef.current.parentElement?.nextElementSibling as HTMLElement | null;
        if (lab) lab.textContent = disp > 0.05 ? `−${disp.toFixed(1)} dB` : "0.0 dB";
      }
      raf = requestAnimationFrame(t);
    };
    raf = requestAnimationFrame(t);
    return () => cancelAnimationFrame(raf);
  }, []);

  const clipDb = 20 * Math.log10(Math.max(0.5, Math.min(1, m.saturationDrive)));

  return (
    <section className="flex flex-col gap-2" aria-label="Master chain">
      <Card title="Glue" sub="mix-bus compressor" bypassed={!m.glue.on} onBypass={() => gl({ on: !m.glue.on })}
        aiChanged={glueChanged} onResetAi={() => ai && onChange({ ...m, glue: { ...ai.glue } })}>
        <div className="grid grid-cols-5 gap-1 justify-items-center">
          <Knob label="Thresh" value={m.glue.threshold} min={-50} max={0} step={0.5} aiValue={ai?.glue.threshold} color={DAW.master} display={m.glue.threshold.toFixed(1)} onChange={v => gl({ threshold: v })} />
          <Knob label="Ratio" value={m.glue.ratio} min={1} max={10} step={0.1} log aiValue={ai?.glue.ratio} color={DAW.master} display={`${m.glue.ratio.toFixed(1)}:1`} onChange={v => gl({ ratio: v })} />
          <Knob label="Attack" value={m.glue.attack} min={0.3} max={100} step={0.1} log aiValue={ai?.glue.attack} color={DAW.master} display={`${Math.round(m.glue.attack)}ms`} onChange={v => gl({ attack: v })} />
          <Knob label="Release" value={m.glue.release} min={50} max={1200} step={5} log aiValue={ai?.glue.release} color={DAW.master} display={`${Math.round(m.glue.release)}ms`} onChange={v => gl({ release: v })} />
          <Knob label="Makeup" value={m.glue.makeup} min={-6} max={6} step={0.1} bipolar aiValue={ai?.glue.makeup} color={DAW.master} display={fmtDb(m.glue.makeup)} onChange={v => gl({ makeup: v })} />
        </div>
        <GrMeter read={readGlueGr} max={6} />
      </Card>

      <Card title="Gain" sub="into the chain" aiChanged={diff(["inputGain", "busTrimDb"])} onResetAi={() => back(["inputGain", "busTrimDb"])}>
        <div className="flex items-end gap-3">
          <Knob label="Input" value={m.inputGain} min={-12} max={24} step={0.1} bipolar aiValue={ai?.inputGain} color={DAW.master}
            display={`${fmtDb(m.inputGain)} dB`} onChange={v => set({ inputGain: v })} size={40} />
          <Knob label="Mix bus" value={m.busTrimDb} min={-24} max={12} step={0.1} bipolar aiValue={ai?.busTrimDb} color={DAW.master}
            display={`${fmtDb(m.busTrimDb)} dB`} onChange={v => set({ busTrimDb: v })} size={34} />
          <button onClick={onMatchTarget} disabled={matching}
            className="ml-auto text-[11px] font-semibold px-2.5 py-1.5 rounded-md disabled:opacity-60"
            style={{ background: DAW.master, color: "#111" }}
            title={`Solve the input gain so the export lands on ${m.targetLUFS} LUFS`}>
            {matching ? "Matching…" : `Match ${m.targetLUFS} LUFS`}
          </button>
        </div>
      </Card>

      <Card title="EQ" sub="tonal balance" bypassed={m.bypass.eq} onBypass={() => bp("eq")}
        aiChanged={diff(["lowShelfGain", "lowShelfFreq", "highShelfGain", "highShelfFreq"])}
        onResetAi={() => back(["lowShelfGain", "lowShelfFreq", "highShelfGain", "highShelfFreq"])}>
        <EqCurve m={m} />
        <div className="grid grid-cols-4 gap-1 justify-items-center">
          <Knob label="Low" value={m.lowShelfGain} min={-6} max={6} step={0.1} bipolar aiValue={ai?.lowShelfGain} color={DAW.master} display={`${fmtDb(m.lowShelfGain)}`} onChange={v => set({ lowShelfGain: v })} />
          <Knob label="Low Hz" value={m.lowShelfFreq} min={30} max={400} step={1} log aiValue={ai?.lowShelfFreq} color={DAW.master} display={fmtHz(m.lowShelfFreq)} onChange={v => set({ lowShelfFreq: v })} />
          <Knob label="High" value={m.highShelfGain} min={-6} max={6} step={0.1} bipolar aiValue={ai?.highShelfGain} color={DAW.master} display={`${fmtDb(m.highShelfGain)}`} onChange={v => set({ highShelfGain: v })} />
          <Knob label="High Hz" value={m.highShelfFreq} min={2000} max={18000} step={50} log aiValue={ai?.highShelfFreq} color={DAW.master} display={fmtHz(m.highShelfFreq)} onChange={v => set({ highShelfFreq: v })} />
        </div>
      </Card>

      <Card title="Clip" sub="4× oversampled soft clip" bypassed={m.bypass.clip} onBypass={() => bp("clip")}
        aiChanged={diff(["saturationDrive"])} onResetAi={() => back(["saturationDrive"])}>
        <div className="flex items-center gap-3">
          <Knob label="Threshold" value={m.saturationDrive} min={0.5} max={1} step={0.005} aiValue={ai?.saturationDrive} color={DAW.master}
            display={`${fmtDb(clipDb)} dBFS`} onChange={v => set({ saturationDrive: v })} size={38} />
          <p className="text-[10px] leading-snug" style={{ color: "var(--text-muted)" }}>
            Shaves the sharpest peaks before the limiter so it works less. Below threshold the signal passes untouched.
          </p>
        </div>
      </Card>

      <Card title="Limiter" sub="true-peak · look-ahead" bypassed={m.bypass.limiter} onBypass={() => bp("limiter")}
        aiChanged={diff(["limiterCeiling", "limiterRelease"])} onResetAi={() => back(["limiterCeiling", "limiterRelease"])}>
        <div className="flex items-center gap-3">
          <Knob label="Ceiling" value={m.limiterCeiling} min={-6} max={0} step={0.1} aiValue={ai?.limiterCeiling} color={DAW.master}
            display={`${fmtDb(m.limiterCeiling)} dBTP`} onChange={v => set({ limiterCeiling: v })} size={38} />
          <Knob label="Release" value={m.limiterRelease} min={20} max={800} step={5} log aiValue={ai?.limiterRelease} color={DAW.master}
            display={`${Math.round(m.limiterRelease)} ms`} onChange={v => set({ limiterRelease: v })} />
          <div className="flex-1 min-w-0">
            <div className="text-[8px] uppercase tracking-wider mb-1" style={{ color: "var(--text-muted)" }}>Gain reduction</div>
            <div className="h-2 rounded-full overflow-hidden" style={{ background: DAW.meterBg }}>
              <div ref={grRef} className="h-full rounded-full" style={{ width: 0, background: DAW.master }} />
            </div>
            <div className="text-[10px] font-mono mt-1" style={{ color: DAW.master }}>0.0 dB</div>
          </div>
        </div>
      </Card>

      <Card title="Space" sub="reverb & delay returns" aiChanged={fxChanged} onResetAi={() => aiFx && onFx({ ...aiFx })}>
        <div className="flex items-end gap-3">
          <Knob label="Reverb" value={fx.reverbSeconds} min={0.6} max={4} step={0.05} aiValue={aiFx?.reverbSeconds} color={DAW.send} display={`${fx.reverbSeconds.toFixed(1)} s`} onChange={v => onFx({ ...fx, reverbSeconds: v })} />
          <Knob label="Delay" value={fx.delayMs} min={60} max={1500} step={1} log aiValue={aiFx?.delayMs} color={DAW.send} display={`${Math.round(fx.delayMs)} ms`} onChange={v => onFx({ ...fx, delayMs: Math.round(v) })} />
          <Knob label="Feedback" value={fx.delayFeedback} min={0} max={0.85} step={0.01} aiValue={aiFx?.delayFeedback} color={DAW.send} display={`${Math.round(fx.delayFeedback * 100)}%`} onChange={v => onFx({ ...fx, delayFeedback: v })} />
          <p className="text-[10px] leading-snug flex-1" style={{ color: "var(--text-muted)" }}>Delay is synced to the song&apos;s tempo by the AI. Send amounts are per channel.</p>
        </div>
      </Card>
    </section>
  );
}

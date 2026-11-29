"use client";
// Master chain rack — src/components/daw/MasterRack.tsx
// GAIN → EQ → CLIP → LIMITER, every control live, AI values marked in violet.

import { useEffect, useRef } from "react";
import type { FxSettings, MasterSettings } from "@/intelligence/daw/types";
import { GrMeter, Knob, Toggle } from "./Controls";
import { Maximize2 } from "lucide-react";
import { EqPlugin, masterBands, patchMaster } from "./plugins/EqPlugin";
import { REVERB_COLOR, DELAY_COLOR } from "./plugins/SpacePlugins";
import { REVERB_MODES, delayOf, reverbOf } from "@/intelligence/daw/types";
import { DAW, fmtDb } from "./ui";

function Card({ title, sub, bypassed, onBypass, children, aiChanged, onResetAi, onOpen }: {
  title: string; sub?: string; bypassed?: boolean; onBypass?: () => void; children: React.ReactNode; aiChanged?: boolean; onResetAi?: () => void; onOpen?: () => void;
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
          {onOpen && <button onClick={onOpen} className="text-[9px] px-1.5 py-0.5 rounded border flex items-center gap-1" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }} title="Open the plugin window"><Maximize2 size={10} />Open</button>}
          {onBypass && <Toggle on={!bypassed} onClick={onBypass} color={DAW.master} title={bypassed ? "Turn on" : "Bypass"}>{bypassed ? "OFF" : "ON"}</Toggle>}
        </div>
      </div>
      {children}
    </div>
  );
}

export default function MasterRack({ m, ai, onChange, onMatchTarget, matching, readGr, fx, aiFx, onFx, readGlueGr, sampleRate, readSpectrum, onOpen }: {
  m: MasterSettings; ai: MasterSettings | null; onChange: (m: MasterSettings) => void;
  onMatchTarget: () => void; matching: boolean; readGr: () => number;
  fx: FxSettings; aiFx: FxSettings | null; onFx: (fx: FxSettings) => void; readGlueGr: () => number;
  sampleRate: number; readSpectrum: () => { db: Float32Array; sampleRate: number } | null; onOpen: (kind: "eq" | "comp" | "reverb" | "delay") => void;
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
        aiChanged={glueChanged} onResetAi={() => ai && onChange({ ...m, glue: { ...ai.glue } })} onOpen={() => onOpen("comp")}>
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

      <Card title="EQ" sub="shelves + two bells" bypassed={m.bypass.eq} onBypass={() => bp("eq")} onOpen={() => onOpen("eq")}
        aiChanged={diff(["lowShelfGain", "lowShelfFreq", "bell1Gain", "bell1Freq", "bell1Q", "bell2Gain", "bell2Freq", "bell2Q", "highShelfGain", "highShelfFreq"])}
        onResetAi={() => back(["lowShelfGain", "lowShelfFreq", "bell1Gain", "bell1Freq", "bell1Q", "bell2Gain", "bell2Freq", "bell2Q", "highShelfGain", "highShelfFreq"])}>
        <EqPlugin compact range={12} bands={masterBands(m)} aiBands={ai ? masterBands(ai) : null} sampleRate={sampleRate} readSpectrum={readSpectrum}
          bypassed={m.bypass.eq} onBand={(k, p) => onChange(patchMaster(m, k, p))}
          onReset={() => onChange({ ...m, lowShelfGain: 0, highShelfGain: 0, bell1Gain: 0, bell2Gain: 0 })} />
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
        <div className="grid grid-cols-2 gap-2">
          {(() => { const r = reverbOf(fx), d = delayOf(fx); return ([
            ["reverb", REVERB_COLOR, "Reverb", `${REVERB_MODES[r.mode].label} · ${r.decay.toFixed(1)} s · pre ${Math.round(r.preDelayMs)} ms`],
            ["delay", DELAY_COLOR, "Delay", `${d.sync ? `${d.note}${d.feel === "dotted" ? "D" : d.feel === "triplet" ? "T" : ""} @ ${Math.round(d.bpm)}` : `${Math.round(d.ms)} ms`} · fb ${Math.round(d.feedback * 100)}%${d.pingPong ? " · ping-pong" : ""}`],
          ] as const).map(([k, c, label, sub]) => (
            <button key={k} onClick={() => onOpen(k)} className="text-left rounded-lg border px-2.5 py-2 flex flex-col gap-0.5" style={{ borderColor: `${c}66`, background: `${c}12` }}>
              <span className="text-xs font-bold flex items-center gap-1" style={{ color: c }}>{label}<Maximize2 size={10} className="ml-auto" /></span>
              <span className="text-[10px] font-mono truncate" style={{ color: "var(--text-muted)" }}>{sub}</span>
            </button>
          )); })()}
        </div>
        <p className="text-[10px] leading-snug" style={{ color: "var(--text-muted)" }}>Shared returns — each channel sends into them with its Rev / Dly knob.</p>
      </Card>
    </section>
  );
}

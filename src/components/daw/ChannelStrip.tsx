"use client";
// Mixer channel strip + channel inspector — src/components/daw/ChannelStrip.tsx
// Strip order follows Logic / Pro Tools: inserts → sends → pan → fader+meter → M/S → name.

import type { ChannelSettings, WidthMode } from "@/intelligence/daw/types";
import { Fader, GrMeter, Knob, LevelMeter, Toggle, type MeterReading } from "./Controls";
import { Maximize2 } from "lucide-react";
import { EqPlugin, channelBands, patchChannel, resetChannelEq } from "./plugins/EqPlugin";
import { CompPlugin } from "./plugins/CompPlugin";
import { DAW, fmtDb, fmtHz, near } from "./ui";

export interface StripProps {
  id: string; name: string; color: string;
  s: ChannelSettings; ai: ChannelSettings | null;
  selected: boolean; onSelect: () => void;
  onChange: (s: ChannelSettings) => void;
  read: () => MeterReading;
  readGr: () => number;
  faderHeight: number;
  onOpen?: (kind: PluginKind) => void;
}
export type PluginKind = "eq" | "comp" | "reverb" | "delay";
const sendDb = (v: number) => (v <= 0.001 ? "−∞" : `${fmtDb(20 * Math.log10(v), 0)}`);

const eqActive = (s: ChannelSettings) => s.eq.lowGain !== 0 || s.eq.lowMidGain !== 0 || s.eq.midGain !== 0 || s.eq.highGain !== 0;

export function ChannelStrip({ name, color, s, ai, selected, onSelect, onChange, read, readGr, faderHeight, onOpen }: StripProps) {
  const set = (p: Partial<ChannelSettings>) => onChange({ ...s, ...p });
  const changed = ai && (!near(ai.gainDb, s.gainDb) || !near(ai.pan, s.pan, 0.005) || ai.hpfHz !== s.hpfHz || eqActive(s) !== eqActive(ai));
  return (
    <div
      className="shrink-0 w-[86px] rounded-lg border flex flex-col items-stretch overflow-hidden"
      style={{ background: selected ? `${color}12` : "var(--card)", borderColor: selected ? color : "var(--border)" }}
      onPointerDown={onSelect}
    >
      <div className="h-1" style={{ background: color }} />
      {/* inserts */}
      <div className="px-1.5 pt-1.5 flex flex-col gap-1">
        <button onClick={() => { onSelect(); onOpen?.("eq"); }} className="text-[9px] font-semibold rounded border px-1 py-0.5 flex justify-between"
          style={{ borderColor: eqActive(s) ? color : "var(--border)", color: eqActive(s) ? color : "var(--text-muted)" }} title="Open the EQ">
          <span>EQ</span><span className="font-mono">{eqActive(s) ? "on" : "flat"}</span>
        </button>
        <button onClick={() => { onSelect(); onOpen?.("comp"); }}
          className="text-[9px] font-semibold rounded border px-1 py-0.5 flex flex-col gap-0.5"
          style={{ borderColor: s.comp.on ? color : "var(--border)", color: s.comp.on ? color : "var(--text-muted)" }}
          title={s.comp.on ? `Compressor ${s.comp.ratio}:1 @ ${s.comp.threshold} dB — open` : "Compressor off — open to set it up"}>
          <span className="flex justify-between w-full"><span>COMP</span><span className="font-mono">{s.comp.on ? `${s.comp.ratio}:1` : "off"}</span></span>
          {s.comp.on && <GrMeter read={readGr} max={10} color={color} label={false} className="w-full" />}
        </button>
        <div className="text-[9px] font-mono rounded border px-1 py-0.5 flex justify-between" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }} title="High-pass / low-pass">
          <span>HP {s.hpfHz <= 20 ? "off" : fmtHz(s.hpfHz)}</span>{s.lpfHz != null ? <span>LP {fmtHz(s.lpfHz)}</span> : (s.trimDb ?? 0) !== 0 ? <span title="Input trim">T{fmtDb(s.trimDb, 0)}</span> : null}
        </div>
      </div>
      {/* sends */}
      <div className="flex justify-around px-1 pt-1">
        {([["reverb", "Rev", "reverbSend", "reverbPre", "#38BDF8"], ["delay", "Dly", "delaySend", "delayPre", "#FB923C"]] as const).map(([kind, label, key, preKey, c]) => (
          <div key={kind} className="flex flex-col items-center gap-0.5">
            <Knob value={s[key]} min={0} max={1} size={22} color={c} onChange={v => set({ [key]: v } as Partial<ChannelSettings>)} aiValue={ai?.[key]} />
            <button onClick={e => { e.stopPropagation(); onSelect(); onOpen?.(kind); }} title={`${label === "Rev" ? "Reverb" : "Delay"} send ${sendDb(s[key])} dB${s[preKey] ? " (pre-fader)" : ""} — open the ${label === "Rev" ? "reverb" : "delay"}`}
              className="text-[8px] font-bold uppercase tracking-wider rounded px-1 py-[1px] border leading-tight"
              style={{ borderColor: s[key] > 0.001 ? c : "var(--border)", color: s[key] > 0.001 ? c : "var(--text-muted)", background: s[key] > 0.001 ? `${c}18` : undefined }}>
              {label}{s[preKey] ? "·pre" : ""}
            </button>
          </div>
        ))}
      </div>
      {/* pan */}
      <div className="flex justify-center pt-1">
        {s.width === "normal" ? (
          <Knob label="Pan" value={s.pan} min={-1} max={1} bipolar size={28} color={color} aiValue={ai?.pan}
            display={Math.abs(s.pan) < 0.005 ? "C" : `${s.pan < 0 ? "L" : "R"}${Math.round(Math.abs(s.pan) * 100)}`}
            onChange={v => set({ pan: Math.round(v * 100) / 100 })} />
        ) : (
          <div className="h-[49px] flex flex-col items-center justify-center text-[9px]" style={{ color }} title="Stereo bed — widened instead of panned">
            <span className="font-bold tracking-wider">WIDE</span><span style={{ color: "var(--text-muted)" }}>{s.width === "ms" ? "M/S" : "Haas"}</span>
          </div>
        )}
      </div>
      {/* fader + meter */}
      <div className="flex justify-center gap-1 px-1 pt-3">
        <Fader value={s.gainDb} aiValue={ai?.gainDb} color={color} height={faderHeight} onChange={v => set({ gainDb: v })} label={`${name} volume`} />
        <LevelMeter read={read} height={faderHeight} width={10} />
      </div>
      <div className="text-center text-[10px] font-mono py-0.5" style={{ color: changed ? "var(--text)" : DAW.ai }} title={changed ? "Changed from the AI mix" : "AI value"}>
        {fmtDb(s.gainDb)} dB
      </div>
      <div className="flex justify-center gap-1 pb-1">
        <Toggle on={s.mute} onClick={() => set({ mute: !s.mute })} color="#f59e0b" title="Mute">M</Toggle>
        <Toggle on={s.solo} onClick={() => set({ solo: !s.solo })} color="#22c55e" title="Solo">S</Toggle>
      </div>
      <div className="text-[10px] font-semibold text-center truncate px-1 py-1 border-t" title={name} style={{ borderColor: "var(--border)", color: selected ? color : "var(--text)" }}>{name}</div>
    </div>
  );
}

export function ChannelInspector({ name, color, s, ai, onChange, readGr, readIn, readSpectrum, sampleRate, onOpen }: {
  name: string; color: string; s: ChannelSettings; ai: ChannelSettings | null; onChange: (s: ChannelSettings) => void; readGr: () => number;
  readIn: () => number; readSpectrum: () => { db: Float32Array; sampleRate: number } | null; sampleRate: number; onOpen: (kind: PluginKind) => void;
}) {
  const set = (p: Partial<ChannelSettings>) => onChange({ ...s, ...p });
  return (
    <section className="rounded-xl border p-3 flex flex-col gap-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label={`${name} channel`}>
      <header className="flex items-center gap-2">
        <span className="w-2.5 h-2.5 rounded-sm" style={{ background: color }} />
        <h3 className="text-sm font-bold truncate">{name}</h3>
        {ai && (
          <button onClick={() => onChange({ ...ai, mute: s.mute, solo: s.solo })} className="ml-auto text-[10px] px-2 py-1 rounded border"
            style={{ borderColor: DAW.ai, color: DAW.ai }} title="Restore everything on this channel to the AI's mix">Reset to AI</button>
        )}
      </header>
      {ai && (
        <p className="text-[10px] leading-snug -mt-1" style={{ color: "var(--text-muted)" }}>
          <span style={{ color: DAW.ai }}>AI mix:</span> {(ai.trimDb ?? 0) !== 0 ? `trim ${fmtDb(ai.trimDb)} · ` : ""}{fmtDb(ai.gainDb)} dB · {ai.width !== "normal" ? "wide" : Math.abs(ai.pan) < 0.005 ? "centre" : `${ai.pan < 0 ? "L" : "R"}${Math.round(Math.abs(ai.pan) * 100)}`} · HPF {fmtHz(ai.hpfHz)} Hz{ai.lpfHz ? ` · LPF ${fmtHz(ai.lpfHz)} Hz` : ""}
        </p>
      )}

      <div className="grid grid-cols-5 gap-1.5 justify-items-center">
        <Knob label="Trim" value={s.trimDb ?? 0} min={-24} max={24} step={0.1} bipolar aiValue={ai?.trimDb ?? 0} color={color} display={fmtDb(s.trimDb ?? 0)} onChange={v => set({ trimDb: v })} />
        <Knob label="Gain" value={s.gainDb} min={-30} max={12} step={0.1} bipolar aiValue={ai?.gainDb} color={color} display={`${fmtDb(s.gainDb)}`} onChange={v => set({ gainDb: v })} />
        <Knob label="Pan" value={s.pan} min={-1} max={1} bipolar aiValue={ai?.pan} color={color}
          display={Math.abs(s.pan) < 0.005 ? "C" : `${s.pan < 0 ? "L" : "R"}${Math.round(Math.abs(s.pan) * 100)}`} onChange={v => set({ pan: Math.round(v * 100) / 100 })} />
        <Knob label="HPF" value={Math.max(20, s.hpfHz)} min={20} max={600} step={1} log aiValue={ai?.hpfHz} color={color} display={s.hpfHz <= 20 ? "off" : fmtHz(s.hpfHz)} onChange={v => set({ hpfHz: Math.round(v) })} />
        <Knob label="LPF" value={s.lpfHz ?? 20000} min={2000} max={20000} step={50} log aiValue={ai?.lpfHz ?? 20000} color={color}
          display={s.lpfHz == null || s.lpfHz >= 19900 ? "off" : fmtHz(s.lpfHz)} onChange={v => set({ lpfHz: v >= 19900 ? null : Math.round(v) })} />
      </div>

      <div>
        <div className="flex items-center gap-2 mb-1.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color }}>EQ</span>
          <button onClick={() => onOpen("eq")} className="ml-auto text-[9px] px-1.5 py-0.5 rounded border flex items-center gap-1" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><Maximize2 size={10} />Open</button>
        </div>
        <EqPlugin compact bands={channelBands(s)} aiBands={ai ? channelBands(ai) : null} sampleRate={sampleRate} readSpectrum={readSpectrum}
          onBand={(k, p) => onChange(patchChannel(s, k, p))} onReset={() => onChange(resetChannelEq(s))} />
      </div>

      <div>
        <div className="flex items-center gap-2 mb-1.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color }}>Compressor</span>
          <button onClick={() => onOpen("comp")} className="ml-auto text-[9px] px-1.5 py-0.5 rounded border flex items-center gap-1" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><Maximize2 size={10} />Open</button>
        </div>
        <CompPlugin compact c={s.comp} ai={ai?.comp ?? null} color={color} readGr={readGr} readIn={readIn} onChange={c => onChange({ ...s, comp: c })} />
      </div>

      <div className="grid grid-cols-3 gap-2 items-end">
        <label className="flex flex-col gap-1 text-[9px] uppercase tracking-wider col-span-1" style={{ color: "var(--text-muted)" }}>
          Width
          <select value={s.width} onChange={e => set({ width: e.target.value as WidthMode })}
            className="text-[11px] rounded-md px-1.5 py-1 border normal-case tracking-normal" style={{ borderColor: "var(--border)", background: "var(--card)", color: "var(--text)" }}>
            <option value="normal">Normal (pan)</option>
            <option value="ms">Wide M/S</option>
            <option value="haas">Haas spread</option>
          </select>
        </label>
        {([["reverb", "Reverb", "reverbSend", "reverbPre", "#38BDF8"], ["delay", "Delay", "delaySend", "delayPre", "#FB923C"]] as const).map(([kind, label, key, preKey, c]) => (
          <div key={kind} className="flex flex-col items-center gap-1">
            <Knob label={`${label} send`} value={s[key]} min={0} max={1} color={c} display={`${sendDb(s[key])} dB`} onChange={v => set({ [key]: v } as Partial<ChannelSettings>)} aiValue={ai?.[key]} />
            <div className="flex gap-1">
              <button onClick={() => set({ [preKey]: !s[preKey] } as Partial<ChannelSettings>)} className="text-[9px] px-1.5 py-0.5 rounded border font-semibold"
                style={{ borderColor: s[preKey] ? c : "var(--border)", color: s[preKey] ? c : "var(--text-muted)" }} title="Pre-fader sends ignore the channel fader">{s[preKey] ? "PRE" : "POST"}</button>
              <button onClick={() => onOpen(kind)} className="text-[9px] px-1.5 py-0.5 rounded border font-semibold" style={{ borderColor: c, color: c }}>{label} ▸</button>
            </div>
          </div>
        ))}
      </div>
      {s.width === "ms" && (
        <div className="flex items-center gap-3">
          <Knob label="Side" value={s.sideBoost} min={0.5} max={2} step={0.01} color={color} display={`${Math.round(s.sideBoost * 100)}%`} onChange={v => set({ sideBoost: v })} aiValue={ai?.sideBoost} />
          <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>M/S width keeps the mono fold-down identical — only the sides change.</p>
        </div>
      )}
    </section>
  );
}

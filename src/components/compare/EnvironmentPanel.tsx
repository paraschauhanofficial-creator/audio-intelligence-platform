"use client";
/**
 * Mix Doctor — playback check: how the selected version translates to nine
 * listening systems (home theatre, 2.1, hi-fi + sub, car, car + sub, phone).
 * Coverage map (what the song carries vs what each system plays), a score out
 * of 10 per system, and for the chosen system: what you'll hear, what's
 * missing, sub-scores, band-by-band view and the fixes that matter most.
 */
import { useMemo, useState } from "react";
import { Tv, MonitorSpeaker, Speaker, Car, CarFront, Smartphone, Wrench, AlertTriangle, Headphones, Headset, Ear, Info } from "lucide-react";
import type { TrackProfile } from "@/intelligence/compare/analyze";
import { THIRD_OCTAVES } from "@/intelligence/compare/analyze";
import { translationReport, responseDb, thirdsOf, fmtHzShort, COMP_LABEL, type EnvId, type CompKey, type EnvResult } from "@/intelligence/compare/environments";

const ICON: Record<EnvId, React.ElementType> = { home: Tv, twoone: MonitorSpeaker, hifi: Speaker, car: Car, carsub: CarFront, phone: Smartphone, headphones: Headphones, bassbuds: Headset, earbuds: Ear };
export const scoreColor = (s: number) => (s >= 8.5 ? "#22C55E" : s >= 7 ? "#A3E635" : s >= 5 ? "#F59E0B" : "#EF4444");
const F_LO = 20, F_HI = 20000;
const xPct = (f: number) => (Math.log(f / F_LO) / Math.log(F_HI / F_LO)) * 100;

export default function EnvironmentPanel({ mine, reference, genre, version, mineColor, refColor }: {
  mine: TrackProfile; reference: TrackProfile | null; genre: string; version: number; mineColor: string; refColor: string;
}) {
  const [which, setWhich] = useState<"mine" | "ref">("mine");
  const [sel, setSel] = useState<EnvId | null>(null);
  const p = which === "ref" && reference ? reference : mine;
  const rep = useMemo(() => translationReport(p, genre), [p, genre]);
  const other = useMemo(() => (which === "mine" && reference ? translationReport(reference, genre) : which === "ref" ? translationReport(mine, genre) : null), [which, reference, mine, genre]);
  const selId = sel ?? rep.worst.env.id;
  const r = rep.results.find(x => x.env.id === selId)!;
  const thirds = thirdsOf(p), tTop = Math.max(...thirds);
  const card = { backgroundColor: "var(--surface)", borderWidth: 1, borderStyle: "solid", borderColor: "var(--border)" } as const;  // longhands: panels override borderColor
  const accent = which === "ref" ? refColor : mineColor;

  return (
    <section className="rounded-2xl p-4 sm:p-6" style={card} aria-label="Playback check">
      <div className="flex flex-wrap items-center gap-3 mb-1">
        <h2 className="text-lg font-bold flex items-center gap-2 mr-auto"><Headphones size={18} style={{ color: accent }} />Playback check</h2>
        {reference && (
          <div role="radiogroup" aria-label="Track" className="flex rounded-xl overflow-hidden border text-xs font-semibold" style={{ borderColor: "var(--border)" }}>
            <button role="radio" aria-checked={which === "mine"} onClick={() => setWhich("mine")} className="px-3 py-1.5" style={which === "mine" ? { backgroundColor: `${mineColor}22`, color: mineColor } : { color: "var(--text-muted)" }}>Your mix · v{version}</button>
            <button role="radio" aria-checked={which === "ref"} onClick={() => setWhich("ref")} className="px-3 py-1.5" style={which === "ref" ? { backgroundColor: `${refColor}22`, color: refColor } : { color: "var(--text-muted)" }}>Reference</button>
          </div>
        )}
      </div>
      <p className="text-xs mb-4" style={{ color: "var(--text-muted)" }}>
        How this {which === "ref" ? "reference" : "version"} sounds on nine real listening systems — rooms, cars, phone and headphones / earphones. Each is scored out of 10 — a mix on your genre&rsquo;s standard scores 10 everywhere, so get every one as close to 10 as you can.
      </p>

      {/* summary */}
      <div className="grid sm:grid-cols-3 gap-2 mb-4">
        <div className="rounded-xl p-3" style={{ border: "1px solid var(--border)" }}>
          <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>Translation score</p>
          <p className="text-2xl font-bold font-mono" style={{ color: scoreColor(rep.overall) }}>{rep.overall.toFixed(1)}<span className="text-sm" style={{ color: "var(--text-muted)" }}> / 10</span></p>
          {other && <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>{which === "mine" ? "Reference" : "Your mix"}: {other.overall.toFixed(1)}</p>}
        </div>
        <div className="rounded-xl p-3" style={{ border: "1px solid var(--border)" }}>
          <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>Best / weakest</p>
          <p className="text-sm mt-1"><span style={{ color: scoreColor(rep.best.score) }}>{rep.best.env.label} {rep.best.score.toFixed(1)}</span></p>
          <p className="text-sm"><span style={{ color: scoreColor(rep.worst.score) }}>{rep.worst.env.label} {rep.worst.score.toFixed(1)}</span></p>
        </div>
        <div className="rounded-xl p-3" style={{ border: "1px solid var(--border)" }}>
          <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>Song covers</p>
          <p className="text-lg font-bold font-mono mt-0.5">{fmtHzShort(r.songRange[0])} – {fmtHzShort(r.songRange[1])}</p>
          {!p.third && <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>Estimated from octaves — upload again for 1/3-octave detail</p>}
        </div>
      </div>

      {/* coverage map */}
      <div className="rounded-xl p-3 mb-4" style={{ border: "1px solid var(--border)" }}>
        <p className="text-xs font-semibold mb-2">Frequency coverage <span className="font-normal" style={{ color: "var(--text-muted)" }}>· what the song carries, and what each system can play (brighter = louder)</span></p>
        <div className="grid grid-cols-[5.5rem_1fr_2.5rem] sm:grid-cols-[8rem_1fr_3rem] gap-x-2 gap-y-1.5 items-center">
          <span className="text-[11px] font-semibold truncate" style={{ color: accent }}>Your song</span>
          <div className="relative h-5 rounded overflow-hidden" style={{ background: "var(--card)" }}>
            {THIRD_OCTAVES.map((f, i) => {
              const a = Math.max(0, Math.min(1, (thirds[i] - (tTop - 40)) / 40));
              const x0 = xPct(f / Math.pow(2, 1 / 6)), x1 = xPct(Math.min(F_HI, f * Math.pow(2, 1 / 6)));
              return <span key={f} className="absolute top-0 bottom-0" style={{ left: `${Math.max(0, x0)}%`, width: `${x1 - Math.max(0, x0)}%`, background: accent, opacity: 0.12 + a * 0.88 }} />;
            })}
          </div>
          <span />
          {rep.results.map(res => {
            const Icon = ICON[res.env.id], on = res.env.id === selId;
            return (
              <button key={res.env.id} onClick={() => setSel(res.env.id)} className="contents text-left" aria-pressed={on} aria-label={`${res.env.label}: ${res.score} out of 10`}>
                <span className="text-[11px] flex items-center gap-1.5 truncate" style={{ color: on ? res.env.color : "var(--text-muted)", fontWeight: on ? 700 : 500 }}><Icon size={12} className="shrink-0" />{res.env.short}</span>
                <span className="relative h-4 rounded overflow-hidden" style={{ background: "var(--card)", outline: on ? `1px solid ${res.env.color}` : undefined }}>
                  {THIRD_OCTAVES.map(f => {
                    const g = responseDb(res.env, f), a = Math.max(0, Math.min(1, (g + 24) / 30));
                    const x0 = xPct(f / Math.pow(2, 1 / 6)), x1 = xPct(Math.min(F_HI, f * Math.pow(2, 1 / 6)));
                    return <span key={f} className="absolute top-0 bottom-0" style={{ left: `${Math.max(0, x0)}%`, width: `${x1 - Math.max(0, x0)}%`, background: res.env.color, opacity: a * 0.85 }} />;
                  })}
                  <span className="absolute top-0 bottom-0 border-x-2" style={{ left: `${xPct(res.heardRange[0])}%`, width: `${xPct(res.heardRange[1]) - xPct(res.heardRange[0])}%`, borderColor: "#ffffffcc" }} title={`You hear ${fmtHzShort(res.heardRange[0])} – ${fmtHzShort(res.heardRange[1])}`} />
                </span>
                <span className="text-xs font-bold font-mono text-right" style={{ color: scoreColor(res.score) }}>{res.score.toFixed(1)}</span>
              </button>
            );
          })}
          <span />
          <div className="relative h-4 text-[9px] font-mono" style={{ color: "var(--text-muted)" }}>
            {[20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].map(f => (
              <span key={f} className="absolute -translate-x-1/2" style={{ left: `${xPct(f)}%` }}>{f >= 1000 ? `${f / 1000}k` : f}</span>
            ))}
          </div>
          <span />
        </div>
        <p className="text-[10px] mt-1" style={{ color: "var(--text-muted)" }}>White brackets = the part of your song you&rsquo;ll actually hear on that system.</p>
      </div>

      {/* tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 mb-4">
        {rep.results.map(res => {
          const Icon = ICON[res.env.id], on = res.env.id === selId, o = other?.results.find(x => x.env.id === res.env.id);
          return (
            <button key={res.env.id} onClick={() => setSel(res.env.id)} aria-pressed={on} className="text-left rounded-xl p-3 transition-colors"
              style={{ border: `1px solid ${on ? res.env.color : "var(--border)"}`, backgroundColor: on ? `${res.env.color}12` : "var(--card)" }}>
              <span className="flex items-center gap-2 text-xs font-semibold" style={{ color: res.env.color }}><Icon size={15} />{res.env.label}</span>
              <span className="flex items-baseline gap-1 mt-1.5">
                <span className="text-2xl font-bold font-mono" style={{ color: scoreColor(res.score) }}>{res.score.toFixed(1)}</span>
                <span className="text-xs" style={{ color: "var(--text-muted)" }}>/ 10</span>
                {o && <span className="ml-auto text-[10px] font-mono" style={{ color: which === "mine" ? refColor : mineColor }}>{which === "mine" ? "ref" : "you"} {o.score.toFixed(1)}</span>}
              </span>
              <span className="block h-1.5 rounded-full mt-1.5 overflow-hidden" style={{ background: "var(--border)" }}>
                <span className="block h-full rounded-full" style={{ width: `${res.score * 10}%`, background: scoreColor(res.score) }} />
              </span>
              <span className="block text-[11px] mt-1.5 truncate" style={{ color: "var(--text-muted)" }}>{res.verdict}</span>
            </button>
          );
        })}
      </div>

      <EnvDetail r={r} />

      {rep.shared.length > 0 && (
        <div className="rounded-xl p-3 sm:p-4 mt-4" style={{ border: "1px solid var(--border)" }}>
          <p className="text-sm font-bold mb-2 flex items-center gap-2"><Wrench size={15} style={{ color: accent }} />Fixes that help the most systems</p>
          <ol className="space-y-2">
            {rep.shared.map((s, i) => (
              <li key={s.id} className="text-sm flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0" style={{ background: `${accent}22`, color: accent }}>{i + 1}</span>
                <span className="flex-1 min-w-[12rem]">{s.text}</span>
                <span className="flex gap-1">{s.envs.map(e => { const res = rep.results.find(x => x.env.id === e)!; const Icon = ICON[e]; return <span key={e} title={res.env.label} className="w-6 h-6 rounded-md flex items-center justify-center" style={{ background: `${res.env.color}1f`, color: res.env.color }}><Icon size={12} /></span>; })}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function EnvDetail({ r }: { r: EnvResult }) {
  const Icon = ICON[r.env.id], c = r.env.color;
  const comps = Object.entries(r.comps) as [CompKey, number][];
  return (
    <div className="rounded-xl p-3 sm:p-4" style={{ border: `1px solid ${c}55`, background: `${c}0a` }}>
      <div className="flex flex-wrap items-start gap-3 mb-3">
        <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${c}22`, color: c }}><Icon size={20} /></span>
        <div className="flex-1 min-w-[14rem]">
          <p className="text-base font-bold">{r.env.label} <span className="font-mono" style={{ color: scoreColor(r.score) }}>{r.score.toFixed(1)}/10</span> <span className="text-xs font-normal" style={{ color: "var(--text-muted)" }}>· {r.verdict}</span></p>
          <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>{r.env.about}</p>
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-2 mb-3 text-xs">
        {([["Song covers", r.songRange], ["System plays", r.systemRange], ["You'll hear", r.heardRange]] as const).map(([k, v]) => (
          <div key={k} className="rounded-lg px-3 py-2" style={{ border: "1px solid var(--border)", background: "var(--card)" }}>
            <p style={{ color: "var(--text-muted)" }}>{k}</p>
            <p className="font-mono font-bold text-sm">{fmtHzShort(v[0])} – {fmtHzShort(v[1])}</p>
          </div>
        ))}
      </div>

      <div className="grid md:grid-cols-2 gap-3 mb-3">
        <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--card)" }}>
          <p className="text-xs font-semibold mb-2">What makes the score</p>
          <div className="space-y-1.5">
            {comps.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[1fr_6rem_2rem] items-center gap-2 text-[11px]">
                <span style={{ color: "var(--text-muted)" }}>{COMP_LABEL[k]}</span>
                <span className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--border)" }}><span className="block h-full rounded-full" style={{ width: `${v * 10}%`, background: scoreColor(v) }} /></span>
                <span className="font-mono text-right" style={{ color: scoreColor(v) }}>{v.toFixed(1)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--card)" }}>
          <p className="text-xs font-semibold mb-2">Band by band <span className="font-normal" style={{ color: "var(--text-muted)" }}>· vs the standard, as this system hears it</span></p>
          <div className="grid grid-cols-10 gap-1 items-end h-24" role="img" aria-label="Band deviations on this system">
            {r.bands.map(b => {
              const col = b.status === "silent" ? "#6B7280" : b.status === "ok" ? "#22C55E" : b.status === "high" ? "#EF4444" : "#38BDF8";
              const h = Math.min(44, Math.abs(b.dev) * 5);
              return (
                <div key={b.key} className="relative h-full" title={`${b.label} (${b.range}): ${b.dev > 0 ? "+" : ""}${b.dev} dB vs standard · system ${b.response > 0 ? "+" : ""}${b.response} dB${b.status === "silent" ? " · not reproduced" : ""}`}>
                  <span className="absolute left-0 right-0 rounded-sm" style={{ top: `${50 - (b.tolUp * 5)}%`, height: `${(b.tolUp + b.tolDn) * 5}%`, background: "#ffffff10" }} />
                  <span className="absolute left-0 right-0 top-1/2 h-px" style={{ background: "#ffffff30" }} />
                  <span className="absolute left-[15%] right-[15%] rounded-sm" style={{ background: col, opacity: b.status === "silent" ? 0.35 : 0.9, ...(b.dev >= 0 ? { bottom: "50%", height: `${h}%` } : { top: "50%", height: `${h}%` }) }} />
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-10 gap-1 mt-1 text-[8px] text-center" style={{ color: "var(--text-muted)" }}>
            {["Sub", "Low", "Bass", "Lo-mid", "Body", "Mid", "Up-mid", "Pres", "Brill", "Air"].map(l => <span key={l} className="truncate">{l}</span>)}
          </div>
          <p className="text-[10px] mt-1.5" style={{ color: "var(--text-muted)" }}><span style={{ color: "#EF4444" }}>■</span> too much · <span style={{ color: "#38BDF8" }}>■</span> too little · <span style={{ color: "#22C55E" }}>■</span> in range · <span style={{ color: "#6B7280" }}>■</span> this system can&rsquo;t play it · shaded = allowed window</p>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-3">
        <div>
          <p className="text-xs font-semibold mb-1.5 flex items-center gap-1.5"><AlertTriangle size={13} style={{ color: "#F59E0B" }} />What&rsquo;s missing or lost</p>
          {r.missing.length ? (
            <ul className="space-y-1">{r.missing.map(m => <li key={m} className="text-xs flex gap-2" style={{ color: "var(--text-muted)" }}><span className="mt-1.5 w-1 h-1 rounded-full shrink-0" style={{ background: "#F59E0B" }} />{m}</li>)}</ul>
          ) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>Nothing important goes missing on this system.</p>}
        </div>
        <div>
          <p className="text-xs font-semibold mb-1.5 flex items-center gap-1.5"><Wrench size={13} style={{ color: c }} />To get closer to 10</p>
          {r.fixes.length ? (
            <ol className="space-y-1.5">{r.fixes.map((f, i) => (
              <li key={f.id} className="text-xs flex gap-2">
                <span className="w-4 h-4 rounded-full text-[9px] font-bold flex items-center justify-center shrink-0 mt-0.5" style={{ background: `${c}22`, color: c }}>{i + 1}</span>
                <span><span className="font-semibold">{f.text}</span><span style={{ color: "var(--text-muted)" }}> — {f.why}</span></span>
              </li>
            ))}</ol>
          ) : <p className="text-xs" style={{ color: "#22C55E" }}>Already at its best here.</p>}
        </div>
      </div>
      <p className="text-[11px] mt-3 flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}><Info size={12} />Real-world check: listen on {r.env.checkOn}.</p>
    </div>
  );
}

"use client";
/**
 * Project page parts — processing pipeline, stat pills, before/after metrics
 * and the A/B player (original vs AI master) with a waveform.
 *
 * Egress: the player only reads audio that's already in the browser cache on
 * its own. Anything not cached is fetched only when the user presses Play,
 * and is cached from then on (load() is cache-first and logged).
 */
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Play, Pause, AlertTriangle, Upload, ScanSearch, SlidersHorizontal, Wand2, PackageCheck, Scale, CloudDownload } from "lucide-react";

export const MASTER_GOLD = "#F0A500";

// ─────────────────────────── pipeline ───────────────────────────
export type StepStatus = "done" | "active" | "pending" | "error";
export interface Step { key: string; label: string; status: StepStatus }
const STEP_ICON: Record<string, React.ComponentType<{ size?: number }>> = {
  upload: Upload, analysis: ScanSearch, mixing: SlidersHorizontal, mastering: Wand2, ready: PackageCheck,
};

export function Pipeline({ steps, pct, label, sub, color, error, onRetry, live }: {
  steps: Step[]; pct: number; label: string; sub?: string; color: string; error?: string | null; onRetry?: () => void; live: boolean;
}) {
  return (
    <div>
      <style>{`@keyframes nk-shimmer{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}@keyframes nk-ring{0%{box-shadow:0 0 0 0 var(--ring)}100%{box-shadow:0 0 0 10px transparent}}`}</style>
      <ol className="flex items-start" aria-label="Processing steps">
        {steps.map((s, i) => {
          const Icon = STEP_ICON[s.key] ?? Check;
          const c = s.status === "error" ? "#EF4444" : s.status === "pending" ? "var(--text-muted)" : color;
          return (
            <li key={s.key} className="flex-1 flex flex-col items-center relative min-w-0" aria-current={s.status === "active" ? "step" : undefined}>
              {i > 0 && (
                <div className="absolute top-[18px] right-1/2 w-full h-[2px] -z-0" style={{ backgroundColor: "var(--border)" }}>
                  <div className="h-full transition-all duration-700" style={{ width: s.status === "pending" ? "0%" : "100%", backgroundColor: color }} />
                </div>
              )}
              <div className="relative z-10 w-9 h-9 rounded-full flex items-center justify-center border-2 transition-colors"
                style={{
                  borderColor: s.status === "pending" ? "var(--border)" : c,
                  backgroundColor: s.status === "done" ? color : "var(--surface)",
                  color: s.status === "done" ? "#000" : c,
                  animation: s.status === "active" && live ? "nk-ring 1.4s ease-out infinite" : undefined,
                  ["--ring" as string]: `${color}66`,
                }}>
                {s.status === "done" ? <Check size={17} strokeWidth={3} /> : s.status === "active" && live ? <Loader2 size={16} className="animate-spin" /> : s.status === "error" ? <AlertTriangle size={15} /> : <Icon size={16} />}
              </div>
              <span className="mt-2 text-[11px] sm:text-xs font-semibold text-center truncate max-w-full px-0.5" style={{ color: s.status === "pending" ? "var(--text-muted)" : "var(--text)" }}>{s.label}</span>
            </li>
          );
        })}
      </ol>
      <div className="mt-5 h-2 rounded-full overflow-hidden relative" style={{ backgroundColor: "var(--card)" }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full transition-[width] duration-700 ease-out relative overflow-hidden" style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${color}aa, ${color})` }}>
          {live && <div className="absolute inset-y-0 w-1/3" style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent)", animation: "nk-shimmer 1.6s linear infinite" }} />}
        </div>
      </div>
      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold" style={{ color: error ? "#EF4444" : "var(--text)" }}>{error ? "Something went wrong" : label}</p>
          <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>{error ?? sub}</p>
        </div>
        {error && onRetry ? (
          <button onClick={onRetry} className="text-xs font-semibold px-3 py-1.5 rounded-lg shrink-0" style={{ backgroundColor: color, color: "#000" }}>Try again</button>
        ) : (
          <span className="text-2xl font-bold tabular-nums shrink-0" style={{ color }}>{Math.round(pct)}%</span>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────── small bits ───────────────────────────
export function Pill({ label, value, color }: { label: string; value: React.ReactNode; color?: string }) {
  return (
    <div className="rounded-xl px-3 py-2 min-w-0" style={{ backgroundColor: "var(--card)" }}>
      <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>{label}</p>
      <p className="text-sm sm:text-base font-semibold truncate tabular-nums" style={{ color: color ?? "var(--text)" }}>{value}</p>
    </div>
  );
}

export function Card({ title, right, children, className = "", icon }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string; icon?: React.ReactNode }) {
  return (
    <section className={`rounded-2xl p-4 sm:p-5 ${className}`} style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
      {(title || right) && (
        <div className="flex items-center justify-between gap-3 mb-4">
          {title && <h3 className="text-base sm:text-lg font-bold flex items-center gap-2 min-w-0">{icon}{title}</h3>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

/** Before → after rows (mix vs master). `better` decides the colour of the after value. */
export function Compare({ rows, mixColor }: { rows: { label: string; mix: number | null; master: number | null; unit: string; d?: number; better?: (m: number, a: number) => boolean | null }[]; mixColor: string }) {
  const f = (v: number | null, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`);
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
          <th className="text-left font-semibold pb-2">Measure</th>
          <th className="text-right font-semibold pb-2" style={{ color: mixColor }}>Original</th>
          <th className="text-right font-semibold pb-2" style={{ color: MASTER_GOLD }}>Master</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(r => {
          const good = r.mix != null && r.master != null && r.better ? r.better(r.mix, r.master) : null;
          return (
            <tr key={r.label} style={{ borderTop: "1px solid var(--border)" }}>
              <td className="py-2 pr-2" style={{ color: "var(--text-muted)" }}>{r.label}</td>
              <td className="py-2 text-right font-mono">{f(r.mix, r.d)}<span className="text-[10px] ml-0.5" style={{ color: "var(--text-muted)" }}>{r.unit}</span></td>
              <td className="py-2 text-right font-mono font-semibold" style={{ color: good == null ? undefined : good ? "#22C55E" : "#F59E0B" }}>{f(r.master, r.d)}<span className="text-[10px] ml-0.5" style={{ color: "var(--text-muted)" }}>{r.unit}</span></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ─────────────────────────── A/B player ───────────────────────────
export interface ABSource {
  id: string; label: string; color: string;
  /** null = not available yet (e.g. master still processing) */
  available: boolean;
  /** true if the audio is already in this browser (playing it is free) */
  cached: boolean;
  /** cache-first loader (may fetch + log egress on a miss) */
  load: () => Promise<Blob | null>;
  lufs?: number | null;
}

async function peaksOf(blob: Blob, n = 600): Promise<{ min: Float32Array; max: Float32Array; duration: number }> {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const ch = buf.getChannelData(0), ch2 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch;
    const min = new Float32Array(n), max = new Float32Array(n), step = ch.length / n;
    for (let p = 0; p < n; p++) {
      let lo = 0, hi = 0;
      const a = Math.floor(p * step), b = Math.floor((p + 1) * step), inc = Math.max(1, Math.floor((b - a) / 400));
      for (let i = a; i < b; i += inc) { const v = (ch[i] + ch2[i]) * 0.5; if (v < lo) lo = v; else if (v > hi) hi = v; }
      min[p] = lo; max[p] = hi;
    }
    return { min, max, duration: buf.duration };
  } finally { ctx.close(); }
}
const fmt = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");

export function ABPlayer({ sources, defaultId }: { sources: ABSource[]; defaultId: string }) {
  const [active, setActive] = useState(defaultId);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [peaks, setPeaks] = useState<Record<string, { min: Float32Array; max: Float32Array; duration: number }>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [match, setMatch] = useState(true);
  const audio = useRef<Record<string, HTMLAudioElement | null>>({});
  const urlsRef = useRef(urls);
  useEffect(() => { urlsRef.current = urls; });
  useEffect(() => () => { for (const u of Object.values(urlsRef.current)) URL.revokeObjectURL(u); }, []);

  const ensure = async (id: string) => {
    if (urlsRef.current[id]) return urlsRef.current[id];
    const src = sources.find(s => s.id === id);
    if (!src?.available) return null;
    setLoading(id);
    try {
      const blob = await src.load();
      if (!blob) return null;
      const u = URL.createObjectURL(blob);
      setUrls(m => ({ ...m, [id]: u }));
      urlsRef.current = { ...urlsRef.current, [id]: u };
      peaksOf(blob).then(p => setPeaks(m => ({ ...m, [id]: p }))).catch(() => {});
      return u;
    } finally { setLoading(null); }
  };
  // cached sources load straight away (free) so the waveform is ready
  const key = sources.map(s => `${s.id}:${s.available}:${s.cached}`).join("|");
  useEffect(() => {
    for (const s of sources) if (s.available && s.cached && !urlsRef.current[s.id]) ensure(s.id);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const lufsOf = (id: string) => sources.find(s => s.id === id)?.lufs ?? null;
  const quietest = Math.min(...sources.map(s => s.lufs ?? Infinity));
  const gainFor = (id: string) => {
    const l = lufsOf(id);
    return match && l != null && Number.isFinite(quietest) ? Math.min(1, Math.pow(10, (quietest - l) / 20)) : 1;
  };
  useEffect(() => { for (const s of sources) { const el = audio.current[s.id]; if (el) el.volume = gainFor(s.id); } });

  const toggle = async () => {
    const u = await ensure(active);
    const el = audio.current[active];
    if (!u || !el) return;
    if (el.paused) { await el.play().catch(() => {}); } else el.pause();
  };
  const switchTo = async (id: string) => {
    if (id === active) return;
    const from = audio.current[active], wasPlaying = from && !from.paused, t = from?.currentTime ?? pos;
    from?.pause();
    setActive(id);
    const u = await ensure(id);
    const to = audio.current[id];
    if (!u || !to) return;
    const sync = () => { try { to.currentTime = Math.min(t, (to.duration || t) - 0.05); } catch { /* */ } if (wasPlaying) to.play().catch(() => {}); };
    if (to.readyState >= 1) sync(); else to.addEventListener("loadedmetadata", sync, { once: true });
  };
  const seek = (f: number) => {
    const el = audio.current[active];
    if (el && el.duration) { el.currentTime = f * el.duration; setPos(el.currentTime); }
  };

  const cur = sources.find(s => s.id === active)!;
  const pk = peaks[active] ?? peaks[sources.find(s => peaks[s.id])?.id ?? ""];
  const dur = audio.current[active]?.duration || pk?.duration || 0;
  const frac = dur ? pos / dur : 0;
  const notCached = sources.filter(s => s.available && !s.cached && !urls[s.id]);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div role="radiogroup" aria-label="Listen to" className="flex rounded-xl overflow-hidden border" style={{ borderColor: "var(--border)" }}>
          {sources.map((s, i) => (
            <button key={s.id} role="radio" aria-checked={active === s.id} disabled={!s.available} onClick={() => switchTo(s.id)}
              className="px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold disabled:opacity-40 flex items-center gap-1.5"
              style={active === s.id ? { backgroundColor: `${s.color}22`, color: s.color } : { color: "var(--text-muted)" }}>
              <span className="font-mono text-[10px] opacity-70">{String.fromCharCode(65 + i)}</span>{s.label}
              {loading === s.id && <Loader2 size={12} className="animate-spin" />}
            </button>
          ))}
        </div>
        {sources.filter(s => s.lufs != null).length > 1 && (
          <button onClick={() => setMatch(m => !m)} aria-pressed={match} className="flex items-center gap-1.5 text-xs px-2.5 py-2 rounded-lg border"
            style={{ borderColor: match ? `${cur.color}88` : "var(--border)", color: match ? cur.color : "var(--text-muted)" }}
            title="Plays both at the same loudness so you judge tone and punch, not volume">
            <Scale size={13} />Level-matched {match ? "on" : "off"}
          </button>
        )}
      </div>

      <div className="flex items-center gap-3">
        <button onClick={toggle} disabled={!cur.available || loading === active} aria-label={playing ? "Pause" : "Play"}
          className="w-12 h-12 rounded-full flex items-center justify-center shrink-0 transition hover:scale-105 disabled:opacity-50"
          style={{ backgroundColor: cur.color, color: "#000", boxShadow: `0 6px 20px ${cur.color}55` }}>
          {loading === active ? <Loader2 size={20} className="animate-spin" /> : playing ? <Pause size={20} fill="#000" /> : <Play size={20} fill="#000" className="ml-0.5" />}
        </button>
        <div className="flex-1 min-w-0">
          <div className="relative h-16 rounded-lg overflow-hidden cursor-pointer" style={{ backgroundColor: "var(--card)" }}
            onClick={e => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width); }}
            role="slider" aria-label="Seek" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(pos)} tabIndex={0}
            onKeyDown={e => { if (e.key === "ArrowRight") seek(Math.min(1, frac + 0.02)); if (e.key === "ArrowLeft") seek(Math.max(0, frac - 0.02)); }}>
            {pk ? (
              <svg viewBox={`0 0 ${pk.max.length} 100`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
                {Array.from(pk.max, (hi, i) => (
                  <line key={i} x1={i} x2={i} y1={50 - Math.min(1, hi) * 46} y2={50 - Math.max(-1, pk.min[i]) * 46}
                    stroke={i / pk.max.length <= frac ? cur.color : "var(--text-muted)"} strokeOpacity={i / pk.max.length <= frac ? 1 : 0.45} strokeWidth="1.05" />
                ))}
              </svg>
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-xs gap-1.5" style={{ color: "var(--text-muted)" }}>
                {!cur.available ? "The master appears here when it's ready" : cur.cached ? <><Loader2 size={13} className="animate-spin" />Reading from this device…</> : <><CloudDownload size={14} />Press play to load — saved on this device after that</>}
              </div>
            )}
            {pk && <div className="absolute top-0 bottom-0 w-px" style={{ left: `${frac * 100}%`, backgroundColor: "var(--text)" }} />}
          </div>
          <div className="flex justify-between text-[11px] font-mono mt-1" style={{ color: "var(--text-muted)" }}>
            <span>{fmt(pos)}</span>
            <span>{cur.label}{match && cur.lufs != null && gainFor(cur.id) < 0.99 ? ` · −${(-20 * Math.log10(gainFor(cur.id))).toFixed(1)} dB to match` : ""}</span>
            <span>{fmt(dur)}</span>
          </div>
        </div>
      </div>
      {notCached.length > 0 && (
        <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>
          {notCached.map(s => s.label).join(" and ")} {notCached.length > 1 ? "aren't" : "isn't"} on this device yet — the first play downloads {notCached.length > 1 ? "them" : "it"} once (counts toward playback), then it's free.
        </p>
      )}
      {sources.map(s => (
        <audio key={s.id} ref={el => { audio.current[s.id] = el; }} src={urls[s.id]} preload="metadata" className="hidden"
          onTimeUpdate={e => { if (s.id === active) setPos(e.currentTarget.currentTime); }}
          onPlay={() => { if (s.id === active) setPlaying(true); }} onPause={() => { if (s.id === active) setPlaying(false); }}
          onEnded={() => setPlaying(false)} />
      ))}
    </div>
  );
}

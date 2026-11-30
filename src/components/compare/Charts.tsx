"use client";
/**
 * Mix Doctor — shared charts (used by the analysis page and the live DAW view):
 * score ring, industry-standard band chart, loudness scale and measure gauges.
 */
import type { BandGap, IndustryCheck } from "@/intelligence/compare/industry";

export const REF = "#14D8C4";
export const IND = "#F0A500";
export const fmt = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`);
export const scoreColor = (s: number) => (s >= 8 ? "#22C55E" : s >= 6 ? "#F59E0B" : "#EF4444");

export function Ring({ value, small = false }: { value: number; small?: boolean }) {
  const r = 52, c = 2 * Math.PI * r, col = scoreColor(value);
  return (
    <svg viewBox="0 0 130 130" className={small ? "w-20 h-20 shrink-0" : "w-32 h-32 sm:w-36 sm:h-36 shrink-0"} role="img" aria-label={`Rating ${value} out of 10`}>
      <circle cx="65" cy="65" r={r} fill="none" stroke="var(--border)" strokeWidth="10" />
      <circle cx="65" cy="65" r={r} fill="none" stroke={col} strokeWidth="10" strokeLinecap="round"
        strokeDasharray={`${(value / 10) * c} ${c}`} transform="rotate(-90 65 65)" />
      <text x="65" y="66" textAnchor="middle" fontSize="32" fontWeight="700" fill="var(--text)">{value.toFixed(1)}</text>
      <text x="65" y="88" textAnchor="middle" fontSize="12" fill="var(--text-muted)">out of 10</text>
    </svg>
  );
}

export function StandardsChart({ gaps, refGaps }: { gaps: BandGap[]; refGaps?: BandGap[] }) {
  const vals = gaps.flatMap(g => [g.target - g.tol, g.target + g.tol, Math.max(-45, g.mine)]).concat(refGaps?.map(g => Math.max(-45, g.mine)) ?? []);
  const lo = Math.floor(Math.min(...vals) / 5) * 5 - 2, hi = Math.ceil(Math.max(...vals) / 5) * 5 + 1;
  const W = 700, H = 260, padL = 34, padB = 48, bw = (W - padL) / gaps.length;
  const y = (v: number) => 6 + (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (H - padB - 6);
  const ticks = Array.from({ length: Math.floor((hi - lo) / 5) + 1 }, (_, i) => Math.ceil(lo / 5) * 5 + i * 5).filter(t => t <= hi);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Your energy per frequency band against the industry standard range, with the change each band needs">
      {ticks.map(t => <g key={t}><line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--border)" /><text x={padL - 4} y={y(t) + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)">{t}</text></g>)}
      {/* standard curve */}
      <path d={gaps.map((g, i) => `${i ? "L" : "M"}${padL + (i + 0.5) * bw},${y(g.target)}`).join(" ")} fill="none" stroke="#22C55E" strokeWidth="1.5" strokeDasharray="4 3" opacity="0.8" />
      {gaps.map((g, i) => {
        const cx = padL + (i + 0.5) * bw, ok = g.need === 0, far = Math.abs(g.mine - g.target) > g.tol * 2;
        const col = ok ? "#22C55E" : far ? "#EF4444" : "#F59E0B";
        const r = refGaps?.[i];
        return (
          <g key={g.key}>
            <rect x={cx - bw * 0.3} y={y(g.target + g.tol)} width={bw * 0.6} height={y(g.target - g.tol) - y(g.target + g.tol)} rx="3" fill="#22C55E" opacity="0.18" />
            {!ok && <line x1={cx} x2={cx} y1={y(g.mine)} y2={y(g.mine + g.need)} stroke={col} strokeWidth="2" markerEnd="url(#arrow)" opacity="0.9" />}
            {r && <line x1={cx - bw * 0.28} x2={cx + bw * 0.28} y1={y(r.mine)} y2={y(r.mine)} stroke={REF} strokeWidth="2" />}
            <circle cx={cx} cy={y(g.mine)} r="5.5" fill={col} stroke="var(--surface)" strokeWidth="2" />
            <text x={cx} y={H - padB + 15} textAnchor="middle" fontSize="10" fill="var(--text-muted)">{g.label.replace("Low bass", "Low").replace("Low mids", "Lo-mid").replace("Upper mids", "Up-mid").replace("Brilliance", "Brill")}</text>
            <text x={cx} y={H - padB + 29} textAnchor="middle" fontSize="10.5" fontWeight="700" fill={col}>{ok ? "OK" : `${g.need > 0 ? "+" : "−"}${Math.abs(g.need).toFixed(1)} dB`}</text>
            <text x={cx} y={H - padB + 42} textAnchor="middle" fontSize="9" fill="var(--text-muted)">{g.range.replace(" Hz", "").replace(" kHz", "k")}</text>
          </g>
        );
      })}
      <defs><marker id="arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--text-muted)" /></marker></defs>
    </svg>
  );
}

/** Loudness: where the standard sits and where your mix is, with the gain needed. */
export function LoudnessScale({ mine, refV, lo, hi, target, need, genre }: { mine: number; refV?: number; lo: number; hi: number; target: number; need: number; genre: string }) {
  const min = -24, max = -4, pos = (v: number) => `${Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100))}%`;
  const inside = mine >= lo && mine <= hi;
  const col = inside ? "#22C55E" : Math.abs(need) > 4 ? "#EF4444" : "#F59E0B";
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-2">
        <span className="text-sm font-semibold">Integrated loudness</span>
        <span className="text-xs" style={{ color: "var(--text-muted)" }}>{genre} standard {lo} … {hi} LUFS · target {target}</span>
        <span className="text-sm font-mono ml-auto" style={{ color: col }}>
          {fmt(mine)} LUFS → {Math.abs(need) < 0.3 ? "on target" : `${need > 0 ? "+" : "−"}${Math.abs(need).toFixed(1)} dB needed`}
        </span>
      </div>
      <div className="relative h-3 rounded-full" style={{ backgroundColor: "var(--card)" }}>
        <div className="absolute top-0 bottom-0 rounded-full" style={{ left: pos(lo), width: `calc(${pos(hi)} - ${pos(lo)})`, backgroundColor: "#22C55E", opacity: 0.3 }} />
        <div className="absolute -top-1 w-0.5 h-5" style={{ left: pos(target), backgroundColor: "#22C55E" }} title={`Target ${target} LUFS`} />
        <div className="absolute -top-1 w-0.5 h-5" style={{ left: pos(-14), backgroundColor: "var(--text-muted)", opacity: 0.6 }} title="Streaming normalisation (−14 LUFS)" />
        {refV != null && <div className="absolute -top-1.5 w-1 h-6 rounded" style={{ left: pos(refV), backgroundColor: REF }} title={`Reference ${fmt(refV)} LUFS`} />}
        <div className="absolute -top-1.5 w-4 h-6 rounded-sm -translate-x-1/2 border-2" style={{ left: pos(mine), backgroundColor: col, borderColor: "var(--surface)" }} />
      </div>
      <div className="relative h-4 text-[10px] font-mono mt-1" style={{ color: "var(--text-muted)" }}>
        {[-24, -20, -16, -14, -12, -8, -4].map(t => <span key={t} className="absolute -translate-x-1/2" style={{ left: pos(t) }}>{t}</span>)}
      </div>
    </div>
  );
}

/** One industry measure: shaded commercial range, your marker, reference tick. */
export function Gauge({ c, refCheck }: { c: IndustryCheck; refCheck?: IndustryCheck }) {
  const span = c.max - c.min, pos = (v: number) => `${Math.max(0, Math.min(100, ((v - c.min) / span) * 100))}%`;
  const col = c.status === "in" ? "#22C55E" : c.status === "near" ? "#F59E0B" : "#EF4444";
  const isBool = c.label.startsWith("Mono low end");
  const show = (v: number) => (isBool ? (v ? "Yes" : "No") : `${fmt(v, c.unit === "" ? 2 : 1)}${c.unit ? ` ${c.unit}` : ""}`);
  return (
    <div className="rounded-xl p-3" style={{ backgroundColor: "var(--card)" }}>
      <div className="flex items-baseline gap-2 mb-2">
        <span className="text-sm font-semibold flex-1 min-w-0 truncate">{c.label}</span>
        <span className="text-sm font-mono" style={{ color: col }}>{show(c.value)}</span>
      </div>
      {!isBool && (
        <div className="relative h-2 rounded-full mb-1" style={{ backgroundColor: "var(--surface)" }}>
          <div className="absolute top-0 bottom-0 rounded-full" style={{ left: pos(c.lo), width: `calc(${pos(c.hi)} - ${pos(c.lo)})`, backgroundColor: "#22C55E", opacity: 0.35 }} />
          {refCheck && <div className="absolute -top-1 w-0.5 h-4 rounded" style={{ left: pos(refCheck.value), backgroundColor: REF }} title={`Reference: ${show(refCheck.value)}`} />}
          <div className="absolute -top-1 w-3 h-4 rounded-sm -translate-x-1/2 border-2" style={{ left: pos(c.value), backgroundColor: col, borderColor: "var(--surface)" }} />
        </div>
      )}
      {!isBool && <div className="flex justify-between text-[10px] font-mono mb-1.5" style={{ color: "var(--text-muted)" }}>
        <span>{c.min}</span><span>standard {c.lo} … {c.hi}{c.unit ? ` ${c.unit}` : ""}</span><span>{c.max}</span>
      </div>}
      <p className="text-xs" style={{ color: "var(--text-muted)" }}>{c.note}</p>
    </div>
  );
}


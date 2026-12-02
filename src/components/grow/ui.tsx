"use client";
// Shared building blocks for the Grow pages (Trending · Artists · Publish).

import { useEffect, useState, type ReactNode } from "react";
import { UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import Navbar from "@/components/Navbar";
import { P } from "./theme";

export function useDark() {
  const [dark, setDark] = useState(true);
  useEffect(() => {
    setDark(localStorage.getItem("nokashi-theme") !== "light");
    const ob = new MutationObserver(() => setDark(!document.documentElement.classList.contains("theme-light")));
    ob.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => ob.disconnect();
  }, []);
  return dark;
}

/** Page frame + sign-in check, in the Grow petrol-teal theme. Children render once the user is known. */
export function GrowShell({ accent, title, subtitle, actions, children, wide }: {
  accent: string; title: string; subtitle?: ReactNode; actions?: ReactNode; children: (userId: string) => ReactNode; wide?: boolean;
}) {
  const router = useRouter();
  const [uid, setUid] = useState<string | null>(null);
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => { if (!user) router.push("/login"); else setUid(user.id); });
  }, [router]);
  return (
    <div className="min-h-screen relative" style={PETROL_VARS}>
      <div className="relative z-50"><Navbar accentColor={accent} /></div>
      <div className={`relative z-10 mx-auto px-4 md:px-8 py-8 ${wide ? "max-w-7xl" : "max-w-6xl"}`}>
        <div className="flex flex-wrap items-end gap-3 justify-between mb-6">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] mb-1" style={{ color: accent }}>Artist Home</p>
            <h1 className="text-3xl md:text-4xl font-bold">{title}</h1>
            {subtitle && <p className="mt-1 text-sm" style={{ color: "var(--text-muted)" }}>{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
        {uid ? children(uid) : <div className="py-20 text-center text-sm" style={{ color: "var(--text-muted)" }}>Loading…</div>}
      </div>
    </div>
  );
}

export const PETROL_VARS = {
  "--background": P.bg, "--surface": P.surface, "--card": P.surfaceSolid, "--border": P.border,
  "--text": P.text, "--text-muted": P.muted, "--accent": P.accent,
  backgroundColor: P.bg, color: P.text,
  backgroundImage: "radial-gradient(1200px 600px at 85% -10%, rgba(20,184,166,0.18), transparent 60%), radial-gradient(900px 500px at -10% 30%, rgba(15,118,110,0.18), transparent 60%)",
} as React.CSSProperties;

export const Card = ({ children, className = "", style }: { children: ReactNode; className?: string; style?: React.CSSProperties }) => (
  <div className={`rounded-2xl border p-4 md:p-5 ${className}`} style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", ...style }}>{children}</div>
);

export const Label = ({ children }: { children: ReactNode }) => (
  <p className="text-[11px] uppercase tracking-wider mb-2 font-semibold" style={{ color: "var(--text-muted)" }}>{children}</p>
);

export function Chip({ active, color, onClick, children, title }: { active?: boolean; color: string; onClick?: () => void; children: ReactNode; title?: string }) {
  return (
    <button onClick={onClick} title={title}
      className="text-xs px-3 py-1.5 rounded-full border transition whitespace-nowrap"
      style={{ borderColor: active ? color : "var(--border)", backgroundColor: active ? color + "22" : "transparent", color: active ? color : "var(--text-muted)", fontWeight: active ? 600 : 400 }}>
      {children}
    </button>
  );
}

export function Btn({ children, onClick, color, ghost, disabled, title, small, type }: {
  children: ReactNode; onClick?: () => void; color: string; ghost?: boolean; disabled?: boolean; title?: string; small?: boolean; type?: "button" | "submit";
}) {
  return (
    <button type={type ?? "button"} onClick={onClick} disabled={disabled} title={title}
      className={`${small ? "text-xs px-3 py-1.5" : "text-sm px-4 py-2"} rounded-lg font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5`}
      style={ghost ? { border: `1px solid ${color}66`, color } : { backgroundColor: color, color: "#0b0b0b" }}>
      {children}
    </button>
  );
}

export function Stat({ label, value, sub, color, delta }: { label: string; value: string; sub?: ReactNode; color: string; delta?: { v: number | null; label: string } }) {
  return (
    <div className="rounded-xl border p-3" style={{ borderColor: "var(--border)", backgroundColor: "rgba(127,127,127,0.04)" }}>
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>
        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color }} />{label}
      </div>
      <div className="text-2xl font-bold mt-1 tabular-nums">{value}</div>
      {delta && delta.v != null && (
        <div className="text-xs mt-0.5 tabular-nums" style={{ color: delta.v > 0 ? "#22c55e" : delta.v < 0 ? "#f43f5e" : "var(--text-muted)" }}>
          {delta.v > 0 ? "▲" : delta.v < 0 ? "▼" : "•"} {delta.v > 0 ? "+" : ""}{delta.label}
        </div>
      )}
      {sub && <div className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>{sub}</div>}
    </div>
  );
}

/** Tiny line chart (no axes) for growth tiles. */
export function Sparkline({ values, color, height = 36 }: { values: number[]; color: string; height?: number }) {
  if (values.length < 2) return null;
  const w = 160, min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${height - 3 - ((v - min) / span) * (height - 6)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="w-full" style={{ height }} preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="text-sm py-8 text-center" style={{ color: "var(--text-muted)" }}>{children}</div>;
}

export function Notice({ children, color = "#F0A500" }: { children: ReactNode; color?: string }) {
  return <div className="text-xs rounded-lg px-3 py-2 border" style={{ borderColor: color + "55", backgroundColor: color + "12", color: "var(--text)" }}>{children}</div>;
}

export const timeAgo = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d < 45 ? `${d} day${d === 1 ? "" : "s"} ago` : d < 365 ? `${Math.round(d / 30)} months ago` : `${(d / 365).toFixed(1).replace(/\.0$/, "")} years ago`;
};

export function Avatar({ src, size = 44 }: { src?: string; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" className="rounded-full object-cover flex-shrink-0" style={{ width: size, height: size }} />
    : <div className="rounded-full flex-shrink-0 flex items-center justify-center" style={{ width: size, height: size, backgroundColor: "var(--border)" }}><UserRound size={size / 2.4} /></div>;
}

"use client";
// Floating plugin window — src/components/daw/plugins/PluginWindow.tsx
// Non-modal like a DAW plugin: the mixer stays usable behind it. Drag it by the
// title bar on a computer; on a phone it opens as a bottom sheet.

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export function PluginWindow({ title, sub, color, onClose, children, width = 620, actions }: {
  title: string; sub?: string; color: string; onClose: () => void; children: React.ReactNode; width?: number; actions?: React.ReactNode;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  const style: React.CSSProperties = pos ? { left: pos.x, top: pos.y, translate: "none", transform: "none" } : {};
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-label={title}
      className="fixed z-[60] outline-none flex flex-col shadow-2xl border overflow-hidden
                 inset-x-0 bottom-0 max-h-[88vh] rounded-t-2xl
                 sm:inset-auto sm:max-h-[90vh] sm:rounded-2xl sm:left-1/2 sm:top-20 sm:-translate-x-1/2"
      style={{ ...style, width: `min(100vw, ${width}px)`, background: "var(--surface)", borderColor: `${color}66` }}>
      <div className="flex items-center gap-2 px-3 py-2 border-b select-none sm:cursor-move touch-none"
        style={{ borderColor: "var(--border)", background: `linear-gradient(90deg, ${color}26, transparent)` }}
        onPointerDown={e => {
          if (window.innerWidth < 640 || (e.target as HTMLElement).closest("button")) return;
          const r = box.current!.getBoundingClientRect();
          drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
          const d = drag.current; if (!d) return;
          const w = box.current!.offsetWidth;
          setPos({ x: Math.max(0, Math.min(window.innerWidth - w, e.clientX - d.dx)), y: Math.max(0, Math.min(window.innerHeight - 60, e.clientY - d.dy)) });
        }}
        onPointerUp={() => { drag.current = null; }}>
        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
        <div className="min-w-0 mr-auto">
          <p className="text-sm font-bold leading-tight truncate">{title}</p>
          {sub && <p className="text-[10px] leading-tight truncate" style={{ color: "var(--text-muted)" }}>{sub}</p>}
        </div>
        {actions}
        <button onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center" aria-label="Close" style={{ color: "var(--text-muted)" }}><X size={16} /></button>
      </div>
      <div className="overflow-y-auto p-3 sm:p-4">{children}</div>
    </div>
  );
}

/** Small labelled group used inside plugin windows. */
export function Group({ title, color, children, right }: { title: string; color: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="rounded-xl border p-2.5" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color }}>{title}</span>
        <div className="ml-auto flex items-center gap-1">{right}</div>
      </div>
      {children}
    </div>
  );
}

/** Segmented buttons. */
export function Seg<T extends string>({ value, options, onChange, color, size = "sm" }: {
  value: T; options: { id: T; label: string; title?: string }[]; onChange: (v: T) => void; color: string; size?: "sm" | "xs";
}) {
  return (
    <div className="flex flex-wrap rounded-lg overflow-hidden border" style={{ borderColor: "var(--border)" }} role="radiogroup">
      {options.map(o => (
        <button key={o.id} role="radio" aria-checked={value === o.id} title={o.title} onClick={() => onChange(o.id)}
          className={`${size === "xs" ? "h-7 px-2 text-[10px]" : "h-8 px-2.5 text-[11px]"} font-semibold`}
          style={value === o.id ? { background: `${color}2e`, color } : { color: "var(--text-muted)" }}>{o.label}</button>
      ))}
    </div>
  );
}

export const linToDb = (v: number) => (v <= 1e-5 ? -Infinity : 20 * Math.log10(v));
export const dbToLinSend = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));

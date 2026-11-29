"use client";
/**
 * Vocal Surgeon — manual editors.
 *
 *  TimingEditor: reference lane on top (song / beat / reference singer / guide
 *  / lead — your choice), the original take, then the fixed take, over the
 *  tempo grid. Each word has a handle: drag it, or select it and nudge with
 *  the keyboard. Double-click (or long-press) a word to hear it.
 *
 *  PitchEditor: the same reference lane on top, then a piano roll with the sung
 *  curve, the corrected plan, the measured result and (when available) the
 *  reference singer's melody. Drag note blocks by semitones.
 *
 *  Both: drag empty space to scroll, Ctrl/⌘ + wheel or the zoom buttons to
 *  zoom, playhead follows while playing (toggle), works with touch.
 *  Keys (editor focused): ←/→ previous/next, Shift+←/→ nudge 1 ms (Alt: 10 ms),
 *  S snap, Delete leave as sung, Enter fix — ↑/↓ move a note, B bypass, 0 reset.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ZoomIn, ZoomOut, Maximize2, LocateFixed } from "lucide-react";
import type { Anchor, Grid, Subdivision } from "@/intelligence/vocal/timing";
import { gridStep } from "@/intelligence/vocal/timing";
import type { PitchTrack } from "@/intelligence/vocal/pitch";
import type { Note } from "@/intelligence/vocal/tune";
import { noteName } from "@/intelligence/vocal/tune";

export const ROSE = "#F43F5E";
export const SEL = "#A78BFA";
export const GOOD = "#22C55E", WARN = "#F59E0B", BAD = "#EF4444", ORIG = "#94A3B8", GUIDE = "#14D8C4", REFC = "#00B7FF";
export interface View { start: number; span: number }
export interface RefLane { data: Float32Array; sr: number; label: string; color: string }

// ── shared plumbing ──
const themeSub = (cb: () => void) => {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => mo.disconnect();
};
function useThemeKey() { return useSyncExternalStore(themeSub, () => document.documentElement.className, () => ""); }
const narrowSub = (cb: () => void) => { window.addEventListener("resize", cb); return () => window.removeEventListener("resize", cb); };
const vhSub = (cb: () => void) => { window.addEventListener("resize", cb); return () => window.removeEventListener("resize", cb); };
function useViewportH() { return useSyncExternalStore(vhSub, () => window.innerHeight, () => 900); }
/** Editor height: about half the screen, so the whole editor and the transport fit at once. */
const editorH = (vh: number) => Math.round(Math.min(520, Math.max(340, vh * 0.5)));
export function useNarrow() { return useSyncExternalStore(narrowSub, () => window.innerWidth < 640, () => false); }
const cssVar = (n: string, fb: string) => (typeof document === "undefined" ? fb : getComputedStyle(document.documentElement).getPropertyValue(n).trim() || fb);

function useWidth(ref: React.RefObject<HTMLDivElement | null>) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export function clampView(v: View, duration: number): View {
  const span = Math.max(0.25, Math.min(duration || 1, v.span));
  return { span, start: Math.max(0, Math.min(Math.max(0, duration - span), v.start)) };
}

/** Wheel zoom/pan + playhead loop (+ follow) shared by both editors. */
function useCanvasChrome(canvasWrap: React.RefObject<HTMLDivElement | null>, playhead: React.RefObject<HTMLDivElement | null>,
  view: View, duration: number, onView: (v: View) => void, getPos: () => number, playing: boolean, follow: boolean) {
  const viewRef = useRef(view), cbRef = useRef(onView), followRef = useRef(follow);
  useEffect(() => { viewRef.current = view; cbRef.current = onView; followRef.current = follow; });
  useEffect(() => {
    const el = canvasWrap.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const v = viewRef.current, r = el.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const k = Math.exp(e.deltaY * 0.0025), span = v.span * k, t = v.start + fx * v.span;
        cbRef.current(clampView({ span, start: t - fx * span }, duration));
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        const d = ((e.shiftKey ? e.deltaY : e.deltaX) / r.width) * v.span;
        cbRef.current(clampView({ ...v, start: v.start + d }, duration));
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [canvasWrap, duration]);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = playhead.current, v = viewRef.current, t = getPos();
      if (playing && followRef.current && (t > v.start + v.span * 0.92 || t < v.start)) {
        cbRef.current(clampView({ ...v, start: t - v.span * 0.1 }, duration));
      }
      if (el) {
        const f = (t - viewRef.current.start) / viewRef.current.span;
        el.style.display = f >= 0 && f <= 1 ? "block" : "none";
        el.style.left = `${f * 100}%`;
      }
      if (playing) raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [playing, getPos, playhead, view, duration]);
}

/** Zoom/scroll bar under an editor, with presets and follow-playhead. */
export function ViewBar({ view, duration, onView, color, follow, onFollow }: { view: View; duration: number; onView: (v: View) => void; color: string; follow?: boolean; onFollow?: (f: boolean) => void }) {
  const zoom = (k: number) => onView(clampView({ span: view.span * k, start: view.start + (view.span * (1 - k)) / 2 }, duration));
  const preset = (s: number) => onView(clampView({ span: s, start: view.start + view.span / 2 - s / 2 }, duration));
  const btn = "h-8 min-w-8 px-2 rounded-lg border flex items-center justify-center shrink-0 text-[11px] font-semibold";
  const max = Math.max(0, duration - view.span);
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-2">
      <button className={btn} style={{ borderColor: "var(--border)" }} onClick={() => zoom(1.6)} aria-label="Zoom out"><ZoomOut size={15} /></button>
      <button className={btn} style={{ borderColor: "var(--border)" }} onClick={() => zoom(1 / 1.6)} aria-label="Zoom in"><ZoomIn size={15} /></button>
      {[2, 5, 10].map(s => duration > s && (
        <button key={s} className={`${btn} hidden sm:flex`} style={{ borderColor: Math.abs(view.span - s) < 0.05 ? color : "var(--border)", color: Math.abs(view.span - s) < 0.05 ? color : undefined }} onClick={() => preset(s)}>{s}s</button>
      ))}
      <button className={btn} style={{ borderColor: "var(--border)" }} onClick={() => onView({ start: 0, span: duration })} aria-label="Show everything"><Maximize2 size={14} /></button>
      {onFollow && (
        <button className={btn} onClick={() => onFollow(!follow)} aria-pressed={follow} title="Keep the playhead in view while playing"
          style={{ borderColor: follow ? color : "var(--border)", color: follow ? color : "var(--text-muted)" }}><LocateFixed size={14} /><span className="ml-1 hidden sm:inline">Follow</span></button>
      )}
      <input type="range" min={0} max={max || 1} step={0.01} value={Math.min(view.start, max)} disabled={max <= 0}
        onChange={e => onView(clampView({ ...view, start: +e.target.value }, duration))}
        className="flex-1 min-w-[6rem]" style={{ accentColor: color }} aria-label="Scroll through the take" />
      <span className="text-[11px] font-mono shrink-0 tabular-nums" style={{ color: "var(--text-muted)" }}>{view.span < 10 ? view.span.toFixed(1) : Math.round(view.span)} s</span>
    </div>
  );
}

const peaks = new WeakMap<Float32Array, number>();
/** Display gain so a quiet take still fills its lane (capped at ×12). */
export function displayGain(data: Float32Array) {
  let pk = peaks.get(data);
  if (pk == null) { pk = 0; for (let i = 0; i < data.length; i += 7) { const v = Math.abs(data[i]); if (v > pk) pk = v; } peaks.set(data, pk); }
  return pk > 0 ? Math.min(12, 0.95 / pk) : 1;
}
function drawWave(g: CanvasRenderingContext2D, data: Float32Array, sr: number, view: View, y0: number, h: number, w: number, color: string, alpha = 1, gain = displayGain(data)) {
  const mid = y0 + h / 2, scale = h * 0.46 * gain;
  g.fillStyle = color; g.globalAlpha = alpha;
  const spp = (view.span * sr) / w;
  for (let px = 0; px < w; px++) {
    const a = Math.floor((view.start + (px / w) * view.span) * sr), b = Math.min(data.length, Math.max(a + 1, Math.floor(a + spp)));
    let lo = 0, hi = 0;
    const step = Math.max(1, Math.floor((b - a) / 400));
    for (let i = Math.max(0, a); i < b; i += step) { const v = data[i]; if (v < lo) lo = v; else if (v > hi) hi = v; }
    const top = Math.max(y0, mid - hi * scale), bot = Math.min(y0 + h, mid - lo * scale);
    g.fillRect(px, top, 1, Math.max(1, bot - top));
  }
  g.globalAlpha = 1;
}
function laneLabel(g: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  g.font = "700 10px system-ui, sans-serif";
  const w = g.measureText(text).width + 10;
  g.fillStyle = "rgba(0,0,0,0.45)"; g.fillRect(x, y - 10, w, 14);
  g.fillStyle = color; g.fillText(text, x + 5, y + 1);
}
const offColor = (ms: number) => (Math.abs(ms) <= 20 ? GOOD : Math.abs(ms) <= 40 ? WARN : BAD);
const isTyping = (e: React.KeyboardEvent) => /input|select|textarea/i.test((e.target as HTMLElement).tagName);

// ───────────────────────────── Timing editor ─────────────────────────────
export function TimingEditor(p: {
  duration: number; sr: number; original: Float32Array; fixed: Float32Array | null; refLane: RefLane | null;
  grid: Grid | null; sub: Subdivision; anchors: Anchor[]; selected: number | null;
  onSelect: (id: number | null) => void; onMove: (id: number, target: number) => void; onSeek: (t: number) => void;
  onNudge: (id: number, ms: number) => void; onSnap: (id: number) => void; onToggle: (id: number, enabled: boolean) => void; onAudition: (t: number) => void;
  view: View; onView: (v: View) => void; getPos: () => number; playing: boolean; follow: boolean; onFollow: (f: boolean) => void;
  /** section tool (times are as heard in the fixed take) */
  sectionMode?: boolean; section?: { a: number; b: number } | null; pendingMs?: number;
  onSection?: (r: { a: number; b: number } | null) => void; onPending?: (ms: number) => void; onApplySection?: () => void;
  moves?: { A: number; B: number; mode: "glued" | "detached" }[];
}) {
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null);
  const width = useWidth(wrap), theme = useThemeKey(), narrow = useNarrow(), vh = useViewportH();
  const H = narrow ? 300 : editorH(vh);
  const RULER = 18;
  const rest = H - RULER, refH = p.refLane ? Math.round(rest * 0.3) : 0;
  const trackH = p.fixed ? (rest - refH) / 2 : rest - refH;
  const lanes = { ref: { y: RULER, h: refH }, orig: { y: RULER + refH, h: trackH }, fixed: { y: RULER + refH + trackH, h: p.fixed ? trackH : 0 } };
  const { view } = p;
  const x = (t: number) => ((t - view.start) / view.span) * width;

  useCanvasChrome(wrap, head, view, p.duration, p.onView, p.getPos, p.playing, p.follow);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !width) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr; c.height = H * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, H);
    const muted = cssVar("--text-muted", "#a1a1aa"), border = cssVar("--border", "#1f2937"), text = cssVar("--text", "#fff");
    const xx = (t: number) => ((t - view.start) / view.span) * width;
    // lane backgrounds
    g.globalAlpha = 0.5; g.fillStyle = border;
    if (p.refLane) g.fillRect(0, lanes.ref.y, width, lanes.ref.h);
    if (p.fixed) { g.globalAlpha = 0.25; g.fillRect(0, lanes.fixed.y, width, lanes.fixed.h); }
    g.globalAlpha = 1;
    // grid
    if (p.grid) {
      const beat = 60 / p.grid.bpm, st = gridStep(p.grid, p.sub);
      const k0 = Math.ceil((view.start - p.grid.offset) / st), k1 = Math.floor((view.start + view.span - p.grid.offset) / st);
      const pxPer = (st / view.span) * width;
      if (k1 - k0 < 4000) for (let k = k0; k <= k1; k++) {
        const t = p.grid.offset + k * st, bi = (t - p.grid.offset) / beat, isBeat = Math.abs(bi - Math.round(bi)) < 1e-6, isBar = isBeat && Math.round(bi) % 4 === 0;
        if (!isBeat && pxPer < 5) continue;
        g.strokeStyle = isBar ? muted : border; g.globalAlpha = isBar ? 0.7 : isBeat ? 0.85 : 0.4; g.lineWidth = 1;
        g.beginPath(); g.moveTo(Math.round(xx(t)) + 0.5, RULER); g.lineTo(Math.round(xx(t)) + 0.5, H); g.stroke();
        if (isBar && ((beat * 4) / view.span) * width > 26) { g.globalAlpha = 1; g.fillStyle = muted; g.font = "10px ui-monospace, monospace"; g.fillText(String(Math.round(bi) / 4 + 1), xx(t) + 3, 12); }
      }
      g.globalAlpha = 1;
    } else {
      // seconds ruler
      const stepS = view.span > 40 ? 10 : view.span > 12 ? 5 : view.span > 4 ? 1 : 0.5;
      g.fillStyle = muted; g.font = "10px ui-monospace, monospace";
      for (let t = Math.ceil(view.start / stepS) * stepS; t <= view.start + view.span; t += stepS) { g.fillRect(xx(t), RULER - 5, 1, 5); g.fillText(`${Math.floor(t / 60)}:${(t % 60).toFixed(stepS < 1 ? 1 : 0).padStart(stepS < 1 ? 4 : 2, "0")}`, xx(t) + 3, 11); }
    }
    if (p.refLane) drawWave(g, p.refLane.data, p.refLane.sr, view, lanes.ref.y + 2, lanes.ref.h - 4, width, p.refLane.color, 0.85);
    const vg = displayGain(p.original); // same scale for both, so before/after stay comparable
    drawWave(g, p.original, p.sr, view, lanes.orig.y, lanes.orig.h, width, ORIG, 0.7, vg);
    if (p.fixed) drawWave(g, p.fixed, p.sr, view, lanes.fixed.y, lanes.fixed.h, width, ROSE, 0.85, vg);
    // anchors
    const vis = p.anchors.filter(a => Math.max(a.src, a.target) >= view.start - 0.1 && Math.min(a.src, a.target) <= view.start + view.span + 0.1);
    const dense = vis.length > width / 7;
    for (const a of vis) {
      const xs = xx(a.src), xt = xx(a.target), off = (a.src - a.ref) * 1000, sel = a.id === p.selected;
      if (sel) { g.fillStyle = ROSE; g.globalAlpha = 0.08; g.fillRect(Math.min(xs, xt) - 6, RULER, Math.abs(xt - xs) + 12, H - RULER); g.globalAlpha = 1; }
      g.strokeStyle = offColor(off); g.globalAlpha = a.enabled ? 0.95 : 0.4; g.lineWidth = sel ? 2 : 1;
      g.beginPath(); g.moveTo(xs, lanes.orig.y + 4); g.lineTo(xs, lanes.orig.y + lanes.orig.h - 4); g.stroke();
      if (sel && p.refLane) { // where the reference puts it
        g.strokeStyle = GOOD; g.setLineDash([3, 3]); g.globalAlpha = 0.9;
        g.beginPath(); g.moveTo(xx(a.ref), lanes.ref.y); g.lineTo(xx(a.ref), lanes.orig.y + lanes.orig.h); g.stroke(); g.setLineDash([]);
      }
      if (a.enabled) {
        g.strokeStyle = ROSE; g.globalAlpha = 0.9; g.lineWidth = sel ? 2 : 1;
        g.beginPath(); g.moveTo(xt, lanes.orig.y); g.lineTo(xt, p.fixed ? lanes.fixed.y + lanes.fixed.h : lanes.orig.y + lanes.orig.h); g.stroke();
        if (Math.abs(xt - xs) > 2) { const ym = lanes.orig.y + lanes.orig.h - 10; g.beginPath(); g.moveTo(xs, ym); g.lineTo(xt, ym); g.stroke(); }
      }
      if (!dense || sel) {
        const hx = a.enabled ? xt : xs, r = sel ? (narrow ? 8 : 6.5) : narrow ? 6 : 4.5;
        g.globalAlpha = 1; g.fillStyle = a.enabled ? ROSE : muted;
        g.beginPath(); g.arc(hx, lanes.orig.y + 9, r, 0, Math.PI * 2); g.fill();
        if (sel) { g.strokeStyle = text; g.lineWidth = 2; g.stroke(); }
      }
    }
    g.globalAlpha = 1;
    // sections already moved (where they sit now)
    for (const m of p.moves ?? []) {
      const c = m.mode === "glued" ? ROSE : WARN, y0 = p.fixed ? lanes.fixed.y : lanes.orig.y, h = p.fixed ? lanes.fixed.h : lanes.orig.h;
      g.fillStyle = c; g.globalAlpha = 0.13; g.fillRect(xx(m.A), y0, xx(m.B) - xx(m.A), h);
      g.globalAlpha = 0.9; g.fillRect(xx(m.A), y0 + h - 3, xx(m.B) - xx(m.A), 3);
    }
    // the selected section A–B, and where it will go
    if (p.section) {
      const xa = xx(p.section.a), xb = xx(p.section.b);
      g.fillStyle = SEL; g.globalAlpha = 0.12; g.fillRect(xa, RULER, xb - xa, H - RULER);
      g.globalAlpha = 1; g.strokeStyle = SEL; g.lineWidth = 1.5;
      for (const xv of [xa, xb]) { g.beginPath(); g.moveTo(xv, 0); g.lineTo(xv, H); g.stroke(); }
      g.font = "700 10px system-ui, sans-serif"; g.fillStyle = SEL;
      g.fillRect(xa - 1, 0, 13, 14); g.fillRect(xb - 12, 0, 13, 14);
      g.fillStyle = "#fff"; g.fillText("A", xa + 2, 11); g.fillText("B", xb - 9, 11);
      if (p.pendingMs) {
        const d = p.pendingMs / 1000, y0 = p.fixed ? lanes.fixed.y : lanes.orig.y, h = p.fixed ? lanes.fixed.h : lanes.orig.h;
        g.strokeStyle = SEL; g.setLineDash([4, 3]); g.lineWidth = 1.5; g.strokeRect(xx(p.section.a + d), y0 + 2, xb - xa, h - 4); g.setLineDash([]);
        const ym = y0 + h / 2, x0 = p.pendingMs > 0 ? xb : xa, x1 = x0 + (xx(p.section.a + d) - xa);
        g.beginPath(); g.moveTo(x0, ym); g.lineTo(x1, ym); g.stroke();
        g.fillStyle = SEL; g.font = "700 11px ui-monospace, monospace";
        g.fillText(`${p.pendingMs > 0 ? "+" : ""}${p.pendingMs} ms`, Math.min(xa, xx(p.section.a + d)) + 4, y0 + 14);
      }
    }
    g.globalAlpha = 1;
    if (p.refLane) laneLabel(g, p.refLane.label.toUpperCase(), 6, lanes.ref.y + 13, p.refLane.color);
    laneLabel(g, "ORIGINAL TAKE", 6, lanes.orig.y + lanes.orig.h - 6, ORIG);
    if (p.fixed) laneLabel(g, "FIXED", 6, lanes.fixed.y + 13, ROSE);
  }, [width, H, view, p.original, p.fixed, p.refLane, p.grid, p.sub, p.anchors, p.selected, p.sr, theme, narrow, lanes.ref.y, lanes.ref.h, lanes.orig.y, lanes.orig.h, lanes.fixed.y, lanes.fixed.h, p.section, p.pendingMs, p.moves]);

  const drag = useRef<{ kind: "anchor" | "pan" | "sel" | "secmove" | "none"; id?: number; x0: number; start0: number; moved: boolean; touch: boolean; t0?: number; base?: number; timer?: ReturnType<typeof setTimeout> }>({ kind: "none", x0: 0, start0: 0, moved: false, touch: false });
  const hit = (px: number, touch: boolean) => {
    let best: Anchor | null = null, bd = touch ? 18 : 9;
    for (const a of p.anchors) { const d = Math.abs(x(a.enabled ? a.target : a.src) - px); if (d < bd) { bd = d; best = a; } }
    return best;
  };
  const local = (e: React.PointerEvent | React.MouseEvent) => e.clientX - (wrap.current?.getBoundingClientRect().left ?? 0);
  const tAt = (px: number) => view.start + (px / width) * view.span;
  const sel = p.anchors.find(a => a.id === p.selected) ?? null;
  const step = (dir: 1 | -1) => {
    if (!p.anchors.length) return;
    const i = sel ? Math.max(0, Math.min(p.anchors.length - 1, p.anchors.indexOf(sel) + dir)) : dir > 0 ? 0 : p.anchors.length - 1;
    const a = p.anchors[i];
    p.onSelect(a.id);
    if (a.target < view.start || a.target > view.start + view.span) p.onView(clampView({ ...view, start: a.target - view.span / 2 }, p.duration));
  };
  return (
    <div>
      <div ref={wrap} tabIndex={0} className="relative w-full rounded-xl overflow-hidden select-none outline-none focus-visible:ring-2" style={{ height: H, backgroundColor: "var(--card)", cursor: p.sectionMode ? "col-resize" : "crosshair", touchAction: p.sectionMode ? "none" : "pan-y" }}
        onKeyDown={e => {
          if (isTyping(e)) return;
          if (p.sectionMode && p.section) {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); p.onPending?.((p.pendingMs ?? 0) + (e.key === "ArrowRight" ? 1 : -1) * (e.altKey || e.shiftKey ? 10 : 1)); return; }
            if (e.key === "Enter") { e.preventDefault(); p.onApplySection?.(); return; }
            if (e.key === "Escape") { p.onSection?.(null); return; }
          }
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            const dir = e.key === "ArrowRight" ? 1 : -1;
            if ((e.shiftKey || e.altKey) && sel) p.onNudge(sel.id, dir * (e.altKey ? 10 : 1)); else step(dir as 1 | -1);
          } else if ((e.key === "s" || e.key === "S") && sel) { e.preventDefault(); p.onSnap(sel.id); }
          else if ((e.key === "Delete" || e.key === "Backspace") && sel) { e.preventDefault(); p.onToggle(sel.id, false); }
          else if (e.key === "Enter" && sel) { e.preventDefault(); p.onToggle(sel.id, true); }
          else if (e.key === "Escape") p.onSelect(null);
        }}
        onDoubleClick={e => { const a = hit(local(e), false); p.onAudition(Math.max(0, (a ? Math.min(a.src, a.target) : tAt(local(e))) - 0.4)); }}
        onPointerDown={e => {
          const touch = e.pointerType === "touch", px = local(e);
          wrap.current?.focus({ preventScroll: true });
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          if ((p.sectionMode || e.shiftKey) && p.onSection) {
            const t = tAt(px), inside = p.section && t >= p.section.a && t <= p.section.b;
            drag.current = inside ? { kind: "secmove", x0: px, start0: view.start, moved: false, touch, base: p.pendingMs ?? 0 } : { kind: "sel", x0: px, start0: view.start, moved: false, touch, t0: t };
            return;
          }
          const a = hit(px, touch);
          drag.current = a ? { kind: "anchor", id: a.id, x0: px, start0: view.start, moved: false, touch } : { kind: "pan", x0: px, start0: view.start, moved: false, touch };
          if (a) {
            p.onSelect(a.id);
            if (touch) drag.current.timer = setTimeout(() => { if (!drag.current.moved) p.onAudition(Math.max(0, Math.min(a.src, a.target) - 0.4)); }, 550);
          }
        }}
        onPointerMove={e => {
          const d = drag.current; if (d.kind === "none") return;
          const px = local(e);
          if (Math.abs(px - d.x0) > (d.touch ? 6 : 3)) { d.moved = true; if (d.timer) clearTimeout(d.timer); }
          if (!d.moved) return;
          if (d.kind === "sel" && d.t0 != null) { const t = Math.max(0, Math.min(p.duration, tAt(px))); p.onSection?.({ a: Math.min(d.t0, t), b: Math.max(d.t0, t) }); p.onPending?.(0); }
          else if (d.kind === "secmove") p.onPending?.(Math.round((d.base ?? 0) + ((px - d.x0) / width) * view.span * 1000));
          else if (d.kind === "anchor" && d.id != null) p.onMove(d.id, tAt(px));
          else if (d.kind === "pan") p.onView(clampView({ ...view, start: d.start0 - ((px - d.x0) / width) * view.span }, p.duration));
        }}
        onPointerUp={e => {
          const d = drag.current; if (d.timer) clearTimeout(d.timer);
          drag.current = { kind: "none", x0: 0, start0: 0, moved: false, touch: false };
          if (!d.moved && d.kind === "pan") { p.onSelect(null); p.onSeek(tAt(local(e))); }
          if (!d.moved && (d.kind === "sel" || d.kind === "secmove")) p.onSeek(tAt(local(e)));
        }}
        onPointerCancel={() => { if (drag.current.timer) clearTimeout(drag.current.timer); drag.current = { kind: "none", x0: 0, start0: 0, moved: false, touch: false }; }}>
        <canvas ref={canvas} style={{ width: "100%", height: H, display: "block" }} role="img" aria-label="Timing editor. Reference on top, your take, then the fixed take. Drag a pink handle to move a word; double-click a word to hear it." />
        <div ref={head} className="absolute top-0 bottom-0 pointer-events-none" style={{ display: "none", width: 2, marginLeft: -1, backgroundColor: "var(--text)", boxShadow: "0 0 0 1px rgba(0,0,0,0.35)" }}>
          <div className="absolute -top-px left-1/2 -translate-x-1/2" style={{ width: 0, height: 0, borderLeft: "6px solid transparent", borderRight: "6px solid transparent", borderTop: "8px solid var(--text)" }} />
        </div>
      </div>
      <ViewBar view={view} duration={p.duration} onView={p.onView} color={ROSE} follow={p.follow} onFollow={p.onFollow} />
    </div>
  );
}

// ───────────────────────────── Pitch editor ─────────────────────────────
export function PitchEditor(p: {
  track: PitchTrack; planned: Float32Array; after: PitchTrack | null; refPitch: PitchTrack | null; refLane: RefLane | null;
  notes: Note[]; allowed: boolean[];
  selected: number | null; onSelect: (id: number | null) => void; onShift: (id: number, semis: number) => void; onSeek: (t: number) => void;
  onBypass: (id: number) => void; onReset: (id: number) => void; onAudition: (t: number) => void;
  view: View; onView: (v: View) => void; getPos: () => number; playing: boolean; follow: boolean; onFollow: (f: boolean) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null);
  const width = useWidth(wrap), theme = useThemeKey(), narrow = useNarrow(), vh = useViewportH();
  const { view, track } = p;
  const REF_H = p.refLane ? (narrow ? 48 : 64) : 0;
  const H = (narrow ? 300 : editorH(vh) + 40) + REF_H, ROLL = H - REF_H;
  let lo = 127, hi = 0;
  for (let i = 0; i < track.midi.length; i++) { const m = track.midi[i]; if (Number.isFinite(m)) { if (m < lo) lo = m; if (m > hi) hi = m; } }
  for (const n of p.notes) { lo = Math.min(lo, n.target + n.shift); hi = Math.max(hi, n.target + n.shift); }
  if (lo > hi) { lo = 55; hi = 72; }
  lo = Math.floor(lo) - 2; hi = Math.ceil(hi) + 2;
  if (hi - lo < 12) { const c = (hi + lo) / 2; lo = Math.floor(c - 6); hi = Math.ceil(c + 6); }
  const rows = hi - lo + 1, rowH = ROLL / rows;
  const y = (m: number) => REF_H + ROLL - (m - lo + 0.5) * rowH;

  useCanvasChrome(wrap, head, view, track.duration, p.onView, p.getPos, p.playing, p.follow);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !width) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr; c.height = H * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, H);
    const muted = cssVar("--text-muted", "#a1a1aa"), border = cssVar("--border", "#1f2937"), text = cssVar("--text", "#fff");
    const yy = (m: number) => REF_H + ROLL - (m - lo + 0.5) * rowH, xx = (t: number) => ((t - view.start) / view.span) * width;
    if (p.refLane) {
      g.fillStyle = border; g.globalAlpha = 0.5; g.fillRect(0, 0, width, REF_H); g.globalAlpha = 1;
      drawWave(g, p.refLane.data, p.refLane.sr, view, 2, REF_H - 4, width, p.refLane.color, 0.85);
      laneLabel(g, p.refLane.label.toUpperCase(), 6, 14, p.refLane.color);
      g.fillStyle = border; g.fillRect(0, REF_H - 1, width, 1);
    }
    for (let m = lo; m <= hi; m++) {
      if (p.allowed[m]) { g.fillStyle = border; g.globalAlpha = 0.45; g.fillRect(0, yy(m) - rowH / 2, width, rowH); g.globalAlpha = 1; }
      if (m % 12 === 0) { g.strokeStyle = muted; g.globalAlpha = 0.35; g.beginPath(); g.moveTo(0, yy(m) + rowH / 2); g.lineTo(width, yy(m) + rowH / 2); g.stroke(); g.globalAlpha = 1; }
      if (rowH >= 11 || m % 12 === 0) { g.fillStyle = muted; g.font = `${Math.min(11, Math.max(8, rowH * 0.7))}px ui-monospace, monospace`; g.fillText(noteName(m), 4, yy(m) + 3.5); }
    }
    const t0 = track.times[0], hop = track.hop;
    const i0 = Math.max(0, Math.floor((view.start - t0) / hop) - 1), i1 = Math.min(track.midi.length - 1, Math.ceil((view.start + view.span - t0) / hop) + 1);
    for (const n of p.notes) {
      if (n.end < i0 || n.start > i1) continue;
      const xa = xx(track.times[n.start]), xb = xx(track.times[Math.min(n.end, track.times.length - 1)]), T = n.target + n.shift, sel = n.id === p.selected;
      if (sel) { g.fillStyle = ROSE; g.globalAlpha = 0.07; g.fillRect(xa, REF_H, Math.max(2, xb - xa), ROLL); }
      g.fillStyle = n.bypass ? muted : n.source === "melody" ? REFC : ROSE; g.globalAlpha = n.bypass ? 0.18 : sel ? 0.55 : 0.3;
      g.beginPath(); g.roundRect(xa, yy(T) - rowH * 0.42, Math.max(2, xb - xa), rowH * 0.84, Math.min(4, rowH / 3)); g.fill();
      g.globalAlpha = 1;
      if (sel) { g.strokeStyle = text; g.lineWidth = 1.5; g.stroke(); }
      if (n.shift) { g.strokeStyle = WARN; g.lineWidth = 1.5; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([]); }
      if (xb - xa > 30 && rowH > 9) { g.fillStyle = text; g.font = "600 10px system-ui, sans-serif"; g.fillText(noteName(T), xa + 4, yy(T) + 3.5); }
    }
    const curve = (tr: PitchTrack | { times: Float32Array; midi: Float32Array }, arr: Float32Array, color: string, w: number, dash: number[] = [], alpha = 1) => {
      g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash); g.globalAlpha = alpha;
      g.beginPath();
      let pen = false, last = NaN;
      const a0 = Math.max(0, Math.floor((view.start - tr.times[0]) / hop) - 1), a1 = Math.min(arr.length - 1, Math.ceil((view.start + view.span - tr.times[0]) / hop) + 1);
      for (let i = a0; i <= a1; i++) {
        const m = arr[i];
        if (!Number.isFinite(m) || m < lo - 1 || m > hi + 1) { pen = false; continue; }
        const px = xx(tr.times[i]), py = yy(m);
        if (pen && Math.abs(m - last) < 0.8) g.lineTo(px, py); else { g.moveTo(px, py); pen = true; }
        last = m;
      }
      g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    };
    if (p.refPitch) {
      // reference melody, folded into this take's octave range for readability
      const fold = new Float32Array(p.refPitch.midi.length);
      const mid = (lo + hi) / 2;
      for (let i = 0; i < fold.length; i++) { const m = p.refPitch.midi[i]; fold[i] = Number.isFinite(m) ? m + 12 * Math.round((mid - m) / 12) : NaN; }
      curve(p.refPitch, fold, REFC, 1.5, [2, 3], 0.7);
    }
    curve(track, track.midi, ORIG, 1.5, [], 0.9);
    curve(track, p.planned, ROSE, 2);
    if (p.after) curve(p.after, p.after.midi, GOOD, 1.25, [4, 3], 0.95);
  }, [width, H, REF_H, ROLL, view, track, p.planned, p.after, p.refPitch, p.refLane, p.notes, p.allowed, p.selected, theme, lo, hi, rowH]);

  const drag = useRef<{ id: number | null; y0: number; shift0: number; x0: number; start0: number; moved: boolean; pan: boolean; touch: boolean }>({ id: null, y0: 0, shift0: 0, x0: 0, start0: 0, moved: false, pan: false, touch: false });
  const pos = (e: React.PointerEvent | React.MouseEvent) => { const r = wrap.current!.getBoundingClientRect(); return { px: e.clientX - r.left, py: e.clientY - r.top }; };
  const hit = (px: number, py: number, touch: boolean) => {
    const t = view.start + (px / width) * view.span;
    for (const n of p.notes) {
      const a = track.times[n.start], b = track.times[Math.min(n.end, track.times.length - 1)], T = n.target + n.shift;
      if (t >= a - 0.01 && t <= b + 0.01 && Math.abs(py - y(T)) <= Math.max(touch ? 14 : 6, rowH * 0.6)) return n;
    }
    return null;
  };
  const sel = p.notes.find(n => n.id === p.selected) ?? null;
  const step = (dir: 1 | -1) => {
    if (!p.notes.length) return;
    const i = sel ? Math.max(0, Math.min(p.notes.length - 1, p.notes.indexOf(sel) + dir)) : dir > 0 ? 0 : p.notes.length - 1;
    const n = p.notes[i], t = track.times[n.start];
    p.onSelect(n.id);
    if (t < view.start || t > view.start + view.span) p.onView(clampView({ ...view, start: t - view.span / 3 }, track.duration));
  };
  return (
    <div>
      <div ref={wrap} tabIndex={0} className="relative w-full rounded-xl overflow-hidden select-none outline-none focus-visible:ring-2" style={{ height: H, backgroundColor: "var(--card)", touchAction: "none" }}
        onKeyDown={e => {
          if (isTyping(e)) return;
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); step(e.key === "ArrowRight" ? 1 : -1); }
          else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && sel) { e.preventDefault(); p.onShift(sel.id, Math.max(-12, Math.min(12, sel.shift + (e.key === "ArrowUp" ? 1 : -1)))); }
          else if ((e.key === "b" || e.key === "B") && sel) { e.preventDefault(); p.onBypass(sel.id); }
          else if (e.key === "0" && sel) { e.preventDefault(); p.onReset(sel.id); }
          else if (e.key === "Escape") p.onSelect(null);
        }}
        onDoubleClick={e => { const { px, py } = pos(e), n = hit(px, py, false); p.onAudition(Math.max(0, (n ? track.times[n.start] : view.start + (px / width) * view.span) - 0.3)); }}
        onPointerDown={e => {
          const touch = e.pointerType === "touch", { px, py } = pos(e), n = py < REF_H ? null : hit(px, py, touch);
          wrap.current?.focus({ preventScroll: true });
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          drag.current = { id: n?.id ?? null, y0: py, shift0: n?.shift ?? 0, x0: px, start0: view.start, moved: false, pan: !n, touch };
          if (n) p.onSelect(n.id);
        }}
        onPointerMove={e => {
          const d = drag.current; if (d.id == null && !d.pan) return;
          if (e.buttons === 0 && e.pointerType === "mouse") return;
          const { px, py } = pos(e);
          if (Math.abs(py - d.y0) > (d.touch ? 8 : 4) || Math.abs(px - d.x0) > (d.touch ? 8 : 4)) d.moved = true;
          if (!d.moved) return;
          if (d.id != null) p.onShift(d.id, Math.max(-12, Math.min(12, d.shift0 + Math.round((d.y0 - py) / rowH))));
          else p.onView(clampView({ ...view, start: d.start0 - ((px - d.x0) / width) * view.span }, track.duration));
        }}
        onPointerUp={e => {
          const d = drag.current; drag.current = { id: null, y0: 0, shift0: 0, x0: 0, start0: 0, moved: false, pan: false, touch: false };
          if (!d.moved && d.pan) { p.onSelect(null); p.onSeek(view.start + (pos(e).px / width) * view.span); }
        }}
        onPointerCancel={() => { drag.current = { id: null, y0: 0, shift0: 0, x0: 0, start0: 0, moved: false, pan: false, touch: false }; }}>
        <canvas ref={canvas} style={{ width: "100%", height: H, display: "block", cursor: "pointer" }} role="img"
          aria-label="Pitch editor: reference on top; grey is the sung pitch, pink the corrected pitch, dashed green the measured result, dotted blue the reference melody. Drag a note block up or down." />
        <div ref={head} className="absolute top-0 bottom-0 pointer-events-none" style={{ display: "none", width: 2, marginLeft: -1, backgroundColor: "var(--text)", boxShadow: "0 0 0 1px rgba(0,0,0,0.35)" }}>
          <div className="absolute -top-px left-1/2 -translate-x-1/2" style={{ width: 0, height: 0, borderLeft: "6px solid transparent", borderRight: "6px solid transparent", borderTop: "8px solid var(--text)" }} />
        </div>
      </div>
      <ViewBar view={view} duration={track.duration} onView={p.onView} color={ROSE} follow={p.follow} onFollow={p.onFollow} />
    </div>
  );
}

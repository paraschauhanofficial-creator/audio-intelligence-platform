"use client";
/**
 * Vocal Surgeon — manual editors.
 *  • TimingEditor: waveform lanes (guide / original / fixed) over the tempo
 *    grid, an onset marker per anchor coloured by how far off it is, and a
 *    draggable target handle. Drag empty space to pan, click to seek.
 *  • PitchEditor: piano roll with the sung curve, the planned corrected curve,
 *    the re-tracked result, and a block per note that can be dragged by
 *    semitones.
 * Ctrl/⌘ + wheel zooms around the cursor; Shift + wheel (or a trackpad swipe) pans.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import type { Anchor, Grid, Subdivision } from "@/intelligence/vocal/timing";
import { gridStep } from "@/intelligence/vocal/timing";
import type { PitchTrack } from "@/intelligence/vocal/pitch";
import type { Note } from "@/intelligence/vocal/tune";
import { noteName } from "@/intelligence/vocal/tune";

export const ROSE = "#F43F5E";
export const GOOD = "#22C55E", WARN = "#F59E0B", BAD = "#EF4444", ORIG = "#94A3B8", GUIDE = "#14D8C4";
export interface View { start: number; span: number }

// ── shared plumbing ──
const themeSub = (cb: () => void) => {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => mo.disconnect();
};
function useThemeKey() {
  return useSyncExternalStore(themeSub, () => document.documentElement.className, () => "");
}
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

/** Wheel zoom/pan + playhead loop shared by both editors. */
function useCanvasChrome(canvasWrap: React.RefObject<HTMLDivElement | null>, playhead: React.RefObject<HTMLDivElement | null>,
  view: View, duration: number, onView: (v: View) => void, getPos: () => number, playing: boolean) {
  const viewRef = useRef(view), cbRef = useRef(onView);
  useEffect(() => { viewRef.current = view; cbRef.current = onView; });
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
        const d = (e.shiftKey ? e.deltaY : e.deltaX) / r.width * v.span;
        cbRef.current(clampView({ ...v, start: v.start + d }, duration));
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [canvasWrap, duration]);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = playhead.current, v = viewRef.current;
      if (el) {
        const t = getPos(), f = (t - v.start) / v.span;
        el.style.display = f >= 0 && f <= 1 ? "block" : "none";
        el.style.left = `${f * 100}%`;
      }
      if (playing) raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [playing, getPos, playhead, view]);
}

export function ViewBar({ view, duration, onView, color }: { view: View; duration: number; onView: (v: View) => void; color: string }) {
  const zoom = (k: number) => onView(clampView({ span: view.span * k, start: view.start + view.span * (1 - k) / 2 }, duration));
  const btn = "w-8 h-8 rounded-lg border flex items-center justify-center shrink-0";
  const max = Math.max(0, duration - view.span);
  return (
    <div className="flex items-center gap-2 mt-2">
      <button className={btn} style={{ borderColor: "var(--border)" }} onClick={() => zoom(1.6)} aria-label="Zoom out"><ZoomOut size={15} /></button>
      <button className={btn} style={{ borderColor: "var(--border)" }} onClick={() => zoom(1 / 1.6)} aria-label="Zoom in"><ZoomIn size={15} /></button>
      <button className={btn} style={{ borderColor: "var(--border)" }} onClick={() => onView({ start: 0, span: duration })} aria-label="Show everything"><Maximize2 size={14} /></button>
      <input type="range" min={0} max={max || 1} step={0.01} value={Math.min(view.start, max)} disabled={max <= 0}
        onChange={e => onView(clampView({ ...view, start: +e.target.value }, duration))}
        className="flex-1 min-w-0" style={{ accentColor: color }} aria-label="Scroll through the take" />
      <span className="text-[11px] font-mono shrink-0 tabular-nums" style={{ color: "var(--text-muted)" }}>{view.span < 10 ? view.span.toFixed(1) : Math.round(view.span)} s</span>
    </div>
  );
}

function drawWave(g: CanvasRenderingContext2D, data: Float32Array, sr: number, view: View, y0: number, h: number, w: number, color: string, alpha = 1) {
  const mid = y0 + h / 2, scale = h * 0.46;
  g.fillStyle = color; g.globalAlpha = alpha;
  const spp = (view.span * sr) / w;
  for (let px = 0; px < w; px++) {
    const a = Math.floor((view.start + (px / w) * view.span) * sr), b = Math.min(data.length, Math.max(a + 1, Math.floor(a + spp)));
    let lo = 0, hi = 0;
    const step = Math.max(1, Math.floor((b - a) / 400));
    for (let i = Math.max(0, a); i < b; i += step) { const v = data[i]; if (v < lo) lo = v; else if (v > hi) hi = v; }
    const top = mid - Math.min(1, hi) * scale, bot = mid - Math.max(-1, lo) * scale;
    g.fillRect(px, top, 1, Math.max(1, bot - top));
  }
  g.globalAlpha = 1;
}

const offColor = (ms: number) => (Math.abs(ms) <= 20 ? GOOD : Math.abs(ms) <= 40 ? WARN : BAD);

// ───────────────────────────── Timing editor ─────────────────────────────
export function TimingEditor(p: {
  duration: number; sr: number; original: Float32Array; fixed: Float32Array | null; guide: Float32Array | null; guideLabel?: string;
  grid: Grid | null; sub: Subdivision; anchors: Anchor[]; selected: number | null;
  onSelect: (id: number | null) => void; onMove: (id: number, target: number) => void; onSeek: (t: number) => void;
  view: View; onView: (v: View) => void; getPos: () => number; playing: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null);
  const width = useWidth(wrap), theme = useThemeKey();
  const H = 260;
  const lanes = (() => {
    const gH = p.guide ? 52 : 0, rest = H - 18 - gH;
    const oH = p.fixed ? rest / 2 : rest;
    return { top: 18, guide: { y: 18, h: gH }, orig: { y: 18 + gH, h: oH }, fixed: { y: 18 + gH + oH, h: p.fixed ? rest / 2 : 0 } };
  })();
  const { view } = p;
  const x = (t: number) => ((t - view.start) / view.span) * width;

  useCanvasChrome(wrap, head, view, p.duration, p.onView, p.getPos, p.playing);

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
    // lanes
    g.fillStyle = border; g.globalAlpha = 0.35;
    if (p.guide) g.fillRect(0, lanes.guide.y, width, lanes.guide.h);
    if (p.fixed) g.fillRect(0, lanes.fixed.y, width, lanes.fixed.h);
    g.globalAlpha = 1;
    // grid
    if (p.grid) {
      const beat = 60 / p.grid.bpm, st = gridStep(p.grid, p.sub);
      const k0 = Math.ceil((view.start - p.grid.offset) / st), k1 = Math.floor((view.start + view.span - p.grid.offset) / st);
      const pxPer = (st / view.span) * width;
      if (k1 - k0 < 4000) for (let k = k0; k <= k1; k++) {
        const t = p.grid.offset + k * st, bi = (t - p.grid.offset) / beat, isBeat = Math.abs(bi - Math.round(bi)) < 1e-6, isBar = isBeat && Math.round(bi) % 4 === 0;
        if (!isBeat && pxPer < 4) continue;
        g.strokeStyle = isBar ? muted : border; g.globalAlpha = isBar ? 0.75 : isBeat ? 0.9 : 0.45; g.lineWidth = 1;
        g.beginPath(); g.moveTo(Math.round(xx(t)) + 0.5, lanes.top); g.lineTo(Math.round(xx(t)) + 0.5, H); g.stroke();
        if (isBar && (beat * 4 / view.span) * width > 26) { g.globalAlpha = 1; g.fillStyle = muted; g.font = "10px ui-monospace, monospace"; g.fillText(String(Math.round(bi) / 4 + 1), xx(t) + 3, 12); }
      }
      g.globalAlpha = 1;
    }
    if (p.guide) drawWave(g, p.guide, p.sr, view, lanes.guide.y, lanes.guide.h, width, GUIDE, 0.8);
    drawWave(g, p.original, p.sr, view, lanes.orig.y, lanes.orig.h, width, ORIG, 0.75);
    if (p.fixed) drawWave(g, p.fixed, p.sr, view, lanes.fixed.y, lanes.fixed.h, width, ROSE, 0.85);
    // anchors
    const vis = p.anchors.filter(a => Math.max(a.src, a.target) >= view.start - 0.1 && Math.min(a.src, a.target) <= view.start + view.span + 0.1);
    const dense = vis.length > width / 6;
    for (const a of vis) {
      const xs = xx(a.src), xt = xx(a.target), off = (a.src - a.ref) * 1000, sel = a.id === p.selected;
      g.strokeStyle = offColor(off); g.globalAlpha = a.enabled ? 0.95 : 0.4; g.lineWidth = sel ? 2 : 1;
      g.beginPath(); g.moveTo(xs, lanes.orig.y + 4); g.lineTo(xs, lanes.orig.y + lanes.orig.h - 4); g.stroke();
      if (a.enabled) {
        g.strokeStyle = ROSE; g.globalAlpha = 0.9;
        g.beginPath(); g.moveTo(xt, lanes.orig.y); g.lineTo(xt, p.fixed ? lanes.fixed.y + lanes.fixed.h : lanes.orig.y + lanes.orig.h); g.stroke();
        if (Math.abs(xt - xs) > 2) {
          const ym = lanes.orig.y + lanes.orig.h - 10;
          g.beginPath(); g.moveTo(xs, ym); g.lineTo(xt, ym); g.stroke();
        }
      }
      if (!dense || sel) {
        const hx = a.enabled ? xt : xs;
        g.globalAlpha = 1; g.fillStyle = a.enabled ? ROSE : muted;
        g.beginPath(); g.arc(hx, lanes.orig.y + 7, sel ? 6 : 4.5, 0, Math.PI * 2); g.fill();
        if (sel) { g.strokeStyle = text; g.lineWidth = 2; g.stroke(); }
      }
    }
    g.globalAlpha = 1;
    // lane labels
    g.font = "600 10px system-ui, sans-serif"; g.fillStyle = muted;
    if (p.guide) g.fillText((p.guideLabel ?? "Guide").toUpperCase(), 6, lanes.guide.y + 12);
    g.fillText("ORIGINAL", 6, lanes.orig.y + lanes.orig.h - 4);
    if (p.fixed) { g.fillStyle = ROSE; g.fillText("FIXED", 6, lanes.fixed.y + 12); }
  }, [width, view, p.original, p.fixed, p.guide, p.grid, p.sub, p.anchors, p.selected, p.sr, p.guideLabel, theme, lanes.guide.y, lanes.guide.h, lanes.orig.y, lanes.orig.h, lanes.fixed.y, lanes.fixed.h, lanes.top]);

  const drag = useRef<{ kind: "anchor" | "pan" | "none"; id?: number; x0: number; start0: number; moved: boolean }>({ kind: "none", x0: 0, start0: 0, moved: false });
  const hit = (px: number) => {
    let best: Anchor | null = null, bd = 9;
    for (const a of p.anchors) { const d = Math.abs(x(a.enabled ? a.target : a.src) - px); if (d < bd) { bd = d; best = a; } }
    return best;
  };
  const local = (e: React.PointerEvent) => e.clientX - (wrap.current?.getBoundingClientRect().left ?? 0);
  return (
    <div>
      <div ref={wrap} className="relative w-full rounded-xl overflow-hidden select-none touch-pan-y" style={{ height: H, backgroundColor: "var(--card)", cursor: "crosshair" }}
        onPointerDown={e => {
          const px = local(e), a = hit(px);
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          drag.current = a ? { kind: "anchor", id: a.id, x0: px, start0: view.start, moved: false } : { kind: "pan", x0: px, start0: view.start, moved: false };
          if (a) p.onSelect(a.id);
        }}
        onPointerMove={e => {
          const d = drag.current; if (d.kind === "none") return;
          const px = local(e);
          if (Math.abs(px - d.x0) > 3) d.moved = true;
          if (!d.moved) return;
          if (d.kind === "anchor" && d.id != null) p.onMove(d.id, view.start + (px / width) * view.span);
          else if (d.kind === "pan") p.onView(clampView({ ...view, start: d.start0 - ((px - d.x0) / width) * view.span }, p.duration));
        }}
        onPointerUp={e => {
          const d = drag.current; drag.current = { kind: "none", x0: 0, start0: 0, moved: false };
          if (!d.moved && d.kind === "pan") { p.onSelect(null); p.onSeek(view.start + (local(e) / width) * view.span); }
        }}>
        <canvas ref={canvas} style={{ width: "100%", height: H, display: "block" }} aria-label="Timing editor: drag a pink handle to move that word; drag empty space to scroll; click to set the play position" role="img" />
        <div ref={head} className="absolute top-0 bottom-0 w-px pointer-events-none" style={{ backgroundColor: "var(--text)", display: "none" }} />
      </div>
      <ViewBar view={view} duration={p.duration} onView={p.onView} color={ROSE} />
    </div>
  );
}

// ───────────────────────────── Pitch editor ─────────────────────────────
export function PitchEditor(p: {
  track: PitchTrack; planned: Float32Array; after: PitchTrack | null; notes: Note[]; allowed: boolean[];
  selected: number | null; onSelect: (id: number | null) => void; onShift: (id: number, semis: number) => void; onSeek: (t: number) => void;
  view: View; onView: (v: View) => void; getPos: () => number; playing: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null);
  const width = useWidth(wrap), theme = useThemeKey();
  const H = 320, { view, track } = p;
  // pitch range of the take (±2 semitones headroom), at least an octave
  let lo = 127, hi = 0;
  for (let i = 0; i < track.midi.length; i++) { const m = track.midi[i]; if (Number.isFinite(m)) { if (m < lo) lo = m; if (m > hi) hi = m; } }
  for (const n of p.notes) { lo = Math.min(lo, n.target + n.shift); hi = Math.max(hi, n.target + n.shift); }
  if (lo > hi) { lo = 55; hi = 72; }
  lo = Math.floor(lo) - 2; hi = Math.ceil(hi) + 2;
  if (hi - lo < 12) { const c = (hi + lo) / 2; lo = Math.floor(c - 6); hi = Math.ceil(c + 6); }
  const rows = hi - lo + 1, rowH = H / rows;
  const y = (m: number) => H - (m - lo + 0.5) * rowH;

  useCanvasChrome(wrap, head, view, track.duration, p.onView, p.getPos, p.playing);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !width) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr; c.height = H * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, H);
    const muted = cssVar("--text-muted", "#a1a1aa"), border = cssVar("--border", "#1f2937"), text = cssVar("--text", "#fff");
    const yy = (m: number) => H - (m - lo + 0.5) * rowH, xx = (t: number) => ((t - view.start) / view.span) * width;
    // rows
    for (let m = lo; m <= hi; m++) {
      const inScale = p.allowed[m];
      g.fillStyle = inScale ? border : "transparent"; g.globalAlpha = inScale ? 0.45 : 0;
      g.fillRect(0, yy(m) - rowH / 2, width, rowH);
      g.globalAlpha = 1;
      if (m % 12 === 0) { g.strokeStyle = muted; g.globalAlpha = 0.35; g.beginPath(); g.moveTo(0, yy(m) + rowH / 2); g.lineTo(width, yy(m) + rowH / 2); g.stroke(); g.globalAlpha = 1; }
      if (rowH >= 11 || m % 12 === 0) { g.fillStyle = muted; g.font = `${Math.min(11, Math.max(8, rowH * 0.7))}px ui-monospace, monospace`; g.fillText(noteName(m), 4, yy(m) + 3.5); }
    }
    const t0 = track.times[0], hop = track.hop;
    const i0 = Math.max(0, Math.floor((view.start - t0) / hop) - 1), i1 = Math.min(track.midi.length - 1, Math.ceil((view.start + view.span - t0) / hop) + 1);
    // notes
    for (const n of p.notes) {
      if (n.end < i0 || n.start > i1) continue;
      const xa = xx(track.times[n.start]), xb = xx(track.times[Math.min(n.end, track.times.length - 1)]), T = n.target + n.shift, sel = n.id === p.selected;
      g.fillStyle = n.bypass ? muted : ROSE; g.globalAlpha = n.bypass ? 0.18 : sel ? 0.5 : 0.28;
      const r = Math.min(4, rowH / 3);
      g.beginPath(); g.roundRect(xa, yy(T) - rowH * 0.42, Math.max(2, xb - xa), rowH * 0.84, r); g.fill();
      g.globalAlpha = 1;
      if (sel) { g.strokeStyle = text; g.lineWidth = 1.5; g.stroke(); }
      if (n.shift) { g.strokeStyle = WARN; g.lineWidth = 1.5; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([]); }
      if (xb - xa > 30 && rowH > 9) { g.fillStyle = text; g.font = "600 10px system-ui, sans-serif"; g.fillText(noteName(T), xa + 4, yy(T) + 3.5); }
    }
    // curves
    const curve = (arr: Float32Array, color: string, w: number, dash: number[] = [], alpha = 1, times = track.times) => {
      g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash); g.globalAlpha = alpha;
      g.beginPath();
      let pen = false, last = NaN;
      for (let i = i0; i <= i1 && i < arr.length; i++) {
        const m = arr[i];
        if (!Number.isFinite(m) || m < lo - 1 || m > hi + 1) { pen = false; continue; }
        const px = xx(times[i]), py = yy(m);
        // break the line on note jumps so it never draws vertical streaks
        if (pen && Math.abs(m - last) < 0.8) g.lineTo(px, py); else { g.moveTo(px, py); pen = true; }
        last = m;
      }
      g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    };
    curve(track.midi, ORIG, 1.5, [], 0.9);
    curve(p.planned, ROSE, 2);
    if (p.after) curve(p.after.midi, GOOD, 1.25, [4, 3], 0.95, p.after.times);
  }, [width, view, track, p.planned, p.after, p.notes, p.allowed, p.selected, theme, lo, hi, rowH]);

  const drag = useRef<{ id: number | null; y0: number; shift0: number; x0: number; start0: number; moved: boolean; pan: boolean }>({ id: null, y0: 0, shift0: 0, x0: 0, start0: 0, moved: false, pan: false });
  const pos = (e: React.PointerEvent) => { const r = wrap.current!.getBoundingClientRect(); return { px: e.clientX - r.left, py: e.clientY - r.top }; };
  const hit = (px: number, py: number) => {
    const t = view.start + (px / width) * view.span;
    for (const n of p.notes) {
      const a = track.times[n.start], b = track.times[Math.min(n.end, track.times.length - 1)], T = n.target + n.shift;
      if (t >= a - 0.01 && t <= b + 0.01 && Math.abs(py - y(T)) <= Math.max(6, rowH * 0.6)) return n;
    }
    return null;
  };
  return (
    <div>
      <div ref={wrap} className="relative w-full rounded-xl overflow-hidden select-none touch-pan-y" style={{ height: H, backgroundColor: "var(--card)" }}
        onPointerDown={e => {
          const { px, py } = pos(e), n = hit(px, py);
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          drag.current = { id: n?.id ?? null, y0: py, shift0: n?.shift ?? 0, x0: px, start0: view.start, moved: false, pan: !n };
          if (n) p.onSelect(n.id);
        }}
        onPointerMove={e => {
          const d = drag.current; if (d.id == null && !d.pan) return;
          if (e.buttons === 0) return;
          const { px, py } = pos(e);
          if (Math.abs(py - d.y0) > 4 || Math.abs(px - d.x0) > 4) d.moved = true;
          if (!d.moved) return;
          if (d.id != null) { const s = d.shift0 + Math.round((d.y0 - py) / rowH); p.onShift(d.id, Math.max(-12, Math.min(12, s))); }
          else p.onView(clampView({ ...view, start: d.start0 - ((px - d.x0) / width) * view.span }, track.duration));
        }}
        onPointerUp={e => {
          const d = drag.current; drag.current = { id: null, y0: 0, shift0: 0, x0: 0, start0: 0, moved: false, pan: false };
          if (!d.moved && d.pan) { p.onSelect(null); p.onSeek(view.start + (pos(e).px / width) * view.span); }
        }}>
        <canvas ref={canvas} style={{ width: "100%", height: H, display: "block", cursor: "pointer" }} role="img"
          aria-label="Pitch editor: grey is the sung pitch, pink the corrected pitch, dashed green the measured result. Drag a note block up or down to move it by semitones." />
        <div ref={head} className="absolute top-0 bottom-0 w-px pointer-events-none" style={{ backgroundColor: "var(--text)", display: "none" }} />
      </div>
      <ViewBar view={view} duration={track.duration} onView={p.onView} color={ROSE} />
    </div>
  );
}

"use client";
/**
 * Arrange timeline — src/components/daw/Timeline.tsx
 *
 * Pro-Tools-style arrange view:
 * • Clips: every track is one clip at its own timeline position. Drag it to move it.
 *   – SLIP: free movement (millisecond precision).
 *   – GRID: snaps the clip start to the song's bar grid (Bar · 1/2 · 1/4 · 1/8 · 1/16).
 *     Hold Alt / Option while dragging to slip temporarily.
 *   – "," / "." nudge the selected clip by one grid step (Slip: 10 ms).
 * • Zoom: Ctrl/⌘ + wheel or a trackpad pinch zooms around the pointer; "=" / "−" zoom
 *   around the playhead; "F" or the Fit button squeezes the whole song back into view.
 * • Bar grid from the song: bar 1 = grid.start, tempo, meter. Bar and beat lines on
 *   every lane, bar numbers on the ruler.
 *
 * Drawing: every lane has ONE canvas the width of the visible area (sticky), redrawn on
 * scroll / zoom from multi-resolution peaks. Nothing is as wide as the song, so deep zoom
 * on a long song costs the same as the whole view.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Magnet, MoveHorizontal, ZoomIn, ZoomOut, Maximize2, Crosshair, Wand2 } from "lucide-react";
import { DAW, fitCanvas, fmtTime } from "./ui";

export interface TLTrack {
  id: string;
  color: string;
  buffer: AudioBuffer | null;
  start: number;          // timeline position (s)
  gainDb: number;
  muted: boolean;
  selected: boolean;
  label: string;
  header: ReactNode;      // the lane's left-hand controls
}
export interface TLGrid { start: number; bpm: number; beatsPerBar: number; src: "detected" | "you" }
export type EditMode = "slip" | "grid";
export type GridRes = "bar" | "1/2" | "1/4" | "1/8" | "1/16";
const RES_BEATS: Record<GridRes, (bpb: number) => number> = { bar: b => b, "1/2": () => 2, "1/4": () => 1, "1/8": () => 0.5, "1/16": () => 0.25 };
const RES_LABEL: Record<GridRes, string> = { bar: "Bar", "1/2": "1/2", "1/4": "1/4 (beat)", "1/8": "1/8", "1/16": "1/16" };

const MAX_PPS = 3000;        // pixels per second at the deepest zoom (~0.3 ms per pixel)
const PAD_SEC = 4;           // room after the song's end
const LANE_H = 56;
const RULER_H = 26;
const NUDGE_SLIP = 0.01;

// ── peaks (multi-resolution: buckets of 128 samples, raw samples when zoomed further) ──
const BUCKET = 128;
const peakCache = new WeakMap<AudioBuffer, { lo: Float32Array; hi: Float32Array; mono: Float32Array }>();
function peaksOf(buf: AudioBuffer) {
  let p = peakCache.get(buf);
  if (p) return p;
  const n = buf.length, nb = Math.ceil(n / BUCKET), ch = buf.numberOfChannels;
  const lo = new Float32Array(nb), hi = new Float32Array(nb), mono = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
  for (let b = 0; b < nb; b++) {
    let l = 0, h = 0;
    for (let i = b * BUCKET, e = Math.min(n, i + BUCKET); i < e; i++) { const v = mono[i]; if (v < l) l = v; if (v > h) h = v; }
    lo[b] = l; hi[b] = h;
  }
  p = { lo, hi, mono };
  peakCache.set(buf, p);
  return p;
}

const isLight = () => typeof document !== "undefined" && document.documentElement.classList.contains("theme-light");

export interface TimelineProps {
  tracks: TLTrack[];
  duration: number;
  grid: TLGrid | null;
  getPosition: () => number;
  playing: boolean;
  onSeek: (sec: number) => void;
  onSelect: (id: string) => void;
  onMove: (id: string, start: number) => void;
  onGridStart: (sec: number) => void;
  onDetectGrid: () => void;
  detectingGrid?: boolean;
}

export default function Timeline({ tracks, duration, grid, getPosition, playing, onSeek, onSelect, onMove, onGridStart, onDetectGrid, detectingGrid }: TimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const cornerRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLCanvasElement>(null);
  const laneRefs = useRef<Record<string, HTMLCanvasElement | null>>({});
  const headRef = useRef<HTMLDivElement>(null);

  const [viewW, setViewW] = useState(800);
  const [headerW, setHeaderW] = useState(160);
  const [pps, setPps] = useState(0);              // 0 = fit (set once the width is known)
  const [mode, setMode] = useState<EditMode>(() => { try { return (localStorage.getItem("nk-daw-edit") as EditMode) || "grid"; } catch { return "grid"; } });
  const [res, setRes] = useState<GridRes>(() => { try { return (localStorage.getItem("nk-daw-res") as GridRes) || "1/4"; } catch { return "1/4"; } });
  const [drag, setDrag] = useState<{ id: string; start: number } | null>(null);
  const [gridOpen, setGridOpen] = useState(false);
  const pendingScroll = useRef<number | null>(null);
  const scrollX = useRef(0);

  useEffect(() => { try { localStorage.setItem("nk-daw-edit", mode); localStorage.setItem("nk-daw-res", res); } catch { /* */ } }, [mode, res]);

  const total = Math.max(1, duration + PAD_SEC);
  const fitPps = viewW / Math.max(1, duration * 1.02 || 1);
  const z = pps > 0 ? pps : fitPps;
  const contentW = Math.max(viewW, Math.ceil(total * z));

  const barSec = grid ? (grid.beatsPerBar * 60) / grid.bpm : 0;
  const beatSec = grid ? 60 / grid.bpm : 0;
  const step = grid ? RES_BEATS[res](grid.beatsPerBar) * beatSec : 0;
  const snap = useCallback((t: number) => (grid && step > 0 ? grid.start + Math.round((t - grid.start) / step) * step : t), [grid, step]);

  // ── measure ──
  useLayoutEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const measure = () => {
      const hw = cornerRef.current?.getBoundingClientRect().width ?? 160;
      setHeaderW(hw);
      setViewW(Math.max(100, el.clientWidth - hw));
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // keep the pointer's / playhead's time under the same pixel when zooming
  const zoomTo = useCallback((next: number, anchorX?: number) => {
    const el = scrollRef.current; if (!el) return;
    const clamped = Math.max(fitPps, Math.min(MAX_PPS, next));
    const ax = anchorX ?? Math.max(0, Math.min(viewW, getPosition() * z - el.scrollLeft));
    const t = (el.scrollLeft + ax) / z;
    pendingScroll.current = Math.max(0, t * clamped - ax);
    setPps(clamped <= fitPps * 1.001 ? 0 : clamped);
  }, [fitPps, viewW, z, getPosition]);
  const fit = useCallback(() => { pendingScroll.current = 0; setPps(0); }, []);
  useLayoutEffect(() => {
    if (pendingScroll.current != null && scrollRef.current) { scrollRef.current.scrollLeft = pendingScroll.current; pendingScroll.current = null; }
  });

  // ── drawing ──
  const draw = useCallback(() => {
    const el = scrollRef.current; if (!el) return;
    const sx = el.scrollLeft; scrollX.current = sx;
    const t0 = sx / z, light = isLight();
    const lineBar = light ? "rgba(10,50,60,0.20)" : "rgba(255,255,255,0.13)";
    const lineBeat = light ? "rgba(10,50,60,0.09)" : "rgba(255,255,255,0.055)";
    const lineSub = light ? "rgba(10,50,60,0.045)" : "rgba(255,255,255,0.028)";
    const textMuted = light ? "#52706d" : "#8fb0aa";
    const dpr = Math.min(3, window.devicePixelRatio || 1);

    const gridLines = (g: CanvasRenderingContext2D, H: number) => {
      if (!grid || barSec <= 0) return;
      const subStep = step > 0 && step < beatSec ? step : 0;
      const firstBar = Math.floor((t0 - grid.start) / barSec) - 1;
      for (let k = firstBar; ; k++) {
        const tb = grid.start + k * barSec; const xb = (tb - t0) * z;
        if (xb > viewW) break;
        if (xb >= -barSec * z) {
          for (let b = 0; b < grid.beatsPerBar; b++) {
            const tbeat = tb + b * beatSec, x = (tbeat - t0) * z;
            if (x < -1 || x > viewW) continue;
            if (b === 0) { g.fillStyle = lineBar; g.fillRect(Math.round(x * dpr), 0, Math.max(1, dpr), H); }
            else if (beatSec * z >= 6) { g.fillStyle = lineBeat; g.fillRect(Math.round(x * dpr), 0, Math.max(1, dpr), H); }
            if (subStep && subStep * z >= 7) {
              for (let s = subStep; s < beatSec - 1e-6; s += subStep) {
                const xs = (tbeat + s - t0) * z; if (xs < 0 || xs > viewW) continue;
                g.fillStyle = lineSub; g.fillRect(Math.round(xs * dpr), 0, Math.max(1, dpr), H);
              }
            }
          }
        }
        if (k > firstBar + 100000) break;
      }
    };

    // ruler
    const rc = rulerRef.current;
    if (rc) {
      const g = fitCanvas(rc);
      if (g) {
        const W = rc.width, H = rc.height;
        g.clearRect(0, 0, W, H);
        g.font = `${10 * dpr}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        g.textBaseline = "top";
        if (grid && barSec > 0) {
          const pxBar = barSec * z, every = pxBar >= 34 ? 1 : Math.pow(2, Math.ceil(Math.log2(34 / pxBar)));
          const firstBar = Math.floor((t0 - grid.start) / barSec) - 1;
          for (let k = firstBar; ; k++) {
            const x = (grid.start + k * barSec - t0) * z;
            if (x > viewW) break;
            if (x < -60) continue;
            const major = k >= 0 && k % every === 0;
            g.fillStyle = major ? (light ? "rgba(10,50,60,0.45)" : "rgba(255,255,255,0.35)") : lineBeat;
            g.fillRect(Math.round(x * dpr), major ? 0 : H * 0.55, Math.max(1, dpr), major ? H : H * 0.45);
            if (major) { g.fillStyle = light ? "#102a2e" : "#e4f1ee"; g.fillText(String(k + 1), Math.round(x * dpr) + 3 * dpr, 3 * dpr); }
            if (pxBar / grid.beatsPerBar >= 10) {
              for (let b = 1; b < grid.beatsPerBar; b++) {
                const xb = x + b * beatSec * z; if (xb < 0 || xb > viewW) continue;
                g.fillStyle = lineBar; g.fillRect(Math.round(xb * dpr), H * 0.7, Math.max(1, dpr), H * 0.3);
              }
            }
            if (k > firstBar + 100000) break;
          }
          // time under the bars, sparse
          const tStep = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120].find(s => s * z >= 90) ?? 300;
          g.fillStyle = textMuted;
          for (let t = Math.floor(t0 / tStep) * tStep; (t - t0) * z <= viewW; t += tStep) {
            const x = (t - t0) * z; if (x < 0) continue;
            g.fillText(tStep < 1 ? `${t.toFixed(2)}s` : fmtTime(t).replace(/\.\d$/, ""), Math.round(x * dpr) + 3 * dpr, 14 * dpr);
          }
        } else {
          const tStep = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120].find(s => s * z >= 70) ?? 300;
          for (let t = Math.floor(t0 / tStep) * tStep; (t - t0) * z <= viewW; t += tStep) {
            const x = (t - t0) * z; if (x < 0) continue;
            g.fillStyle = lineBar; g.fillRect(Math.round(x * dpr), 0, Math.max(1, dpr), H);
            g.fillStyle = textMuted; g.fillText(tStep < 1 ? `${t.toFixed(2)}s` : fmtTime(t).replace(/\.\d$/, ""), Math.round(x * dpr) + 3 * dpr, 4 * dpr);
          }
        }
      }
    }

    // lanes
    for (const tr of tracks) {
      const c = laneRefs.current[tr.id]; if (!c) continue;
      const g = fitCanvas(c); if (!g) continue;
      const W = c.width, H = c.height;
      g.clearRect(0, 0, W, H);
      gridLines(g, H);
      g.fillStyle = light ? "rgba(10,50,60,0.06)" : "rgba(255,255,255,0.035)"; g.fillRect(0, Math.round(H / 2), W, Math.max(1, dpr));
      const buf = tr.buffer; if (!buf) continue;
      const start = drag?.id === tr.id ? drag.start : tr.start;
      const x0 = (start - t0) * z, x1 = x0 + buf.duration * z;
      if (x1 < 0 || x0 > viewW) continue;
      // clip body
      g.fillStyle = `${tr.color}${tr.selected ? "26" : "16"}`;
      g.fillRect(Math.round(Math.max(0, x0) * dpr), 0, Math.round((Math.min(viewW, x1) - Math.max(0, x0)) * dpr), H);
      // waveform
      const { lo, hi, mono } = peaksOf(buf), sr = buf.sampleRate, k = Math.min(4, Math.pow(10, tr.gainDb / 20));
      g.fillStyle = tr.muted ? (light ? "rgba(10,50,60,0.25)" : "rgba(255,255,255,0.22)") : `${tr.color}d9`;
      const half = H / 2 - 2 * dpr;
      const ca = Math.max(0, Math.floor(x0 * dpr)), cb = Math.min(W, Math.ceil(x1 * dpr));
      for (let px = ca; px < cb; px++) {
        const tA = t0 + px / dpr / z - start, tB = tA + 1 / dpr / z;
        const sA = Math.max(0, Math.floor(tA * sr));
        let sB = Math.min(buf.length, Math.ceil(tB * sr));
        if (sB <= sA) sB = Math.min(buf.length, sA + 1);
        let l = 0, h = 0;
        if (sB - sA >= BUCKET * 2) {
          for (let b = Math.floor(sA / BUCKET), e = Math.min(lo.length, Math.ceil(sB / BUCKET)); b < e; b++) { if (lo[b] < l) l = lo[b]; if (hi[b] > h) h = hi[b]; }
        } else {
          for (let i = sA; i < sB; i++) { const v = mono[i]; if (v < l) l = v; if (v > h) h = v; }
          if (sB - sA === 1) { l = Math.min(0, mono[sA]); h = Math.max(0, mono[sA]); }
        }
        const y0 = H / 2 - Math.min(1, h * k) * half, y1 = H / 2 - Math.max(-1, l * k) * half;
        g.fillRect(px, y0, 1, Math.max(1, y1 - y0));
      }
    }
  }, [tracks, z, viewW, grid, barSec, beatSec, step, drag]);

  useEffect(() => { draw(); }, [draw]);
  useEffect(() => {
    const el = scrollRef.current; if (!el) return;
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
    el.addEventListener("scroll", onScroll, { passive: true });
    // redraw when the theme changes (light / dark)
    const mo = new MutationObserver(() => draw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => { el.removeEventListener("scroll", onScroll); mo.disconnect(); cancelAnimationFrame(raf); };
  }, [draw]);

  // ── wheel zoom (Ctrl/⌘ + wheel, trackpad pinch) ──
  useEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const ax = Math.max(0, Math.min(viewW, e.clientX - r.left - headerW));
      zoomTo(z * Math.exp(-e.deltaY * 0.0025), ax);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [z, viewW, headerW, zoomTo]);

  // ── playhead (rAF, no React renders) + follow while playing ──
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = scrollRef.current, h = headRef.current;
      if (el && h) {
        const pos = getPosition(), x = pos * z;
        h.style.transform = `translateX(${x}px)`;
        if (playing && pps > 0) {
          const vx = x - el.scrollLeft;
          if (vx > viewW - 24 || vx < 0) el.scrollLeft = Math.max(0, x - viewW * 0.1);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getPosition, z, playing, pps, viewW]);

  // ── keys: zoom / fit / nudge ──
  const selectedTrack = tracks.find(t => t.selected);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === "=" || ev.key === "+") { ev.preventDefault(); zoomTo(z * 1.6); }
      else if (ev.key === "-" || ev.key === "_") { ev.preventDefault(); zoomTo(z / 1.6); }
      else if (ev.key === "f" || ev.key === "F") { ev.preventDefault(); fit(); }
      else if ((ev.key === "," || ev.key === ".") && selectedTrack?.buffer) {
        ev.preventDefault();
        const d = (ev.key === "." ? 1 : -1) * (mode === "grid" && step > 0 ? step : NUDGE_SLIP);
        const next = mode === "grid" && step > 0 ? snap(selectedTrack.start + d) : selectedTrack.start + d;
        onMove(selectedTrack.id, Math.max(0, Math.round(next * 1000) / 1000));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [z, zoomTo, fit, selectedTrack, mode, step, snap, onMove]);

  // ── pointer: drag clips, click to seek ──
  const timeAt = (clientX: number) => {
    const el = scrollRef.current!; const r = el.getBoundingClientRect();
    return Math.max(0, (clientX - r.left - headerW + el.scrollLeft) / z);
  };
  const onClipDown = (e: React.PointerEvent<HTMLDivElement>, tr: TLTrack) => {
    if (e.button !== 0 || !tr.buffer) return;
    e.preventDefault(); e.stopPropagation();
    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, orig = tr.start; let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (!moved && Math.abs(dx) < 4) return;
      moved = true;
      let s = orig + dx / z;
      if (mode === "grid" && !ev.altKey) s = snap(s);
      s = Math.max(0, Math.round(s * 1000) / 1000);
      setDrag({ id: tr.id, start: s });
    };
    const up = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      if (moved) {
        let s = orig + (ev.clientX - x0) / z;
        if (mode === "grid" && !ev.altKey) s = snap(s);
        s = Math.max(0, Math.round(s * 1000) / 1000);
        setDrag(null);
        if (Math.abs(s - orig) > 0.0005) onMove(tr.id, s);
      } else { setDrag(null); onSelect(tr.id); onSeek(timeAt(ev.clientX)); }
    };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  };
  const onLaneClick = (e: React.MouseEvent<HTMLDivElement>, id?: string) => { if (id) onSelect(id); onSeek(timeAt(e.clientX)); };
  // scrub on the ruler
  const onRulerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
    onSeek(timeAt(e.clientX));
    const move = (ev: PointerEvent) => onSeek(timeAt(ev.clientX));
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up);
  };

  const where = (t: number) => {
    if (!grid || barSec <= 0) return fmtTime(t);
    const rel = t - grid.start, bar = Math.floor(rel / barSec + 1e-9), beat = (rel - bar * barSec) / beatSec;
    return `Bar ${bar + 1} · beat ${(beat + 1).toFixed(beat % 1 < 0.01 || beat % 1 > 0.99 ? 0 : 2)} · ${t.toFixed(3)} s`;
  };
  const zoomLabel = pps > 0 ? `×${(z / fitPps).toFixed(z / fitPps >= 10 ? 0 : 1)}` : "Whole song";
  const keyBtn = "h-6 px-2 rounded-md border text-[10px] font-bold flex items-center gap-1 disabled:opacity-40";
  const keyStyle = { borderColor: "var(--border)", color: "var(--text)", background: "var(--card)" };

  const gridStartInput = useRef<HTMLInputElement>(null);
  const resOptions = useMemo(() => Object.keys(RES_LABEL) as GridRes[], []);

  return (
    <div className="flex flex-col min-h-0 h-full">
      {/* toolbar: edit mode · grid value · bar 1 · zoom */}
      <div className="flex flex-wrap items-center gap-1.5 px-2 py-1 border-b shrink-0" style={{ borderColor: "var(--border)" }}>
        <div role="radiogroup" aria-label="Edit mode" className="flex rounded-md border text-[10px] font-bold" style={{ borderColor: "var(--border)" }}>
          <button role="radio" aria-checked={mode === "slip"} onClick={() => setMode("slip")} className="h-6 px-2 flex items-center gap-1" title="SLIP — move clips freely (millisecond precision)"
            style={mode === "slip" ? { color: DAW.accent, background: `${DAW.accent}1f` } : { color: "var(--text-muted)" }}><MoveHorizontal size={11} />SLIP</button>
          <button role="radio" aria-checked={mode === "grid"} onClick={() => setMode("grid")} disabled={!grid} className="h-6 px-2 flex items-center gap-1 disabled:opacity-40"
            title={grid ? "GRID — clips snap to the song's bars and beats (hold Alt / Option to slip)" : "Set the song's BPM to use the grid"}
            style={mode === "grid" && grid ? { color: DAW.accent, background: `${DAW.accent}1f` } : { color: "var(--text-muted)" }}><Magnet size={11} />GRID</button>
        </div>
        <select value={res} onChange={e => setRes(e.target.value as GridRes)} disabled={!grid || mode !== "grid"} aria-label="Grid value"
          className="h-6 rounded-md border px-1.5 text-[10px] font-mono disabled:opacity-40" style={{ borderColor: "var(--border)", background: "var(--card)", color: "var(--text)" }}>
          {resOptions.map(r => <option key={r} value={r}>{RES_LABEL[r]}</option>)}
        </select>
        {grid && (
          <div className="relative">
            <button onClick={() => setGridOpen(o => !o)} className={keyBtn} style={keyStyle} title="Where bar 1 starts — every generated part and the grid line up to this">
              Bar 1 <span className="font-mono" style={{ color: DAW.accent }}>{grid.start.toFixed(3)} s</span>{grid.src === "detected" && <Wand2 size={9} style={{ color: DAW.ai }} />}
            </button>
            {gridOpen && (
              <div className="absolute z-[70] mt-1 left-0 w-64 rounded-xl border p-3 shadow-2xl flex flex-col gap-2" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                <p className="text-[11px] font-bold">Where bar 1 starts</p>
                <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                  {grid.src === "detected" ? "Found from the song's beat (kick / bass downbeat)." : "Set by you."} The bar grid, Grid mode and generated parts line up to it.
                </p>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => onGridStart(Math.max(0, grid.start - 0.01))} className={keyBtn} style={keyStyle}>−10 ms</button>
                  <input ref={gridStartInput} type="number" step={0.001} min={0} defaultValue={grid.start.toFixed(3)} key={grid.start}
                    onKeyDown={e => { if (e.key === "Enter") onGridStart(Math.max(0, +(e.currentTarget.value) || 0)); }}
                    onBlur={e => { const v = Math.max(0, +e.currentTarget.value || 0); if (Math.abs(v - grid.start) > 0.0005) onGridStart(v); }}
                    className="h-6 w-20 rounded-md border px-1.5 text-[11px] font-mono" style={{ borderColor: "var(--border)", background: "var(--card)", color: "var(--text)" }} />
                  <button onClick={() => onGridStart(grid.start + 0.01)} className={keyBtn} style={keyStyle}>+10 ms</button>
                </div>
                <div className="flex gap-1.5">
                  <button onClick={() => onGridStart(Math.round(getPosition() * 1000) / 1000)} className={`${keyBtn} flex-1 justify-center`} style={keyStyle}><Crosshair size={10} />At the playhead</button>
                  <button onClick={() => onDetectGrid()} disabled={detectingGrid} className={`${keyBtn} flex-1 justify-center`} style={keyStyle}><Wand2 size={10} />{detectingGrid ? "Listening…" : "Detect again"}</button>
                </div>
                <button onClick={() => setGridOpen(false)} className={`${keyBtn} justify-center`} style={keyStyle}>Done</button>
              </div>
            )}
          </div>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => zoomTo(z / 1.6)} disabled={pps === 0} className={keyBtn} style={keyStyle} title="Zoom out (−)"><ZoomOut size={11} /></button>
          <span className="text-[10px] font-mono w-[68px] text-center" style={{ color: "var(--text-muted)" }}>{zoomLabel}</span>
          <button onClick={() => zoomTo(z * 1.6)} disabled={z >= MAX_PPS} className={keyBtn} style={keyStyle} title="Zoom in (=) · Ctrl/⌘ + wheel or pinch to zoom where you point"><ZoomIn size={11} /></button>
          <button onClick={fit} disabled={pps === 0} className={keyBtn} style={keyStyle} title="Fit the whole song (F)"><Maximize2 size={10} />Fit</button>
        </div>
      </div>

      {/* rows */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto relative" style={{ overscrollBehaviorX: "contain" }}>
        <div className="relative" style={{ width: headerW + contentW }}>
          {/* ruler */}
          <div className="flex sticky top-0 z-20" style={{ height: RULER_H, background: "var(--surface)", borderBottom: "1px solid var(--border)" }}>
            <div ref={cornerRef} className="w-[120px] sm:w-[160px] shrink-0 sticky left-0 z-30 border-r px-2 flex items-center text-[9px] font-bold uppercase tracking-[0.14em]"
              style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text-muted)" }}>{grid ? "Bars" : "Time"}</div>
            <div className="relative cursor-text" style={{ width: contentW }} onPointerDown={onRulerDown} title="Click or drag to move the playhead">
              <canvas ref={rulerRef} className="block sticky" style={{ left: headerW, width: viewW, height: RULER_H }} />
            </div>
          </div>

          {tracks.map(tr => {
            const start = drag?.id === tr.id ? drag.start : tr.start;
            const len = tr.buffer?.duration ?? 0;
            return (
              <div key={tr.id} className="flex border-b" style={{ borderColor: "var(--border)", height: LANE_H }}>
                <div className="w-[120px] sm:w-[160px] shrink-0 sticky left-0 z-10 border-r" style={{ background: tr.selected ? `color-mix(in srgb, ${tr.color} 8%, var(--surface))` : "var(--surface)", borderColor: "var(--border)", borderLeft: `3px solid ${tr.color}` }}>
                  {tr.header}
                </div>
                <div className="relative" style={{ width: contentW }} onClick={e => onLaneClick(e, tr.id)}>
                  <canvas ref={el => { laneRefs.current[tr.id] = el; }} className="block sticky" style={{ left: headerW, width: viewW, height: LANE_H - 1 }} />
                  {tr.buffer && (
                    <div onPointerDown={e => onClipDown(e, tr)} onClick={e => e.stopPropagation()}
                      className="absolute top-0.5 bottom-0.5 rounded-[4px] touch-none"
                      style={{ left: start * z, width: Math.max(4, len * z), cursor: drag?.id === tr.id ? "grabbing" : "grab",
                        border: `1px solid ${tr.selected ? tr.color : `${tr.color}66`}`, boxShadow: tr.selected ? `0 0 0 1px ${tr.color}55` : undefined }}
                      title={`${tr.label} — drag to move (${mode === "grid" ? "snaps to the grid · hold Alt to slip" : "slip: free"})`}>
                      <span className="sticky inline-block text-[9px] font-bold px-1 rounded-sm m-0.5 pointer-events-none truncate max-w-[180px]"
                        style={{ left: headerW + 2, background: `${tr.color}33`, color: "var(--text)" }}>{tr.label}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* playhead */}
          <div className="absolute top-0 bottom-0 pointer-events-none z-[15]" style={{ left: headerW }}>
            <div ref={headRef} className="absolute top-0 bottom-0 w-px" style={{ background: DAW.accent, boxShadow: `0 0 6px ${DAW.accent}` }} />
          </div>
        </div>

        {/* drag read-out */}
        {drag && (
          <div className="sticky bottom-1 left-0 z-40 pointer-events-none flex justify-center">
            <span className="text-[10px] font-mono px-2 py-1 rounded-md" style={{ background: "#0b0e13", color: "#d6ebe7", border: `1px solid ${DAW.accent}66` }}>
              {where(drag.start)}{mode === "grid" && grid ? ` · snapped to ${RES_LABEL[res]}` : " · slip"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

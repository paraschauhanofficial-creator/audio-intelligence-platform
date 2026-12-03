"use client";

// src/components/PianoRoll.tsx
// Piano roll for a decoded stem: which keys play, when, and how hard.
// • Keyboard on the left — keys light up as their notes play.
// • Rows in the track's key/scale are shaded (key from our ears engine).
// • Beat grid from the detected tempo; playhead follows the audio.
// • Drums show as Kick / Snare / Hi-hat lanes.
// Click anywhere on the roll to jump the audio there.

import { useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut, ChevronUp } from "lucide-react";
import { uiZoom } from "@/lib/uiZoom";

export interface RollNote { pitch: number; start: number; duration: number; velocity: number }

interface PianoRollProps {
  notes: RollNote[];
  duration: number;
  currentTime: number;
  color: string;
  drums?: boolean;
  bpm?: number | null;
  musicalKey?: string | null;   // e.g. "A"
  scale?: string | null;        // "Major" | "Minor"
  onSeek?: (seconds: number) => void;
  onClose?: () => void;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const BLACK = new Set([1, 3, 6, 8, 10]);
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DRUM_LANES = [{ pitch: 42, label: "Hi-hat" }, { pitch: 38, label: "Snare" }, { pitch: 36, label: "Kick" }];
const KEYS_W = 52;

// Taller roll on taller screens: ~40% of the window, between 200 and 560 px.
function useRollMaxHeight() {
  const [h, setH] = useState(280);
  useEffect(() => {
    const update = () => setH(Math.round(Math.min(560, Math.max(200, (window.innerHeight / uiZoom()) * 0.4))));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return h;
}

// Pixel density of a canvas on screen (device pixels × any page scaling),
// so it stays sharp on 2K–5K screens and when the layout is zoomed.
function canvasScale(cv: HTMLCanvasElement, cssWidth: number): number {
  const rect = cv.getBoundingClientRect();
  const zoom = rect.width > 0 && cssWidth > 0 ? rect.width / cssWidth : 1;
  return (window.devicePixelRatio || 1) * (zoom > 0.1 ? zoom : 1);
}

export default function PianoRoll({ notes, duration, currentTime, color, drums, bpm, musicalKey, scale, onSeek, onClose }: PianoRollProps) {
  const MAX_H = useRollMaxHeight();
  const scrollRef = useRef<HTMLDivElement>(null);
  const rollRef = useRef<HTMLCanvasElement>(null);
  const keysRef = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [viewW, setViewW] = useState(600);

  // Rows: drum lanes, or the pitch range used (+ a little room), at least 2 octaves.
  const rows = useMemo(() => {
    if (drums) return DRUM_LANES.map(l => l.pitch);
    if (!notes.length) return Array.from({ length: 25 }, (_, i) => 72 - i);
    let lo = 127, hi = 0;
    for (const n of notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
    lo = Math.max(0, lo - 2); hi = Math.min(127, hi + 2);
    while (hi - lo < 24) { if (lo > 0) lo--; if (hi < 127 && hi - lo < 24) hi++; }
    return Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
  }, [notes, drums]);

  const rowH = drums ? Math.max(24, Math.min(40, Math.floor(MAX_H / 4))) : Math.max(5, Math.min(16, Math.floor(MAX_H / rows.length)));
  const height = rows.length * rowH;
  const rowOf = useMemo(() => new Map(rows.map((p, i) => [p, i])), [rows]);

  const inScale = useMemo(() => {
    const root = musicalKey ? NOTE_NAMES.indexOf(musicalKey) : -1;
    if (root < 0) return null;
    const iv = (scale ?? "").toLowerCase().startsWith("min") ? MINOR : MAJOR;
    return new Set(iv.map(i => (root + i) % 12));
  }, [musicalKey, scale]);

  // Width follows the container; zoom stretches time.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    setViewW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const pxPerSec = Math.max(8, (viewW / Math.max(duration, 1)) * zoom);
  const width = Math.max(viewW, Math.ceil(duration * pxPerSec));

  const active = useMemo(() => {
    const s = new Set<number>();
    for (const n of notes) if (currentTime >= n.start && currentTime < n.start + n.duration) s.add(n.pitch);
    return s;
  }, [notes, currentTime]);

  // Draw the roll.
  useEffect(() => {
    const cv = rollRef.current;
    if (!cv) return;
    cv.style.width = `${width}px`; cv.style.height = `${height}px`;
    const dpr = canvasScale(cv, width);
    cv.width = Math.floor(width * dpr); cv.height = Math.floor(height * dpr);
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dark = !document.documentElement.classList.contains("theme-light");
    const css = getComputedStyle(document.documentElement);
    g.fillStyle = css.getPropertyValue("--background").trim() || "#0a0a0a";
    g.fillRect(0, 0, width, height);

    // rows
    rows.forEach((p, i) => {
      const y = i * rowH;
      if (!drums) {
        const pc = p % 12;
        if (inScale?.has(pc)) { g.fillStyle = dark ? "rgba(255,255,255,0.045)" : "rgba(0,0,0,0.05)"; g.fillRect(0, y, width, rowH); }
        else if (BLACK.has(pc)) { g.fillStyle = dark ? "rgba(0,0,0,0.25)" : "rgba(0,0,0,0.06)"; g.fillRect(0, y, width, rowH); }
        if (pc === 0) { g.fillStyle = dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.15)"; g.fillRect(0, y + rowH - 1, width, 1); }
      } else {
        g.fillStyle = dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.08)"; g.fillRect(0, y + rowH - 1, width, 1);
      }
    });

    // beat grid (bars brighter)
    const beat = bpm && bpm > 30 ? 60 / bpm : null;
    if (beat && beat * pxPerSec >= 6) {
      for (let b = 0, t = 0; t <= duration; b++, t = b * beat) {
        g.fillStyle = b % 4 === 0 ? (dark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.18)") : (dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.06)");
        g.fillRect(Math.round(t * pxPerSec), 0, 1, height);
      }
    } else {
      for (let t = 0; t <= duration; t += 1) {
        g.fillStyle = t % 5 === 0 ? (dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.15)") : (dark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.05)");
        g.fillRect(Math.round(t * pxPerSec), 0, 1, height);
      }
    }

    // notes
    for (const n of notes) {
      const r = rowOf.get(n.pitch);
      if (r === undefined) continue;
      const x = n.start * pxPerSec;
      const w = Math.max(2, n.duration * pxPerSec);
      const on = currentTime >= n.start && currentTime < n.start + n.duration;
      g.globalAlpha = on ? 1 : 0.35 + 0.55 * (n.velocity / 127);
      g.fillStyle = color;
      g.fillRect(x, r * rowH + 1, w, rowH - 2);
      if (on) { g.globalAlpha = 1; g.strokeStyle = dark ? "#fff" : "#000"; g.lineWidth = 1; g.strokeRect(x + 0.5, r * rowH + 1.5, w - 1, rowH - 3); }
    }
    g.globalAlpha = 1;

    // playhead
    g.fillStyle = dark ? "#ffffff" : "#102a2e";
    g.fillRect(Math.round(currentTime * pxPerSec), 0, 2, height);
  }, [notes, rows, rowH, height, width, pxPerSec, duration, currentTime, color, drums, bpm, inScale, rowOf]);

  // Draw the keyboard / lane labels.
  useEffect(() => {
    const cv = keysRef.current;
    if (!cv) return;
    cv.style.width = `${KEYS_W}px`; cv.style.height = `${height}px`;
    const dpr = canvasScale(cv, KEYS_W);
    cv.width = Math.floor(KEYS_W * dpr); cv.height = Math.floor(height * dpr);
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dark = !document.documentElement.classList.contains("theme-light");
    g.font = `${Math.min(10, rowH - 2)}px system-ui, sans-serif`;
    g.textBaseline = "middle";
    rows.forEach((p, i) => {
      const y = i * rowH;
      const lit = active.has(p);
      if (drums) {
        g.fillStyle = lit ? color : dark ? "#1f2937" : "#DDD8CC";
        g.fillRect(0, y, KEYS_W, rowH - 1);
        g.fillStyle = lit ? "#0A0A0A" : dark ? "#e5e7eb" : "#102a2e";
        g.fillText(DRUM_LANES.find(l => l.pitch === p)?.label ?? String(p), 6, y + rowH / 2);
        return;
      }
      const black = BLACK.has(p % 12);
      g.fillStyle = lit ? color : black ? "#111" : "#f4f4f5";
      g.fillRect(0, y, black ? KEYS_W * 0.62 : KEYS_W, rowH - (black ? 0 : 1));
      if (black && !lit) { g.fillStyle = "#f4f4f5"; g.fillRect(KEYS_W * 0.62, y, KEYS_W * 0.38, rowH - 1); }
      if (p % 12 === 0 && rowH >= 7) {
        g.fillStyle = lit ? "#0A0A0A" : "#52525b";
        g.fillText(`C${Math.floor(p / 12) - 1}`, KEYS_W - 22, y + rowH / 2);
      }
    });
  }, [rows, rowH, height, active, color, drums]);

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const x = currentTime * pxPerSec;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.25);
  }, [currentTime, pxPerSec]);

  const seek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSeek) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (rect.width > 0 ? width / rect.width : 1); // undo page scaling
    onSeek(Math.max(0, Math.min(duration, x / pxPerSec)));
  };

  const activeNames = drums
    ? DRUM_LANES.filter(l => active.has(l.pitch)).map(l => l.label)
    : [...active].sort((a, b) => a - b).map(p => `${NOTE_NAMES[p % 12]}${Math.floor(p / 12) - 1}`);

  return (
    <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]" style={{ backgroundColor: "var(--card)", color: "var(--text-muted)" }}>
        <span className="truncate">
          {notes.length} {drums ? "hits" : "notes"}
          {musicalKey && !drums ? ` · ${musicalKey} ${scale ?? ""}` : ""}
          {bpm ? ` · ${bpm} BPM` : ""}
          {activeNames.length > 0 && <span style={{ color }}> · Now: {activeNames.join(" ")}</span>}
        </span>
        <span className="flex items-center gap-1 flex-shrink-0">
          <button onClick={() => setZoom(z => Math.max(1, z / 1.6))} aria-label="Zoom out" className="p-1 rounded" style={{ color: "var(--text-muted)" }}><ZoomOut size={13} /></button>
          <button onClick={() => setZoom(z => Math.min(40, z * 1.6))} aria-label="Zoom in" className="p-1 rounded" style={{ color: "var(--text-muted)" }}><ZoomIn size={13} /></button>
          {onClose && (
            <button onClick={onClose} aria-label="Hide piano roll" className="flex items-center gap-1 ml-1 px-2 py-1 rounded font-semibold" style={{ color: "var(--text)", border: "1px solid var(--border)" }}>
              <ChevronUp size={13} /> Hide
            </button>
          )}
        </span>
      </div>
      <div className="flex">
        <canvas ref={keysRef} className="flex-shrink-0" />
        <div ref={scrollRef} className="flex-1 overflow-x-auto overflow-y-hidden">
          <canvas ref={rollRef} onClick={seek} className="block cursor-pointer" />
        </div>
      </div>
      {notes.length === 0 && (
        <p className="text-[11px] px-3 py-2" style={{ color: "var(--text-muted)" }}>No clear notes found in this stem.</p>
      )}
    </div>
  );
}

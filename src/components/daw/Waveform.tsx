"use client";
// Canvas waveform drawn straight from the decoded AudioBuffer — no extra
// fetch, no third-party renderer. src/components/daw/Waveform.tsx

import { useEffect, useRef } from "react";
import { fitCanvas } from "./ui";

const BUCKETS = 4000;
const peakCache = new WeakMap<AudioBuffer, Float32Array>();

function peaks(buf: AudioBuffer): Float32Array {
  let p = peakCache.get(buf);
  if (p) return p;
  p = new Float32Array(BUCKETS * 2);
  const n = buf.length, per = Math.max(1, Math.floor(n / BUCKETS));
  for (let b = 0; b < BUCKETS; b++) {
    let lo = 0, hi = 0;
    const s0 = b * per, s1 = Math.min(n, s0 + per);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = s0; i < s1; i += 2) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    }
    p[b * 2] = lo; p[b * 2 + 1] = hi;
  }
  peakCache.set(buf, p);
  return p;
}

export default function Waveform({ buffer, color, gainDb = 0, duration, muted = false }: {
  buffer: AudioBuffer | null; color: string; gainDb?: number; duration: number; muted?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const g = fitCanvas(c);
      if (!g) return;
      const W = c.width, H = c.height;
      g.clearRect(0, 0, W, H);
      g.fillStyle = "#ffffff08"; g.fillRect(0, H / 2, W, 1);
      if (!buffer) return;
      const pk = peaks(buffer);
      const frac = duration > 0 ? Math.min(1, buffer.duration / duration) : 1;
      const cols = Math.max(1, Math.floor(W * frac));
      // display gain: show the fader's effect, clamp visually
      const k = Math.min(4, Math.pow(10, gainDb / 20));
      g.fillStyle = muted ? "#ffffff30" : color;
      for (let x = 0; x < cols; x++) {
        const b0 = Math.floor((x / cols) * BUCKETS), b1 = Math.max(b0 + 1, Math.floor(((x + 1) / cols) * BUCKETS));
        let lo = 0, hi = 0;
        for (let b = b0; b < b1; b++) { if (pk[b * 2] < lo) lo = pk[b * 2]; if (pk[b * 2 + 1] > hi) hi = pk[b * 2 + 1]; }
        const y0 = H / 2 - Math.min(1, hi * k) * (H / 2 - 1), y1 = H / 2 - Math.max(-1, lo * k) * (H / 2 - 1);
        g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [buffer, color, gainDb, duration, muted]);
  return <canvas ref={ref} className="absolute inset-0 w-full h-full" />;
}

"use client";

import { useEffect, useRef } from "react";

interface AudioBackgroundProps {
  parallax?: { x: number; y: number };
}

export default function AudioBackground({ parallax, lightMode = false, cssParallax = false }: AudioBackgroundProps & { lightMode?: boolean; cssParallax?: boolean } = {}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lightModeRef = useRef(lightMode);

  useEffect(() => {
    lightModeRef.current = lightMode;
  }, [lightMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    let animId: number;

    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const resize = () => { canvas.width = window.innerWidth; canvas.height = window.innerHeight; if (still) requestAnimationFrame(() => frame()); };
    resize();
    window.addEventListener("resize", resize);

    const W = () => canvas.width;
    const H = () => canvas.height;

    // Particle wave lines
    const LINES = 6;
    const lines = [
      { color: "#00B7FF", alpha: 0.12, speed: 0.4, freq: 0.8, amp: 0.12, off: 0 },
      { color: "#14D8C4", alpha: 0.10, speed: 0.3, freq: 0.6, amp: 0.15, off: Math.PI*0.4 },
      { color: "#F0A500", alpha: 0.08, speed: 0.5, freq: 1.0, amp: 0.09, off: Math.PI*0.8 },
      { color: "#FF6B4A", alpha: 0.07, speed: 0.35, freq: 0.7, amp: 0.11, off: Math.PI*1.2 },
      { color: "#14D8C4", alpha: 0.09, speed: 0.45, freq: 0.9, amp: 0.08, off: Math.PI*1.6 },
      { color: "#00B7FF", alpha: 0.06, speed: 0.25, freq: 0.5, amp: 0.13, off: Math.PI*2.0 },
    ];

    // Particles along the waves
    const PARTICLES = 120;
    const particles = Array.from({ length: PARTICLES }, (_, i) => ({
      lineIdx: Math.floor(Math.random() * LINES),
      progress: Math.random(),
      speed: 0.0008 + Math.random() * 0.0012,
      size: Math.random() * 2.5 + 0.8,
      opacity: Math.random() * 0.5 + 0.15,
      pulse: Math.random() * Math.PI * 2,
    }));

    // EQ bars
    const BARS = 48;
    const bars = Array.from({ length: BARS }, () => ({
      h: Math.random() * 0.15 + 0.03,
      t: Math.random() * 0.15 + 0.03,
      s: Math.random() * 0.02 + 0.008,
    }));

    let t = 0;

    const getLineY = (line: typeof lines[0], x: number, w: number, h: number, time: number) => {
      const p = x / w;
      return h * 0.48
        + Math.sin(p * Math.PI * 2 * line.freq + time * line.speed + line.off) * h * line.amp
        + Math.sin(p * Math.PI * 3.5 * line.freq + time * line.speed * 1.4 + line.off) * h * line.amp * 0.4;
    };

    // Cost control: 30 fps is plenty for slow ambient lines; stop entirely when the tab is
    // hidden; one still frame for people who ask their system for reduced motion.
    let lastDraw = 0;
    const loop = (now: number) => {
      animId = requestAnimationFrame(loop);
      if (now - lastDraw < 32) return;
      lastDraw = now;
      frame();
    };
    const onVis = () => {
      cancelAnimationFrame(animId);
      if (!document.hidden && !still) animId = requestAnimationFrame(loop);
    };
    document.addEventListener("visibilitychange", onVis);

    const frame = () => {
      t += 0.024; // same speed as before at half the frame rate
      const w = W(), h = H();
      ctx.clearRect(0, 0, w, h); // transparent: the page's leather shows through behind the lines

      // Draw wave lines as dotted particle streams
      lines.forEach((line, li) => {
        // Thin continuous line
        ctx.beginPath();
        for (let x = 0; x <= w + 6; x += 6) {
          const y = getLineY(line, x, w, h, t);
          x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.strokeStyle = line.color + Math.round(line.alpha * 0.4 * 255).toString(16).padStart(2, "0");
        ctx.lineWidth = 0.8;
        ctx.stroke();

        // Dotted particles along line
        const steps = 80;
        for (let s = 0; s < steps; s++) {
          const px = (s / steps) * w;
          const py = getLineY(line, px, w, h, t);
          const glowT = Math.sin(t * 2 + s * 0.3 + li) * 0.5 + 0.5;
          const r = 1.2 + glowT * 1.2;
          const a = line.alpha * (0.3 + glowT * 0.5);
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = line.color + Math.round(a * 255).toString(16).padStart(2, "0");
          ctx.fill();
        }
      });

      // Moving particles
      particles.forEach(p => {
        p.progress += p.speed * 2;
        if (p.progress > 1) p.progress = 0;
        p.pulse += 0.1;

        const line = lines[p.lineIdx];
        const px = p.progress * w;
        const py = getLineY(line, px, w, h, t);
        const glow = Math.sin(p.pulse) * 0.5 + 0.5;
        const r = p.size * (0.6 + glow * 0.8);
        const a = p.opacity * (0.4 + glow * 0.6);

        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = line.color + Math.round(a * 255).toString(16).padStart(2, "0");
        ctx.fill();

        // Occasional bright flare
        if (glow > 0.85) {
          ctx.beginPath();
          ctx.arc(px, py, r * 2.5, 0, Math.PI * 2);
          ctx.fillStyle = line.color + Math.round(a * 0.15 * 255).toString(16).padStart(2, "0");
          ctx.fill();
        }
      });

      // EQ bars at bottom
      const barW = w / BARS;
      const maxH = h * 0.10;
      const baseY = h * 0.97;
      const eqColors = ["#00B7FF","#14D8C4","#F0A500","#FF6B4A"];

      bars.forEach((bar, i) => {
        if (Math.random() < 0.03) bar.t = Math.random() * 0.18 + 0.03;
        bar.h += (bar.t - bar.h) * bar.s * 2;
        const bh = bar.h * maxH * (1 + Math.sin(t * 0.5 + i * 0.2) * 0.1);
        const bx = i * barW + barW * 0.15;
        const bww = barW * 0.65;
        const col = eqColors[Math.floor(i / BARS * eqColors.length)];
        ctx.fillStyle = col + Math.round((0.12 + bar.h * 0.15) * 255).toString(16).padStart(2, "0");
        ctx.beginPath();
        (ctx as any).roundRect(bx, baseY - bh, bww, bh, 1);
        ctx.fill();
      });

    };

    frame();
    if (!still) animId = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(animId); window.removeEventListener("resize", resize); document.removeEventListener("visibilitychange", onVis); };
  }, []);

  const edge = lightMode ? "227,237,239" : "10,28,31";
  return (
    <>
    <canvas ref={canvasRef} style={{
      position: "fixed", top: 0, left: 0,
      width: "100%", height: "100%", // fills the screen at any page scale
      zIndex: 0, pointerEvents: "none",
      transform: cssParallax ? "translate(var(--px, 0px), var(--py, 0px))" : parallax ? `translate(${parallax.x}px, ${parallax.y}px)` : undefined,
      transition: "transform 0.15s ease-out",
      willChange: "transform",
    }} />
    {/* vignette (edges dark, centre clear) + header fade — static, so it is painted once, not every frame */}
    <div aria-hidden style={{
      position: "fixed", inset: 0, zIndex: 0, pointerEvents: "none",
      background: `linear-gradient(180deg, rgba(${edge},0.95), rgba(${edge},0) 12%), radial-gradient(70vw 70vw at 50% 50%, rgba(${edge},0) 0%, rgba(${edge},0.85) 100%)`,
    }} />
    </>
  );
}
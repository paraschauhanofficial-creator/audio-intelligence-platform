"use client";
import { useEffect } from "react";

/**
 * Mouse parallax without React re-renders.
 * Writes --px / --py (px) on <html> at most once per animation frame; layers
 * read them in CSS, e.g. transform: translate(calc(var(--px, 0px) * 1.8), …).
 * Setting React state on every mousemove re-rendered whole pages (carousels,
 * forms) dozens of times a second — that was the "twitch".
 */
export function useCssParallax(strengthX = 20, strengthY = 14) {
  useEffect(() => {
    const root = document.documentElement;
    let raf = 0, x = 0, y = 0;
    const onMove = (e: MouseEvent) => {
      x = (e.clientX / window.innerWidth - 0.5) * -strengthX;
      y = (e.clientY / window.innerHeight - 0.5) * -strengthY;
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        root.style.setProperty("--px", `${x.toFixed(2)}px`);
        root.style.setProperty("--py", `${y.toFixed(2)}px`);
      });
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", onMove);
      cancelAnimationFrame(raf);
      root.style.removeProperty("--px");
      root.style.removeProperty("--py");
    };
  }, [strengthX, strengthY]);
}

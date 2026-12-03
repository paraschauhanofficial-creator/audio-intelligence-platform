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
    // Write the variables only on the layers that use them. Setting them on <html> made the
    // browser restyle the whole page on every mouse move (custom properties inherit).
    const root = document.documentElement;
    let layers: HTMLElement[] = [], found = 0;
    const targets = () => {
      if (performance.now() - found > 1000) { layers = Array.from(document.querySelectorAll<HTMLElement>('[style*="--px"]')); found = performance.now(); }
      return layers;
    };
    let raf = 0, x = 0, y = 0;
    const onMove = (e: MouseEvent) => {
      x = (e.clientX / window.innerWidth - 0.5) * -strengthX;
      y = (e.clientY / window.innerHeight - 0.5) * -strengthY;
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        const px = `${x.toFixed(2)}px`, py = `${y.toFixed(2)}px`;
        for (const el of targets()) { el.style.setProperty("--px", px); el.style.setProperty("--py", py); }
      });
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", onMove);
      cancelAnimationFrame(raf);
      for (const el of layers) { el.style.removeProperty("--px"); el.style.removeProperty("--py"); }
      root.style.removeProperty("--px");
      root.style.removeProperty("--py");
    };
  }, [strengthX, strengthY]);
}

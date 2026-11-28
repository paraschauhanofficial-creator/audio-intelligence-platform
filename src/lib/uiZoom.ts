// src/lib/uiZoom.ts
// The app scales up as a whole on large monitors (see --ui-zoom in globals.css).
// Mouse positions (clientX) and window sizes (innerWidth/innerHeight) are in
// real screen pixels, while layout sizes are in scaled pixels. Divide by this
// factor to convert screen pixels → layout pixels.

export function uiZoom(): number {
  if (typeof window === "undefined") return 1;
  const z = parseFloat(getComputedStyle(document.documentElement).zoom || "1");
  return Number.isFinite(z) && z > 0 ? z : 1;
}

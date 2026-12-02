// Grow / Artist Home palette — petrol teal, in a dark and a light version.
// Components use P.* (CSS variables), so the same markup follows the app's
// light/dark switch (html.theme-light). Brand colours stay as small dots/icons only.

export const P = {
  bg: "var(--g-bg)",
  surface: "var(--g-surface)",
  surfaceSolid: "var(--g-surface-solid)",
  border: "var(--g-border)",
  borderStrong: "var(--g-border-strong)",
  accent: "var(--g-accent)",          // highlight / links / active
  primary: "var(--g-primary)",        // filled buttons
  primaryText: "var(--g-primary-text)",
  text: "var(--g-text)",
  muted: "var(--g-muted)",
  up: "var(--g-up)",
  down: "var(--g-down)",
  warn: "var(--g-warn)",
  /** rgba() of the page background, for overlays: `rgba(${P.bgRgb}, .9)` */
  bgRgb: "var(--g-bg-rgb)",
  tint: "var(--g-tint)",              // soft accent fill (chips, selected rows)
};

const DARK: Record<string, string> = {
  "--g-bg": "#061a1f", "--g-bg-rgb": "6,26,31",
  "--g-surface": "rgba(10,44,52,0.72)", "--g-surface-solid": "#0b2a31",
  "--g-border": "rgba(45,212,191,0.06)", "--g-border-strong": "rgba(45,212,191,0.28)",
  "--g-accent": "#2DD4BF", "--g-primary": "#14B8A6", "--g-primary-text": "#042f2e",
  "--g-text": "#E6F4F1", "--g-muted": "#8FB3AE",
  "--g-up": "#5EEAD4", "--g-down": "#FB7185", "--g-warn": "#FBBF24",
  "--g-tint": "rgba(45,212,191,0.13)", "--g-glow": "rgba(20,184,166,0.18)", "--g-glow2": "rgba(15,118,110,0.18)",
};

const LIGHT: Record<string, string> = {
  "--g-bg": "#eef6f4", "--g-bg-rgb": "238,246,244",
  "--g-surface": "rgba(255,255,255,0.82)", "--g-surface-solid": "#ffffff",
  "--g-border": "rgba(15,118,110,0.07)", "--g-border-strong": "rgba(15,118,110,0.3)",
  "--g-accent": "#0F766E", "--g-primary": "#0F766E", "--g-primary-text": "#F0FDFA",
  "--g-text": "#0B2A31", "--g-muted": "#4B6B67",
  "--g-up": "#047857", "--g-down": "#E11D48", "--g-warn": "#B45309",
  "--g-tint": "rgba(15,118,110,0.09)", "--g-glow": "rgba(20,184,166,0.16)", "--g-glow2": "rgba(14,165,164,0.10)",
};

/** Page-level style: petrol variables + the app's own variables mapped onto them. */
export function petrolVars(dark: boolean): React.CSSProperties {
  const v = dark ? DARK : LIGHT;
  return {
    ...v,
    "--background": v["--g-bg"], "--surface": v["--g-surface"], "--card": v["--g-surface-solid"], "--border": v["--g-border"],
    "--text": v["--g-text"], "--text-muted": v["--g-muted"], "--accent": v["--g-accent"],
    backgroundColor: v["--g-bg"], color: v["--g-text"],
    // the app-wide leather sheet (leather.css) under the petrol glow
    backgroundImage: `var(--lth-weave), var(--lth-mottle), radial-gradient(1200px 600px at 85% -10%, ${v["--g-glow"]}, transparent 60%), radial-gradient(900px 500px at -10% 30%, ${v["--g-glow2"]}, transparent 60%)`,
    backgroundAttachment: "fixed, fixed, scroll, scroll",
    colorScheme: dark ? "dark" : "light",
  } as React.CSSProperties;
}

/** Colour with transparency — works for #rrggbb and for CSS variables. */
export function alpha(c: string, a: number): string {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c + Math.round(a * 255).toString(16).padStart(2, "0");
  return `color-mix(in srgb, ${c} ${Math.round(a * 100)}%, transparent)`;
}

/** Platform marks (dots / icons only). */
export const BRAND = { yt: "#FF4D4D", ig: "#F0598F", sp: "#1ED760", ap: "#FA57C1", dz: "#A855F7", lfm: "#E0393E" };

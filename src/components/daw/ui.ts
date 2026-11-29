// Shared DAW UI helpers — src/components/daw/ui.ts

export const DAW = {
  accent: "#14D8C4",
  master: "#F0A500",
  send: "#FF6B4A",
  ai: "#A78BFA",
  ok: "#22C55E",
  warn: "#F59E0B",
  bad: "#EF4444",
  meterBg: "#07090c",
};

export const SECTION_COLORS: Record<string, string> = {
  mix: "#14D8C4", drums: "#F0A500", instruments: "#14D8C4", vocals: "#A78BFA", other: "#FF6B4A",
};

export const FADER_MAX_DB = 6;
export const FADER_MIN_DB = -60;

/**
 * Fader law (Logic/Pro Tools style): 0 dB sits ~75 % up, the top 25 % covers
 * 0 … +6 dB at fine resolution, −20 … 0 gets most of the travel.
 */
export function dbToFader(db: number): number {
  if (db <= FADER_MIN_DB) return 0;
  if (db >= FADER_MAX_DB) return 1;
  if (db >= -20) return 0.32 + 0.68 * ((db + 20) / (FADER_MAX_DB + 20));
  return 0.32 * Math.pow((db - FADER_MIN_DB) / (-20 - FADER_MIN_DB), 1.6);
}
export function faderToDb(p: number): number {
  if (p <= 0.002) return -Infinity;
  if (p >= 1) return FADER_MAX_DB;
  if (p >= 0.32) return -20 + ((p - 0.32) / 0.68) * (FADER_MAX_DB + 20);
  return FADER_MIN_DB + Math.pow(p / 0.32, 1 / 1.6) * (-20 - FADER_MIN_DB);
}

/** Meter law: −60 … +6 dBFS, IEC-ish (more resolution near the top). */
export const METER_MIN = -60;
export const METER_MAX = 6;
export function dbToMeter(db: number): number {
  if (!Number.isFinite(db) || db <= METER_MIN) return 0;
  if (db >= METER_MAX) return 1;
  // two-slope: −60…−20 → 0…0.3, −20…+6 → 0.3…1
  if (db < -20) return 0.3 * ((db - METER_MIN) / (-20 - METER_MIN));
  return 0.3 + 0.7 * ((db + 20) / (METER_MAX + 20));
}

export const fmtDb = (v: number, digits = 1) =>
  !Number.isFinite(v) ? "−∞" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}`;
export const fmtLufs = (v: number | null | undefined, digits = 1) =>
  v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}`;
export const fmtHz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `${Math.round(v)}`);
export const fmtTime = (s: number) => {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), sec = s - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, "0")}`;
};
export const near = (a: number, b: number, eps = 0.05) => Math.abs(a - b) <= eps;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Hi-DPI canvas setup; returns the 2D context sized to the element. */
export function fitCanvas(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const r = c.getBoundingClientRect();
  const dpr = Math.min(3, (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext("2d");
  if (g) g.setTransform(1, 0, 0, 1, 0, 0);
  return g;
}

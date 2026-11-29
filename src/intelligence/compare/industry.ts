/**
 * Mix Doctor — industry-standard check — src/intelligence/compare/industry.ts
 *
 * Scores one track on its own (no reference) against the ranges commercial
 * releases sit in today, out of 10, and says where each measure lies.
 *
 *  Loudness   integrated −14 … −7 LUFS (−14 = streaming normalisation level,
 *             −10 … −7 = typical loud pop/hip-hop/EDM masters)
 *  Peaks      true peak ≤ −1 dBTP (Spotify/Apple/YouTube encoder headroom),
 *             no sample-level clipping
 *  Dynamics   PLR 8 … 14 LU, PSR (punch) 7 … 12 LU, LRA 3 … 10 LU
 *  Tone       tilt −5.5 … −2 dB/octave (100 Hz → 8 kHz), brightness centroid 1–3.5 kHz
 *  Stereo     correlation 0.2 … 0.9, side/mid −16 … −5 dB, mono low end
 *
 * Ranges are genre-neutral. Each check scores 10 inside its range and loses
 * points smoothly outside it.
 */
import type { TrackProfile } from "./analyze";

export type IndustryCategory = "loudness" | "peaks" | "dynamics" | "tonal" | "stereo";
export const INDUSTRY_LABEL: Record<IndustryCategory, string> = {
  loudness: "Loudness", peaks: "Peaks & headroom", dynamics: "Dynamics & punch", tonal: "Tonal balance", stereo: "Stereo image",
};
const WEIGHT: Record<IndustryCategory, number> = { loudness: 0.2, peaks: 0.15, dynamics: 0.25, tonal: 0.2, stereo: 0.2 };

export interface IndustryCheck {
  category: IndustryCategory;
  label: string;
  value: number;
  unit: string;
  /** the industry range */
  lo: number; hi: number;
  /** axis shown on the gauge */
  min: number; max: number;
  score: number;            // 0–10
  status: "in" | "near" | "out";
  note: string;             // where it lies, in words
}

export interface IndustryResult {
  rating: number;           // 0–10, one decimal
  verdict: string;
  scores: Record<IndustryCategory, number>;
  checks: IndustryCheck[];
}

const clamp10 = (v: number) => Math.max(0, Math.min(10, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const fin = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

/** 10 inside [lo, hi]; loses `perLo` / `perHi` points per unit outside. */
function windowScore(v: number, lo: number, hi: number, perLo: number, perHi: number) {
  if (v < lo) return clamp10(10 - (lo - v) * perLo);
  if (v > hi) return clamp10(10 - (v - hi) * perHi);
  return 10;
}

export function industryCheck(p: TrackProfile): IndustryResult {
  const checks: IndustryCheck[] = [];
  const push = (c: Omit<IndustryCheck, "status"> & { status?: IndustryCheck["status"] }) =>
    checks.push({ status: c.score >= 9.5 ? "in" : c.score >= 7 ? "near" : "out", ...c });

  // ── Loudness ──
  const I = p.integrated;
  push({
    category: "loudness", label: "Integrated loudness", value: I, unit: "LUFS", lo: -14, hi: -7, min: -24, max: -4,
    score: windowScore(I, -14, -7, 1.1, 2.2),
    note: I < -14 ? `${(-14 - I).toFixed(1)} LU under the −14 LUFS streaming level — it will sound quieter than other releases on download stores, radio and DJ sets.`
      : I > -7 ? `${(I + 7).toFixed(1)} LU louder than even loud commercial masters — streaming will turn it down and the limiting costs punch.`
      : I > -10 ? "In the loud commercial range (pop, hip-hop, EDM)." : "Streaming-friendly: keeps punch after normalisation.",
  });

  // ── Peaks ──
  const tp = p.truePeak;
  push({
    category: "peaks", label: "True peak", value: tp, unit: "dBTP", lo: -6, hi: -1, min: -8, max: 2,
    score: tp <= -1 ? 10 : clamp10(10 - (tp + 1) * 3.5),
    note: tp <= -1 ? "Enough headroom for MP3/AAC/Opus encoding." : `${(tp + 1).toFixed(1)} dB over the −1 dBTP delivery limit — expect distortion after streaming encoding.`,
  });
  const clipping = p.samplePeak >= -0.01;
  push({
    category: "peaks", label: "Sample peak", value: p.samplePeak, unit: "dBFS", lo: -6, hi: -0.3, min: -8, max: 0.5,
    score: clipping ? 3 : p.samplePeak > -0.3 ? 8 : 10,
    note: clipping ? "Hits 0 dBFS — the file is clipping." : p.samplePeak > -0.3 ? "Very close to full scale." : "No clipping.",
  });

  // ── Dynamics ──
  if (fin(p.plr)) push({
    category: "dynamics", label: "Peak-to-loudness (PLR)", value: p.plr, unit: "LU", lo: 8, hi: 14, min: 2, max: 22,
    score: windowScore(p.plr, 8, 14, 1.6, 0.6),
    note: p.plr < 8 ? "Over-limited — peaks are squashed flat against the ceiling." : p.plr > 14 ? "Very open — more dynamic than most commercial releases." : "Healthy balance between loudness and peaks.",
  });
  if (fin(p.psr)) push({
    category: "dynamics", label: "Punch (PSR)", value: p.psr, unit: "LU", lo: 7, hi: 12, min: 2, max: 18,
    score: windowScore(p.psr, 7, 12, 1.8, 0.7),
    note: p.psr < 7 ? "Transients are flattened — drums will feel small." : p.psr > 12 ? "Very punchy; may sound quiet next to dense masters." : "Transients come through with punch.",
  });
  if (fin(p.lra)) push({
    category: "dynamics", label: "Loudness range (LRA)", value: p.lra, unit: "LU", lo: 3, hi: 10, min: 0, max: 20,
    score: windowScore(p.lra, 3, 10, 2.2, 0.5),
    note: p.lra < 3 ? "Every section is the same level — choruses won't lift." : p.lra > 10 ? "Big level swings between sections (normal for ballads and film)." : "Sections move in level the way commercial songs do.",
  });

  // ── Tone ──
  push({
    category: "tonal", label: "Tonal tilt", value: p.tilt, unit: "dB/oct", lo: -5.5, hi: -2, min: -9, max: 2,
    score: windowScore(p.tilt, -5.5, -2, 1.8, 1.8),
    note: p.tilt < -5.5 ? "Darker than commercial mixes — the top end is shy." : p.tilt > -2 ? "Brighter/thinner than commercial mixes — highs or upper mids are forward." : "Balanced from bass to highs like commercial mixes.",
  });
  push({
    category: "tonal", label: "Brightness (centroid)", value: p.centroid / 1000, unit: "kHz", lo: 1, hi: 3.5, min: 0, max: 6,
    score: windowScore(p.centroid / 1000, 1, 3.5, 6, 2.5),
    note: p.centroid < 1000 ? "Energy is heavily in the lows — can sound muddy or dull." : p.centroid > 3500 ? "Energy sits high — can sound harsh or brittle." : "Brightness sits in the normal commercial range.",
  });

  // ── Stereo ──
  push({
    category: "stereo", label: "Stereo correlation", value: p.correlation, unit: "", lo: 0.2, hi: 0.9, min: -1, max: 1,
    score: p.correlation < 0 ? clamp10(4 + p.correlation * 4) : windowScore(p.correlation, 0.2, 0.9, 15, 25),
    note: p.correlation < 0 ? "Out of phase — parts will vanish on mono speakers and phones." : p.correlation > 0.9 ? "Close to mono — the mix will feel narrow." : "Wide but mono-safe.",
  });
  if (Number.isFinite(p.width)) push({
    category: "stereo", label: "Stereo width (side/mid)", value: p.width, unit: "dB", lo: -16, hi: -5, min: -30, max: 0,
    score: windowScore(p.width, -16, -5, 0.5, 1.5),
    note: p.width < -16 ? "Narrower than most releases." : p.width > -5 ? "Wider than most releases — check it in mono." : "Width is in the commercial range.",
  });
  push({
    category: "stereo", label: "Mono low end (< 120 Hz)", value: p.lowMonoOk ? 1 : 0, unit: "", lo: 1, hi: 1, min: 0, max: 1,
    score: p.lowMonoOk ? 10 : 5,
    note: p.lowMonoOk ? "Bass and kick are centred, as on vinyl, club and phone playback." : "Stereo bass — keep everything under ~120 Hz in mono.",
  });

  const cats = Object.keys(WEIGHT) as IndustryCategory[];
  const scores = {} as Record<IndustryCategory, number>;
  for (const c of cats) {
    const cs = checks.filter(k => k.category === c);
    // a single failing check pulls the category harder than a plain mean
    scores[c] = cs.length ? r1(0.6 * (cs.reduce((s, k) => s + k.score, 0) / cs.length) + 0.4 * Math.min(...cs.map(k => k.score))) : 10;
  }
  const rating = r1(cats.reduce((s, c) => s + scores[c] * WEIGHT[c], 0));
  const verdict = rating >= 9 ? "Release-ready by industry standards"
    : rating >= 7.5 ? "Close to commercial standard — a few things to tidy"
    : rating >= 5.5 ? "Below commercial standard in some areas"
    : "Well outside commercial standards — fix the red items first";
  return { rating, verdict, scores, checks };
}

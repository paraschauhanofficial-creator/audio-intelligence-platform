/**
 * Mix Doctor — industry-standard check — src/intelligence/compare/industry.ts
 *
 * Scores one track on its own (no reference) against where commercial
 * releases sit, out of 10, shows where each measure lies, and writes the moves
 * needed to reach the standard.
 *
 * Tonal standard — octave-band energy curve (same metric as `TrackProfile.bands`):
 *   Commercial pop/rock spectra fall ~5 dB/octave (linear-frequency spectrum)
 *   between 100 Hz and 4 kHz, steeper above 4 kHz, with a low cut near 40–60 Hz
 *   (Pestana, Ma, Reiss et al., "Spectral Characteristics of Popular
 *   Commercial Recordings 1950–2010", AES 135, 2013). In octave-band energy
 *   that is ≈ −2 dB/octave. Genre shaping comes from our genre engine's
 *   `master.lowTilt` / `highTilt` (dB vs neutral at the extremes).
 * Loudness standard — the genre's commercial median from our genre engine
 *   (`master.genreLUFS`), window −4.5 … +1.5 LU around it; streaming players
 *   normalise to about −14 LUFS.
 * Delivery — true peak ≤ −1 dBTP, no sample clipping.
 * Dynamics — PLR 8 … 14 LU, PSR 7 … 12 LU, LRA 3 … 10 LU.
 * Stereo — correlation 0.2 … 0.9, side/mid −16 … −5 dB, mono below 120 Hz.
 */
import { BANDS, type BandKey, type TrackProfile } from "./analyze";
import type { Advice } from "./compare";
import { GENRES, genreById, type GenreProfile } from "@/intelligence/genre/profiles";

export type IndustryCategory = "loudness" | "peaks" | "dynamics" | "tonal" | "stereo";
export const INDUSTRY_LABEL: Record<IndustryCategory, string> = {
  loudness: "Loudness", peaks: "Peaks & headroom", dynamics: "Dynamics & punch", tonal: "Tonal balance", stereo: "Stereo image",
};
const WEIGHT: Record<IndustryCategory, number> = { loudness: 0.2, peaks: 0.15, dynamics: 0.25, tonal: 0.2, stereo: 0.2 };

/** Genres offered in Mix Doctor (id + label), from our genre engine. */
export const STANDARD_GENRES = GENRES.filter(g => g.id !== "podcast").map(g => ({ id: g.id, label: g.id === "other" ? "General (all genres)" : g.label }));

export interface IndustryCheck {
  category: IndustryCategory;
  label: string;
  value: number;
  unit: string;
  lo: number; hi: number;   // the standard range
  min: number; max: number; // gauge axis
  score: number;            // 0–10
  status: "in" | "near" | "out";
  note: string;
}

export interface BandGap {
  key: BandKey; label: string; range: string;
  mine: number;   // dB, mids-aligned
  target: number; // dB
  tol: number;    // ± dB that still counts as "in standard"
  need: number;   // dB of EQ to land on the target (0 if inside tolerance)
}

export interface Standards {
  genre: GenreProfile;
  bands: Record<BandKey, { target: number; tol: number }>;
  lufs: { lo: number; hi: number; target: number };
  tilt: { lo: number; hi: number };
}

export interface IndustryResult {
  rating: number;
  verdict: string;
  scores: Record<IndustryCategory, number>;
  checks: IndustryCheck[];
  standards: Standards;
  bandGaps: BandGap[];
  /** dB of level change to reach the genre loudness target */
  lufsNeed: number;
  advice: Advice[];
}

const clamp10 = (v: number) => Math.max(0, Math.min(10, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const fin = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
const sgn = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "");
const f1 = (v: number) => `${sgn(v)}${Math.abs(v).toFixed(1)}`;
const db = (v: number) => 10 * Math.log10(Math.max(1e-20, v));

function windowScore(v: number, lo: number, hi: number, perLo: number, perHi: number) {
  if (v < lo) return clamp10(10 - (lo - v) * perLo);
  if (v > hi) return clamp10(10 - (v - hi) * perHi);
  return 10;
}

// neutral commercial curve, dB per octave band before normalisation (sub … air)
const NEUTRAL: Record<BandKey, number> = { sub: -6, low: 1, bass: 1.5, lowmid: 0, mud: -2, mid: -4.2, uppermid: -6.5, presence: -8.8, brilliance: -12.5, air: -19 };
const LOW_W: Partial<Record<BandKey, number>> = { sub: 0.8, low: 1, bass: 0.7, lowmid: 0.25 };
const HIGH_W: Partial<Record<BandKey, number>> = { uppermid: 0.15, presence: 0.4, brilliance: 0.8, air: 1 };
const TOL: Record<BandKey, number> = { sub: 3.5, low: 2.5, bass: 2, lowmid: 2, mud: 2, mid: 2, uppermid: 2, presence: 2, brilliance: 2.5, air: 3.5 };
const ALIGN: BandKey[] = ["lowmid", "mud", "mid", "uppermid", "presence"];

export function standardsFor(genreId?: string | null): Standards {
  const g = genreById(genreId ?? "other");
  const raw = {} as Record<BandKey, number>;
  for (const b of BANDS) raw[b.key] = NEUTRAL[b.key] + (LOW_W[b.key] ?? 0) * g.master.lowTilt + (HIGH_W[b.key] ?? 0) * g.master.highTilt;
  // normalise to energy shares (sum = 1), like TrackProfile.bands
  const total = BANDS.reduce((s, b) => s + Math.pow(10, raw[b.key] / 10), 0);
  const bands = {} as Standards["bands"];
  for (const b of BANDS) bands[b.key] = { target: raw[b.key] - db(total), tol: TOL[b.key] };
  // tilt of the target over bass … brilliance (same regression as analyze.ts)
  const pts = BANDS.slice(2, 9).map((b, i) => ({ x: i, y: bands[b.key].target }));
  const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const t = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
  const med = g.master.genreLUFS;
  return { genre: g, bands, lufs: { lo: Math.max(-18, med - 4.5), hi: Math.min(-6, med + 1.5), target: med }, tilt: { lo: r1(t - 1.5), hi: r1(t + 1.5) } };
}

const RANGE: Record<BandKey, string> = {
  sub: "20–40 Hz", low: "40–80 Hz", bass: "80–160 Hz", lowmid: "160–320 Hz", mud: "320–640 Hz",
  mid: "640 Hz–1.25 kHz", uppermid: "1.25–2.5 kHz", presence: "2.5–5 kHz", brilliance: "5–10 kHz", air: "10–20 kHz",
};

/** Your band levels vs the standard curve, aligned on the mids so one loud band doesn't shift everything. */
export function bandGaps(p: TrackProfile, s: Standards): BandGap[] {
  const diffs = ALIGN.map(k => p.bands[k] - s.bands[k].target).sort((a, b) => a - b);
  const off = diffs[diffs.length >> 1];
  return BANDS.map(b => {
    const mine = Math.max(-60, p.bands[b.key]) - off, { target, tol } = s.bands[b.key], d = mine - target;
    return { key: b.key, label: b.label, range: RANGE[b.key], mine, target, tol, need: Math.abs(d) <= tol ? 0 : -(d - Math.sign(d) * tol * 0.5) };
  });
}

export function industryCheck(p: TrackProfile, genreId?: string | null): IndustryResult {
  const S = standardsFor(genreId);
  const checks: IndustryCheck[] = [];
  const push = (c: Omit<IndustryCheck, "status">) => checks.push({ ...c, status: c.score >= 9.5 ? "in" : c.score >= 7 ? "near" : "out" });
  const gname = S.genre.id === "other" ? "commercial" : S.genre.label;

  // ── Loudness ──
  const I = p.integrated, L = S.lufs;
  push({
    category: "loudness", label: "Integrated loudness", value: I, unit: "LUFS", lo: L.lo, hi: L.hi, min: -24, max: -4,
    score: windowScore(I, L.lo, L.hi, 1.1, 2.2),
    note: I < L.lo ? `${(L.lo - I).toFixed(1)} LU under the ${gname} range — it will sound quiet next to other releases off-platform.`
      : I > L.hi ? `${(I - L.hi).toFixed(1)} LU louder than ${gname} masters — streaming will turn it down and the limiting costs punch.`
      : `Inside the ${gname} range (median ≈ ${L.target} LUFS).`,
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
  const gaps = bandGaps(p, S);
  const over = gaps.map(g => Math.max(0, Math.abs(g.mine - g.target) - g.tol) * (g.key === "sub" || g.key === "air" ? 0.6 : 1));
  const curveDev = Math.sqrt(over.reduce((s, v) => s + v * v, 0) / over.length);
  const off = gaps.filter(g => g.need !== 0).length;
  push({
    category: "tonal", label: "Frequency balance", value: r1(curveDev), unit: "dB", lo: 0, hi: 0.5, min: 0, max: 6,
    score: clamp10(10 - Math.max(0, curveDev - 0.5) * 2.2),
    note: off === 0 ? `Every band sits inside the ${gname} curve.` : `${off} of 10 bands sit outside the ${gname} curve — see the band chart for how much each needs.`,
  });
  push({
    category: "tonal", label: "Tonal tilt", value: p.tilt, unit: "dB/oct", lo: S.tilt.lo, hi: S.tilt.hi, min: -8, max: 3,
    score: windowScore(p.tilt, S.tilt.lo, S.tilt.hi, 1.8, 1.8),
    note: p.tilt < S.tilt.lo ? "Darker overall than the standard — the top end is shy." : p.tilt > S.tilt.hi ? "Brighter/thinner overall than the standard." : "Bass-to-treble slope matches commercial mixes.",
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
    note: p.lowMonoOk ? "Bass and kick are centred, as on club and phone playback." : "Stereo bass — keep everything under ~120 Hz in mono.",
  });

  const cats = Object.keys(WEIGHT) as IndustryCategory[];
  const scores = {} as Record<IndustryCategory, number>;
  for (const c of cats) {
    const cs = checks.filter(k => k.category === c);
    scores[c] = cs.length ? r1(0.6 * (cs.reduce((s, k) => s + k.score, 0) / cs.length) + 0.4 * Math.min(...cs.map(k => k.score))) : 10;
  }
  const rating = r1(cats.reduce((s, c) => s + scores[c] * WEIGHT[c], 0));
  const verdict = rating >= 9 ? "Release-ready by industry standards"
    : rating >= 7.5 ? "Close to commercial standard — a few things to tidy"
    : rating >= 5.5 ? "Below commercial standard in some areas"
    : "Well outside commercial standards — fix the red items first";
  const lufsNeed = r1(L.target - I);
  return { rating, verdict, scores, checks, standards: S, bandGaps: gaps, lufsNeed, advice: industryAdvice(p, S, gaps, checks) };
}

// ── what to do to reach the standard (DAW terms) ──
function industryAdvice(p: TrackProfile, S: Standards, gaps: BandGap[], checks: IndustryCheck[]): Advice[] {
  const out: Advice[] = [];
  const add = (a: Omit<Advice, "severity">) => out.push({ ...a, severity: a.gain >= 1 ? "high" : a.gain >= 0.4 ? "medium" : "low" });
  const ck = (label: string) => checks.find(c => c.label === label);
  const lost = (c: IndustryCheck | undefined, cat: IndustryCategory) => (c ? (10 - c.score) * WEIGHT[cat] * 0.8 : 0);
  const gname = S.genre.id === "other" ? "commercial" : S.genre.label;

  const loud = ck("Integrated loudness");
  if (loud && loud.status !== "in") {
    const need = S.lufs.target - p.integrated;
    add({
      category: "loudness", gain: lost(loud, "loudness"),
      title: need > 0 ? `Raise loudness by about ${need.toFixed(1)} dB` : `Bring loudness down by about ${Math.abs(need).toFixed(1)} dB`,
      detail: `You're at ${p.integrated.toFixed(1)} LUFS; ${gname} masters sit around ${S.lufs.target} LUFS (range ${S.lufs.lo} … ${S.lufs.hi}).`,
      action: need > 0
        ? `In the DAW loudness panel set the target to ${S.lufs.target} LUFS and press Match. If the limiter goes past ~4 dB of gain reduction, add 1–2 dB of glue compression first so it doesn't flatten the drums.`
        : `Set the target to ${S.lufs.target} LUFS and press Match (master Input ${f1(need)} dB). You'll get punch back and lose nothing on streaming.`,
    });
  }
  const tp = ck("True peak");
  if (tp && tp.status !== "in") add({
    category: "peaks", gain: lost(tp, "peaks"),
    title: `Lower the ceiling: true peak is ${p.truePeak.toFixed(1)} dBTP`,
    detail: "Streaming encoders add overshoots; anything above −1 dBTP can distort after upload.",
    action: "Set the master Limiter ceiling to −1.0 dBTP (−1.5 if you master louder than −9 LUFS).",
  });
  const sp = ck("Sample peak");
  if (sp && sp.status === "out") add({
    category: "peaks", gain: lost(sp, "peaks"),
    title: "The file is clipping at 0 dBFS",
    detail: "Samples hit full scale — this is audible as crackle on peaks.",
    action: "Turn on the master Limiter (true-peak) and export from the DAW instead of bouncing an unlimited mix.",
  });
  const plr = ck("Peak-to-loudness (PLR)"), psr = ck("Punch (PSR)");
  if ((plr && plr.status !== "in" && p.plr! < 8) || (psr && psr.status !== "in" && p.psr! < 7)) add({
    category: "dynamics", gain: lost(plr, "dynamics") + lost(psr, "dynamics"),
    title: "Over-limited — give the transients room",
    detail: `PLR ${fin(p.plr) ? p.plr.toFixed(1) : "—"} LU (standard 8–14) · punch ${fin(p.psr) ? p.psr.toFixed(1) : "—"} LU (standard 7–12).`,
    action: "Lower master Input by 1–2 dB (less limiting), slow the limiter release to 120–200 ms, and get density from glue compression (2:1, 30 ms attack) instead.",
  });
  else if (plr && plr.status !== "in" && p.plr! > 14) add({
    category: "dynamics", gain: lost(plr, "dynamics"),
    title: "More dynamic than commercial masters",
    detail: `PLR ${p.plr!.toFixed(1)} LU vs 8–14 for releases — it'll sound quieter next to them.`,
    action: "Add master glue (2:1, 30 ms attack, ~1.5 dB GR), then push master Input into the limiter for 2–3 dB of gain reduction.",
  });
  const lra = ck("Loudness range (LRA)");
  if (lra && lra.status !== "in" && fin(p.lra) && p.lra < 3) add({
    category: "dynamics", gain: lost(lra, "dynamics"),
    title: "Sections don't change level",
    detail: `LRA ${p.lra.toFixed(1)} LU — commercial songs move 3–10 LU between verses and choruses.`,
    action: "Automate: pull verses down 1–2 dB or lift choruses with an extra layer; ease the bus compression so the arrangement can breathe.",
  });

  // tone: group bands into regions and say how much EQ each needs
  const regions: { keys: BandKey[]; name: string; freq: string; eq: (d: number) => string }[] = [
    { keys: ["sub", "low"], name: "sub / low bass", freq: "30–80 Hz", eq: d => `master low shelf ${f1(d * 0.8)} dB at ~80 Hz, or the kick/808/bass faders ${f1(d * 0.7)} dB` },
    { keys: ["bass", "lowmid"], name: "bass & warmth", freq: "80–320 Hz", eq: d => `bass/keys/guitar channels: Low-mid ${f1(d)} dB at ~180 Hz` },
    { keys: ["mud", "mid"], name: "body / boxiness", freq: "320 Hz–1.2 kHz", eq: d => `busiest channels: Low-mid ${f1(d)} dB at ~500 Hz (Q 1.2)` },
    { keys: ["uppermid", "presence"], name: "presence & clarity", freq: "1.2–5 kHz", eq: d => `vocal/lead Mid ${f1(d)} dB at ~3 kHz${d < 0 ? " (or cut competing guitars/synths there)" : ""}` },
    { keys: ["brilliance", "air"], name: "brightness & air", freq: "5–20 kHz", eq: d => `master high shelf ${f1(d * 0.8)} dB at ~9 kHz` },
  ];
  for (const rg of regions) {
    const gs = gaps.filter(g => rg.keys.includes(g.key));
    const need = gs.reduce((s, g) => s + g.need, 0) / gs.length;
    if (Math.abs(need) < 0.8) continue;
    const devs = gs.map(g => `${g.label} ${f1(g.mine - g.target)} dB`).join(", ");
    add({
      category: "tonal", gain: Math.min(1.5, Math.abs(need) * 0.35),
      title: `${need > 0 ? "Add" : "Cut"} ${Math.abs(need).toFixed(1)} dB of ${rg.name} (${rg.freq})`,
      detail: `Against the ${gname} curve: ${devs}.`,
      action: Math.abs(need) > 6 ? `Start with ${rg.eq(Math.sign(need) * 6)}, then re-check — a gap this big usually comes from one or two channels, so look for the source first.` : `Try ${rg.eq(need)}.`,
    });
  }

  const cor = ck("Stereo correlation"), wid = ck("Stereo width (side/mid)"), mono = ck("Mono low end (< 120 Hz)");
  if (cor && cor.status !== "in") add({
    category: "stereo", gain: lost(cor, "stereo"),
    title: p.correlation < 0.2 ? "Phase problems / too wide" : "Mix is nearly mono",
    detail: `Correlation ${p.correlation.toFixed(2)} (standard 0.2–0.9).`,
    action: p.correlation < 0.2 ? "Check for flipped-polarity or Haas-widened parts; lower the Width on the widest channels to 100–120%." : "Pan doubles, guitars and pads wider (±40–80) and raise Width on pads/backing vocals to 130%.",
  });
  if (wid && wid.status !== "in" && !(cor && cor.status !== "in")) add({
    category: "stereo", gain: lost(wid, "stereo"),
    title: p.width > -5 ? "Wider than commercial mixes" : "Narrower than commercial mixes",
    detail: `Side/mid ${p.width.toFixed(1)} dB (standard −16 … −5).`,
    action: p.width > -5 ? "Bring the Width on wide channels back toward 100% and keep the lead vocal, kick, snare and bass centred." : "Raise Width on pads, backing vocals and FX returns to 130–150%; spread doubled parts left/right.",
  });
  if (mono && mono.status !== "in") add({
    category: "stereo", gain: lost(mono, "stereo"),
    title: "Make the low end mono",
    detail: "There's stereo energy below 120 Hz.",
    action: "Set Width to 0% (mono) on bass/808/kick, and keep low synths centred.",
  });
  return out.filter(a => a.gain > 0.02).sort((a, b) => b.gain - a.gain);
}

/**
 * Reference Match — comparison model — src/intelligence/compare/compare.ts
 *
 * Compares "your mix" to a reference on five axes, scores each 0–10, rolls
 * them into an overall rating out of 10, and writes prioritised, concrete
 * fixes in DAW terms (master gain / EQ / limiter / width / channel moves).
 *
 * Weights (sum 1): tonal balance 0.30 · loudness 0.20 · dynamics 0.20 ·
 * stereo image 0.20 · peaks & headroom 0.10. Tolerances follow mastering
 * practice: ±0.5 LU loudness, ±1 dB per octave band, ±1.5 LU PLR, −1 dBTP.
 */
import { BANDS, WIDTH_BANDS, type TrackProfile } from "./analyze";

export type Category = "tonal" | "loudness" | "dynamics" | "stereo" | "peaks";
export const CATEGORY_LABEL: Record<Category, string> = {
  tonal: "Tonal balance", loudness: "Loudness", dynamics: "Dynamics & punch", stereo: "Stereo image", peaks: "Peaks & headroom",
};
const WEIGHT: Record<Category, number> = { tonal: 0.3, loudness: 0.2, dynamics: 0.2, stereo: 0.2, peaks: 0.1 };

export interface Advice {
  category: Category;
  severity: "high" | "medium" | "low";
  title: string;
  detail: string;   // what we measured
  action: string;   // what to do (DAW terms)
  gain: number;     // estimated rating points recovered
}

export interface Comparison {
  rating: number;                       // 0–10, one decimal
  verdict: string;
  scores: Record<Category, number>;     // 0–10
  advice: Advice[];
  bandDiff: Record<string, number>;     // mine − reference (dB, level-matched)
  widthDiff: Record<string, number>;    // mine − reference (dB)
}

const clamp10 = (v: number) => Math.max(0, Math.min(10, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const sgn = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "");
const f1 = (v: number) => `${sgn(v)}${Math.abs(v).toFixed(1)}`;
const fin = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

export function compareTracks(ref: TrackProfile, mine: TrackProfile): Comparison {
  const advice: Advice[] = [];
  const add = (a: Omit<Advice, "severity"> & { severity?: Advice["severity"] }) =>
    advice.push({ severity: a.gain >= 1 ? "high" : a.gain >= 0.4 ? "medium" : "low", ...a });

  // ── Loudness ────────────────────────────────────────────────────────────
  const dI = mine.integrated - ref.integrated;
  const loudness = clamp10(10 - Math.max(0, Math.abs(dI) - 0.5) * 1.6);
  if (Math.abs(dI) > 0.5) add({
    category: "loudness", gain: (10 - loudness) * WEIGHT.loudness,
    title: dI < 0 ? `Your master is ${Math.abs(dI).toFixed(1)} LU quieter` : `Your master is ${dI.toFixed(1)} LU louder`,
    detail: `Integrated: yours ${mine.integrated.toFixed(1)} LUFS vs reference ${ref.integrated.toFixed(1)} LUFS.`,
    action: dI < 0
      ? `In the DAW loudness panel set a custom target of ${ref.integrated.toFixed(1)} LUFS and press Match — or raise master Input by about ${Math.abs(dI).toFixed(1)} dB. Watch the limiter: more than ~4 dB of gain reduction will flatten the punch.`
      : `Set the target to ${ref.integrated.toFixed(1)} LUFS and press Match (lowers master Input by about ${dI.toFixed(1)} dB). Quieter masters keep more punch after streaming normalisation.`,
  });

  // ── Peaks & headroom ────────────────────────────────────────────────────
  let peaks = 10;
  if (mine.truePeak > -1) {
    const over = mine.truePeak + 1;
    peaks = clamp10(10 - over * 4);
    add({
      category: "peaks", gain: (10 - peaks) * WEIGHT.peaks,
      title: `True peak ${f1(mine.truePeak)} dBTP — risk of distortion after streaming encode`,
      detail: `Reference ${f1(ref.truePeak)} dBTP. Spotify/Apple recommend −1 dBTP (−2 for very loud masters).`,
      action: `Set the master Limiter ceiling to −1.0 dBTP (−1.5 if you master louder than −10 LUFS).`,
    });
  }

  // ── Dynamics & punch ────────────────────────────────────────────────────
  let dyn = 10;
  const dPLR = fin(mine.plr) && fin(ref.plr) ? mine.plr - ref.plr : 0;
  const dPSR = fin(mine.psr) && fin(ref.psr) ? mine.psr - ref.psr : 0;
  const dLRA = fin(mine.lra) && fin(ref.lra) ? mine.lra - ref.lra : 0;
  dyn = clamp10(10 - Math.max(0, Math.abs(dPLR) - 1.5) * 1.1 - Math.max(0, Math.abs(dPSR) - 1.5) * 0.7 - Math.max(0, Math.abs(dLRA) - 2) * 0.5);
  if (Math.abs(dPLR) > 1.5 || Math.abs(dPSR) > 1.5) {
    const squashed = dPSR < 0 || dPLR < 0;
    add({
      category: "dynamics", gain: (10 - dyn) * WEIGHT.dynamics,
      title: squashed ? "Your mix is more squashed than the reference" : "Your mix is less dense than the reference",
      detail: `Peak-to-loudness (PLR) ${mine.plr?.toFixed(1) ?? "—"} vs ${ref.plr?.toFixed(1) ?? "—"} LU · punch (PSR) ${mine.psr?.toFixed(1) ?? "—"} vs ${ref.psr?.toFixed(1) ?? "—"} LU · crest ${mine.crest.toFixed(1)} vs ${ref.crest.toFixed(1)} dB.`,
      action: squashed
        ? `Back off limiting: lower master Input ~${Math.min(4, Math.abs(Math.min(dPLR, dPSR)) * 0.7).toFixed(1)} dB or raise the Clip threshold, slow the Glue attack to ~30 ms, and reduce drum-bus compression so transients come through.`
        : `Add density: Glue 2:1 with ~2 dB gain reduction, a little more channel compression on vocals/bass, and push master Input ~${Math.min(3, Math.abs(Math.max(dPLR, dPSR)) * 0.6).toFixed(1)} dB into the limiter.`,
    });
  }
  if (Math.abs(dLRA) > 3) add({
    category: "dynamics", gain: Math.min(0.6, (Math.abs(dLRA) - 3) * 0.1),
    title: dLRA > 0 ? "Sections jump in level more than the reference" : "Sections are flatter than the reference",
    detail: `Loudness range ${mine.lra?.toFixed(1)} vs ${ref.lra?.toFixed(1)} LU.`,
    action: dLRA > 0 ? "Bring verses up / choruses down with fader moves, or use slower glue compression (release 300+ ms)." : "Let the arrangement breathe: pull verses back 1–2 dB and lift the drop / chorus.",
  });

  // ── Tonal balance (level-matched: both normalised to their own total) ───
  const bandDiff: Record<string, number> = {};
  let sq = 0, wsum = 0;
  for (const b of BANDS) {
    const d = mine.bands[b.key] - ref.bands[b.key];
    bandDiff[b.key] = d;
    const w = b.key === "sub" || b.key === "air" ? 0.6 : 1;  // extremes matter less to most listeners
    sq += w * d * d; wsum += w;
  }
  const rmsDev = Math.sqrt(sq / wsum);
  const tonal = clamp10(10 - Math.max(0, rmsDev - 0.8) * 1.6);
  // group adjacent deviations into region advice
  const regions: { keys: string[]; name: string; freq: string; eq: (d: number) => string }[] = [
    { keys: ["sub", "low"], name: "sub / low bass", freq: "60 Hz", eq: d => `low shelf ${f1(-d * 0.7)} dB at ~80 Hz (master EQ), or bring the kick/808/bass faders ${f1(-d * 0.6)} dB` },
    { keys: ["bass", "lowmid"], name: "bass & warmth", freq: "120–300 Hz", eq: d => `on the bass/keys/guitar channels: Low-mid ${f1(-d * 0.8)} dB at ~200 Hz` },
    { keys: ["mud", "mid"], name: "body / boxiness", freq: "300 Hz–1 kHz", eq: d => `on the busiest channels: Low-mid ${f1(-d * 0.8)} dB at ~500 Hz (Q 1.2)` },
    { keys: ["uppermid", "presence"], name: "presence & clarity", freq: "1.5–5 kHz", eq: d => `vocal/lead Mid ${f1(-d * 0.8)} dB at ~3 kHz${d < 0 ? "; cut competing guitars/synths there instead of boosting everything" : ""}` },
    { keys: ["brilliance", "air"], name: "brightness & air", freq: "5–16 kHz", eq: d => `master EQ high shelf ${f1(-d * 0.7)} dB at ~9 kHz` },
  ];
  for (const rg of regions) {
    const d = rg.keys.reduce((a, k) => a + bandDiff[k], 0) / rg.keys.length;
    if (Math.abs(d) < 1.2) continue;
    add({
      category: "tonal", gain: Math.min(1.5, (Math.abs(d) - 1) * 0.35),
      title: `${d > 0 ? "Too much" : "Not enough"} ${rg.name} (${f1(d)} dB around ${rg.freq})`,
      detail: `After matching loudness, your ${rg.name} sits ${Math.abs(d).toFixed(1)} dB ${d > 0 ? "above" : "below"} the reference.`,
      action: `Try ${rg.eq(d)}.`,
    });
  }
  const dTilt = mine.tilt - ref.tilt;
  if (Math.abs(dTilt) > 0.8) add({
    category: "tonal", gain: Math.min(0.8, (Math.abs(dTilt) - 0.6) * 0.4),
    title: dTilt < 0 ? "Overall tone is darker than the reference" : "Overall tone is brighter than the reference",
    detail: `Spectral tilt ${mine.tilt.toFixed(1)} vs ${ref.tilt.toFixed(1)} dB/octave · centroid ${Math.round(mine.centroid)} vs ${Math.round(ref.centroid)} Hz.`,
    action: dTilt < 0 ? "Tilt up: master low shelf −1 dB and high shelf +1 to +2 dB." : "Tilt down: master high shelf −1 to −2 dB, low shelf +0.5 to +1 dB.",
  });

  // ── Stereo image ────────────────────────────────────────────────────────
  const widthDiff: Record<string, number> = {};
  let wsq = 0;
  for (const b of WIDTH_BANDS) {
    const m = Math.max(-40, mine.widthBands[b.key]), r = Math.max(-40, ref.widthBands[b.key]);
    widthDiff[b.key] = m - r;
    wsq += (b.key === "low" ? 0.5 : 1) * Math.min(12, Math.abs(m - r)) ** 2;
  }
  const wDev = Math.sqrt(wsq / 4.5);
  const dCorr = mine.correlation - ref.correlation;
  let stereo = clamp10(10 - Math.max(0, wDev - 2) * 0.6 - Math.max(0, Math.abs(dCorr) - 0.1) * 6);
  if (!mine.lowMonoOk && ref.lowMonoOk) {
    stereo = clamp10(stereo - 1.5);
    add({
      category: "stereo", gain: 0.3 + 1.5 * WEIGHT.stereo,
      title: "Low end isn't mono",
      detail: "Your mix has stereo content below 120 Hz; the reference keeps it centred. Wide bass loses power on phones, clubs and mono speakers.",
      action: "Pan kick, 808 and bass to the centre (width Normal, pan C) and keep wide pads/synths high-passed above ~120 Hz.",
    });
  }
  const highs = (widthDiff.high + widthDiff.air) / 2, mids = (widthDiff.lowmid + widthDiff.mid) / 2;
  if (Math.abs(highs) > 3) add({
    category: "stereo", gain: Math.min(1, (Math.abs(highs) - 2) * 0.15),
    title: highs < 0 ? "Top end is narrower than the reference" : "Top end is wider than the reference",
    detail: `Side energy above 3 kHz is ${Math.abs(highs).toFixed(1)} dB ${highs < 0 ? "lower" : "higher"}.`,
    action: highs < 0
      ? "Widen pads, backing vocals, guitars and FX: set their width to Wide M/S (Side 120–140%) or pan doubles further apart (L/R 60–80). Keep the lead vocal centred."
      : "Pull wide layers in: Side back toward 100% and pan doubles closer (L/R 40–50). Check mono — the reference holds up better.",
  });
  if (Math.abs(mids) > 4) add({
    category: "stereo", gain: Math.min(0.8, (Math.abs(mids) - 3) * 0.12),
    title: mids < 0 ? "Mid-range is too centred" : "Mid-range is spread wider than the reference",
    detail: `Side energy 150 Hz–3 kHz is ${Math.abs(mids).toFixed(1)} dB ${mids < 0 ? "lower" : "higher"}.`,
    action: mids < 0 ? "Pan rhythm guitars/keys/percussion off-centre (L/R 30–60) to open the middle for the vocal." : "Bring some instruments closer to centre; the reference keeps more focus in the middle.",
  });
  if (Math.abs(dCorr) > 0.15 && mine.correlation < 0.2) add({
    category: "stereo", gain: 0.4,
    title: "Phase / mono-compatibility risk",
    detail: `Stereo correlation ${mine.correlation.toFixed(2)} vs reference ${ref.correlation.toFixed(2)}.`,
    action: "Look for Haas-widened or out-of-phase layers; switch them to M/S width or reduce Side below 130%.",
  });

  const scores: Record<Category, number> = {
    tonal: r1(tonal), loudness: r1(loudness), dynamics: r1(dyn), stereo: r1(stereo), peaks: r1(peaks),
  };
  const rating = r1((Object.keys(WEIGHT) as Category[]).reduce((a, c) => a + scores[c] * WEIGHT[c], 0));
  advice.sort((a, b) => b.gain - a.gain);
  const verdict =
    rating >= 9 ? "Extremely close to the reference — release ready." :
    rating >= 8 ? "Very close — a couple of small moves left." :
    rating >= 6.5 ? "Good foundation — the fixes below will close the gap." :
    rating >= 5 ? "Noticeably different from the reference — work through the top fixes first." :
    "Far from the reference — start with loudness and tonal balance.";
  return { rating, verdict, scores, advice, bandDiff, widthDiff };
}

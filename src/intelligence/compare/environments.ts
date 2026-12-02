/**
 * Mix Doctor — playback environments — src/intelligence/compare/environments.ts
 *
 * How a mix translates to nine real listening systems (rooms, cars, phone and
 * three ear-level ones: over-ear headphones, bass-boosted earphones, stock earphones). Each system is a
 * frequency-response model (driver roll-offs, resonances, crossover dips,
 * room / cabin gain) plus its listening habits (mono summing, road noise,
 * codec headroom, how loud and how dynamic people play it).
 *
 * The score never punishes the system's own limits: a mix on the genre's
 * standard curve can reach 10 everywhere. The system decides how strict each
 * band is (what it exaggerates is judged harder, what it can't play doesn't
 * count) and which other things matter (mono, bass harmonics, quiet passages).
 *
 * Pure maths over the stored TrackProfile — no audio, no network.
 */

import { BANDS, THIRD_OCTAVES, type BandKey, type TrackProfile } from "./analyze";
import { bandGaps, standardsFor } from "./industry";
import { timelineInsights } from "./timeline";

export type EnvId = "home" | "twoone" | "hifi" | "car" | "carsub" | "phone" | "headphones" | "bassbuds" | "earbuds";
export type CompKey = "balance" | "bass" | "mono" | "dynamics" | "lowend" | "peaks";

export const COMP_LABEL: Record<CompKey, string> = {
  balance: "Tonal balance (as heard)", bass: "Bass you can hear", mono: "Mono / stereo safety",
  dynamics: "Dynamics for the setting", lowend: "Low-end control", peaks: "Peaks & codec headroom",
};

type Shape =
  | { t: "hp"; f: number; n: number } | { t: "lp"; f: number; n: number }
  | { t: "bell"; f: number; g: number; oct: number } | { t: "lowshelf"; f: number; g: number };

export interface EnvSpec {
  id: EnvId; label: string; short: string; color: string;
  about: string;                 // how it behaves, one line
  shape: Shape[];
  monoBelow: number;             // Hz — everything below is summed to mono (Infinity = all mono, 0 = each ear separate)
  weights: Partial<Record<CompKey, number>>;
  psr: [number, number];         // ideal punch window (LU)
  lraMax: number;                // above this, quiet parts get lost
  quietPenalty: number;          // per fraction of seconds far below the song's loudness
  bassTranslation: number;       // 0 … 1: how much the bass must show up as harmonics
  maskLowMids?: boolean;         // road noise covers thin low mids
  checkOn: string;               // practical check
}

export const ENVIRONMENTS: EnvSpec[] = [
  {
    id: "home", label: "Home theatre", short: "Home theatre", color: "#A78BFA",
    about: "5.1 / 7.1 with a subwoofer, played loud in a room. Full range to ~20 Hz; everything under 80 Hz goes to the sub in mono; listeners expect punch and dynamics.",
    shape: [{ t: "hp", f: 20, n: 4 }, { t: "lowshelf", f: 60, g: 3 }, { t: "lp", f: 20000, n: 2 }],
    monoBelow: 80, weights: { balance: 0.35, lowend: 0.2, mono: 0.1, dynamics: 0.25, peaks: 0.1 },
    psr: [8, 13], lraMax: 14, quietPenalty: 0, bassTranslation: 0, checkOn: "a soundbar + sub or AV receiver at living-room level",
  },
  {
    id: "twoone", label: "2.1 speakers", short: "2.1", color: "#38BDF8",
    about: "Desktop / soundbar satellites with a small sub. The sub booms around 60–80 Hz, the satellites start around 150 Hz, and there's often a hole at the crossover.",
    shape: [{ t: "hp", f: 45, n: 4 }, { t: "bell", f: 70, g: 4, oct: 1 }, { t: "bell", f: 160, g: -4, oct: 0.8 }, { t: "lp", f: 16000, n: 2 }],
    monoBelow: 150, weights: { balance: 0.35, bass: 0.15, lowend: 0.15, mono: 0.1, dynamics: 0.15, peaks: 0.1 },
    psr: [6, 11], lraMax: 10, quietPenalty: 6, bassTranslation: 0.5, checkOn: "computer speakers with a small sub",
  },
  {
    id: "hifi", label: "Speakers + subwoofer", short: "Hi-fi + sub", color: "#22C55E",
    about: "Full-range bookshelf / studio monitors with a subwoofer. Flat and revealing: balance, low-end control and depth all show.",
    shape: [{ t: "hp", f: 25, n: 4 }, { t: "lowshelf", f: 70, g: 2 }, { t: "lp", f: 20000, n: 1 }],
    monoBelow: 80, weights: { balance: 0.4, lowend: 0.2, mono: 0.1, dynamics: 0.2, peaks: 0.1 },
    psr: [7, 12], lraMax: 12, quietPenalty: 0, bassTranslation: 0, checkOn: "monitors or hi-fi speakers with the sub on",
  },
  {
    id: "car", label: "Car speakers", short: "Car", color: "#F59E0B",
    about: "Door woofers fade below ~60 Hz but the cabin pushes the low end up; road noise covers quiet parts and thin low mids; you sit off-centre so the stereo image collapses.",
    shape: [{ t: "hp", f: 60, n: 3 }, { t: "lowshelf", f: 70, g: 6 }, { t: "bell", f: 250, g: -2, oct: 1 }, { t: "lp", f: 12000, n: 1 }],
    monoBelow: 200, weights: { balance: 0.3, bass: 0.15, mono: 0.1, dynamics: 0.3, peaks: 0.15 },
    psr: [6, 10], lraMax: 7, quietPenalty: 25, bassTranslation: 0.5, maskLowMids: true, checkOn: "the car stereo at driving volume, windows up",
  },
  {
    id: "carsub", label: "Car + subwoofer", short: "Car + sub", color: "#F97316",
    about: "Cabin gain plus a sub: the lowest octave can jump 10 dB or more. Too much sub-bass or a bass that buries the kick turns into boom; road noise still hides quiet parts.",
    shape: [{ t: "hp", f: 25, n: 4 }, { t: "lowshelf", f: 55, g: 9 }, { t: "bell", f: 45, g: 3, oct: 1 }, { t: "lp", f: 12000, n: 1 }],
    monoBelow: 120, weights: { balance: 0.3, lowend: 0.25, mono: 0.05, dynamics: 0.25, peaks: 0.15 },
    psr: [6, 10], lraMax: 7, quietPenalty: 25, bassTranslation: 0, maskLowMids: true, checkOn: "a car with a subwoofer at driving volume",
  },
  {
    id: "phone", label: "Phone speaker", short: "Phone", color: "#F43F5E",
    about: "A tiny, mostly mono speaker: nothing much below ~450 Hz, a peak around 2–3 kHz, limited loudness. The bass is only heard through its harmonics.",
    shape: [{ t: "hp", f: 450, n: 4 }, { t: "bell", f: 2500, g: 4, oct: 1.2 }, { t: "lp", f: 15000, n: 2 }],
    monoBelow: Infinity, weights: { balance: 0.3, bass: 0.25, mono: 0.2, dynamics: 0.15, peaks: 0.1 },
    psr: [6, 9], lraMax: 8, quietPenalty: 15, bassTranslation: 1, checkOn: "your phone's speaker, at half volume",
  },
  // ── ear-level listening: no room, no summing — each ear hears its own channel ──
  {
    id: "headphones", label: "Headphones", short: "Headphones", color: "#2DD4BF",
    about: "Over-ear headphones (closed or open), tuned close to the Harman target: a few dB of extra bass below ~100 Hz and the ear-canal lift around 3 kHz. Right next to your ears, so harsh highs, sibilance, hard panning and phase tricks are all exposed.",
    shape: [{ t: "hp", f: 15, n: 2 }, { t: "lowshelf", f: 105, g: 5 }, { t: "bell", f: 3000, g: 3, oct: 1.5 }, { t: "bell", f: 9000, g: -1.5, oct: 1.2 }, { t: "lp", f: 20000, n: 2 }],
    monoBelow: 0, weights: { balance: 0.4, lowend: 0.15, mono: 0.1, dynamics: 0.2, peaks: 0.15 },
    psr: [7, 13], lraMax: 14, quietPenalty: 0, bassTranslation: 0, checkOn: "over-ear headphones at a comfortable level",
  },
  {
    id: "bassbuds", label: "Bass-boosted earphones", short: "Bass earphones", color: "#E879F9",
    about: "Bluetooth earbuds / neckbands with a 'bass boost' tuning (the most common way people listen on the go): +8–10 dB below ~120 Hz, slightly hollow mids, a sharp peak around 6 kHz, Bluetooth codecs and street noise. Boomy bass masks the kick and vocals; sibilance stings.",
    shape: [{ t: "hp", f: 18, n: 2 }, { t: "lowshelf", f: 120, g: 9 }, { t: "bell", f: 60, g: 2, oct: 1 }, { t: "bell", f: 1500, g: -2.5, oct: 1.4 }, { t: "bell", f: 6000, g: 4, oct: 0.8 }, { t: "lp", f: 16000, n: 2 }],
    monoBelow: 0, weights: { balance: 0.3, lowend: 0.3, mono: 0.05, dynamics: 0.2, peaks: 0.15 },
    psr: [6, 10], lraMax: 9, quietPenalty: 10, bassTranslation: 0, checkOn: "Bluetooth earbuds with bass boost on, outdoors",
  },
  {
    id: "earbuds", label: "Earphones", short: "Earphones", color: "#FACC15",
    about: "Ordinary earphones — the stock wired pair from a phone box or simple buds. They rarely seal, so the low bass leaks away below ~80 Hz; the upper mids are forward around 3 kHz. The bass must come through its harmonics, and harsh mids get tiring fast.",
    shape: [{ t: "hp", f: 75, n: 2 }, { t: "bell", f: 3000, g: 4, oct: 1.2 }, { t: "lp", f: 15000, n: 2 }],
    monoBelow: 0, weights: { balance: 0.35, bass: 0.15, mono: 0.05, dynamics: 0.25, peaks: 0.15 },
    psr: [6, 10], lraMax: 9, quietPenalty: 10, bassTranslation: 0.5, checkOn: "basic wired earphones, the kind that come with a phone",
  },
];

// ── system response ─────────────────────────────────────────────────────────
export function responseDb(env: EnvSpec, f: number): number {
  let g = 0;
  for (const s of env.shape) {
    if (s.t === "hp") g += -10 * Math.log10(1 + Math.pow(s.f / f, 2 * s.n));
    else if (s.t === "lp") g += -10 * Math.log10(1 + Math.pow(f / s.f, 2 * s.n));
    else if (s.t === "bell") { const x = Math.log2(f / s.f) / (s.oct / 2); g += s.g * Math.exp(-0.5 * x * x * 1.4); }
    else g += s.g / (1 + Math.pow(f / s.f, 2));
  }
  return g;
}
const bandResponse = (env: EnvSpec, lo: number, hi: number) => {
  let a = 0, n = 0;
  for (let f = lo; f <= hi * 1.0001; f *= Math.pow(2, 1 / 6)) { a += Math.pow(10, responseDb(env, f) / 10); n++; }
  return 10 * Math.log10(a / Math.max(1, n));
};
/** Where the system plays: within 10 dB of its level at 1 kHz (room / cabin boosts don't shrink it). */
export function systemRange(env: EnvSpec): [number, number] {
  const pts = THIRD_OCTAVES.map(f => ({ f, g: responseDb(env, f) })), ref = responseDb(env, 1000);
  const ok = pts.filter(p => p.g >= ref - 10);
  return [ok[0].f, ok[ok.length - 1].f];
}

/** 1/3-octave spectrum; older profiles are rebuilt from the octave bands. */
export function thirdsOf(p: TrackProfile): number[] {
  if (p.third && p.third.length === THIRD_OCTAVES.length) return p.third;
  return THIRD_OCTAVES.map(fc => {
    const b = BANDS.find(x => fc >= x.lo && fc < x.hi) ?? BANDS[BANDS.length - 1];
    return p.bands[b.key] - 4.77; // one octave = three thirds
  });
}
/** Frequency span carrying real content (within 35 dB of the strongest third). */
export function songRange(p: TrackProfile): [number, number] {
  const t = thirdsOf(p), top = Math.max(...t);
  const ok = THIRD_OCTAVES.filter((_, i) => t[i] >= top - 35);
  return [ok[0] ?? 20, ok[ok.length - 1] ?? 20000];
}
function heardRange(p: TrackProfile, env: EnvSpec): [number, number] {
  // heard = what the song carries (same −35 dB rule as songRange) where the system still plays (within 10 dB of its 1 kHz level)
  const t = thirdsOf(p), top = Math.max(...t), ref = responseDb(env, 1000);
  const ok = THIRD_OCTAVES.filter((f, i) => t[i] >= top - 35 && responseDb(env, f) >= ref - 10);
  return [ok[0] ?? 20, ok[ok.length - 1] ?? 20000];
}

// ── scoring ─────────────────────────────────────────────────────────────────
const clamp10 = (v: number) => Math.max(0, Math.min(10, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const half = (v: number) => Math.round(v * 2) / 2;
const BAND_W: Record<BandKey, number> = { sub: 0.7, low: 0.9, bass: 1, lowmid: 1, mud: 1, mid: 1.1, uppermid: 1.2, presence: 1.2, brilliance: 0.9, air: 0.6 };

export interface BandView {
  key: BandKey; label: string; range: string;
  dev: number;            // mine − standard (dB, mids-aligned)
  response: number;       // what the system does to this band (dB)
  audible: boolean;
  tolUp: number; tolDn: number;
  status: "ok" | "high" | "low" | "silent";
}
export interface Fix { id: string; text: string; why: string; impact: number }
export interface EnvResult {
  env: EnvSpec;
  score: number;
  verdict: string;
  comps: Partial<Record<CompKey, number>>;
  bands: BandView[];
  songRange: [number, number]; systemRange: [number, number]; heardRange: [number, number];
  missing: string[];
  fixes: Fix[];
}

/** "phone speakers", "2.1 speakers", but just "earphones" for ear-level systems */
const devName = (env: EnvSpec) => env.monoBelow === 0 ? env.short.toLowerCase() : `${env.short.toLowerCase()} speakers`;

export const fmtHzShort = (f: number) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`);
export function verdictOf(s: number) {
  return s >= 9 ? "Translates beautifully" : s >= 8 ? "Translates well" : s >= 6.5 ? "Mostly fine — a few fixes" : s >= 5 ? "Noticeable problems" : "Falls apart here";
}

export function analyseEnvironment(p: TrackProfile, env: EnvSpec, genre: string | null): EnvResult {
  const S = standardsFor(genre);
  const gaps = bandGaps(p, S);
  const fixes: Fix[] = [], missing: string[] = [];
  const comps: Partial<Record<CompKey, number>> = {};
  const W = env.weights;

  // 1 · tonal balance as heard — bands the system exaggerates are judged harder
  let pen = 0, wsum = 0, worst = 0;
  const bands: BandView[] = gaps.map(g => {
    const b = BANDS.find(x => x.key === g.key)!;
    const resp = bandResponse(env, b.lo, Math.min(b.hi, 20000));
    const audible = resp > -12;
    const boost = Math.max(0, resp);
    const tolUp = Math.max(1, g.tol - boost * 0.5);
    let tolDn = g.tol + boost * 0.5;
    let w = BAND_W[g.key] * (audible ? Math.min(1, (resp + 12) / 9) : 0);
    if (env.maskLowMids && (g.key === "lowmid" || g.key === "mud" || g.key === "bass")) { tolDn = Math.max(1, tolDn - 1); w *= 1.3; }
    const dev = g.mine - g.target, over = dev - tolUp, under = -dev - tolDn;
    const bp = Math.max(0, over) * 1.1 + Math.max(0, under) * 0.9;
    pen += w * bp; wsum += w; worst = Math.max(worst, bp * Math.min(1, w));
    const status: BandView["status"] = !audible ? "silent" : over > 0 ? "high" : under > 0 ? "low" : "ok";
    if (audible && over > 0.5) fixes.push({ id: `cut-${g.key}`, impact: w * over * (W.balance ?? 0), text: `Cut ${g.range} by about ${half(over + 0.5)} dB`, why: resp > 1.5 ? `${env.short} adds ~${half(resp)} dB here, so it gets loud fast` : `${g.label} sits above the standard` });
    if (audible && under > 0.5) {
      fixes.push({ id: `boost-${g.key}`, impact: w * under * (W.balance ?? 0), text: `Lift ${g.range} by about ${half(under + 0.5)} dB`, why: env.maskLowMids && (g.key === "lowmid" || g.key === "mud") ? "road noise covers thin low mids" : `${g.label} is under the standard` });
      if (under > 2) missing.push(`${g.label} (${g.range}) is ~${half(under)} dB short on this system`);
    }
    return { key: g.key, label: g.label, range: g.range, dev: r1(dev), response: r1(resp), audible, tolUp: r1(tolUp), tolDn: r1(tolDn), status };
  });
  // one badly-off band is what you hear first — blend the average with the worst band
  // smooth: ~−1.7 per dB for small misses, never collapses to 0 for one extreme band
  comps.balance = clamp10(10 * Math.exp(-(0.6 * (pen / Math.max(1e-6, wsum)) + 0.4 * worst) / 5.5));

  const dv = (k: BandKey) => bands.find(b => b.key === k)!.dev;
  // 2 · bass translation — can a small system hear the bass through its harmonics?
  if (W.bass) {
    const lowHeavy = (dv("low") + dv("bass")) / 2 - (dv("lowmid") + dv("mud")) / 2; // vs the standard's own balance
    const x = Math.max(0, lowHeavy - 1.5) * env.bassTranslation;
    comps.bass = clamp10(10 - x * 1.6);
    if (x > 0.8) {
      fixes.push({ id: "bass-harmonics", impact: x * W.bass * 1.6, text: "Give the bass harmonics: gentle saturation or parallel distortion on the bass/808, or a layer an octave up", why: `the bass energy sits about ${half(lowHeavy)} dB below where ${devName(env)} can play` });
      missing.push(`Most of the bass lives below ${fmtHzShort(systemRange(env)[0])}, where ${devName(env)} barely play`);
    }
  }

  // 3 · mono / stereo safety
  if (W.mono) {
    let m = 10;
    if (env.monoBelow === 0) { // each ear hears its own side: extreme width and phase tricks sound phasey, inside-the-head or lopsided
      const c = p.correlation;
      m -= c >= 0.25 ? 0 : (0.25 - c) * 14;
      const wideMid = Math.max(p.widthBands.mid ?? -40, p.widthBands.lowmid ?? -40);
      if (wideMid > -2) m -= (wideMid + 2) * 0.5;
      const lowW = p.widthBands.low ?? -40;
      if (lowW > -10) m -= (lowW + 10) * 0.15;      // wide bass feels like pressure on one ear
      if (m < 9) fixes.push({ id: "ear-width", impact: (10 - m) * W.mono, text: c < 0.25 ? "Fix the out-of-phase / ultra-wide parts — narrow wideners and check the stereo imager" : "Narrow the widest mid-range parts a little and keep the bass centred", why: `on ${env.short.toLowerCase()} each ear hears one side, so extreme width sounds phasey and pulls the image apart` });
    } else if (env.monoBelow === Infinity) { // whole mix summed
      const c = p.correlation;
      m -= c >= 0.6 ? 0 : c >= 0.3 ? (0.6 - c) * 8 : 2.4 + (0.3 - c) * 14;
      const wideMid = Math.max(p.widthBands.mid ?? -40, p.widthBands.lowmid ?? -40);
      if (wideMid > -4) m -= (wideMid + 4) * 0.6;
      if (m < 8.5) fixes.push({ id: "mono", impact: (10 - m) * W.mono, text: `Check the mix in mono${c < 0.3 ? " — something is out of phase" : ""}; narrow very wide pads, choruses and doubled guitars`, why: `stereo correlation is ${c.toFixed(2)}, so parts cancel when ${env.short.toLowerCase()} sums to mono` });
    } else {
      if (!p.lowMonoOk) m -= 3;
      const lowW = p.widthBands.low ?? -40;
      if (lowW > -15) m -= (lowW + 15) * 0.25;
      if (env.id === "car" && p.correlation < 0.4) m -= (0.4 - p.correlation) * 8;
      if (m < 9) fixes.push({ id: "low-mono", impact: (10 - m) * W.mono, text: `Make everything below ${env.monoBelow >= 150 ? 150 : 120} Hz mono`, why: env.id === "car" ? "you sit off-centre and the low end is summed anyway" : `this system sends the low end to one sub in mono — stereo bass loses level` });
    }
    comps.mono = clamp10(m);
  }

  // 4 · dynamics for the setting
  if (W.dynamics) {
    let d = 10;
    const psr = p.psr, lra = p.lra;
    if (psr != null) {
      if (psr < env.psr[0]) d -= (env.psr[0] - psr) * 1.1;
      if (psr > env.psr[1]) d -= (psr - env.psr[1]) * 0.7;
    }
    if (lra != null && lra > env.lraMax) d -= Math.min(5, (lra - env.lraMax) * 0.7);
    const st = p.stCurve.filter(Number.isFinite), quiet = st.length > 10 ? st.filter(v => v < p.integrated - 10).length / st.length : 0;
    if (env.quietPenalty) d -= Math.min(6, quiet * env.quietPenalty);
    comps.dynamics = clamp10(d);
    if (psr != null && psr < env.psr[0] - 0.5) fixes.push({ id: "psr-low", impact: (env.psr[0] - psr) * 1.1 * W.dynamics, text: `Ease off the limiting / compression (punch ${psr.toFixed(1)} LU → aim ${env.psr[0]}–${env.psr[1]})`, why: `${env.short} listeners hear squashed transients as flat and tiring` });
    if (psr != null && psr > env.psr[1] + 0.5) fixes.push({ id: "psr-high", impact: (psr - env.psr[1]) * 0.7 * W.dynamics, text: `Control the peaks a little more (punch ${psr.toFixed(1)} LU → aim ${env.psr[0]}–${env.psr[1]})`, why: `on ${env.short.toLowerCase()} the loud hits jump out and the rest feels small` });
    if ((lra != null && lra > env.lraMax + 0.5) || (env.quietPenalty && quiet > 0.08)) {
      fixes.push({ id: "quiet", impact: ((lra ?? 0) - env.lraMax > 0 ? (lra! - env.lraMax) * 0.7 : 0) * W.dynamics + quiet * env.quietPenalty * W.dynamics, text: `Bring the quiet sections up (loudness range ${lra?.toFixed(1) ?? "?"} LU → aim ≤ ${env.lraMax})`, why: env.quietPenalty >= 20 ? "road noise swallows anything much quieter than the chorus" : env.monoBelow === 0 && env.quietPenalty ? "earphones are mostly used outdoors — traffic and street noise cover the quiet parts" : "quiet parts drop below what this system plays comfortably" });
      if (quiet > 0.08) missing.push(`${Math.round(quiet * 100)}% of the song sits 10+ LU under its average — those parts will get lost`);
    }
  }

  // 5 · low-end control (boom, kick buried under the bass)
  if (W.lowend) {
    let l = 10;
    const excess = Math.max(0, dv("sub") - 2) + Math.max(0, dv("low") - 2) * 0.8;
    l -= excess * (env.id === "carsub" || env.id === "bassbuds" ? 0.9 : 0.6);
    if (p.timeline) {
      const ins = timelineInsights(p.timeline, S), dur = Math.max(1, p.timeline.duration);
      const sec = (k: string) => ins.regions.filter(r => r.kind === k).reduce((a, r) => a + (r.end - r.start), 0) / dur;
      const kick = sec("kick"), boom = sec("boom");
      l -= kick * (env.id === "carsub" || env.id === "home" || env.id === "bassbuds" ? 14 : 10) + boom * 10;
      if (kick > 0.05) fixes.push({ id: "kick", impact: kick * 12 * W.lowend, text: "Give the kick its own space: sidechain the bass to the kick, or cut the bass 2–3 dB where the kick's fundamental sits", why: `the kick gets buried under the bass in ${Math.round(kick * 100)}% of the song, and a sub makes it worse` });
      if (boom > 0.05) fixes.push({ id: "boom", impact: boom * 10 * W.lowend, text: "Tighten the low end in the boomy sections (dynamic EQ or multiband on 50–120 Hz)", why: `${Math.round(boom * 100)}% of the song gets boomy — ${env.short.toLowerCase()} exaggerates it` });
    }
    if (dv("sub") < -6 && responseDb(env, 32) > -6) missing.push("Almost nothing below 40 Hz — the subwoofer has little to play");
    if (excess > 1) fixes.push({ id: "sub-excess", impact: excess * 0.8 * W.lowend, text: `Tame the sub-bass: high-pass or shelf the lowest octave down ${half(Math.min(6, excess + 1))} dB`, why: `${env.short} has plenty of low-end gain; extra sub turns into boom and eats headroom` });
    comps.lowend = clamp10(l);
  }

  // 6 · peaks & codec headroom (Bluetooth / phone / car head units)
  if (W.peaks) {
    const tp = p.truePeak;
    comps.peaks = clamp10(10 - Math.max(0, tp + 1) * 3.5);
    if (tp > -1) fixes.push({ id: "tp", impact: (tp + 1) * 3.5 * W.peaks, text: `Lower the limiter ceiling to −1 dBTP (now ${tp.toFixed(1)})`, why: "Bluetooth and streaming codecs clip peaks above −1 dBTP" });
  }

  let tot = 0, ws = 0;
  for (const [k, v] of Object.entries(comps) as [CompKey, number][]) { const w = W[k] ?? 0; tot += v * w; ws += w; }
  // the weakest part is what a listener notices first
  const mean = tot / Math.max(1e-6, ws), weakest = Math.min(...Object.values(comps));
  const score = r1(clamp10(mean - 0.3 * Math.max(0, mean - weakest)));
  const [lo, hi] = songRange(p);
  const sr = systemRange(env), hr = heardRange(p, env);
  if (env.id !== "phone" && env.id !== "earbuds" && lo > 50 && responseDb(env, 40) > -6) missing.unshift(`Your song starts around ${fmtHzShort(lo)} — this system can go deeper`);
  if (hi < 12000 && responseDb(env, 14000) > -6) missing.push(`Little above ${fmtHzShort(hi)} — the top end will sound closed`);
  // keep the fixes that matter, biggest first, one per kind
  const seen = new Set<string>();
  if (fixes.some(f => f.id === "cut-sub" || f.id === "cut-low")) seen.add("sub-excess"); // the specific cut already says it
  const top = fixes.filter(f => f.impact > 0.05).sort((a, b) => b.impact - a.impact).filter(f => (seen.has(f.id) ? false : (seen.add(f.id), true))).slice(0, 5);
  return { env, score, verdict: verdictOf(score), comps: Object.fromEntries(Object.entries(comps).map(([k, v]) => [k, r1(v)])), bands, songRange: [lo, hi], systemRange: sr, heardRange: hr, missing: [...new Set(missing)].slice(0, 5), fixes: top };
}

export interface Translation {
  results: EnvResult[];
  overall: number;
  best: EnvResult; worst: EnvResult;
  /** fixes that show up on the most systems, with how many they help */
  shared: { id: string; text: string; envs: EnvId[]; impact: number }[];
}

export function translationReport(p: TrackProfile, genre: string | null): Translation {
  const results = ENVIRONMENTS.map(e => analyseEnvironment(p, e, genre));
  const overall = r1(results.reduce((a, r) => a + r.score, 0) / results.length);
  const sorted = [...results].sort((a, b) => b.score - a.score);
  const byId = new Map<string, { id: string; text: string; envs: EnvId[]; impact: number }>();
  for (const r of results) for (const f of r.fixes) {
    const key = f.id.replace(/^(cut|boost)-/, "$1-");
    const e = byId.get(key) ?? { id: key, text: f.text, envs: [], impact: 0 };
    e.envs.push(r.env.id); e.impact += f.impact; byId.set(key, e);
  }
  const shared = [...byId.values()].filter(s => s.envs.length >= 2).sort((a, b) => b.envs.length - a.envs.length || b.impact - a.impact).slice(0, 4);
  return { results, overall, best: sorted[0], worst: sorted[sorted.length - 1], shared };
}

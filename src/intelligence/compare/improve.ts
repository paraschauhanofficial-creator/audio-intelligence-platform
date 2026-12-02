/**
 * Mix Doctor — step-by-step improvement. src/intelligence/compare/improve.ts
 *
 * Works through the spectrum one region at a time — bass, low mids, mids,
 * high mids, highs, super highs — the way engineers fix a mix from the bottom
 * up. Each step reads the current whole-song (or loop) profile against the
 * genre standard (industry engine), says what's lacking or overpowering,
 * which captured instruments live there, which playback systems it affects,
 * and what to do in the DAW. Each step keeps its own before → after.
 */
import { BANDS, type BandKey, type TrackProfile } from "./analyze";
import { bandGaps, standardsFor } from "./industry";
import { ENVIRONMENTS } from "./environments";
import { instrumentById, type InstrumentCapture } from "./instruments";

export type StepId = "bass" | "lowmids" | "mids" | "highmids" | "highs" | "superhighs";
export interface StepDef { id: StepId; label: string; range: string; keys: BandKey[]; does: string; lo: number; hi: number }

export const STEPS: StepDef[] = [
  { id: "bass", label: "Bass", range: "20–160 Hz", keys: ["sub", "low", "bass"], lo: 20, hi: 160, does: "Weight and punch — kick, 808 and bass. Decides how the song hits in cars and clubs." },
  { id: "lowmids", label: "Low mids", range: "160–640 Hz", keys: ["lowmid", "mud"], lo: 160, hi: 640, does: "Warmth and body — too much is mud, too little sounds thin. The most common problem area." },
  { id: "mids", label: "Mids", range: "640 Hz–1.25 kHz", keys: ["mid"], lo: 640, hi: 1250, does: "The core of vocals, guitars, keys and snare — what small speakers mostly play." },
  { id: "highmids", label: "High mids", range: "1.25–5 kHz", keys: ["uppermid", "presence"], lo: 1250, hi: 5000, does: "Presence and clarity — where words are understood. Too much is harsh and tiring." },
  { id: "highs", label: "Highs", range: "5–10 kHz", keys: ["brilliance"], lo: 5000, hi: 10000, does: "Brightness and definition — hi-hats, consonants, attack. Too much is sibilant." },
  { id: "superhighs", label: "Super highs", range: "10–20 kHz", keys: ["air"], lo: 10000, hi: 20000, does: "Air and sparkle — the expensive, open sheen on top." },
];

export interface StepReading { t: number; bands: Record<BandKey, number>; score: number; deviation: number }
export interface StepResult {
  def: StepDef;
  score: number;                 // 0–10 for this region
  status: "good" | "lacking" | "over" | "mixed";
  deviation: number;             // mean dB away from the genre curve (+ over, − lacking)
  bands: { key: BandKey; label: string; mine: number; target: number; tol: number; diff: number }[];
  checks: { ok: boolean; text: string }[];
  fixes: string[];
  who: { name: string; share: number; home: boolean }[]; // captured instruments here, % of their combined energy
  systems: { id: string; label: string; color: string; note: string }[];
  reading: StepReading;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Evaluate every step on one profile. */
export function evaluateSteps(p: TrackProfile, genreId: string, caps: InstrumentCapture[]): StepResult[] {
  const S = standardsFor(genreId);
  const gaps = bandGaps(p, S);
  const gname = S.genre.id === "other" ? "commercial" : S.genre.label;
  return STEPS.map(def => {
    const bs = gaps.filter(g => def.keys.includes(g.key)).map(g => ({ key: g.key, label: g.label, mine: r1(g.mine), target: r1(g.target), tol: g.tol, diff: r1(g.mine - g.target) }));
    const ex = bs.map(b => Math.sign(b.diff) * Math.max(0, Math.abs(b.diff) - b.tol));
    const devAbs = Math.sqrt(ex.reduce((s, v) => s + v * v, 0) / ex.length);
    const deviation = r1(bs.reduce((s, b) => s + b.diff, 0) / bs.length);
    const anyOver = ex.some(v => v > 0.3), anyLack = ex.some(v => v < -0.3);
    const status: StepResult["status"] = anyOver && anyLack ? "mixed" : anyOver ? "over" : anyLack ? "lacking" : "good";
    let score = 10 * Math.exp(-devAbs / 4);
    const checks: StepResult["checks"] = [];
    const fixes: string[] = [];

    // region-specific checks and moves
    const tl = p.timeline;
    const avg = (a?: number[]) => (a && a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
    if (def.id === "bass") {
      checks.push({ ok: p.lowMonoOk, text: p.lowMonoOk ? "Low end is mono (< 120 Hz)" : "Stereo energy under 120 Hz — will smear on club systems and vanish in mono" });
      if (!p.lowMonoOk) { score -= 1.5; fixes.push("Set kick, 808 and bass Width to 0% (mono); keep stereo synths high-passed above 120 Hz."); }
      const sub = bs.find(b => b.key === "sub"), low = bs.find(b => b.key === "low");
      if (sub && low && sub.diff - low.diff > 4) { checks.push({ ok: false, text: "Sub is heavier than the low bass — big rumble, little punch" }); fixes.push("Bring the 808/sub down 2 dB or high-pass at 30 Hz, and add punch at 60–80 Hz on the kick."); }
      const lp = avg(tl?.lowPunch);
      if (lp != null) { checks.push({ ok: lp >= 4, text: lp >= 4 ? `Kick punches through (low-end punch ${lp.toFixed(1)} dB)` : `Low end is flat — the kick doesn't punch (${lp.toFixed(1)} dB)` }); if (lp < 4) fixes.push("Sidechain the bass/808 to the kick (2–4 dB duck, 60–100 ms release) and give the kick a slower-attack compressor."); }
      if (p.psr != null && p.psr < 7) { checks.push({ ok: false, text: "Low end squashed by the limiter" }); fixes.push("The limiter is reacting to the bass: lower the bass 1–2 dB before pushing loudness."); }
    }
    if (def.id === "lowmids") {
      const mud = bs.find(b => b.key === "mud");
      if (mud && mud.diff > mud.tol) fixes.push("Cut 2–4 dB around 300–500 Hz on guitars, keys and pads (not on the bass) — one channel at a time, listen for the boxy one.");
      if (status === "lacking") fixes.push("Thin mix: add 2 dB at 200–250 Hz on the bass or keys, or bring up the part that carries the chords.");
    }
    if (def.id === "mids") {
      if (status === "over") fixes.push("Honky/nasal: cut 2 dB around 800 Hz–1 kHz on the busiest instruments (guitars, keys, synths).");
      if (status === "lacking") fixes.push("Hollow mix: the mids carry the song on phones — lift the vocal or lead 1.5 dB at ~1 kHz, or bring up the chord instruments.");
    }
    if (def.id === "highmids") {
      if (status === "over") fixes.push("Harsh: cut 2–3 dB at 2.5–4 kHz on guitars/synths/hats first; tame the vocal only with a dynamic EQ so the words stay clear.");
      if (status === "lacking") fixes.push("Dull and unclear: lift the lead vocal 2 dB at ~3 kHz and cut the same spot 1–2 dB on competing guitars/synths.");
      const hp = avg(tl?.hiPunch);
      if (hp != null) checks.push({ ok: hp >= 6, text: hp >= 6 ? "Snare/vocal attacks come through" : "Attacks are soft — the snare and consonants don't cut" });
    }
    if (def.id === "highs") {
      if (status === "over") fixes.push("Bright/sibilant: de-ess the vocal (5–8 kHz) and pull the hi-hats down 1–2 dB.");
      if (status === "lacking") fixes.push("Dull: high shelf +2 dB at ~7 kHz on the master or on the hats and vocal.");
    }
    if (def.id === "superhighs") {
      if (status === "over") fixes.push("Fizzy top: high-shelf −2 dB at 12 kHz on the master, or ease off exciter/saturation.");
      if (status === "lacking") fixes.push("No air: gentle master high shelf +1.5 to +3 dB at 12 kHz (wide, smooth EQ).");
    }
    // generic band moves when nothing region-specific fired (big gaps: start at 6 dB and re-check)
    for (const b of bs) {
      const e = Math.abs(b.diff) - b.tol;
      const need = Math.abs(b.diff - Math.sign(b.diff) * b.tol * 0.5);
      const band = BANDS.find(x => x.key === b.key)!;
      if (e > 0.5 && fixes.length < 3) fixes.push(need > 6
        ? `${b.label} (${band.lo}–${band.hi} Hz) is ${need.toFixed(1)} dB ${b.diff > 0 ? "over" : "under"} the ${gname} curve — too much for one EQ move. ${b.diff > 0 ? "Find the part causing it (see Who lives here), turn it down or EQ it −3 to −6 dB" : "Bring up the part that should fill it, or EQ +3 to +6 dB"}, then re-check.`
        : `${b.label}: ${b.diff > 0 ? "cut" : "add"} about ${need.toFixed(1)} dB (${band.lo}–${band.hi} Hz) to sit on the ${gname} curve.`);
    }
    if (!fixes.length) checks.push({ ok: true, text: `Inside the ${gname} standard — nothing to fix here` });

    // which captured instruments carry this region (energy share among the captured parts)
    const pw = caps.filter(c => !c.notSolo).map(c => ({ c, p: def.keys.reduce((s, k) => s + Math.pow(10, c.bands[k] / 10), 0) }));
    const tot = pw.reduce((s, x) => s + x.p, 0);
    const who = tot > 0 ? pw.map(x => ({ name: x.c.name || instrumentById(x.c.type).label, share: Math.round((x.p / tot) * 100), home: instrumentById(x.c.type).home.some(k => def.keys.includes(k)) }))
      .filter(x => x.share >= 5).sort((a, b) => b.share - a.share) : [];
    for (const w of who) if (!w.home && w.share >= 35) fixes.unshift(`${w.name} carries ${w.share}% of this region but doesn't need it — EQ it down here first.`);
    if ((status === "over" || status === "mixed") && who[0] && who[0].home && who[0].share >= 40 && deviation > 3)
      fixes.unshift(`Start with the ${who[0].name.toLowerCase()} — it makes ${who[0].share}% of this region: fader −2 dB, or EQ −3 dB where it's loudest, then play the part again.`);

    // playback systems this region decides
    const systems = ENVIRONMENTS.map(e => ({ id: e.id, label: e.short, color: e.color, note: noteFor(def.id, e.id) })).filter(s => s.note);

    score = r1(Math.max(0, Math.min(10, score)));
    const bandsRec = {} as Record<BandKey, number>;
    for (const b of bs) bandsRec[b.key] = b.mine;
    return { def, score, status, deviation, bands: bs, checks, fixes: fixes.slice(0, 5), who, systems, reading: { t: Date.now(), bands: bandsRec, score, deviation } };
  });
}

function noteFor(step: StepId, env: string): string {
  const N: Partial<Record<StepId, Record<string, string>>> = {
    bass: { bassbuds: "Bass-boost earbuds add ~9 dB down here — a little too much becomes a wall of boom.", earbuds: "Stock earphones lose the low bass — they need the bass's harmonics.", headphones: "Headphones play the sub cleanly with a small lift — every rumble is audible.", phone: "Phones can't play below ~150 Hz — they only hear the bass's harmonics (low mids).", car: "Car doors boom around 60–100 Hz — too much here gets muddy in cars.", carsub: "A car sub exaggerates the sub — check it isn't overwhelming.", home: "Home theatre subs play everything here — the true test of the low end.", twoone: "A 2.1 sub plays the low end; the satellites need the harmonics.", hifi: "Full range: the sub reveals any rumble." },
    lowmids: { phone: "This is the 'bass' on phones — keep enough for warmth.", car: "Cars add body here — a muddy mix gets worse in a car." },
    mids: { phone: "Phones are mostly mids — this is how most listeners first hear the song." },
    highmids: { phone: "Phone speakers peak here — harshness gets louder on phones.", home: "Clarity of dialogue-range content.", earbuds: "Earphones push 3 kHz forward — harsh mids tire the ear fast.", headphones: "The ear-canal lift around 3 kHz makes harshness obvious on headphones." },
    highs: { car: "Cars lose some top end — a touch extra here helps translation.", bassbuds: "Bass-boost buds peak around 6 kHz — sibilance and hi-hats sting." },
    superhighs: { home: "Good systems reproduce air fully.", hifi: "Hi-fi speakers show the sheen (or the fizz)." },
  };
  return N[step]?.[env] ?? "";
}

// ── workflow state (per session) ──────────────────────────────────────────
export interface StepProgress { started?: StepReading; done?: StepReading; notes?: string }
export interface Workflow { current: StepId; steps: Partial<Record<StepId, StepProgress>> }
const KEY = (s: string) => `nokashi-improve-v1:${s || "default"}`;
export function loadWorkflow(session: string): Workflow {
  try { const raw = localStorage.getItem(KEY(session)); if (raw) return JSON.parse(raw); } catch { /* ignore */ }
  return { current: "bass", steps: {} };
}
export function saveWorkflow(session: string, w: Workflow) { try { localStorage.setItem(KEY(session), JSON.stringify(w)); } catch { /* quota */ } }

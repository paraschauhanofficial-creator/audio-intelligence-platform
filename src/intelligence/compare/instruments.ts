/**
 * Mix Doctor — instrument check. src/intelligence/compare/instruments.ts
 *
 * Solo one instrument in the DAW, capture a few seconds, and this says whether
 * it's a good sound for the mix: where it's lacking, where it's overpowering,
 * how it sits against the full mix and which other instruments it fights with.
 *
 * Built on our own engines first:
 *   • Stem Identification Engine (stems/stemsIdentifier) — names the instrument
 *     from the DAW track name ("Kick 1", "Lead Vox", "808") → slot.
 *   • Mixing engine (mixer) — the same high-pass points, centring and level
 *     hierarchy the auto-mix uses for that slot.
 *   • Genre engine — the genre's low / high tilt shifts the bass and top-end
 *     expectations.
 * The per-instrument tone curves below are typical octave-band energy shapes
 * for each instrument in modern productions (relative dB, sub … air).
 */
import { BANDS, type BandKey } from "./analyze";
import { createSlotIndexTracker, identifyStem } from "@/intelligence/stems/stemsIdentifier";
import { mixerSlotHints, type MixerSlotHints } from "@/intelligence/mixer";
import { genreById } from "@/intelligence/genre/profiles";
import { bandGaps, standardsFor } from "./industry";
import type { TrackProfile } from "./analyze";

export type InstrumentId =
  | "kick" | "sub808" | "bass" | "snare" | "hats" | "perc"
  | "leadvox" | "bgvox" | "keys" | "guitar" | "pad" | "leadsynth" | "strings" | "brass" | "fx";

type Curve = [number, number, number, number, number, number, number, number, number, number]; // sub … air

interface InstrumentDef {
  id: InstrumentId; label: string;
  slot: string; section: "drums" | "instruments" | "vocals" | "other";
  curve: Curve | null;       // typical tone shape (dB); null = no tonal target (FX)
  home: BandKey[];           // where it must speak
  clean: BandKey[];          // where it should stay out of the way
  transient: boolean;        // should keep its attack (crest ≥ ~11 dB)
  role: Partial<Record<BandKey, string>>; // what each home band does for this instrument
}

export const INSTRUMENTS: InstrumentDef[] = [
  { id: "kick", label: "Kick", slot: "kick", section: "drums", curve: [-6, 0, -2, -8, -14, -18, -20, -17, -25, -33], home: ["low", "bass", "presence"], clean: ["mud", "mid"], transient: true,
    role: { low: "weight / thump", bass: "punch", presence: "click / beater — lets it cut on phones" } },
  { id: "sub808", label: "808 / sub bass", slot: "sub_bass", section: "instruments", curve: [-2, 0, -2, -9, -16, -22, -26, -30, -36, -42], home: ["sub", "low", "bass"], clean: ["mud", "mid", "uppermid"], transient: false,
    role: { sub: "rumble felt on big systems", low: "body of the 808", bass: "harmonics that let phones hear it" } },
  { id: "bass", label: "Bass (guitar / synth)", slot: "bass", section: "instruments", curve: [-10, -2, 0, -3, -8, -12, -16, -20, -28, -36], home: ["low", "bass", "lowmid"], clean: ["sub"], transient: false,
    role: { low: "foundation", bass: "note definition", lowmid: "growl — what small speakers hear" } },
  { id: "snare", label: "Snare / clap", slot: "snare", section: "drums", curve: [-26, -18, -8, -3, -2, -3, -5, -6, -10, -18], home: ["lowmid", "mud", "presence"], clean: ["sub", "low"], transient: true,
    role: { lowmid: "body / thwack", mud: "fullness", presence: "crack / snap" } },
  { id: "hats", label: "Hi-hats / cymbals", slot: "hihat", section: "drums", curve: [-45, -40, -34, -28, -20, -14, -8, -3, 0, -4], home: ["presence", "brilliance", "air"], clean: ["sub", "low", "bass", "lowmid"], transient: true,
    role: { presence: "stick definition", brilliance: "shimmer", air: "sparkle" } },
  { id: "perc", label: "Percussion", slot: "percussion", section: "drums", curve: [-30, -24, -14, -8, -5, -4, -5, -6, -9, -16], home: ["mud", "mid", "uppermid"], clean: ["sub", "low"], transient: true,
    role: { mud: "tone", mid: "body", uppermid: "attack" } },
  { id: "leadvox", label: "Lead vocal", slot: "lead_vocal", section: "vocals", curve: [-40, -30, -14, -4, -2, -2, -4, -6, -11, -18], home: ["mud", "mid", "uppermid", "presence"], clean: ["sub", "low"], transient: false,
    role: { mud: "chest / warmth", mid: "the voice itself", uppermid: "intelligibility", presence: "clarity — words cut through" } },
  { id: "bgvox", label: "Backing vocals", slot: "backing", section: "vocals", curve: [-42, -32, -18, -7, -4, -3, -4, -5, -9, -14], home: ["mid", "uppermid", "presence", "brilliance"], clean: ["sub", "low", "bass"], transient: false,
    role: { mid: "blend", uppermid: "definition", presence: "clarity", brilliance: "breathy sheen" } },
  { id: "keys", label: "Piano / keys", slot: "piano", section: "instruments", curve: [-22, -12, -5, -2, -2, -4, -8, -12, -17, -24], home: ["bass", "lowmid", "mud", "mid"], clean: ["sub"], transient: false,
    role: { bass: "left-hand weight", lowmid: "warmth", mud: "body", mid: "note definition" } },
  { id: "guitar", label: "Guitar", slot: "guitar", section: "instruments", curve: [-34, -22, -10, -4, -2, -2, -4, -7, -13, -20], home: ["lowmid", "mud", "mid", "uppermid"], clean: ["sub", "low"], transient: false,
    role: { lowmid: "body", mud: "fullness", mid: "tone", uppermid: "bite / pick attack" } },
  { id: "pad", label: "Pad / synth bed", slot: "pad", section: "instruments", curve: [-20, -12, -6, -3, -3, -4, -6, -8, -11, -15], home: ["lowmid", "mud", "mid", "brilliance"], clean: ["sub"], transient: false,
    role: { lowmid: "warmth", mud: "fill", mid: "harmony", brilliance: "shimmer" } },
  { id: "leadsynth", label: "Lead synth", slot: "lead", section: "instruments", curve: [-30, -20, -10, -5, -3, -2, -3, -5, -9, -15], home: ["mid", "uppermid", "presence"], clean: ["sub", "low"], transient: false,
    role: { mid: "body", uppermid: "edge", presence: "cut" } },
  { id: "strings", label: "Strings", slot: "strings", section: "instruments", curve: [-30, -20, -9, -4, -2, -3, -5, -8, -12, -18], home: ["lowmid", "mud", "mid", "uppermid"], clean: ["sub", "low"], transient: false,
    role: { lowmid: "warmth", mud: "body", mid: "tone", uppermid: "bow / rosin" } },
  { id: "brass", label: "Brass / horns", slot: "brass", section: "instruments", curve: [-36, -26, -12, -5, -2, -1, -2, -5, -11, -20], home: ["mud", "mid", "uppermid"], clean: ["sub", "low"], transient: false,
    role: { mud: "body", mid: "blare", uppermid: "brassy edge" } },
  { id: "fx", label: "FX / ambience", slot: "fx", section: "other", curve: null, home: [], clean: ["sub"], transient: false, role: {} },
];
export const instrumentById = (id: InstrumentId) => INSTRUMENTS.find(i => i.id === id)!;

/** Stem engine slot → our instrument (track-name detection). */
const FROM_SLOT: Record<string, InstrumentId> = {
  kick: "kick", snare: "snare", hihat: "hats", overhead: "hats", room: "perc", percussion: "perc",
  bass: "bass", guitar: "guitar", piano: "keys", synth: "pad",
  lead_vocal: "leadvox", backing: "bgvox", harmony: "bgvox", adlibs: "bgvox",
  fx: "fx", foley: "fx", ambience: "fx", misc: "fx",
};

/** One captured instrument: numbers only. */
export interface InstrumentCapture {
  id: string;
  name: string;               // DAW track name the user typed (optional)
  type: InstrumentId;
  detected: "name" | "sound" | "manual";
  t: number;
  seconds: number;
  bands: Record<BandKey, number>; // band level, dB (absolute, same scale as the mix reading)
  share: Record<BandKey, number>; // band energy share of this instrument, dB (sums to 0 dB)
  crest: number;              // peak − RMS, dB
  width: number;              // side/mid, dB
  lowMonoOk: boolean;
  loudness: number;           // LUFS while soloed
  truePeak: number;
  notSolo?: boolean;          // measured as the whole mix (nothing was soloed) — left out of steps and clashes
  batch?: string;             // one whole-mix breakdown: every part picked out of the same capture
  mixRef?: MixBands;          // that capture's full mix (the parts are judged against exactly this)
  from?: "solo" | "mix";      // solo = soloed in the DAW; mix = picked out of the full mix in the browser
  picked?: string;            // how it was picked out (e.g. "drum stem, kick hits only")
  unsure?: BandKey[];         // bands other parts leak into when picked out of the mix — not judged
  before?: Omit<InstrumentCapture, "before" | "id">; // the previous capture of the same part (after a fix)
}

/** What the mix looks like in absolute band levels (from the song map or the last full-mix reading). */
export interface MixBands { bands: Record<BandKey, number>; loudness: number; source: string }

const db = (v: number) => 10 * Math.log10(Math.max(1e-20, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const sgn = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "±");
const f1 = (v: number) => `${sgn(v)}${Math.abs(v).toFixed(1)}`;
const RANGE: Record<BandKey, string> = {
  sub: "20–40 Hz", low: "40–80 Hz", bass: "80–160 Hz", lowmid: "160–320 Hz", mud: "320–640 Hz",
  mid: "640 Hz–1.25 kHz", uppermid: "1.25–2.5 kHz", presence: "2.5–5 kHz", brilliance: "5–10 kHz", air: "10–20 kHz",
};
const FREQ: Record<BandKey, string> = { sub: "30 Hz", low: "60 Hz", bass: "110 Hz", lowmid: "220 Hz", mud: "450 Hz", mid: "900 Hz", uppermid: "1.8 kHz", presence: "3.5 kHz", brilliance: "7 kHz", air: "12 kHz" };

/** Which instrument is this? Track name first (stem engine), then the sound (closest tone curve + stereo + attack). */
export function detectInstrument(name: string, c: Pick<InstrumentCapture, "share" | "crest" | "width">): { type: InstrumentId; by: "name" | "sound"; confidence: number } {
  if (name.trim()) {
    // names the stem engine doesn't know (it files these under bass / synth / misc)
    const own: [RegExp, InstrumentId][] = [[/\b808\b|sub\s*bass|\bsub\b/i, "sub808"], [/\bpad\b/i, "pad"], [/string|violin|cello|viola/i, "strings"], [/brass|horn|trumpet|sax|trombone/i, "brass"], [/lead\s*(synth|syn|pluck)|pluck/i, "leadsynth"], [/(bg|back|harm|double|adlib).*(vox|vocal)|(vox|vocal).*(bg|back|harm|double)/i, "bgvox"], [/clap|snare|rim/i, "snare"]];
    for (const [re, t] of own) if (re.test(name)) return { type: t, by: "name", confidence: 0.9 };
    const r = identifyStem(name, null, createSlotIndexTracker());
    if (r.method !== "unidentified" && r.confidence >= 0.6) {
      const t = FROM_SLOT[r.slotBase];
      if (t) return { type: t, by: "name", confidence: r.confidence };
    }
  }
  let best: { type: InstrumentId; d: number } = { type: "fx", d: Infinity };
  for (const ins of INSTRUMENTS) {
    if (!ins.curve) continue;
    const d = curveDistance(c.share, ins.curve)
      + (ins.transient ? (c.crest < 10 ? 2 : 0) : (c.crest > 16 ? 1.5 : 0))
      + (["sub808", "bass", "pad", "strings"].includes(ins.id) && c.crest > 12 ? 2 : 0) // sustained sounds don't spike like hits
      + ((ins.id === "kick" || ins.id === "sub808" || ins.id === "bass" || ins.id === "snare" || ins.id === "leadvox") && c.width > -10 ? 1.5 : 0)
      + ((ins.id === "pad" || ins.id === "bgvox") && c.width < -20 ? 1 : 0);
    if (d < best.d) best = { type: ins.id, d };
  }
  return { type: best.d < 9 ? best.type : "fx", by: "sound", confidence: Math.max(0.2, Math.min(0.9, 1 - best.d / 12)) };
}

/** The closest of a few candidates by sound (a stem already tells us the family, e.g. the bass stem is 808 or bass). */
export function detectAmong(c: Pick<InstrumentCapture, "share" | "crest" | "width">, ids: InstrumentId[]): InstrumentId {
  let best: { type: InstrumentId; d: number } = { type: ids[0], d: Infinity };
  for (const id of ids) {
    const ins = instrumentById(id);
    if (!ins.curve) continue;
    const d = curveDistance(c.share, ins.curve) + (["sub808", "bass", "pad", "strings"].includes(id) && c.crest > 12 ? 2 : 0) + ((id === "pad") && c.width < -20 ? 1 : 0);
    if (d < best.d) best = { type: id, d };
  }
  return best.type;
}

/**
 * How far a sound's band shape is from an instrument's typical shape: mean
 * |difference| weighted by where either of them has energy (so empty bands
 * don't count), after removing the overall level offset.
 */
function curveDistance(share: Record<BandKey, number>, curve: Curve): number {
  const tgt = normalise(curve);
  const ks = BANDS.map(b => b.key);
  const w = ks.map(k => Math.pow(10, tgt[k] / 10) + Math.pow(10, Math.max(-80, share[k]) / 10));
  const W = w.reduce((a, b) => a + b, 0);
  const diff = ks.map(k => Math.max(-80, share[k]) - tgt[k]);
  const off = diff.reduce((a, d, i) => a + d * w[i], 0) / W;
  return diff.reduce((a, d, i) => a + Math.min(25, Math.abs(d - off)) * w[i], 0) / W;
}
function normalise(curve: Curve): Record<BandKey, number> {
  const tot = curve.reduce((s, v) => s + Math.pow(10, v / 10), 0);
  const out = {} as Record<BandKey, number>;
  BANDS.forEach((b, i) => { out[b.key] = curve[i] - db(tot); });
  return out;
}

export interface BandVerdict { key: BandKey; label: string; range: string; mine: number; target: number; diff: number; status: "good" | "lacking" | "over" | "unsure"; home: boolean; clean: boolean }
export interface InstrumentIssue { severity: "high" | "medium" | "low"; title: string; detail: string; fix: string }
export interface InstrumentResult {
  def: InstrumentDef; hints: MixerSlotHints;
  solo: SoloCheck | null;     // notSolo → the capture is the full mix; nothing else in the result means anything
  score: number; verdict: string;
  tone: BandVerdict[];
  levelVsMix: number | null; levelTarget: number;
  dominates: { key: BandKey; label: string; range: string; share: number }[]; // % of the mix's energy in a band
  buried: { key: BandKey; label: string; range: string; share: number }[];
  issues: InstrumentIssue[];
  good: string[];
}

export interface SoloCheck { notSolo: boolean; shape: number; level: number }
/**
 * Was anything soloed? A soloed part has its own tone shape (a kick has almost
 * nothing above 5 kHz, a vocal almost nothing below 100 Hz) and sits several dB
 * under the mix. A capture whose band shape is within ~3 dB of the full mix and
 * whose level is within 6 dB of it is the full mix, not one instrument.
 */
export function soloCheck(c: Pick<InstrumentCapture, "bands" | "loudness">, mix: MixBands | null): SoloCheck | null {
  if (!mix) return null;
  const keys = BANDS.map(b => b.key).filter(k => mix.bands[k] > -100 && c.bands[k] > -100);
  if (keys.length < 6) return null;
  const tot = (r: Record<BandKey, number>) => db(keys.reduce((s, k) => s + Math.pow(10, r[k] / 10), 0));
  const ct = tot(c.bands), mt = tot(mix.bands);
  const shape = Math.sqrt(keys.reduce((s, k) => s + Math.pow((c.bands[k] - ct) - (mix.bands[k] - mt), 2), 0) / keys.length);
  const level = c.loudness - mix.loudness;
  return { notSolo: shape < 3 && level > -6, shape: r1(shape), level: r1(level) };
}

/** Judge one captured instrument against its typical sound, the genre and the full mix. */
export function analyseInstrument(c: InstrumentCapture, genreId: string, mix: MixBands | null): InstrumentResult {
  const def = instrumentById(c.type);
  const hints = mixerSlotHints(def.slot, def.section);
  const g = genreById(genreId || "other");
  const issues: InstrumentIssue[] = [];
  const good: string[] = [];
  const tone: BandVerdict[] = [];
  let toneScore = 10;

  if (def.curve) {
    // genre tilt: bass-heavy genres want more low end on low instruments, bright genres more top on high ones
    const tgt = normalise(def.curve);
    const lowW: Partial<Record<BandKey, number>> = { sub: 0.8, low: 1, bass: 0.6 }, highW: Partial<Record<BandKey, number>> = { presence: 0.3, brilliance: 0.7, air: 1 };
    for (const b of BANDS) tgt[b.key] += (lowW[b.key] ?? 0) * g.master.lowTilt * 0.6 + (highW[b.key] ?? 0) * g.master.highTilt * 0.6;
    const keys = BANDS.map(b => b.key);
    const align = (def.home.length ? def.home : keys).filter(k => !c.unsure?.includes(k));
    const offs = align.map(k => c.share[k] - tgt[k]).sort((a, b) => a - b);
    const off = offs[offs.length >> 1];
    let sq = 0, n = 0;
    for (const b of BANDS) {
      const mine = Math.max(-70, c.share[b.key]) - off, target = tgt[b.key], d = mine - target;
      const home = def.home.includes(b.key), clean = def.clean.includes(b.key);
      // tolerance: tight where it must speak, loose where it barely plays, one-sided where it should stay clean
      const tol = home ? 3.5 : clean ? 5 : 4.5;
      const status: BandVerdict["status"] = c.unsure?.includes(b.key) ? "unsure" : d > tol ? "over" : d < -tol && !clean && target > -30 ? "lacking" : "good";
      tone.push({ key: b.key, label: b.label, range: RANGE[b.key], mine: r1(mine), target: r1(target), diff: r1(d), status, home, clean });
      if (status === "unsure") continue;
      const ex = status === "good" ? 0 : Math.abs(d) - tol;
      sq += ex * ex * (home ? 1.4 : 1); n += home ? 1.4 : 1;
    }
    toneScore = n ? 10 * Math.exp(-Math.sqrt(sq / n) / 4.5) : 10;
    const over = tone.filter(t => t.status === "over").sort((a, b) => b.diff - a.diff);
    const lack = tone.filter(t => t.status === "lacking" && t.home).sort((a, b) => a.diff - b.diff);
    for (const t of over.slice(0, 3)) {
      const clean = t.clean || t.target < -28;
      const muddy = t.key === "mud" || t.key === "lowmid";
      const harsh = t.key === "uppermid" || t.key === "presence";
      issues.push({
        severity: t.diff > 8 ? "high" : t.diff > 5 ? "medium" : "low",
        title: clean ? `Unwanted ${t.label.toLowerCase()} (${t.range})` : `Too much ${t.label.toLowerCase()} (${t.range}) ${f1(t.diff)} dB`,
        detail: clean
          ? `${def.label} shouldn't carry much here — it only adds ${muddy ? "mud" : t.key === "sub" || t.key === "low" ? "rumble that eats headroom" : "clutter"} and masks the parts that live there.`
          : muddy ? "This is where mixes get muddy and boxy — the most common reason a mix sounds small."
          : harsh ? "Too much here sounds harsh and tiring, especially on earbuds and phones."
          : `It sticks out ${f1(t.diff)} dB more than typical ${def.label.toLowerCase()} sounds.`,
        fix: t.key === "sub" || t.key === "low" || (clean && BANDS.findIndex(b => b.key === t.key) <= 3)
          ? `High-pass the ${def.label.toLowerCase()} at about ${hpfFor(def, hints, t.key)} Hz (12 dB/oct).`
          : `EQ: bell ${f1(-Math.min(6, t.diff - 1.5))} dB at ~${FREQ[t.key]}, Q ${muddy ? "1.5" : "1.2"}${muddy ? " — sweep it to find the boxiest spot" : ""}.`,
      });
    }
    for (const t of lack.slice(0, 2)) {
      issues.push({
        severity: t.diff < -8 ? "high" : "medium",
        title: `Lacking ${t.label.toLowerCase()} (${t.range}) ${f1(t.diff)} dB`,
        detail: def.role[t.key] ? `On a ${def.label.toLowerCase()} this range is the ${def.role[t.key]}.` : `Typical ${def.label.toLowerCase()} sounds have more here.`,
        fix: t.diff < -9
          ? `More than EQ can fix well — choose a different sample / patch / mic position, or layer one that has it. Then EQ the rest: ${f1(Math.min(4, -t.diff - 2))} dB at ~${FREQ[t.key]}.`
          : `EQ: ${t.key === "air" || t.key === "brilliance" ? "high shelf" : "bell"} ${f1(Math.min(5, -t.diff - 1.5))} dB at ~${FREQ[t.key]}${def.transient && t.key === "presence" ? ", or a transient shaper on the attack" : ""}.`,
      });
    }
    if (!over.length && !lack.length) good.push(`Tone is right for a ${def.label.toLowerCase()} — every band is where it should be.`);
  }

  // attack / dynamics
  let dynScore = 10;
  if (def.transient) {
    if (c.crest < 9) { dynScore = 5; issues.push({ severity: "high", title: "The attack is squashed", detail: `Peak-to-average is only ${c.crest.toFixed(1)} dB — a ${def.label.toLowerCase()} needs its hit to punch through.`, fix: "Back off the compression (slower attack, 20–30 ms) or add a transient shaper (+3 dB attack)." }); }
    else if (c.crest < 11) { dynScore = 7.5; issues.push({ severity: "low", title: "Attack could be sharper", detail: `Peak-to-average ${c.crest.toFixed(1)} dB.`, fix: "Lengthen the compressor attack a little, or add 2 dB of attack with a transient shaper." }); }
    else good.push("Keeps its attack.");
  } else if (c.crest > 20 && def.id !== "fx") {
    dynScore = 7; issues.push({ severity: "medium", title: "Very uneven level", detail: `Peaks jump ${c.crest.toFixed(1)} dB above the average — it will poke out and disappear.`, fix: def.section === "vocals" ? "Compress 3:1 (fast attack, ~4–6 dB reduction) and ride the loud words down with clip gain." : "Compress 2–3:1 with a medium attack, about 3–4 dB of reduction." });
  }

  // stereo
  let stScore = 10;
  if (hints.centred || ["kick", "sub808", "bass", "snare", "leadvox"].includes(def.id)) {
    if (!c.lowMonoOk || c.width > -12) { stScore = 6; issues.push({ severity: def.id === "kick" || def.id === "sub808" || def.id === "bass" ? "high" : "medium", title: "Should be centred", detail: `Side/mid ${c.width.toFixed(1)} dB — the ${def.label.toLowerCase()} anchors the mix and should sit in the middle${!c.lowMonoOk ? ", and there's stereo energy under 120 Hz" : ""}.`, fix: "Set its Width to 0% (mono) or pan it centre; keep any stereo FX on a send, high-passed above 200 Hz." }); }
    else good.push("Centred, as it should be.");
  } else if (hints.wide && c.width < -22) {
    stScore = 8; issues.push({ severity: "low", title: "Narrow for a bed sound", detail: `Side/mid ${c.width.toFixed(1)} dB.`, fix: "Raise Width to 130–150% or use a stereo patch, so it wraps around the lead instead of sitting on it." });
  }

  // level vs the full mix + where it dominates / gets buried
  let levelVsMix: number | null = null, lvScore = 10;
  const dominates: InstrumentResult["dominates"] = [], buried: InstrumentResult["buried"] = [];
  if (mix) {
    levelVsMix = r1(c.loudness - mix.loudness);
    const tgt = hints.levelVsMix;
    const d = levelVsMix - tgt;
    if (Math.abs(d) > 4 && def.id !== "fx") {
      lvScore = Math.max(4, 10 - (Math.abs(d) - 4) * 1.2);
      issues.push({ severity: Math.abs(d) > 7 ? "high" : "medium", title: d > 0 ? `Loud in the mix (${f1(d)} dB over the usual balance)` : `Quiet in the mix (${f1(d)} dB under the usual balance)`,
        detail: `Soloed it reads ${levelVsMix > 0 ? "+" : ""}${levelVsMix} dB against the full mix; our mixing engine puts a ${def.section === "vocals" ? "vocal" : def.section === "drums" ? "drum" : "music"} part about ${tgt} dB.`,
        fix: `Fader ${f1(-d * 0.7)} dB to start, then judge by ear in context.` });
    }
    for (const b of BANDS) {
      if (c.unsure?.includes(b.key)) continue;
      const s = Math.pow(10, (c.bands[b.key] - mix.bands[b.key]) / 10);
      if (!Number.isFinite(s) || mix.bands[b.key] < -100) continue;
      const share = Math.min(1, s);
      // only bands that are a real part of this sound (≥ 1 % of its energy) can be "overpowering"
      if (share > 0.6 && c.share[b.key] > -20 && !def.home.includes(b.key) && def.curve && b.key !== "sub") dominates.push({ key: b.key, label: b.label, range: RANGE[b.key], share: Math.round(share * 100) });
      if (share < 0.08 && def.home.includes(b.key)) buried.push({ key: b.key, label: b.label, range: RANGE[b.key], share: Math.round(share * 100) });
    }
    for (const x of dominates.slice(0, 2)) issues.push({ severity: "medium", title: `Overpowers the mix in ${x.label.toLowerCase()} (${x.range})`, detail: `About ${x.share}% of everything the mix has there comes from this ${def.label.toLowerCase()} — it isn't its job, so it covers the parts that need that range.`, fix: `EQ −2 to −4 dB at ~${FREQ[x.key]} on the ${def.label.toLowerCase()}.` });
    for (const x of buried.slice(0, 2)) issues.push({ severity: "medium", title: `Buried in ${x.label.toLowerCase()} (${x.range})`, detail: `Only ~${x.share}% of the mix's ${x.label.toLowerCase()} is this ${def.label.toLowerCase()}${def.role[x.key] ? ` — that's its ${def.role[x.key]}` : ""}; other parts are covering it.`, fix: `Cut 2–3 dB at ~${FREQ[x.key]} on the parts that fight it (see "Who fights whom"), or boost it there 2 dB.` });
  }

  const solo = c.from === "mix" ? null : soloCheck(c, mix);
  if (c.from !== "mix" && (solo?.notSolo || (c.notSolo && !solo))) {
    const why = solo ? `Its tone shape is within ${solo.shape} dB of your full mix and it reads ${solo.level > 0 ? "+" : ""}${solo.level} dB against it — a soloed ${def.label.toLowerCase()} would look nothing like the mix and sit several dB under it.` : "When it was captured it matched your full mix.";
    return { def, hints, solo: solo ?? { notSolo: true, shape: 0, level: 0 }, score: 0, verdict: "Can't judge — this capture is the whole mix", tone, levelVsMix, levelTarget: hints.levelVsMix, dominates: [], buried: [],
      issues: [{ severity: "high", title: "Nothing was soloed", detail: why, fix: `In your DAW, solo only the ${def.label.toLowerCase()} track (Pro Tools: click its S button), check that only it plays, then press Capture again.` }], good: [] };
  }
  const score = r1(0.55 * toneScore + 0.15 * dynScore + 0.15 * stScore + 0.15 * lvScore);
  const verdict = score >= 8.5 ? "Great sound for the job" : score >= 7 ? "Good — a couple of tweaks" : score >= 5 ? "Needs work" : "Wrong sound for the job — consider a different sample or patch";
  const rank = { high: 0, medium: 1, low: 2 };
  return { def, hints, solo, score, verdict, tone, levelVsMix, levelTarget: hints.levelVsMix, dominates, buried, issues: issues.sort((a, b) => rank[a.severity] - rank[b.severity]), good };
}

function hpfFor(def: InstrumentDef, hints: MixerSlotHints, key: BandKey): number {
  const edge: Partial<Record<BandKey, number>> = { sub: 40, low: 80, bass: 160, lowmid: 320 };
  return Math.round(Math.max(hints.hpfHz, (edge[key] ?? 80) * (def.id === "kick" || def.id === "sub808" ? 0.6 : 0.9)));
}

/** Pairs of instruments that both carry a lot in the same band, where at least one of them belongs there. */
export function maskingPairs(caps: InstrumentCapture[]): { a: string; b: string; key: BandKey; label: string; range: string; fix: string }[] {
  caps = caps.filter(c => !c.notSolo);
  const out: { a: string; b: string; key: BandKey; label: string; range: string; fix: string; w: number }[] = [];
  const name = (c: InstrumentCapture) => c.name || instrumentById(c.type).label;
  for (let i = 0; i < caps.length; i++) for (let j = i + 1; j < caps.length; j++) {
    const A = caps[i], B = caps[j], da = instrumentById(A.type), dbb = instrumentById(B.type);
    if (A.type === B.type && name(A) === name(B)) continue; // the same part captured twice (e.g. soloed and picked out)
    for (const b of BANDS) {
      const la = A.bands[b.key], lb = B.bands[b.key];
      if (Math.abs(la - lb) > 6) continue;                // one clearly wins — no fight
      if (A.share[b.key] < -12 || B.share[b.key] < -12) continue; // not a big part of either sound
      const homeA = da.home.includes(b.key), homeB = dbb.home.includes(b.key);
      if (!homeA && !homeB) continue;
      const keep = homeA && !homeB ? A : homeB && !homeA ? B : (instrumentById(A.type).section === "vocals" ? A : la >= lb ? A : B);
      const give = keep === A ? B : A;
      out.push({ a: name(A), b: name(B), key: b.key, label: b.label, range: RANGE[b.key], w: -Math.abs(la - lb),
        fix: `Let the ${name(keep).toLowerCase()} own ${RANGE[b.key]}: cut 2–3 dB at ~${FREQ[b.key]} on the ${name(give).toLowerCase()}${b.key === "low" || b.key === "sub" || b.key === "bass" ? ", or sidechain it to duck 2–3 dB when the other hits" : ""}.` });
    }
  }
  return out.sort((x, y) => y.w - x.w).slice(0, 8).map(({ w: _w, ...r }) => { void _w; return r; });
}

// ── band by band: what's wrong in the mix there, who causes it, and the one move to make ──
export interface BandPart { id: string; name: string; type: InstrumentId; share: number; status: BandVerdict["status"]; diff: number; home: boolean }
export type FixKind = "cut" | "boost" | "replace" | "pan" | "level" | "sidechain" | "add";
export interface BandNote { severity: InstrumentIssue["severity"]; who: string; title: string; fix: string; kind: FixKind }
export interface BandRow {
  key: BandKey; label: string; range: string; freq: string;
  /** the mix in this band against the genre standard: dB off (aligned on the mids), 0 = inside the tolerance */
  mix: { off: number; status: "good" | "over" | "lacking" };
  /** what to do first in this band (null = nothing) */
  action: BandNote | null;
  parts: BandPart[]; notes: BandNote[];
}
const kindOf = (fix: string): FixKind =>
  /different sample|different patch|replace|layer one/i.test(fix) ? "replace" : /width|pan|centre|mono/i.test(fix) ? "pan" : /sidechain|duck/i.test(fix) ? "sidechain"
  : /fader/i.test(fix) ? "level" : /\+\d|boost|raise/i.test(fix) ? "boost" : "cut";

/**
 * Every band of the whole mix: how the mix stands there against the genre
 * standard, each part's share of it and whether the part is right for that band,
 * the cause when the band is off, and the fixes that belong to the band.
 */
export function bandMap(caps: InstrumentCapture[], results: InstrumentResult[], mix: MixBands, genreId: string): BandRow[] {
  const name = (c: InstrumentCapture) => c.name || instrumentById(c.type).label;
  const pairs = maskingPairs(caps);
  // absolute band levels and band shares differ by one constant, which bandGaps removes (aligned on the mids)
  const gaps = bandGaps({ bands: mix.bands } as TrackProfile, standardsFor(genreId || "other"));
  const rank = { high: 0, medium: 1, low: 2 };
  return BANDS.map(b => {
    // a band another drum leaks into isn't this part's: it isn't counted (no double counting) and is never blamed
    const raw = caps.map(c => (c.unsure?.includes(b.key) ? 0 : Math.pow(10, (c.bands[b.key] - mix.bands[b.key]) / 10)));
    const tot = raw.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
    const parts: BandPart[] = caps.map((c, i) => {
      const t = results[i].tone.find(x => x.key === b.key);
      const share = tot > 1 ? raw[i] / tot : raw[i]; // the stems don't add up exactly: scale them to the mix when they overshoot
      return { id: c.id, name: name(c), type: c.type, share: Math.round((Number.isFinite(share) ? share : 0) * 100), status: t?.status ?? "good", diff: t?.diff ?? 0, home: t?.home ?? false };
    }).filter(p => p.share >= 3).sort((x, y) => y.share - x.share);

    // the mix here
    const g = gaps.find(x => x.key === b.key)!;
    const d = g.mine - g.target, off = Math.abs(d) <= g.tol ? 0 : r1(d - Math.sign(d) * g.tol);
    const mixSt: BandRow["mix"]["status"] = off > 0 ? "over" : off < 0 ? "lacking" : "good";

    // each part's own problems in this band + clashes
    const notes: BandNote[] = [];
    caps.forEach((c, i) => {
      for (const iss of results[i].issues) if (iss.title.includes(`(${RANGE[b.key]})`)) notes.push({ severity: iss.severity, who: name(c), title: iss.title.replace(` (${RANGE[b.key]})`, ""), fix: iss.fix, kind: kindOf(iss.fix) });
    });
    for (const p of pairs.filter(p => p.key === b.key)) notes.push({ severity: "medium", who: `${p.a} + ${p.b}`, title: `Both fill ${p.label.toLowerCase()} — they mask each other`, fix: p.fix, kind: /sidechain/i.test(p.fix) ? "sidechain" : "cut" });
    notes.sort((x, y) => rank[x.severity] - rank[y.severity]);

    // the cause of a mix problem here, and the one move to make first
    let action: BandNote | null = null;
    const amt = Math.min(6, Math.max(1.5, Math.round(Math.abs(off) * 2) / 2));
    const sev = (v: number): BandNote["severity"] => (Math.abs(v) > 4 ? "high" : Math.abs(v) > 2 ? "medium" : "low");
    if (mixSt === "over") {
      // the part whose cut lowers this band most: its share, weighted up when it's over a typical one, down when the band is its job
      const pull = (p: BandPart) => p.share * (p.status === "over" ? 1.5 : 1) * (p.home ? 0.7 : 1);
      const cause = [...parts].sort((x, y) => pull(y) - pull(x))[0];
      if (cause) action = {
        severity: sev(off), who: cause.name, kind: notes.find(n => n.who === cause.name && n.kind === "replace") ? "replace" : "cut",
        title: `Mix ${f1(off)} dB too much here — ${cause.name} is ${cause.share}% of it${cause.status === "over" ? ` and ${f1(cause.diff)} dB over a typical ${cause.name.toLowerCase()}` : !cause.home ? " (not its job)" : ""}`,
        fix: notes.find(n => n.who === cause.name && n.kind === "replace")?.fix ?? `EQ on the ${cause.name.toLowerCase()}: bell −${amt.toFixed(1)} dB at ~${FREQ[b.key]}, Q 1.2${cause.home ? " — or pull its fader down 1 dB if the whole part is too loud" : ""}.`,
      };
    } else if (mixSt === "lacking") {
      const owner = parts.find(p => p.home) ?? null;
      const homeIds = INSTRUMENTS.filter(i => i.home.includes(b.key)).map(i => i.label.toLowerCase());
      action = owner ? {
        severity: sev(off), who: owner.name, kind: owner.status === "lacking" && owner.diff < -9 ? "replace" : "boost",
        title: `Mix ${f1(off)} dB short here — ${owner.name} owns this band${owner.status === "lacking" ? ` but is ${f1(owner.diff)} dB under a typical one` : ""}`,
        fix: owner.status === "lacking" && owner.diff < -9
          ? `More than EQ can fix: choose a ${owner.name.toLowerCase()} sample / patch with more ${b.label.toLowerCase()}, or layer one that has it.`
          : `EQ on the ${owner.name.toLowerCase()}: bell +${amt.toFixed(1)} dB at ~${FREQ[b.key]}${parts.some(p => p !== owner && p.share >= 30) ? `, and cut 2 dB there on ${parts.find(p => p !== owner && p.share >= 30)!.name.toLowerCase()} so it can come through` : ""}.`,
      } : {
        severity: sev(off), who: "Mix", kind: "add",
        title: `Mix ${f1(off)} dB short here — no part in this capture plays this band's role`,
        fix: `Something that lives here is missing or very quiet (${homeIds.slice(0, 3).join(", ")}). Bring it up, or add a part / layer that fills ${RANGE[b.key]}.`,
      };
    } else if (notes.length) action = notes[0];
    if (action && action === notes[0]) notes.shift();
    return { key: b.key, label: b.label, range: RANGE[b.key], freq: FREQ[b.key], mix: { off, status: mixSt }, action, parts, notes };
  });
}

/** The quickest way through: the most important move of each band, worst first. */
export function fixList(rows: BandRow[], max = 6): (BandNote & { band: string; range: string })[] {
  const rank = { high: 0, medium: 1, low: 2 };
  return rows.filter(r => r.action).map(r => ({ ...r.action!, band: r.label, range: r.range, w: rank[r.action!.severity] * 100 - Math.abs(r.mix.off) }))
    .sort((a, b) => a.w - b.w).slice(0, max).map(({ w: _w, ...x }) => { void _w; return x; });
}

// ── storage (per session) ──────────────────────────────────────────────────
const KEY = (session: string) => `nokashi-instruments-v1:${session || "default"}`;
export function loadCaptures(session: string): InstrumentCapture[] {
  try { const raw = localStorage.getItem(KEY(session)); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
export function saveCaptures(session: string, caps: InstrumentCapture[]) {
  try { localStorage.setItem(KEY(session), JSON.stringify(caps)); } catch { /* quota */ }
}

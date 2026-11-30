/**
 * Aura Mixer — src/intelligence/mixer/index.ts
 * V3 — Bug fixes + industry-standard summing, loudness & width handling
 *
 * Changes from V2:
 *   [FIX] Double-mirror pan bug — explicitly-mapped even-index slots (guitar_2,
 *         backing_2, synth_2 …) no longer get flipped to the wrong side.
 *   [FIX] Render length computed in SECONDS, not frames — mixed-sample-rate
 *         stems (48k uploads into a 44.1k context) no longer truncate/pad.
 *   [FIX] mix_role checked explicitly — unset/unknown roles are neutral,
 *         they no longer silently receive the -1dB "supporting" penalty.
 *   [FIX] Dead LPF routing branch removed.
 *   [FIX] HPF is now a single 12dB/oct Butterworth (V2 accidentally built a
 *         24dB/oct Linkwitz-Riley that bit ~-6dB at the stated cutoff).
 *   [NEW] Per-section summing compensation — N stems matched individually to
 *         a section target sum ~10·log10(N) dB louder than intended. Without
 *         this, 5 instrument stems overpower the lead vocal.
 *   [NEW] true_peak ceiling — LUFS matching can no longer push an already-hot
 *         stem into inter-sample clipping (which previously forced the whole
 *         mix down during normalization).
 *   [NEW] Final loudness trim — rendered mix is measured (gated-RMS
 *         approximation of integrated loudness) and trimmed toward -20 LUFS
 *         so auraMaster receives a consistent pre-master level every time.
 *   [NEW] Stereo width is now actually implemented — M/S widener for stereo
 *         bed elements (tanpura, pads, choir…), light Haas spread for mono
 *         bed sources. V2 only promised this in comments.
 *   [NEW] Wide stereo stems (stereo_width > 60) bypass StereoPanner to avoid
 *         collapsing their image (StereoPanner attenuates one channel).
 *   [NEW] "Supporting" duplicates of the same instrument get pushed wider
 *         (pan ×1.3) and a slightly higher HPF (×1.2) so they separate from
 *         the "main" instance instead of just being quieter.
 *
 * Pipeline position (unchanged):
 *   analyzeStem() per stem
 *       ↓
 *   runAutoMix() — decode AudioBuffers
 *       ↓
 *   mixStems() ← THIS FILE
 *       ↓
 *   auraMaster()
 *
 * Drop-in replacement — same exported signature.
 *
 * V4 (DAW integration + industry loudness):
 *   [FIX] Stem and mix loudness now measured with our BS.1770 engine
 *         (K-weighting + gating) straight from the audio, not the old
 *         un-weighted RMS approximation or stale database numbers.
 *   [FIX] Output safety is TRUE-PEAK (≤ −2 dBTP into mastering), not
 *         sample peak — inter-sample overs no longer slip through.
 *   [NEW] Every decision (fader, pan, HPF/LPF, width) is returned as DAW
 *         channel settings and rendered through the shared DAW graph, so
 *         the DAW opens exactly where the AI left off and plays it back
 *         identically. See mixStemsWithDecisions().
 *
 * V5 (genre intelligence — ../genre/profiles.ts):
 *   [NEW] The project's genre shapes the mix: section balance (vocal on top
 *         for pop/R&B/hip-hop, band-forward rock, kick-led EDM, speech-first
 *         podcast), slot emphasis (808, dhol, snare…), pan spread, low-end
 *         clearing, channel EQ (presence / air / mud), channel compression
 *         planned to a target gain reduction on THIS audio, reverb/delay sends
 *         with tempo-synced delay and genre reverb size.
 *   [NEW] Gain staging is measured AFTER the channel EQ + compressor (exact
 *         pre-fader render), so faders land where the genre intends.
 */
import { integratedLufs, truePeakDb as measureTruePeakDb } from "../loudness/bs1770";
import { renderPremix } from "../daw/graph";
import { simulateStrip } from "../dsp/stripSim";
import { defaultChannel, delayOf, reverbOf, withFx, type ChannelSettings, type DelayFeel, type DelayNote, type FxSettings } from "../daw/types";
import { planThreshold } from "../dsp/compressor";
import { resolveGenre, genreById, styleFor, delayMs, isBassSlot, isKickSlot, type GenreProfile } from "../genre/profiles";
import { trackEngine } from "@/lib/engineTelemetry";

// ─────────────────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────────────────

export interface MixerStemRecord {
  id?:             string;       // project_stems.id — keys the DAW channel
  section:         string;       // "drums"|"instruments"|"vocals"|"other"
  slot:            string;       // e.g. "kick","lead_vocal","tabla","harmonium"
  slot_index:      number;       // 1 = first instance, 2 = second, etc.
  mix_role:        string;       // "main" | "supporting" | "" — set by user
  integrated_lufs: number | null;
  true_peak:       number | null; // dBTP from analysis
  freq_sub:        number | null;
  freq_bass:       number | null;
  freq_low_mid:    number | null;
  freq_mid:        number | null;
  freq_high_mid:   number | null;
  freq_air:        number | null;
  stereo_width:    number | null; // 0–100%
  musical_key:     string | null;
  scale:           string | null;
}

/** Per-render context computed once from the full stem list. */
interface MixContext {
  /** Genre profile driving balance, tone, dynamics and space. */
  genre:           GenreProfile;
  /** How many stems share each section — used for summing compensation. */
  sectionCounts:   Record<string, number>;
  /** Slot bases that appear more than once (guitar, backing, tabla …). */
  duplicatedBases: Set<string>;
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTION TARGET LUFS
// Relative per-stem levels BEFORE summing compensation.
// Hierarchy: vocals > drums > instruments > bed. Unchanged from V2.
// ─────────────────────────────────────────────────────────────────────────────
const SECTION_TARGET_LUFS: Record<string, number> = {
  drums:       -18,
  instruments: -22,
  vocals:      -16,
  other:       -23,
};

// Pre-master loudness target for the FINAL summed mix.
// Industry practice: hand the mastering stage ~-18 to -23 LUFS with real
// peaks well under 0dBFS. We trim toward the middle of that window.
const PREMASTER_TARGET_LUFS = -20;
const PREMASTER_TRIM_LIMIT  = 6;     // never trim more than ±6dB
const OUTPUT_TP_CEILING_DB  = -2;    // dBTP headroom handed to auraMaster
const MIX_BUS_PAD_DB        = 20 * Math.log10(0.9); // V3 master pad, kept for level continuity

// ─────────────────────────────────────────────────────────────────────────────
// PAN MAP — WESTERN INSTRUMENTS (unchanged values from V2)
// ─────────────────────────────────────────────────────────────────────────────
const SLOT_PAN_WESTERN: Record<string, number> = {
  // ── DRUMS ──────────────────────────────────────────────────────────────
  kick:           0,
  snare:          0,
  hihat:          0.45,
  hi_hat:         0.45,
  overhead:       0,
  room:           0,
  clap:           0,
  percussion:     0.25,
  shaker:         0.35,
  tambourine:     -0.3,
  tom:            0.2,
  tom_1:          0.2,
  tom_2:          -0.2,
  floor_tom:      -0.45,
  ride:           -0.4,
  crash:          0.5,
  crash_1:        0.5,
  crash_2:        -0.4,

  // ── BASS & LOW INSTRUMENTS ─────────────────────────────────────────────
  bass:           0,
  sub_bass:       0,
  bass_guitar:    0,
  electric_bass:  0,

  // ── GUITARS ────────────────────────────────────────────────────────────
  guitar:         -0.55,
  guitar_1:       -0.55,
  guitar_2:       0.55,
  guitar_3:       -0.3,
  acoustic_guitar:-0.5,
  electric_guitar:-0.55,
  rhythm_guitar:  -0.6,
  lead_guitar:    0.6,

  // ── KEYBOARDS & PIANO ──────────────────────────────────────────────────
  piano:          0,
  piano_1:        -0.2,
  piano_2:        0.2,
  grand_piano:    0,
  electric_piano: 0.15,
  organ:          0,
  keys:           0,
  synth:          -0.35,
  synth_1:        -0.35,
  synth_2:        0.35,
  synth_3:        -0.5,
  pad:            0,
  arp:            0.4,
  strings:        0,
  strings_1:      -0.3,
  strings_2:      0.3,
  brass:          0.2,
  woodwind:       -0.2,

  // ── VOCALS ─────────────────────────────────────────────────────────────
  lead_vocal:     0,
  vocal:          0,
  lead:           0,
  backing:        -0.45,
  backing_1:      -0.45,
  backing_2:      0.45,
  backing_3:      -0.6,
  harmony:        -0.5,
  harmony_1:      -0.5,
  harmony_2:      0.5,
  adlibs:         0.35,
  choir:          0,
  bgv:            -0.45,

  // ── FX & OTHER ─────────────────────────────────────────────────────────
  fx:             0.3,
  fx_1:           -0.4,
  fx_2:           0.4,
  foley:          0.2,
  ambience:       0,
  drone:          0,
  misc:           0,
};

// ─────────────────────────────────────────────────────────────────────────────
// PAN MAP — INDIAN INSTRUMENTS (unchanged values from V2)
// ─────────────────────────────────────────────────────────────────────────────
const SLOT_PAN_INDIAN: Record<string, number> = {
  // ── PERCUSSION ─────────────────────────────────────────────────────────
  tabla:          0,
  tabla_1:        0,
  tabla_2:        0,
  dayan:          0.2,
  bayan:          -0.2,
  mridangam:      0,
  dholak:         0,
  dhol:           0,
  pakhawaj:       0,
  ghatam:         0.3,
  kanjira:        0.3,
  morsing:        0.4,
  morchang:       0.4,
  khol:           0,
  manjira:        -0.5,
  khartal:        0.5,
  chimta:         -0.35,

  // ── DRONE / HARMONIC BED ───────────────────────────────────────────────
  tanpura:        0,
  tamboura:       0,
  shruti_box:     0,
  swarmandal:     0,

  // ── MELODIC (LEAD) ─────────────────────────────────────────────────────
  sitar:          0.3,
  sarod:          0.3,
  surbahar:       0.25,
  veena:          0.25,
  santoor:        -0.3,
  sarangi:        -0.3,
  esraj:          -0.25,
  dilruba:        -0.25,
  violin:         -0.35,
  viola:          -0.2,
  cello:          0.15,

  // ── WIND ───────────────────────────────────────────────────────────────
  bansuri:        -0.4,
  flute:          -0.35,
  shehnai:        0.3,
  nadaswaram:     0.35,
  pungi:          0.4,

  // ── KEYBOARD/HARMONY ───────────────────────────────────────────────────
  harmonium:      -0.2,
  accordion:      -0.2,

  // ── VOCALS (Indian) ────────────────────────────────────────────────────
  khyal:          0,
  dhrupad:        0,
  thumri:         0,
  qawwali:        0,
  ghazal:         0,
  bhajan_vocal:   0,
  kirtan_lead:    0,
  kirtan_chorus:  0,

  // ── REGIONAL/FOLK ──────────────────────────────────────────────────────
  dholki:         0,
  nagara:         0,
  dhimay:         0.25,
  damru:          0.4,
  ektara:         -0.4,
  dotara:         -0.35,
  rabab:          0.3,
  rubab:          0.3,
};

// Merge — Indian slots override Western defaults where they overlap
const SLOT_PAN: Record<string, number> = {
  ...SLOT_PAN_WESTERN,
  ...SLOT_PAN_INDIAN,
};

// ─────────────────────────────────────────────────────────────────────────────
// HIGH-PASS FILTER CUTOFFS (Hz)
// Now applied as a SINGLE 12dB/oct Butterworth (Q=0.707) — the V2 cascade
// was effectively a 24dB/oct LR4 hitting -6dB at the stated cutoff, which
// bit noticeably higher than these numbers imply.
// ─────────────────────────────────────────────────────────────────────────────
const SLOT_HPF: Record<string, number> = {
  // Western drums
  kick:           20,
  snare:          80,
  hihat:          250,
  hi_hat:         250,
  overhead:       80,
  room:           60,
  clap:           200,
  percussion:     100,
  shaker:         300,
  tambourine:     350,
  tom:            60,
  tom_1:          60,
  tom_2:          50,
  floor_tom:      40,
  ride:           200,
  crash:          200,
  crash_1:        200,
  crash_2:        200,

  // Bass
  bass:           30,
  sub_bass:       20,
  bass_guitar:    30,

  // Guitars
  guitar:         80,
  guitar_1:       80,
  guitar_2:       80,
  guitar_3:       80,
  acoustic_guitar:100,
  electric_guitar:80,
  rhythm_guitar:  80,
  lead_guitar:    120,

  // Keys
  piano:          40,
  grand_piano:    40,
  electric_piano: 60,
  organ:          40,
  synth:          40,
  synth_1:        40,
  synth_2:        40,
  synth_3:        60,
  pad:            60,
  arp:            80,
  strings:        60,
  brass:          80,
  woodwind:       120,

  // Vocals
  lead_vocal:     80,
  vocal:          80,
  lead:           80,
  backing:        120,
  backing_1:      120,
  backing_2:      120,
  harmony:        120,
  harmony_1:      120,
  harmony_2:      120,
  adlibs:         150,
  choir:          100,
  bgv:            120,

  // FX
  fx:             60,
  fx_1:           60,
  fx_2:           80,
  foley:          80,
  ambience:       40,
  drone:          40,
  misc:           60,

  // ── Indian percussion ──────────────────────────────────────────────────
  tabla:          40,
  tabla_1:        40,
  tabla_2:        40,
  dayan:          100,
  bayan:          40,
  mridangam:      50,
  dholak:         50,
  dhol:           40,
  pakhawaj:       40,
  ghatam:         80,
  kanjira:        150,
  morsing:        200,    // [FIX] was missing — jaw harp, same range as morchang
  morchang:       200,
  manjira:        400,
  khartal:        350,
  chimta:         300,

  // Indian drone/bed
  tanpura:        60,
  tamboura:       60,
  shruti_box:     80,
  swarmandal:     80,

  // Indian melodic
  sitar:          100,
  sarod:          80,
  surbahar:       60,
  veena:          80,
  santoor:        100,
  sarangi:        80,
  esraj:          80,
  dilruba:        80,
  violin:         120,
  bansuri:        120,
  flute:          120,
  shehnai:        200,
  nadaswaram:     150,
  harmonium:      60,
  accordion:      80,

  // Indian vocals
  khyal:          100,
  dhrupad:        80,
  thumri:         100,
  qawwali:        100,
  ghazal:         100,
  bhajan_vocal:   100,
  kirtan_lead:    100,
  kirtan_chorus:  120,
};

// ─────────────────────────────────────────────────────────────────────────────
// LOW-PASS FILTER — specific low-only / bed instruments
// ─────────────────────────────────────────────────────────────────────────────
const SLOT_LPF: Record<string, number | null> = {
  sub_bass:    120,
  bass:        null,
  bass_guitar: null,
  tanpura:     8000,
  drone:       6000,
  ambience:    10000,
  pad:         null,
};

// ─────────────────────────────────────────────────────────────────────────────
// SLOT PRIORITY — gain precedence. Higher = more forward.
// Trim formula gives roughly -0.6dB (priority 1) … +0.75dB (priority 10).
// ─────────────────────────────────────────────────────────────────────────────
const SLOT_PRIORITY: Record<string, number> = {
  lead_vocal: 10, vocal: 10, lead: 10,
  khyal: 10, dhrupad: 10, thumri: 10, qawwali: 10, ghazal: 10,
  bhajan_vocal: 10, kirtan_lead: 10,
  kick: 8, snare: 8,
  tabla: 7, mridangam: 7, dholak: 7,
  bass: 7, bass_guitar: 7,
  guitar: 5, guitar_1: 5, guitar_2: 5,
  sitar: 6, sarod: 6, bansuri: 5, harmonium: 5,
  piano: 4, strings: 4,
  backing: 3, backing_1: 3, backing_2: 3,
  harmony: 3, harmony_1: 3, harmony_2: 3,
  tanpura: 2, tamboura: 2, shruti_box: 2, drone: 2, ambience: 1, pad: 2,
};

// ─────────────────────────────────────────────────────────────────────────────
// STEREO WIDTH — slots that should be rendered as a WIDE bed.
// V2 promised this in comments; V3 actually implements it.
//   - Stereo sources: M/S widener (side boost, mono-compatible fold-down)
//   - Mono sources:   light Haas spread (12ms, reduced level on delayed side)
// ─────────────────────────────────────────────────────────────────────────────
const WIDE_SLOTS = new Set([
  "tanpura", "tamboura", "shruti_box", "swarmandal",
  "pad", "choir", "kirtan_chorus", "strings", "ambience", "overhead",
]);
const WIDTH_SIDE_BOOST = 1.35;  // M/S side gain for wide stereo beds

// Slots forced to pan center regardless of anything else
const FORCE_CENTER = new Set(["tanpura", "tamboura", "shruti_box", "drone", "ambience"]);

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function slotBase(slot: string): string {
  return slot.replace(/_\d+$/, "");
}

function getSlotValue<T>(map: Record<string, T>, stem: MixerStemRecord, fallback: T): T {
  const base = slotBase(stem.slot);
  return map[stem.slot] ?? map[base] ?? fallback;
}

/** Build per-render context: section counts + duplicated slot bases. */
function buildMixContext(stems: MixerStemRecord[], genre: GenreProfile = genreById("other")): MixContext {
  const sectionCounts: Record<string, number> = {};
  const baseCounts:    Record<string, number> = {};

  for (const s of stems) {
    sectionCounts[s.section] = (sectionCounts[s.section] ?? 0) + 1;
    const b = slotBase(s.slot);
    baseCounts[b] = (baseCounts[b] ?? 0) + 1;
  }

  const duplicatedBases = new Set<string>(
    Object.keys(baseCounts).filter(b => baseCounts[b] > 1)
  );

  return { sectionCounts, duplicatedBases, genre };
}

/**
 * Gain for a stem, in dB. Order of operations:
 *   1. Match to section target LUFS (clamped ±18dB)
 *   2. Summing compensation: N stems in a section sum ~10·log10(N) dB hotter
 *      than one — subtract it so the SECTION lands at its target, not each stem.
 *      (10·log10 assumes uncorrelated sources — the accepted compromise for stems.)
 *   3. Priority fine-trim (±<1dB)
 *   4. mix_role: "main" +2dB, "supporting" -1dB, anything else NEUTRAL.
 *      [FIX] V2 penalized every unset role by -1dB.
 *   5. true_peak ceiling: never gain a stem so its true peak would exceed -1dBTP.
 *      [NEW] prevents one hot stem forcing the whole mix down at normalization.
 */
function gainDbForStem(stem: MixerStemRecord, ctx: MixContext): number {
  const targetLufs   = SECTION_TARGET_LUFS[stem.section] ?? -20;
  const measuredLufs = stem.integrated_lufs;

  let gainDb: number;
  if (measuredLufs == null || measuredLufs === 0) {
    gainDb = -1; // conservative fallback when analysis is missing
  } else {
    gainDb = targetLufs - measuredLufs;
    gainDb = Math.max(-18, Math.min(18, gainDb));
  }

  // 2. Summing compensation
  const n = ctx.sectionCounts[stem.section] ?? 1;
  if (n > 1) gainDb -= 10 * Math.log10(n);

  // 3. Priority trim
  const base = slotBase(stem.slot);
  const priority = SLOT_PRIORITY[stem.slot] ?? SLOT_PRIORITY[base] ?? 5;
  gainDb += ((priority - 5) / 10) * 1.5;

  // 4. mix_role — explicit values only
  if (stem.mix_role === "main") {
    gainDb += 2.0;
  } else if (stem.mix_role === "supporting") {
    gainDb -= 1.0;
  }
  // unset / unknown → neutral

  // 4b. genre balance (V5)
  const g = ctx.genre;
  gainDb += g.section[stem.section as keyof typeof g.section] ?? 0;
  gainDb += g.slot[base] ?? g.slot[stem.slot] ?? 0;

  // 5. true_peak ceiling (analysis reports dBTP)
  if (stem.true_peak != null && Number.isFinite(stem.true_peak)) {
    const ceiling = -1.0 - stem.true_peak; // max gain before exceeding -1dBTP
    gainDb = Math.min(gainDb, ceiling);
  }

  return gainDb;
}

/**
 * Pan position for a stem.
 * [FIX] Auto-mirroring now applies ONLY when the exact slot key was not in
 * the pan map — explicitly-mapped even slots (guitar_2 = +0.55, backing_2 =
 * +0.45 …) already encode their counterbalance and must not be flipped again.
 */
function panForStem(stem: MixerStemRecord, ctx: MixContext): number {
  const base = slotBase(stem.slot);
  const exactMatch = SLOT_PAN[stem.slot] !== undefined;
  let pan = getSlotValue(SLOT_PAN, stem, 0);

  // Auto-mirror ONLY for fallback (base-map) lookups on even instances
  if (!exactMatch && stem.slot_index > 1 && stem.slot_index % 2 === 0) {
    pan = -pan;
  }

  // Wide sources — pull pan toward center to avoid mono imaging issues
  if (stem.stereo_width != null && stem.stereo_width > 40) {
    const widthFactor = Math.min(1, (stem.stereo_width - 40) / 60);
    pan = pan * (1 - widthFactor * 0.6);
  }

  // Drone/bed special case: always center
  if (FORCE_CENTER.has(base)) pan = 0;

  // mix_role shaping:
  //   main       → anchor near center (80% pull)
  //   supporting → if it duplicates another instance of the SAME instrument,
  //                push it wider so it separates from the main instance
  if (stem.mix_role === "main") {
    pan = pan * 0.2;
  } else if (stem.mix_role === "supporting" && ctx.duplicatedBases.has(base)) {
    pan = pan * 1.3;
  }

  // genre pan spread (V5) — low end always stays centred
  if (!isBassSlot(base) && !isKickSlot(base)) pan *= ctx.genre.panSpread;
  else pan = 0;

  return Math.max(-1, Math.min(1, pan));
}

/**
 * HPF cutoff. Supporting duplicates get a slightly higher cutoff (×1.2) so
 * they stop fighting the main instance in the low-mids.
 */
function hpfForStem(stem: MixerStemRecord, ctx: MixContext): number {
  let hz = getSlotValue(SLOT_HPF, stem, 80);

  const base = slotBase(stem.slot);
  if (stem.mix_role === "supporting" && ctx.duplicatedBases.has(base)) {
    hz = Math.min(hz * 1.2, 400);
  }

  // Frequency-aware nudge: if low content is already minimal, clean up harder
  if (stem.freq_sub != null && stem.freq_sub < -48) {
    hz = Math.min(hz * 1.4, 200);
  }
  if (stem.freq_bass != null && stem.freq_bass < -42 && hz < 150) {
    hz = Math.min(hz * 1.3, 150);
  }

  // genre low-end clearing (V5): bass-driven genres clear more room under
  // non-bass parts; jazz / classical keep more natural low end.
  if (!isBassSlot(base) && !isKickSlot(base)) hz = Math.min(450, hz * ctx.genre.hpfClear);

  return Math.max(20, hz);
}

function lpfForStem(stem: MixerStemRecord): number | null {
  const base = slotBase(stem.slot);
  return SLOT_LPF[stem.slot] ?? SLOT_LPF[base] ?? null;
}

// Stereo width networks (M/S widener, Haas) now live in ../daw/graph.ts so
// the AI render and the live DAW share one implementation.

// ─────────────────────────────────────────────────────────────────────────────
// MAIN EXPORT
// ─────────────────────────────────────────────────────────────────────────────

function samplePeakDb(ch: Float32Array[]): number {
  let pk = 0;
  for (const d of ch) for (let i = 0; i < d.length; i++) { const a = d[i] < 0 ? -d[i] : d[i]; if (a > pk) pk = a; }
  return pk > 0 ? 20 * Math.log10(pk) : -120;
}

function bufferChannels(b: AudioBuffer): Float32Array[] {
  const out: Float32Array[] = [];
  for (let c = 0; c < b.numberOfChannels; c++) out.push(b.getChannelData(c));
  return out;
}

/** The AI's decision for one stem, expressed as DAW channel settings. */
async function planChannel(stem: MixerStemRecord, buffer: AudioBuffer, mixCtx: MixContext): Promise<ChannelSettings> {
  const chans = bufferChannels(buffer);
  const base = slotBase(stem.slot);
  const g = mixCtx.genre;
  const style = styleFor(g, stem.section, base);

  // 1. Tone + dynamics + space from the genre profile
  const ch: ChannelSettings = { ...defaultChannel() };
  const eq = { ...ch.eq };
  if (style.presence) { eq.midGain = style.presence; eq.midFreq = style.presenceHz ?? 3000; eq.midQ = 0.9; }
  if (style.air) { eq.highGain = style.air; eq.highFreq = style.airHz ?? 10000; }
  if (style.warmth) { eq.lowGain = style.warmth; eq.lowFreq = style.warmthHz ?? 120; }
  if (style.mud) { eq.lowMidGain = style.mud; eq.lowMidFreq = isBassSlot(base) ? 250 : 350; eq.lowMidQ = 1.2; }
  ch.eq = eq;
  ch.reverbSend = style.reverb ?? 0;
  ch.delaySend = style.delay ?? 0;
  // HPF/LPF placement first — the compressor should see the filtered signal
  ch.hpfHz = Math.round(hpfForStem(stem, mixCtx));
  ch.lpfHz = lpfForStem(stem);
  const filtered = simulateStrip(chans, buffer.sampleRate, ch); // comp still off
  if (style.comp && style.comp.gr > 0) {
    const c = { ratio: style.comp.ratio, attack: style.comp.attack, release: style.comp.release, knee: style.comp.knee ?? 6 };
    ch.comp = { on: true, ...c, makeup: 0, threshold: planThreshold(filtered, buffer.sampleRate, c, style.comp.gr) };
  }

  // 2. Measure what that processing does to the level (fast JS strip sim —
  //    same filter formulas as Web Audio, same compressor maths as nk-comp).
  //    Sample peak + 0.5 dB stands in for true peak; the limiter guards the rest.
  const processed = ch.comp.on ? simulateStrip(chans, buffer.sampleRate, ch) : filtered;
  const measured = integratedLufs(processed, buffer.sampleRate);
  const tp: number | null = samplePeakDb(processed) + 0.5;
  const rec: MixerStemRecord = { ...stem, integrated_lufs: Number.isFinite(measured) ? measured : stem.integrated_lufs, true_peak: tp };

  // 3. Placement
  const gainDb = gainDbForStem(rec, mixCtx);
  const pan = panForStem(rec, mixCtx);
  const hpfHz = ch.hpfHz;
  const lpfHz = ch.lpfHz;
  const isWideBed = WIDE_SLOTS.has(base);
  const isWideStereo = buffer.numberOfChannels >= 2 && stem.stereo_width != null && stem.stereo_width > 60;
  // Faders top out at +6 dB like a console: any extra boost moves to the input
  // trim (and the compressor threshold follows, so the result is identical).
  let fader = Math.round(gainDb * 10) / 10, trimDb = 0;
  if (fader > 6) {
    trimDb = Math.round((fader - 6) * 10) / 10; fader = 6;
    if (ch.comp.on) ch.comp = { ...ch.comp, threshold: Math.min(0, ch.comp.threshold + trimDb) };
  }
  return {
    ...ch,
    trimDb,
    gainDb: fader,
    pan: isWideBed || isWideStereo ? 0 : Math.round(pan * 100) / 100,
    hpfHz: Math.round(hpfHz),
    lpfHz,
    width: isWideBed ? "ms" : "normal",
    sideBoost: isWideBed ? WIDTH_SIDE_BOOST * (g.panSpread > 1 ? 1 + (g.panSpread - 1) * 0.5 : 1) : 1,
  };
}

export interface MixOptions { genre?: string | null; tempo?: number | null }

/** Genre FX returns (reverb size, tempo-synced delay). */
export function genreFx(genre: GenreProfile, tempo?: number | null): FxSettings {
  const legacy: FxSettings = { reverbSeconds: genre.fx.reverbSeconds, delayMs: delayMs(tempo, genre.fx.delayNote), delayFeedback: genre.fx.delayFeedback };
  // full plugin settings: the delay stays locked to the song's tempo with the genre's note value
  const n = genre.fx.delayNote, note = (n === "4" ? "1/4" : n === "16" ? "1/16" : "1/8") as DelayNote;
  const delay = { ...delayOf(legacy), ...(tempo && tempo > 0 ? { sync: true, bpm: Math.round(tempo * 100) / 100, note, feel: (n === "8d" ? "dotted" : "straight") as DelayFeel } : {}) };
  return withFx(legacy, { reverb: reverbOf(legacy), delay });
}

export interface MixDecisions {
  genre: GenreProfile;
  fx: FxSettings;
  premix: AudioBuffer;                       // stereo, ~−20 LUFS, ≤ −2 dBTP
  channels: Record<string, ChannelSettings>; // keyed by stem id (or "stem-<i>")
  busTrimDb: number;
  premixLufs: number;
}

/** Telemetry wrapper — see lib/engineTelemetry.ts (engine "mixing"). */
export function mixStemsWithDecisions(...args: Parameters<typeof mixStemsWithDecisionsImpl>) {
  return trackEngine("mixing", () => mixStemsWithDecisionsImpl(...args), { audioSec: args[0][0]?.duration });
}
/**
 * mixStemsWithDecisions — Aura Mixer V4. Plans every channel, renders through
 * the shared DAW graph, trims the bus to the pre-master target and returns
 * both the audio and the settings the DAW needs to reproduce it.
 */
async function mixStemsWithDecisionsImpl(
  buffers: AudioBuffer[], stems: MixerStemRecord[], sampleRate = 44100, opts: MixOptions = {},
): Promise<MixDecisions> {
  if (buffers.length === 0) throw new Error("[AuraMixer] No buffers provided.");
  if (buffers.length !== stems.length) throw new Error("[AuraMixer] Buffer/stem count mismatch.");

  const genre = resolveGenre(opts.genre);
  const fx = genreFx(genre, opts.tempo);
  const mixCtx = buildMixContext(stems, genre);
  console.log(`[AuraMixer V5] genre: ${genre.label}${opts.genre ? ` (from "${opts.genre}")` : ""}`);
  const channels: Record<string, ChannelSettings> = {};
  const tracks: { id: string; buffer: AudioBuffer }[] = [];
  // Plan every channel concurrently — each pre-fader render runs on its own
  // offline audio thread, so multi-core machines finish much faster.
  const planned = await Promise.all(buffers.map((b, i) => planChannel(stems[i], b, mixCtx)));
  for (let i = 0; i < buffers.length; i++) {
    const id = stems[i].id ?? `stem-${i}`;
    channels[id] = planned[i];
    const c = channels[id];
    console.log(`  [${stems[i].section}/${stems[i].slot}] gain=${c.gainDb}dB pan=${c.width !== "normal" ? "wide" : c.pan} HPF=${c.hpfHz}Hz${c.lpfHz ? ` LPF=${c.lpfHz}Hz` : ""}${c.comp.on ? ` comp ${c.comp.ratio}:1 @${c.comp.threshold}dB` : ""} rev=${c.reverbSend}`);
    tracks.push({ id, buffer: buffers[i] });
  }

  // Pass 1: render with only the V3 bus pad, then measure (BS.1770).
  const raw = await renderPremix(tracks, channels, MIX_BUS_PAD_DB, sampleRate, fx);
  const rawCh = bufferChannels(raw);
  const lufs = integratedLufs(rawCh, sampleRate);
  let trimDb = 0;
  if (Number.isFinite(lufs)) {
    trimDb = Math.max(-PREMASTER_TRIM_LIMIT, Math.min(PREMASTER_TRIM_LIMIT, PREMASTER_TARGET_LUFS - lufs));
  }
  // True-peak safety after the trim
  const tp = measureTruePeakDb(rawCh) + trimDb;
  if (tp > OUTPUT_TP_CEILING_DB) trimDb -= tp - OUTPUT_TP_CEILING_DB;

  const scale = Math.pow(10, trimDb / 20);
  for (const d of rawCh) for (let i = 0; i < d.length; i++) d[i] *= scale;
  const busTrimDb = Math.round((MIX_BUS_PAD_DB + trimDb) * 100) / 100;
  console.log(`[AuraMixer V4] premix ${lufs.toFixed(1)} LUFS → bus trim ${trimDb.toFixed(2)} dB (bus ${busTrimDb} dB)`);
  // NB: the scaled buffer equals a render at busTrimDb — the gain is linear —
  // so the DAW reproduces it exactly with master.busTrimDb = busTrimDb.
  return { genre, fx, premix: raw, channels, busTrimDb, premixLufs: Number.isFinite(lufs) ? lufs + trimDb : -Infinity };
}

/** Backwards-compatible entry point (audio only). */
export async function mixStems(buffers: AudioBuffer[], stems: MixerStemRecord[], sampleRate = 44100, opts: MixOptions = {}): Promise<AudioBuffer> {
  return (await mixStemsWithDecisions(buffers, stems, sampleRate, opts)).premix;
}

// ─────────────────────────────────────────────────────────────────────────────
// Per-instrument rules, for other engines (Mix Doctor's instrument check uses
// the same high-pass points, centring and level hierarchy as the auto-mix).
// ─────────────────────────────────────────────────────────────────────────────
const MIX_REF_LUFS = 10 * Math.log10(
  Math.pow(10, SECTION_TARGET_LUFS.drums / 10) + 2 * Math.pow(10, SECTION_TARGET_LUFS.instruments / 10) + Math.pow(10, SECTION_TARGET_LUFS.vocals / 10),
);
export interface MixerSlotHints {
  hpfHz: number;              // where the auto-mix high-passes this slot
  lpfHz: number | null;
  wide: boolean;              // rendered as a wide stereo bed
  centred: boolean;           // kept in the centre (low end, lead, kick, snare)
  priority: number;           // 1 … 10, how far forward it sits
  levelVsMix: number;         // dB the auto-mix places this section under the full mix
}
export function mixerSlotHints(slot: string, section: string): MixerSlotHints {
  const base = slotBase(slot);
  const centred = FORCE_CENTER.has(base) || isBassSlot(base) || isKickSlot(base) || /^(snare|lead_vocal|vocal|lead)$/.test(base);
  return {
    hpfHz: SLOT_HPF[slot] ?? SLOT_HPF[base] ?? 80,
    lpfHz: SLOT_LPF[slot] ?? SLOT_LPF[base] ?? null,
    wide: WIDE_SLOTS.has(base),
    centred,
    priority: SLOT_PRIORITY[slot] ?? SLOT_PRIORITY[base] ?? 5,
    levelVsMix: Math.round(((SECTION_TARGET_LUFS[section] ?? SECTION_TARGET_LUFS.other) - MIX_REF_LUFS) * 10) / 10,
  };
}

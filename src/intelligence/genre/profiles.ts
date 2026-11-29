/**
 * Genre intelligence — src/intelligence/genre/profiles.ts
 *
 * Every genre has a "feel and power": how loud the vocal sits, how hard the
 * low end hits, how much it is compressed, how wet it is, how bright/dark the
 * tonal balance is. These profiles turn that into numbers the AI mixer and
 * master apply, and that the DAW loads as real fader / EQ / comp / send values.
 *
 * Research basis (summarised; see claude/genre-engine.md in the project):
 *  • Tonal balance — long-term average spectra of commercial records fall
 *    ~5 dB/oct (100 Hz–4 kHz); hip-hop & electronic have extended low end and
 *    are the brightest; jazz & folk roll off the top (Pestana et al., AES 2013).
 *  • Dynamics — median LRA: classical 13.8, metal 11.2, jazz 10.6, rock 10.3,
 *    hip-hop 8.5, EDM 7.1, pop 6.4 LU (151-release study, 2026).
 *  • Commercial loudness medians: metal −8.4, EDM −8.7, rock −9.2, pop −9.5,
 *    R&B −9.6, hip-hop −9.7, gospel −9.9, jazz −12.8, score −12.9 LUFS
 *    (≈247k-track study, 2026). We still deliver −14 for streaming by default;
 *    the median is shown as an optional "genre loudness" target.
 *  • Vocal placement — pop/R&B/hip-hop vocal on top; rock vocal sits in the
 *    band; EDM vocal is often a texture.
 *  • Bus compression — ~2:1, slow attack (≈30 ms), musical release for glue;
 *    4:1 / faster release for punchy dance & rock; jazz/classical minimal.
 *  • Low end — kick & bass mono and centred, other parts high-passed to clear
 *    ~100–120 Hz in bass-driven genres.
 *  • Podcast — HPF 80–100 Hz, cut 300 Hz–1 kHz boxiness, steady compression,
 *    −16 LUFS / −1 dBTP.
 *  • Indian / devotional — warm vocal-forward balance, lush 2–3 s halls on
 *    vocals & melodic instruments, harmonium HPF ~100 Hz, tabla kept natural.
 */


export type Section = "drums" | "instruments" | "vocals" | "other";

export interface ChannelStyle {
  /** EQ moves (dB) on the channel's 3-band EQ */
  presence?: number;   // bell @ presenceHz
  presenceHz?: number;
  air?: number;        // high shelf
  airHz?: number;
  warmth?: number;     // low shelf (negative = cleaner)
  warmthHz?: number;
  mud?: number;        // bell cut in 250–500 Hz (uses the mid band if presence unused)
  /** compression: ratio/attack/release + intended average gain reduction (dB) */
  comp?: { ratio: number; attack: number; release: number; knee?: number; gr: number };
  reverb?: number;     // send 0…1
  delay?: number;      // send 0…1
}

export interface GenreProfile {
  id: string;
  label: string;
  aliases: string[];
  blurb: string;
  /** relative balance on top of the base section targets (dB) */
  section: Record<Section, number>;
  /** extra trims by slot base (kick, bass, 808, snare, tabla …) */
  slot: Record<string, number>;
  /** pan spread multiplier (1 = default map) */
  panSpread: number;
  /** high-pass multiplier for non-bass elements (clears the low end) */
  hpfClear: number;
  /** per-section channel styling */
  style: Partial<Record<Section | "lead_vocal" | "kick" | "bass" | "snare", ChannelStyle>>;
  /** FX returns */
  fx: { reverbSeconds: number; delayNote: "8d" | "8" | "4" | "16"; delayFeedback: number };
  master: {
    /** tonal reference relative to pink noise (dB) — + = more lows / highs expected */
    lowTilt: number; highTilt: number;
    clip: number;            // soft-clip threshold (1 = off)
    release: number;         // limiter release ms
    targetLUFS: number;      // our delivery default
    genreLUFS: number;       // commercial median (optional preset)
    ceiling: number;         // dBTP
    glue: { ratio: number; attack: number; release: number; gr: number } | null;
  };
}

const NEUTRAL_SECTION: Record<Section, number> = { drums: 0, instruments: 0, vocals: 0, other: 0 };

export const GENRES: GenreProfile[] = [
  {
    id: "pop", label: "Pop", aliases: ["pop", "top 40", "dance pop", "k-pop", "kpop", "indie pop", "synthpop", "bedroom pop"],
    blurb: "Vocal on top, polished and bright, tight dynamics.",
    section: { drums: 0.5, instruments: -0.5, vocals: 1.5, other: -0.5 }, slot: { kick: 0.5, snare: 0.5 },
    panSpread: 1.05, hpfClear: 1.15,
    style: {
      lead_vocal: { presence: 2, presenceHz: 3200, air: 2, airHz: 10000, comp: { ratio: 3, attack: 8, release: 90, gr: 4 }, reverb: 0.12, delay: 0.07 },
      vocals: { presence: 1, presenceHz: 3500, air: 1.5, comp: { ratio: 3, attack: 6, release: 80, gr: 3 }, reverb: 0.16 },
      drums: { comp: { ratio: 3, attack: 20, release: 100, gr: 2.5 }, reverb: 0.04 },
      bass: { comp: { ratio: 4, attack: 20, release: 120, gr: 3 } },
      instruments: { mud: -1, comp: { ratio: 2, attack: 25, release: 150, gr: 1.5 }, reverb: 0.08 },
      other: { reverb: 0.1 },
    },
    fx: { reverbSeconds: 1.8, delayNote: "8d", delayFeedback: 0.28 },
    master: { lowTilt: 1.5, highTilt: 1, clip: 0.93, release: 100, targetLUFS: -14, genreLUFS: -9.5, ceiling: -1, glue: { ratio: 2, attack: 30, release: 150, gr: 1.5 } },
  },
  {
    id: "hiphop", label: "Hip Hop", aliases: ["hip hop", "hip-hop", "hiphop", "rap", "trap", "drill", "boom bap", "grime", "desi hip hop"],
    blurb: "Kick & 808 forward, upfront dry vocal, bright top, deep mono low end.",
    section: { drums: 1.5, instruments: -1, vocals: 1.5, other: -1 }, slot: { kick: 1, "808": 1.5, bass: 1, snare: 0.5, hihat: -0.5 },
    panSpread: 0.9, hpfClear: 1.3,
    style: {
      lead_vocal: { presence: 2.5, presenceHz: 3000, air: 2, airHz: 11000, mud: -1.5, comp: { ratio: 4, attack: 5, release: 70, gr: 5 }, reverb: 0.05, delay: 0.06 },
      vocals: { presence: 1.5, comp: { ratio: 4, attack: 5, release: 70, gr: 4 }, reverb: 0.08, delay: 0.05 },
      kick: { comp: { ratio: 4, attack: 15, release: 80, gr: 3 } },
      bass: { warmth: 1, comp: { ratio: 4, attack: 15, release: 120, gr: 3 } },
      drums: { comp: { ratio: 3, attack: 15, release: 90, gr: 2.5 } },
      instruments: { mud: -1.5, reverb: 0.06 },
      other: { reverb: 0.06 },
    },
    fx: { reverbSeconds: 1.4, delayNote: "8", delayFeedback: 0.22 },
    master: { lowTilt: 3, highTilt: 1.2, clip: 0.9, release: 80, targetLUFS: -14, genreLUFS: -9.7, ceiling: -1, glue: { ratio: 2, attack: 30, release: 100, gr: 1.5 } },
  },
  {
    id: "rnb", label: "R&B / Soul", aliases: ["r&b", "rnb", "r and b", "soul", "neo soul", "neo-soul", "funk"],
    blurb: "Silky, warm, vocal-led with lush space and round low end.",
    section: { drums: 0.5, instruments: -0.5, vocals: 1.5, other: -0.5 }, slot: { kick: 0.5, bass: 0.5 },
    panSpread: 1.05, hpfClear: 1.15,
    style: {
      lead_vocal: { presence: 1.5, presenceHz: 3000, air: 2.5, airHz: 12000, comp: { ratio: 3, attack: 10, release: 100, gr: 4 }, reverb: 0.18, delay: 0.08 },
      vocals: { air: 1.5, comp: { ratio: 3, attack: 8, release: 90, gr: 3 }, reverb: 0.22 },
      bass: { warmth: 1, comp: { ratio: 3, attack: 25, release: 140, gr: 2.5 } },
      drums: { comp: { ratio: 2.5, attack: 25, release: 110, gr: 2 }, reverb: 0.05 },
      instruments: { mud: -1, reverb: 0.12 },
    },
    fx: { reverbSeconds: 2.2, delayNote: "8d", delayFeedback: 0.3 },
    master: { lowTilt: 2, highTilt: 0.5, clip: 0.94, release: 120, targetLUFS: -14, genreLUFS: -9.6, ceiling: -1, glue: { ratio: 2, attack: 30, release: 200, gr: 1.5 } },
  },
  {
    id: "edm", label: "EDM", aliases: ["edm", "electronic", "house", "techno", "dubstep", "trance", "dance", "drum and bass", "dnb", "future bass", "electro"],
    blurb: "Kick is king, wide synths, dense and loud, vocal as a texture.",
    section: { drums: 2, instruments: 0.5, vocals: -0.5, other: 0 }, slot: { kick: 1.5, bass: 0.5, snare: 0.5, clap: 0.5 },
    panSpread: 1.15, hpfClear: 1.35,
    style: {
      lead_vocal: { presence: 1.5, air: 2, comp: { ratio: 4, attack: 5, release: 60, gr: 4 }, reverb: 0.14, delay: 0.1 },
      vocals: { air: 1.5, comp: { ratio: 4, attack: 5, release: 60, gr: 3 }, reverb: 0.18, delay: 0.08 },
      kick: { comp: { ratio: 4, attack: 10, release: 60, gr: 2 } },
      bass: { comp: { ratio: 4, attack: 10, release: 80, gr: 3 } },
      drums: { comp: { ratio: 4, attack: 10, release: 60, gr: 3 } },
      instruments: { mud: -1.5, comp: { ratio: 2.5, attack: 15, release: 100, gr: 2 }, reverb: 0.1 },
      other: { reverb: 0.12 },
    },
    fx: { reverbSeconds: 2.4, delayNote: "8d", delayFeedback: 0.35 },
    master: { lowTilt: 3, highTilt: 1, clip: 0.89, release: 60, targetLUFS: -14, genreLUFS: -8.7, ceiling: -1, glue: { ratio: 4, attack: 10, release: 100, gr: 2 } },
  },
  {
    id: "rock", label: "Rock", aliases: ["rock", "alternative", "alt rock", "indie rock", "punk", "grunge", "pop rock", "hard rock"],
    blurb: "Band-forward: snare & guitars share the stage with the vocal, punchy and live.",
    section: { drums: 1, instruments: 0.5, vocals: -0.5, other: -1 }, slot: { snare: 1, kick: 0.5 },
    panSpread: 1.15, hpfClear: 1.1,
    style: {
      lead_vocal: { presence: 2, presenceHz: 2800, air: 1, comp: { ratio: 4, attack: 10, release: 100, gr: 5 }, reverb: 0.1, delay: 0.05 },
      vocals: { presence: 1, comp: { ratio: 4, attack: 10, release: 100, gr: 4 }, reverb: 0.12 },
      drums: { comp: { ratio: 4, attack: 15, release: 100, gr: 3 }, reverb: 0.08 },
      bass: { comp: { ratio: 4, attack: 20, release: 120, gr: 3.5 } },
      instruments: { mud: -1.5, comp: { ratio: 2.5, attack: 20, release: 120, gr: 2 }, reverb: 0.06 },
    },
    fx: { reverbSeconds: 1.6, delayNote: "8", delayFeedback: 0.25 },
    master: { lowTilt: 1, highTilt: 0, clip: 0.92, release: 120, targetLUFS: -14, genreLUFS: -9.2, ceiling: -1, glue: { ratio: 4, attack: 10, release: 300, gr: 2 } },
  },
  {
    id: "metal", label: "Metal", aliases: ["metal", "heavy metal", "metalcore", "death metal", "djent", "hardcore"],
    blurb: "Wall of guitars, tight kick, controlled low-mids, vocal nested in.",
    section: { drums: 1, instruments: 1, vocals: -1, other: -1.5 }, slot: { kick: 1, snare: 1 },
    panSpread: 1.2, hpfClear: 1.25,
    style: {
      lead_vocal: { presence: 2, presenceHz: 2500, comp: { ratio: 5, attack: 5, release: 80, gr: 6 }, reverb: 0.08 },
      vocals: { comp: { ratio: 5, attack: 5, release: 80, gr: 5 }, reverb: 0.1 },
      drums: { comp: { ratio: 4, attack: 8, release: 80, gr: 3.5 }, reverb: 0.05 },
      bass: { comp: { ratio: 6, attack: 10, release: 100, gr: 4 } },
      instruments: { mud: -2, comp: { ratio: 3, attack: 15, release: 100, gr: 2 } },
    },
    fx: { reverbSeconds: 1.5, delayNote: "8", delayFeedback: 0.2 },
    master: { lowTilt: 1, highTilt: 0.5, clip: 0.9, release: 90, targetLUFS: -14, genreLUFS: -8.4, ceiling: -1, glue: { ratio: 4, attack: 10, release: 300, gr: 2.5 } },
  },
  {
    id: "bollywood", label: "Bollywood / Indian Pop", aliases: ["bollywood", "indian pop", "filmi", "punjabi", "bhangra", "tollywood", "kollywood", "indie india", "sufi"],
    blurb: "Big emotional vocal up front, lush reverb & delay, rich strings, solid dhol/tabla groove.",
    section: { drums: 0.5, instruments: 0, vocals: 2, other: -0.5 }, slot: { dhol: 1, tabla: 0.5, kick: 0.5 },
    panSpread: 1.1, hpfClear: 1.15,
    style: {
      lead_vocal: { presence: 2, presenceHz: 3000, air: 2, mud: -1, comp: { ratio: 3, attack: 10, release: 100, gr: 4 }, reverb: 0.2, delay: 0.1 },
      vocals: { air: 1.5, comp: { ratio: 3, attack: 8, release: 90, gr: 3 }, reverb: 0.24, delay: 0.06 },
      drums: { comp: { ratio: 3, attack: 20, release: 100, gr: 2 }, reverb: 0.06 },
      instruments: { mud: -1, comp: { ratio: 2, attack: 25, release: 150, gr: 1.5 }, reverb: 0.16 },
      other: { reverb: 0.14 },
    },
    fx: { reverbSeconds: 2.4, delayNote: "8d", delayFeedback: 0.32 },
    master: { lowTilt: 1.5, highTilt: 0.5, clip: 0.94, release: 110, targetLUFS: -14, genreLUFS: -10, ceiling: -1, glue: { ratio: 2, attack: 30, release: 200, gr: 1.5 } },
  },
  {
    id: "devotional", label: "Devotional", aliases: ["devotional", "bhajan", "kirtan", "aarti", "gospel", "worship", "christian", "spiritual", "qawwali", "shabad", "mantra", "chant"],
    blurb: "Warm, intimate, vocal-led with a calm hall and gentle dynamics; drones kept steady.",
    section: { drums: -1, instruments: 0, vocals: 2, other: 0 }, slot: { tabla: -0.5, harmonium: 0.5, tanpura: -1 },
    panSpread: 1.05, hpfClear: 1.05,
    style: {
      lead_vocal: { presence: 1.5, presenceHz: 3000, air: 1.5, warmth: 0.5, comp: { ratio: 2.5, attack: 15, release: 150, gr: 3 }, reverb: 0.24, delay: 0.06 },
      vocals: { air: 1, comp: { ratio: 2.5, attack: 15, release: 150, gr: 2.5 }, reverb: 0.28 },
      drums: { comp: { ratio: 2, attack: 30, release: 150, gr: 1 }, reverb: 0.1 },
      instruments: { mud: -1, comp: { ratio: 2, attack: 30, release: 200, gr: 1 }, reverb: 0.2 },
      other: { reverb: 0.2 },
    },
    fx: { reverbSeconds: 2.8, delayNote: "4", delayFeedback: 0.25 },
    master: { lowTilt: 0.5, highTilt: -0.5, clip: 0.96, release: 180, targetLUFS: -14, genreLUFS: -9.9, ceiling: -1, glue: { ratio: 1.5, attack: 50, release: 300, gr: 1 } },
  },
  {
    id: "acoustic", label: "Acoustic / Folk / Country", aliases: ["acoustic", "folk", "country", "singer songwriter", "singer-songwriter", "unplugged", "americana", "ghazal"],
    blurb: "Natural and intimate, vocal and guitar centre stage, light touch.",
    section: { drums: -0.5, instruments: 0.5, vocals: 1.5, other: -1 }, slot: {},
    panSpread: 1.1, hpfClear: 1,
    style: {
      lead_vocal: { presence: 1.5, presenceHz: 3200, air: 1.5, comp: { ratio: 2.5, attack: 15, release: 120, gr: 3 }, reverb: 0.12 },
      vocals: { comp: { ratio: 2.5, attack: 15, release: 120, gr: 2 }, reverb: 0.14 },
      drums: { comp: { ratio: 2, attack: 30, release: 150, gr: 1 }, reverb: 0.08 },
      instruments: { mud: -1, comp: { ratio: 2, attack: 30, release: 200, gr: 1 }, reverb: 0.1 },
    },
    fx: { reverbSeconds: 1.8, delayNote: "8", delayFeedback: 0.2 },
    master: { lowTilt: 0, highTilt: -1, clip: 0.97, release: 160, targetLUFS: -14, genreLUFS: -10.6, ceiling: -1, glue: { ratio: 1.5, attack: 50, release: 250, gr: 1 } },
  },
  {
    id: "latin", label: "Latin / Afrobeats / Reggaeton", aliases: ["latin", "reggaeton", "afrobeats", "afrobeat", "amapiano", "dancehall", "reggae", "salsa", "bachata"],
    blurb: "Percussion and bass drive the groove, vocal bright on top, dense and loud.",
    section: { drums: 1.5, instruments: -0.5, vocals: 1, other: -0.5 }, slot: { kick: 1, bass: 1, percussion: 0.5 },
    panSpread: 1.1, hpfClear: 1.25,
    style: {
      lead_vocal: { presence: 2, air: 2, comp: { ratio: 4, attack: 6, release: 80, gr: 4 }, reverb: 0.1, delay: 0.08 },
      vocals: { air: 1.5, comp: { ratio: 3, attack: 6, release: 80, gr: 3 }, reverb: 0.12 },
      drums: { comp: { ratio: 3, attack: 15, release: 90, gr: 2.5 } },
      bass: { comp: { ratio: 4, attack: 15, release: 100, gr: 3 } },
      instruments: { mud: -1, reverb: 0.08 },
    },
    fx: { reverbSeconds: 1.6, delayNote: "8d", delayFeedback: 0.3 },
    master: { lowTilt: 2.5, highTilt: 0.8, clip: 0.91, release: 80, targetLUFS: -14, genreLUFS: -9.4, ceiling: -1, glue: { ratio: 2, attack: 20, release: 120, gr: 1.5 } },
  },
  {
    id: "lofi", label: "Lo-fi / Chill", aliases: ["lo-fi", "lofi", "lo fi", "chill", "chillhop", "ambient", "downtempo", "chillout"],
    blurb: "Warm, soft top end, relaxed dynamics, roomy and mellow.",
    section: { drums: 0, instruments: 0.5, vocals: 0, other: 0 }, slot: { hihat: -1 },
    panSpread: 1.1, hpfClear: 1.1,
    style: {
      lead_vocal: { air: 0.5, warmth: 0.5, comp: { ratio: 2.5, attack: 15, release: 150, gr: 3 }, reverb: 0.16 },
      vocals: { comp: { ratio: 2.5, attack: 15, release: 150, gr: 2 }, reverb: 0.18 },
      drums: { comp: { ratio: 3, attack: 25, release: 120, gr: 2 }, reverb: 0.08 },
      instruments: { mud: -0.5, reverb: 0.14 },
      other: { reverb: 0.16 },
    },
    fx: { reverbSeconds: 2.2, delayNote: "4", delayFeedback: 0.3 },
    master: { lowTilt: 1, highTilt: -3, clip: 0.95, release: 160, targetLUFS: -14, genreLUFS: -12, ceiling: -1, glue: { ratio: 2, attack: 30, release: 250, gr: 1.5 } },
  },
  {
    id: "jazz", label: "Jazz", aliases: ["jazz", "swing", "bebop", "blues", "big band", "bossa nova", "fusion jazz"],
    blurb: "Natural ensemble, preserved dynamics, room sound, minimal processing.",
    section: { drums: -0.5, instruments: 0.5, vocals: 0.5, other: 0 }, slot: { kick: -1 },
    panSpread: 1.2, hpfClear: 0.8,
    style: {
      lead_vocal: { presence: 1, air: 0.5, comp: { ratio: 2, attack: 20, release: 150, gr: 1.5 }, reverb: 0.12 },
      vocals: { comp: { ratio: 2, attack: 20, release: 150, gr: 1 }, reverb: 0.12 },
      drums: { reverb: 0.1 },
      bass: { comp: { ratio: 2, attack: 30, release: 200, gr: 1 } },
      instruments: { reverb: 0.1 },
      other: { reverb: 0.1 },
    },
    fx: { reverbSeconds: 1.6, delayNote: "8", delayFeedback: 0.15 },
    master: { lowTilt: 0, highTilt: -1.5, clip: 1, release: 250, targetLUFS: -14, genreLUFS: -12.8, ceiling: -1, glue: { ratio: 1.5, attack: 60, release: 400, gr: 0.5 } },
  },
  {
    id: "classical", label: "Classical", aliases: ["classical", "orchestral", "orchestra", "chamber", "opera", "piano solo", "carnatic", "hindustani", "indian classical"],
    blurb: "Hall sound, wide natural staging, full dynamics, no audible compression.",
    section: { drums: -1, instruments: 0.5, vocals: -0.5, other: 0 }, slot: {},
    panSpread: 1.25, hpfClear: 0.7,
    style: {
      lead_vocal: { air: 0.5, reverb: 0.2 },
      vocals: { reverb: 0.22 },
      drums: { reverb: 0.18 },
      instruments: { reverb: 0.18 },
      other: { reverb: 0.18 },
    },
    fx: { reverbSeconds: 2.8, delayNote: "4", delayFeedback: 0.1 },
    master: { lowTilt: -0.5, highTilt: -1.5, clip: 1, release: 400, targetLUFS: -14, genreLUFS: -12.2, ceiling: -1, glue: null },
  },
  {
    id: "film", label: "Film Score / Cinematic", aliases: ["film score", "film", "cinematic", "score", "soundtrack", "trailer", "epic", "bgm", "background score", "game music"],
    blurb: "Big, wide and deep: huge space, impactful lows, dynamics kept for drama.",
    section: { drums: 0.5, instruments: 0.5, vocals: -0.5, other: 0.5 }, slot: { percussion: 0.5 },
    panSpread: 1.25, hpfClear: 0.9,
    style: {
      lead_vocal: { air: 1, comp: { ratio: 2, attack: 20, release: 150, gr: 2 }, reverb: 0.22 },
      vocals: { reverb: 0.26 },
      drums: { comp: { ratio: 2, attack: 30, release: 150, gr: 1.5 }, reverb: 0.14 },
      instruments: { reverb: 0.2 },
      other: { reverb: 0.22 },
    },
    fx: { reverbSeconds: 3.2, delayNote: "4", delayFeedback: 0.3 },
    master: { lowTilt: 1, highTilt: -0.5, clip: 0.98, release: 300, targetLUFS: -14, genreLUFS: -12.9, ceiling: -1, glue: { ratio: 1.5, attack: 50, release: 400, gr: 1 } },
  },
  {
    id: "podcast", label: "Podcast / Spoken word", aliases: ["podcast", "spoken word", "voice over", "voiceover", "audiobook", "speech", "dialogue", "interview"],
    blurb: "Intelligibility first: voices clear and even, music well under, −16 LUFS.",
    section: { drums: -8, instruments: -8, vocals: 6, other: -8 }, slot: {},
    panSpread: 0.3, hpfClear: 1,
    style: {
      lead_vocal: { presence: 2, presenceHz: 3000, mud: -2.5, warmth: 0.5, warmthHz: 150, comp: { ratio: 3, attack: 10, release: 150, gr: 5 }, reverb: 0 },
      vocals: { presence: 2, presenceHz: 3000, mud: -2.5, comp: { ratio: 3, attack: 10, release: 150, gr: 5 }, reverb: 0 },
      instruments: { comp: { ratio: 2, attack: 30, release: 200, gr: 2 } },
    },
    fx: { reverbSeconds: 1.2, delayNote: "8", delayFeedback: 0.1 },
    master: { lowTilt: -4, highTilt: 0, clip: 0.97, release: 150, targetLUFS: -16, genreLUFS: -16, ceiling: -1, glue: { ratio: 2, attack: 20, release: 200, gr: 2 } },
  },
  {
    id: "other", label: "Other / Not sure", aliases: ["other", ""],
    blurb: "Balanced, neutral treatment — a safe starting point.",
    section: NEUTRAL_SECTION, slot: {}, panSpread: 1, hpfClear: 1,
    style: {
      lead_vocal: { presence: 1, air: 1, comp: { ratio: 3, attack: 10, release: 100, gr: 3 }, reverb: 0.1 },
      vocals: { comp: { ratio: 3, attack: 10, release: 100, gr: 2 }, reverb: 0.12 },
      drums: { comp: { ratio: 2.5, attack: 20, release: 100, gr: 1.5 } },
      instruments: { reverb: 0.08 },
    },
    fx: { reverbSeconds: 2, delayNote: "8d", delayFeedback: 0.25 },
    master: { lowTilt: 1, highTilt: 0, clip: 0.95, release: 120, targetLUFS: -14, genreLUFS: -10, ceiling: -1, glue: { ratio: 2, attack: 30, release: 200, gr: 1 } },
  },
];

/** Options for genre dropdowns (create pages, project edit, DAW). */
export const GENRE_OPTIONS: string[] = GENRES.filter(g => g.id !== "other").map(g => g.label).concat("Other");

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim();

/** Free text → profile ("Hip-Hop", "trap", "Bhajan", "Lo-fi" …). Defaults to Other. */
export function resolveGenre(text: string | null | undefined): GenreProfile {
  const t = norm(text ?? "");
  const other = GENRES.find(g => g.id === "other")!;
  if (!t) return other;
  for (const g of GENRES) if (norm(g.label) === t || g.id === t) return g;
  // longest alias contained in the text wins ("pop rock" → rock, "indian classical" → classical)
  let best: GenreProfile | null = null, bestLen = 0;
  for (const g of GENRES) for (const a of g.aliases) {
    const na = norm(a);
    if (na && (` ${t} `).includes(` ${na} `) && na.length > bestLen) { best = g; bestLen = na.length; }
  }
  return best ?? other;
}

export function genreById(id: string | null | undefined): GenreProfile {
  return GENRES.find(g => g.id === id) ?? GENRES.find(g => g.id === "other")!;
}

/** Delay time from tempo + note value (dotted 8th default); 375 ms when unknown. */
export function delayMs(bpm: number | null | undefined, note: GenreProfile["fx"]["delayNote"]): number {
  const b = bpm && bpm > 40 && bpm < 220 ? bpm : 120;
  const q = 60000 / b;
  const v = note === "8d" ? q * 0.75 : note === "8" ? q / 2 : note === "16" ? q / 4 : q;
  return Math.round(Math.min(1500, Math.max(60, v)));
}

/** Which style bucket a stem uses. */
export function styleFor(p: GenreProfile, section: string, slotBase: string): ChannelStyle {
  if (slotBase === "lead_vocal" && p.style.lead_vocal) return p.style.lead_vocal;
  if ((slotBase === "kick") && p.style.kick) return p.style.kick;
  if ((slotBase === "bass" || slotBase === "808" || slotBase === "sub_bass") && p.style.bass) return p.style.bass;
  if (slotBase === "snare" && p.style.snare) return p.style.snare;
  return p.style[section as Section] ?? {};
}

export const isBassSlot = (b: string) => /^(bass|808|sub_bass|sub|synth_bass|bass_guitar|upright_bass|double_bass)$/.test(b);
export const isKickSlot = (b: string) => /^(kick|kick_drum|bass_drum)$/.test(b);

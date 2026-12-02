/**
 * Engine registry — every NOKASHI engine, shared by the telemetry client
 * (lib/engineTelemetry.ts), the admin API (/api/admin/engines) and the admin
 * Engines tab. Engines run in the user's browser; "sub-engines" (genre,
 * loudness) run inside others, so their live load is their parents' load.
 */
export type EngineId =
  | "mixing" | "mastering" | "genre" | "loudness" | "ears" | "stem-analysis" | "stem-id"
  | "daw" | "demixer" | "midi" | "mix-doctor" | "mix-doctor-live" | "vocal-timing" | "vocal-pitch" | "generator";

export interface EngineDef {
  id: EngineId;
  name: string;
  area: string;          // where users meet it
  description: string;
  color: string;
  /** concurrent runs that count as 100 % (admin can change it) */
  defaultCapacity: number;
  /** runs inside these engines (no runs of its own) */
  parents?: EngineId[];
  /** instant / synchronous: no telemetry, self-test only */
  instant?: boolean;
}

export const ENGINES: EngineDef[] = [
  { id: "mixing", name: "Mixing engine", area: "You handle it · Take control · DAW", description: "Aura Mixer V5 — plans gain, EQ, compression, width and FX per stem and renders the premix.", color: "#00B7FF", defaultCapacity: 20 },
  { id: "mastering", name: "Mastering engine", area: "You handle it · DAW", description: "Aura Master V2.1 — glue, tone, clipper and true-peak limiter to the loudness target.", color: "#14D8C4", defaultCapacity: 20 },
  { id: "genre", name: "Genre engine", area: "Inside mixing & mastering", description: "16 genre profiles: balance, tone, dynamics, space and loudness targets.", color: "#A78BFA", defaultCapacity: 40, parents: ["mixing", "mastering"] },
  { id: "loudness", name: "Loudness engine", area: "Inside mixing, mastering, DAW, Mix Doctor (file & live)", description: "BS.1770-4 / EBU R128 loudness, LRA and 4× true peak.", color: "#22C55E", defaultCapacity: 60, parents: ["mixing", "mastering", "daw", "mix-doctor", "mix-doctor-live"] },
  { id: "ears", name: "Aura Ears", area: "Uploads · DeMixer", description: "Track analysis — tempo, key, loudness, peaks and metadata.", color: "#F59E0B", defaultCapacity: 30 },
  { id: "stem-analysis", name: "Stem analyser", area: "You handle it · Take control", description: "Per-stem loudness, frequency balance, width and key before mixing.", color: "#FB923C", defaultCapacity: 30 },
  { id: "stem-id", name: "Stem identifier", area: "Stem upload", description: "Names each upload (kick, 808, lead vocal, tabla …) from its file name and sound.", color: "#FBBF24", defaultCapacity: 100, instant: true },
  { id: "daw", name: "DAW real-time engine", area: "DAW", description: "Live channel strips, master chain and meters on AudioWorklets.", color: "#E879F9", defaultCapacity: 25 },
  { id: "demixer", name: "DeMixer", area: "DeMix a track · Vocal Surgeon", description: "HT-Demucs 6-stem separation, in the browser, multi-threaded.", color: "#F0A500", defaultCapacity: 8 },
  { id: "midi", name: "MIDI extractor", area: "DeMix a track", description: "Notes from separated stems → MIDI files.", color: "#FDE047", defaultCapacity: 10 },
  { id: "mix-doctor", name: "Mix Doctor", area: "Mix Doctor", description: "Track profile, reference comparison and industry-standard check.", color: "#FF6B4A", defaultCapacity: 25 },
  { id: "mix-doctor-live", name: "Mix Doctor Live", area: "Mix Doctor · Live from your DAW", description: "Listens to your DAW's master in real time — BS.1770 loudness, true peak, spectrum, automatic loop lock and a full score for every pass. One run per connected session.", color: "#2DD4BF", defaultCapacity: 25 },
  { id: "vocal-timing", name: "Vocal Surgeon · Timing", area: "Vocal Surgeon", description: "Onsets, tempo/DTW reference and WSOLA time warping.", color: "#F43F5E", defaultCapacity: 15 },
  { id: "vocal-pitch", name: "Vocal Surgeon · Pitch", area: "Vocal Surgeon", description: "YIN pitch tracking, key/melody targets and TD-PSOLA tuning.", color: "#FB7185", defaultCapacity: 15 },
  { id: "generator", name: "Instrument generator", area: "Generate instruments", description: "Melody/rhythm patterns and instrument synthesis to WAV + MIDI.", color: "#818CF8", defaultCapacity: 20 },
];

/** Placeholders in src/intelligence that are not built yet. */
export const PLANNED_ENGINES = [
  { name: "Aura Conductor", description: "Orchestrates multi-step jobs across engines." },
  { name: "Aura Critic", description: "Listens to results and scores them." },
  { name: "Aura Librarian", description: "Sample and reference library." },
  { name: "Aura Nucleus", description: "Shared model/runtime core." },
  { name: "Aura Producer", description: "Arrangement and production ideas." },
];

export const ENGINE_IDS = ENGINES.map(e => e.id);
export const engineById = (id: string) => ENGINES.find(e => e.id === id);

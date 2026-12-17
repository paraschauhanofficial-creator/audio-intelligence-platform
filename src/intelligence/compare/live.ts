/**
 * Mix Doctor LIVE — src/intelligence/compare/live.ts
 *
 * Listens to the producer's own DAW (Pro Tools, Logic, Ableton…) through an
 * audio input — the DAW's master / print bus routed to a loopback device — and
 * keeps a rolling TrackProfile of what's playing. The same engines as the
 * offline Mix Doctor run on it twice a second: industry standard (genre),
 * reference match, playback check (nine systems) and the heat-map timeline.
 *
 *   input → nk-live worklet (BS.1770 K-weighting, true peak, L·R sums,
 *           10 ms low/high envelopes) ──┐
 *         → mid / side AnalyserNodes ───┴→ 100 ms ticks → windows → profile
 *
 * Nothing is uploaded: the audio never leaves the browser; only numbers are
 * kept (and cached in localStorage so a reload keeps the session).
 */

import { LoudnessAccumulator, powerToLufs } from "@/intelligence/loudness/bs1770";
import { ensureWorklets } from "@/intelligence/daw/graph";
import { BANDS, THIRD_OCTAVES, WIDTH_BANDS, type BandKey, type TrackProfile } from "./analyze";
import type { Timeline } from "./timeline";
import { industryCheck, type IndustryResult } from "./industry";
import { translationReport, type Translation } from "./environments";
import { compareTracks, type Comparison } from "./compare";
import { SongMap, SONG_DIMS, loadSongMap, saveSongMap, clearSongMap, songKey, type SongSnapshot, type SavedSong } from "./songmap";
import { LinkClient, type LinkHeader, type LinkSession } from "./link";
import { startRun, type RunHandle } from "@/lib/engineTelemetry";

const FFT = 8192;
const db10 = (v: number) => 10 * Math.log10(Math.max(1e-20, v));
const r1 = (v: number) => Math.round(v * 10) / 10;

export type LiveWindow = "song" | "loop" | "now" | "pass";
export const WINDOW_LABEL: Record<LiveWindow, string> = { song: "Whole song", loop: "Loop focus", now: "Last 10 s", pass: "This pass" };

/** One complete pass of the looped section, fully analysed. */
export interface CycleReading {
  n: number; t: number;
  profile: TrackProfile; ind: number; trans: number; match: number | null;
  envs: Record<string, number>;
  bands: Record<BandKey, number>; // mids-aligned dB (for clean before / after deltas)
}
export interface LoopInfo { seconds: number; cycles: number; progress: number; since: number }
/** The whole-song map as the page shows it. */
export type SongState = SongSnapshot<CycleReading> & { now: CycleReading | null };
/** What the DAW reports through NOKASHI Link. */
export interface HostInfo {
  host: string; version?: string; session: string; track?: string; plugin?: string;
  bpm: number | null; sig: string | null; playing: boolean;
  time: number | null;               // playhead, seconds
  loop: [number, number] | null;     // loop range (seconds) while loop playback is on
}
/** Exactly what the scores on screen were measured on. */
export interface Coverage { kind: LiveWindow; seconds: number; from: number; to: number; pass?: number }

/** One 100 ms measurement (reduced: no raw spectrum kept). */
interface Tick {
  t: number; silent: boolean;
  ms: number;                 // K-weighted Σ channels
  sq: number;                 // plain mean square (avg of L, R)
  sqL: number; sqR: number; lr: number;
  tp: number; sp: number;     // linear
  bands: number[];            // power per octave band (BANDS)
  third: number[];            // power per 1/3 octave (THIRD_OCTAVES)
  wMid: number[]; wSide: number[]; // power per WIDTH_BANDS
  lowMid: number; lowSide: number; // < 120 Hz
  total: number; cNum: number;
  low: number[]; high: number[];   // 10 ms envelopes (power)
  f: number[] | null;              // loop-detection features: level + octave bands (dB), null when silent
}

/** Band powers for one tick (computed in the nk-live worklet). */
interface Spec { bands: number[]; third: number[]; wMid: number[]; wSide: number[]; lowMid: number; lowSide: number; total: number; cNum: number }
/** One message from the nk-live worklet (every 100 ms of audio). */
interface TickMsg { ms: number[]; sq: number[]; lr: number; tp: number; sp: number; low: number[]; high: number[]; chans: number; frame?: number; spec?: Spec }

// a tick packed into a Float32Array row for the song map
const NB = BANDS.length, NT = THIRD_OCTAVES.length, NW = WIDTH_BANDS.length, NE = 10;
const O_B = 12, O_T = O_B + NB, O_WM = O_T + NT, O_WS = O_WM + NW, O_LO = O_WS + NW, O_HI = O_LO + NE, STRIDE = O_HI + NE;
function pack(t: Tick): Float32Array {
  const r = new Float32Array(STRIDE);
  r[0] = t.ms; r[1] = t.sq; r[2] = t.sqL; r[3] = t.sqR; r[4] = t.lr; r[5] = t.tp; r[6] = t.sp; r[7] = t.total; r[8] = t.cNum; r[9] = t.lowMid; r[10] = t.lowSide; r[11] = t.silent ? 1 : 0;
  r.set(t.bands, O_B); r.set(t.third, O_T); r.set(t.wMid, O_WM); r.set(t.wSide, O_WS);
  for (let e = 0; e < NE; e++) { r[O_LO + e] = t.low[e] ?? NaN; r[O_HI + e] = t.high[e] ?? NaN; }
  return r;
}
/** Mean band power per tick, dB — comparable between a soloed part and the full mix. */
function absBands(ticks: Tick[]): Record<BandKey, number> {
  const out = {} as Record<BandKey, number>;
  BANDS.forEach((b, i) => { out[b.key] = Math.round(db10(ticks.reduce((s, t) => s + t.bands[i], 0) / ticks.length) * 10) / 10; });
  return out;
}
function unpack(r: Float32Array, i: number): Tick {
  const arr = (a: number, n: number) => Array.from(r.subarray(a, a + n));
  return {
    t: i * 100, silent: r[11] > 0.5, ms: r[0], sq: r[1], sqL: r[2], sqR: r[3], lr: r[4], tp: r[5], sp: r[6], total: r[7], cNum: r[8], lowMid: r[9], lowSide: r[10],
    bands: arr(O_B, NB), third: arr(O_T, NT), wMid: arr(O_WM, NW), wSide: arr(O_WS, NW),
    low: arr(O_LO, NE).filter(v => !Number.isNaN(v)), high: arr(O_HI, NE).filter(v => !Number.isNaN(v)), f: null,
  };
}

export interface LiveScores {
  t: number; ind: number; trans: number; match: number | null;
  envs: Record<string, number>;
}
export interface LiveChange {
  t: number;
  items: string[];            // "Low mids −1.6 dB", "Loudness +1.2 LU" …
  ind: number; trans: number; // score deltas
  envs: { id: string; label: string; d: number }[];
}
export interface LiveSnapshot { t: number; label: string; profile: TrackProfile; ind: number; trans: number }

export interface LiveState {
  status: "idle" | "listening" | "silent" | "error";
  error?: string;
  startedAt: number;
  seconds: number;            // audible seconds analysed in this pass
  device: string; sampleRate: number; channels: number;
  momentary: number; shortTerm: number; integrated: number; lra: number | null;
  truePeak: number; correlation: number;
  levels: [number, number];   // dBFS peak, last tick
  profile: TrackProfile | null;
  ind: IndustryResult | null; trans: Translation | null; cmp: Comparison | null;
  history: LiveScores[];
  changes: LiveChange[];
  window: LiveWindow;
  loop: LoopInfo | null;
  cycle: CycleReading | null;      // last complete pass of the loop
  prevCycle: CycleReading | null;  // the pass before it
  pinned: CycleReading | null;     // a pass pinned as "before"
  coverage: Coverage | null;
  song: SongState;
  source: "input" | "link";
  host: HostInfo | null;
  capture: { active: boolean; since: number; seconds: number } | null; // instrument capture in progress
  songHold: boolean;               // song map paused (soloing instruments must not overwrite it)
}

/** A finished instrument capture: the soloed part, measured like the mix. */
export interface CaptureResult {
  seconds: number;
  profile: TrackProfile;
  bands: Record<BandKey, number>; // absolute band level, dB (same scale as mixBands)
  loudness: number;               // LUFS (mean, ungated — same as mixBands)
}

/** Audio inputs (labels appear once the browser has microphone permission). */
export async function listInputs(): Promise<MediaDeviceInfo[]> {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter(d => d.kind === "audioinput");
}
/** Plain-language reason an audio input couldn't be opened. */
export function inputError(e: unknown, label = "That input"): string {
  const name = (e as { name?: string })?.name ?? "", msg = (e as { message?: string })?.message ?? "";
  if (name === "OverconstrainedError" || name === "NotFoundError") return `${label} isn't connected any more — it may have been unplugged. Pick another input and connect again.`;
  if (name === "NotReadableError" || name === "AbortError") return `${label} is busy or its driver isn't running (for Waves SoundGrid, start the SoundGrid driver / server first). Close other apps using it, or pick another input.`;
  if (name === "NotAllowedError" || name === "SecurityError") return "The browser blocked the audio input. Click the lock icon next to the address, allow the microphone, then try again.";
  if (name === "TimeoutError") return `${label} didn't respond within 12 seconds. Check that the interface is on and its driver is running, or pick another input.`;
  return msg || name || "Unknown error";
}

/** Errors caused by the user's setup (unplugged device, refused permission, stalled driver) — not engine faults. */
function isSetupError(e: unknown) {
  const name = (e as { name?: string } | null)?.name ?? "";
  return ["NotAllowedError", "NotFoundError", "OverconstrainedError", "NotReadableError", "AbortError", "TimeoutError", "SecurityError"].includes(name);
}

export async function requestInputPermission() {
  const s = await navigator.mediaDevices.getUserMedia({ audio: true });
  s.getTracks().forEach(t => t.stop());
}

const STORE = "nokashi-live-v1";
export interface LiveCache { history: LiveScores[]; changes: LiveChange[]; snapshots: LiveSnapshot[]; profile: TrackProfile | null; savedAt: number }
export function loadLiveCache(): LiveCache | null {
  try { const raw = localStorage.getItem(STORE); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
export function saveLiveCache(c: LiveCache) {
  try { localStorage.setItem(STORE, JSON.stringify(c)); } catch { /* quota — keep going */ }
}
export function clearLiveCache() { try { localStorage.removeItem(STORE); } catch { /* ignore */ } }

export class LiveAnalyser {
  private ctx: AudioContext | null = null;
  private srcNode: AudioNode | null = null;   // the stereo input (device or NOKASHI Link) — shared with the 3D Space tab
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private rec: AudioWorkletNode | null = null; // raw audio of an instrument capture (stays on this device)
  private aMid: AnalyserNode | null = null;
  private aSide: AnalyserNode | null = null;
  private fMid = new Float32Array(FFT / 2);
  private fSide = new Float32Array(FFT / 2);
  private binsBands: [number, number][] = []; private binsThird: [number, number][] = []; private binsWidth: [number, number][] = [];
  private bin120 = 0; private binHz = 1;
  private ticks: Tick[] = [];               // this pass (capped)
  private acc = new LoudnessAccumulator();  // this pass
  private stCurve: number[] = [];
  private nTick = 0;
  private baseline: { prof: TrackProfile; ind: number; trans: number; envs: Record<string, number> } | null = null;
  private pending = 0;
  private genre = "other";
  private reference: TrackProfile | null = null;
  private listeners = new Set<(s: LiveState) => void>();
  paused = false;
  state: LiveState;
  // admin Engines tab: one telemetry run per connected session (start, 15 s heartbeat, end / error)
  private run: RunHandle | null = null;
  private runErr: unknown = null;
  setPaused(p: boolean) { this.paused = p; }

  constructor(cache?: LiveCache | null) {
    this.state = {
      status: "idle", startedAt: Date.now(), seconds: 0, device: "", sampleRate: 0, channels: 0,
      momentary: -Infinity, shortTerm: -Infinity, integrated: -Infinity, lra: null, truePeak: -Infinity, correlation: 1, levels: [-90, -90],
      profile: cache?.profile ?? null, ind: null, trans: null, cmp: null,
      history: cache?.history ?? [], changes: cache?.changes ?? [], window: "song",
      loop: null, cycle: null, prevCycle: null, pinned: null, coverage: null,
      song: { ...this.song.snapshot(), now: null },
      source: "input", host: null, capture: null, songHold: false,
    };
    this.song.onReady = () => { this.wantBase = true; };
  }

  // ── whole song ────────────────────────────────────────────────────────────
  private song = new SongMap<CycleReading>(STRIDE, () => { const r = new Float32Array(STRIDE); r[11] = 1; return r; });
  private songNow: CycleReading | null = null;
  private songV = -1;
  private freshCopy: number[] = [];
  private unpacked: { row: Float32Array; tick: Tick }[] = [];
  private wantBase = false;

  /** Restore the song map saved in this browser. */
  async loadSong(key = "map") {
    const saved = await loadSongMap<CycleReading>(key);
    if (saved && this.song.status === "empty" && this.song.fromSaved(saved)) { this.song.key = key; this.recomputeSong(); this.evaluate(true); }
  }
  /** Write the map to IndexedDB if it changed. */
  async saveSong() {
    const v = this.song.version, key = this.song.key;
    if (v === this.song.saved) return;
    if (this.song.status === "empty") await clearSongMap(key); else await saveSongMap(this.song.toSaved(), key);
    this.song.saved = v;
  }
  // ── saved projects ────────────────────────────────────────────────────────
  private keyLocked = false;
  /** The song map as a file-ready object (null when nothing is recorded). */
  exportSong(): SavedSong<CycleReading> | null { return this.song.status === "empty" ? null : this.song.toSaved(); }
  get songVersion() { return this.song.version; }
  /** Open a project: its song map replaces the current one and stays put (a DAW session switch won't swap it). */
  async openProjectSong(key: string, saved: SavedSong<CycleReading> | null) {
    await this.saveSong();
    this.song.reset(); this.song.key = key; this.songNow = null; this.wantBase = false;
    if (saved) this.song.fromSaved(saved);
    this.song.saved = -1; // write it to this browser too
    this.keyLocked = true;
    this.recomputeSong(); this.evaluate(true); this.emit();
  }
  /** Bring back a saved score history and change log. */
  restoreLog(history: LiveScores[], changes: LiveChange[]) { this.state = { ...this.state, history, changes }; this.baseline = null; this.emit(); }

  /** Each DAW session keeps its own song map: switch when the session title changes. */
  private async switchSong(key: string) {
    if (key === this.song.key || this.keyLocked) return;
    await this.saveSong();
    this.song.reset(); this.song.key = key; this.song.saved = this.song.version; this.songNow = null; this.wantBase = false;
    await this.loadSong(key);
    this.recomputeSong(); this.emit();
  }
  /** Forget the map; the next playthrough records a new one. */
  resetSong() { const key = this.song.key; this.song.reset(); this.song.key = key; this.songNow = null; void clearSongMap(key); this.recomputeSong(); this.emit(); }
  /** Add the audio that isn't in the map to its end (new material after the first recording). */
  appendToSong() { this.song.appendRun(); this.recomputeSong(); this.emit(); }
  finishSong() { this.song.finish(); this.recomputeSong(); this.emit(); }
  /** Keep the current whole-song reading as "before" (null = the one taken when the map was recorded is dropped). */
  setSongBase(c: CycleReading | null) { this.song.base = c; this.song.version++; this.recomputeSong(); this.emit(); }

  /** Song-map fingerprint: level + 1/3-octave bands over the last 200 ms (two ticks — steadier than one). */
  private prevThird: number[] | null = null;
  private songFeature(t: Tick): Float32Array {
    const f = new Float32Array(SONG_DIMS), p = this.prevThird;
    f[0] = db10(t.ms);
    for (let i = 0; i < NT; i++) f[i + 1] = Math.max(-100, db10(p ? (t.third[i] + p[i]) / 2 : t.third[i]));
    this.prevThird = t.third;
    return f;
  }

  private recomputeSong() {
    this.songV = this.song.version;
    const rows = this.song.rows;
    this.freshCopy = [...this.song.fresh];
    if (rows.length < 100) this.songNow = null;
    else {
      // re-use ticks whose rows didn't change since the last recompute (only replayed seconds are new)
      const all = rows.map((r, i) => {
        const c = this.unpacked[i];
        if (c && c.row === r) { c.tick.t = i * 100; return c.tick; }
        const tick = unpack(r, i); this.unpacked[i] = { row: r, tick }; return tick;
      });
      this.unpacked.length = rows.length;
      const audible = all.filter(t => !t.silent);
      const acc = new LoudnessAccumulator();
      for (const t of audible) acc.pushSubBlock([t.ms], t.tp, t.sp);
      const profile = this.profileOf(audible, "song", acc, all);
      const { c } = this.readingOf(profile, Math.round(rows.length / 10));
      this.songNow = c;
      if (this.wantBase && this.song.status === "ready") { this.wantBase = false; if (!this.song.base) this.song.base = c; }
    }
    this.state = { ...this.state, song: { ...this.song.snapshot(), fresh: this.freshCopy, now: this.songNow } };
    // only a ready map logs changes — while the first playthrough is still being recorded it just grows
    if (this.state.window === "song" && this.songNow) this.applyReading(this.songNow, "song", this.song.status === "ready");
  }

  subscribe(fn: (s: LiveState) => void) { this.listeners.add(fn); fn(this.state); return () => { this.listeners.delete(fn); }; }
  private emit() { for (const f of this.listeners) f(this.state); }
  setGenre(g: string) { this.genre = g; this.baseline = null; this.evaluate(true); }
  setReference(r: TrackProfile | null) { this.reference = r; this.evaluate(true); }
  setWindow(w: LiveWindow) { this.state = { ...this.state, window: w }; this.evaluate(true); }

  async connect(deviceId: string, label: string) {
    await this.disconnect();
    try {
      // An unplugged interface or a stopped driver (e.g. Waves SoundGrid without its server) can make
      // the browser wait forever — give up after 12 s with a clear message.
      const open = navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        },
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error("timeout"), { name: "TimeoutError" })), 12000); });
      try { this.stream = await Promise.race([open, timeout]); }
      finally { clearTimeout(timer); }
      // if it answers late after a timeout, close it again
      open.then(st => { if (st !== this.stream) st.getTracks().forEach(t => t.stop()); }).catch(() => {});
      const ctx = new AudioContext({ latencyHint: "playback" });
      this.ctx = ctx;
      await ensureWorklets(ctx);
      const src = ctx.createMediaStreamSource(this.stream);
      this.buildGraph(ctx, src);
      const settings = this.stream.getAudioTracks()[0]?.getSettings();
      this.state = { ...this.state, status: "silent", error: undefined, device: label, sampleRate: ctx.sampleRate, channels: settings?.channelCount ?? 2, source: "input", host: null };
      if (ctx.state === "suspended") await ctx.resume();
      this.beginRun();
      this.emit();
    } catch (e) {
      this.state = { ...this.state, status: "error", error: inputError(e, label) };
      this.emit();
      // an unplugged interface or a refused permission is the user's setup, not an engine fault
      if (!isSetupError(e)) startRun("mix-doctor-live").end("error", e);
      await this.disconnect(false);
    }
  }

  /** Analysis graph shared by both sources (audio input / NOKASHI Link). */
  /** The live stereo signal, for the 3D Space tab (it only listens; nothing is played). */
  spatialSource(): { ctx: AudioContext; node: AudioNode } | null { return this.ctx && this.srcNode ? { ctx: this.ctx, node: this.srcNode } : null; }

  private buildGraph(ctx: AudioContext, src: AudioNode) {
    this.srcNode = src;
    const node = new AudioWorkletNode(ctx, "nk-live", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: "explicit" });
    this.node = node;
    // mid / side for the spectrum + stereo width
    const split = ctx.createChannelSplitter(2);
    const mk = (l: number, r: number) => { const g1 = ctx.createGain(), g2 = ctx.createGain(), sum = ctx.createGain(); g1.gain.value = l; g2.gain.value = r; split.connect(g1, 0); split.connect(g2, 1); g1.connect(sum); g2.connect(sum); return sum; };
    const mid = mk(0.5, 0.5), side = mk(0.5, -0.5);
    const an = () => { const a = ctx.createAnalyser(); a.fftSize = FFT; a.smoothingTimeConstant = 0; a.minDecibels = -140; a.maxDecibels = 0; return a; };
    this.aMid = an(); this.aSide = an();
    src.connect(node); src.connect(split); mid.connect(this.aMid); side.connect(this.aSide);
    // keep everything pulled by the graph, silently (never play the input back → no feedback)
    const mute = ctx.createGain(); mute.gain.value = 0; mute.connect(ctx.destination);
    node.connect(mute); this.aMid.connect(mute); this.aSide.connect(mute);
    try {
      const rec = new AudioWorkletNode(ctx, "nk-rec", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: "explicit" });
      src.connect(rec); rec.connect(mute); this.rec = rec;
    } catch { this.rec = null; } // an old cached worklet file without nk-rec: picking out of the mix is unavailable
    this.prepareBins(ctx.sampleRate);
    // the spectrum is computed in the worklet, in step with each tick (see nk-live)
    node.port.postMessage({ t: "bins", N: FFT, binHz: this.binHz, bands: this.binsBands, third: this.binsThird, width: this.binsWidth, bin120: this.bin120 });
    node.port.onmessage = e => { if (e.data?.t === "tick") this.onTick(e.data); };
  }

  // ── NOKASHI Link (plugin on the master) ───────────────────────────────────
  private link: LinkClient | null = null;
  private linkSrc: AudioWorkletNode | null = null;
  private linkSr = 0;
  private maps: { frame: number; ht: number | null }[] = [];
  private lastHt: number | null = null;

  /** Connect to the NOKASHI Link plugin: only the DAW master is analysed, with the DAW's own playhead. */
  async connectLink() {
    await this.disconnect(false);
    this.state = { ...this.state, status: "silent", error: undefined, device: "NOKASHI Link — waiting for the plugin…", source: "link" };
    this.emit();
    const client = new LinkClient();
    this.link = client;
    let starting: Promise<void> | null = null;
    client.onStatus = (s, msg) => {
      if (s === "error" || (s === "closed" && this.link === client)) {
        this.state = { ...this.state, status: "error", error: msg ?? "NOKASHI Link closed — is the DAW still open?" };
        this.emit(); void this.disconnect(false);
      }
    };
    client.onSession = s => this.onSession(s);
    client.onAudio = (h, pcm) => {
      if (this.link !== client) return;
      if (!this.ctx || h.sr !== this.linkSr) { if (!starting) starting = this.startLinkGraph(h.sr).finally(() => { starting = null; }); return; }
      this.onHostHeader(h);
      this.linkSrc?.port.postMessage({ pcm, n: h.n, ht: h.play ? h.ht : null, play: h.play }, [pcm.buffer]);
    };
    client.connect();
  }

  private async startLinkGraph(sr: number) {
    if (this.ctx) { try { await this.ctx.close(); } catch { /* closed */ } }
    const ctx = new AudioContext({ sampleRate: sr, latencyHint: "playback" });
    this.ctx = ctx; this.linkSr = sr; this.maps = [];
    await ensureWorklets(ctx);
    const src = new AudioWorkletNode(ctx, "nk-link-src", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    src.port.onmessage = e => { if (e.data?.t === "map") { this.maps.push({ frame: e.data.frame, ht: e.data.play ? e.data.ht : null }); if (this.maps.length > 200) this.maps.splice(0, 100); } };
    this.linkSrc = src;
    this.buildGraph(ctx, src);
    const h = this.state.host;
    this.state = { ...this.state, sampleRate: sr, channels: 2, device: `NOKASHI Link — ${h?.host ?? "DAW"} master` };
    if (ctx.state === "suspended") await ctx.resume();
    if (ctx.state === "suspended") this.state = { ...this.state, error: "Click anywhere on the page to start the audio analysis." };
    this.beginRun();
    this.emit();
  }

  private onSession(s: LinkSession) {
    const h = this.state.host;
    this.state = {
      ...this.state, device: `NOKASHI Link — ${s.host || "DAW"} master`,
      host: { host: s.host || "DAW", version: s.version, session: s.session || "", track: s.track, plugin: s.plugin, bpm: h?.bpm ?? null, sig: h?.sig ?? null, playing: h?.playing ?? false, time: h?.time ?? null, loop: h?.loop ?? null },
    };
    void this.switchSong(songKey(s.session));
    this.emit();
  }

  private onHostHeader(h: LinkHeader) {
    const o = this.state.host;
    const sig = h.num && h.den ? `${h.num}/${h.den}` : null;
    const bpm = h.bpm ? Math.round(h.bpm * 100) / 100 : null;
    if (!o || o.bpm !== bpm || o.sig !== sig || o.playing !== h.play || o.loop?.[0] !== h.loop?.[0] || o.loop?.[1] !== h.loop?.[1] || Math.abs((o.time ?? -1) - (h.ht ?? -1)) > 0.09) {
      this.state = { ...this.state, host: { host: o?.host ?? "DAW", version: o?.version, session: o?.session ?? "", track: o?.track, plugin: o?.plugin, bpm, sig, playing: h.play, time: h.ht, loop: h.play ? h.loop : null } };
    }
  }

  /** DAW time (seconds) of the sample at a context frame, from the link source's chunk map. */
  private hostTimeAt(frame: number): number | null {
    for (let i = this.maps.length - 1; i >= 0; i--) {
      const m = this.maps[i];
      if (m.frame <= frame) return m.ht == null ? null : m.ht + (frame - m.frame) / this.linkSr;
    }
    return null;
  }

  // ── instrument check ──────────────────────────────────────────────────────
  /** Pause / resume writing into the song map (on while you solo instruments). */
  setSongHold(on: boolean) { this.state = { ...this.state, songHold: on }; this.emit(); }

  /** Start measuring a soloed instrument. */
  startCapture(record = false) {
    if (record) this.rec?.port.postMessage({ t: "rec", on: true, max: 30 });
    this.state = { ...this.state, capture: { active: true, since: Date.now(), seconds: 0 } }; this.emit();
  }

  /** Can this connection keep the raw audio of a capture (needed to pick an instrument out of the mix)? */
  get canRecord() { return !!this.rec; }

  /** Stop recording and hand over the raw audio of the capture (null if nothing was recorded). */
  takeRecording(): Promise<{ left: Float32Array; right: Float32Array; sr: number } | null> {
    const rec = this.rec;
    if (!rec) return Promise.resolve(null);
    return new Promise(resolve => {
      const done = (v: { left: Float32Array; right: Float32Array; sr: number } | null) => { rec.port.removeEventListener("message", on); clearTimeout(to); resolve(v); };
      const on = (e: MessageEvent) => { if (e.data?.t === "pcm") done(e.data.l.length ? { left: e.data.l, right: e.data.r, sr: e.data.sr } : null); };
      const to = setTimeout(() => done(null), 5000);
      rec.port.addEventListener("message", on); rec.port.start();
      rec.port.postMessage({ t: "rec", on: false });
    });
  }

  /**
   * Measure any audio exactly the way the live input is measured (same worklet,
   * same FFT, same band scale), offline and faster than real time. Used for an
   * instrument picked out of the full mix.
   */
  async measureAudio(left: Float32Array, right: Float32Array, sr: number): Promise<CaptureResult | null> {
    const msgs = await this.renderTicks(left, right, sr);
    const t0 = Date.now();
    const ticks = msgs.filter(d => d.spec).map((d, i) => this.tickFrom(d, d.spec as Spec, t0 + i * 100)).filter(t => !t.silent);
    if (ticks.length < 20) return null;
    const acc = new LoudnessAccumulator();
    for (const t of ticks) acc.pushSubBlock([t.ms], t.tp, t.sp);
    const profile = this.profileOf(ticks, "pass", acc);
    profile.name = "Instrument (picked out of the mix)";
    return { seconds: ticks.length / 10, profile, bands: absBands(ticks), loudness: powerToLufs(ticks.reduce((s, t) => s + t.ms, 0) / ticks.length) };
  }

  /**
   * Self-test (admin Engines tab): play audio through the live engine exactly as if it came
   * from the DAW — same worklet, ticks, loop lock and scoring — offline, faster than real time.
   * Use a fresh LiveAnalyser that is not connected.
   */
  async selfTest(left: Float32Array, right: Float32Array, sr: number) {
    const msgs = await this.renderTicks(left, right, sr);
    this.state = { ...this.state, window: "loop" };
    for (const d of msgs) if (d.spec) this.process(d);
    return { ticks: msgs.length, state: this.state };
  }

  /** Run audio through the nk-live worklet offline and collect its 100 ms ticks. */
  private async renderTicks(left: Float32Array, right: Float32Array, sr: number): Promise<TickMsg[]> {
    const liveSr = this.ctx?.sampleRate ?? sr;
    const tail = Math.round(liveSr * 0.5); // lets the last spectrum finish (it is spread over later render quanta)
    const len = Math.ceil((left.length / sr) * liveSr) + tail;
    const octx = new OfflineAudioContext(2, len, liveSr);
    await ensureWorklets(octx);
    const buf = octx.createBuffer(2, left.length, sr);
    buf.copyToChannel(new Float32Array(left), 0); buf.copyToChannel(new Float32Array(right), 1);
    const src = octx.createBufferSource(); src.buffer = buf;
    if (this.binHz !== liveSr / FFT) this.prepareBins(liveSr);
    const bins = { t: "bins", N: FFT, binHz: this.binHz, bands: this.binsBands, third: this.binsThird, width: this.binsWidth, bin120: this.bin120 };
    const node = new AudioWorkletNode(octx, "nk-live", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: "explicit", processorOptions: { bins } });
    const msgs: TickMsg[] = [];
    // the worklet posts one tick per 100 ms of audio; the last ones arrive after rendering ends. Wait for
    // them by count, not with a timer: Chrome slows timers in background tabs to as little as once a minute.
    const expect = Math.max(1, Math.floor((len - tail) / Math.round(liveSr * 0.1))); // the ticks that hold audio (the tail only lets the last spectrum finish)
    let allIn: () => void = () => {};
    const arrived = new Promise<void>(r => { allIn = r; });
    node.port.onmessage = e => { if (e.data?.t === "tick") { msgs.push(e.data); if (msgs.length >= expect) allIn(); } };
    src.connect(node); node.connect(octx.destination); src.start();
    await octx.startRendering();
    await Promise.race([arrived, new Promise(r => setTimeout(r, 1500))]); // safety net only (never needed when all ticks arrive)
    return msgs;
  }

  private tickFrom(d: TickMsg, sp: Spec, t: number): Tick {
    const ms = d.ms[0] + d.ms[1];
    const silent = powerToLufs(ms) < -60;
    const tick: Tick = {
      t, silent, ms, sq: (d.sq[0] + d.sq[1]) / 2, sqL: d.sq[0], sqR: d.sq[1], lr: d.lr, tp: d.tp, sp: d.sp,
      bands: sp.bands, third: sp.third, wMid: sp.wMid, wSide: sp.wSide,
      lowMid: sp.lowMid, lowSide: sp.lowSide, total: sp.total, cNum: sp.cNum, low: d.low, high: d.high, f: null,
    };
    if (!silent) tick.f = [db10(ms), ...tick.bands.map(v => db10(v))];
    return tick;
  }

  /** Stop and return what was measured (null if there was too little audio). */
  stopCapture(): CaptureResult | null {
    const c = this.state.capture;
    this.state = { ...this.state, capture: null };
    this.emit();
    if (!c) return null;
    const ticks = this.ticks.filter(t => t.t >= c.since && !t.silent);
    if (ticks.length < 30) return null;
    const acc = new LoudnessAccumulator();
    for (const t of ticks) acc.pushSubBlock([t.ms], t.tp, t.sp);
    const profile = this.profileOf(ticks, "pass", acc);
    profile.name = "Instrument capture";
    return { seconds: ticks.length / 10, profile, bands: absBands(ticks), loudness: powerToLufs(ticks.reduce((s, t) => s + t.ms, 0) / ticks.length) };
  }

  /** The full mix in absolute band levels — from the song map (needs a recorded map). */
  mixBands(): { bands: Record<BandKey, number>; loudness: number; source: string } | null {
    if (this.song.rows.length < 100) return null;
    const all = this.song.rows.map(unpack).filter(t => !t.silent);
    if (all.length < 100) return null;
    // compare against the busy half of the song (where the parts play together), not an average
    // dragged down by intros, breakdowns and fades
    const ticks = [...all].sort((a, b) => b.ms - a.ms).slice(0, Math.max(50, Math.ceil(all.length / 2)));
    return { bands: absBands(ticks), loudness: powerToLufs(ticks.reduce((s, t) => s + t.ms, 0) / ticks.length), source: `song map, busiest ${Math.round(ticks.length / 10)} s` };
  }

  /** Browsers start audio only after a click: call from any click on the page. */
  resume() {
    if (this.ctx?.state === "suspended") void this.ctx.resume().then(() => { if (this.state.error?.startsWith("Click")) { this.state = { ...this.state, error: undefined }; this.emit(); } });
  }

  private beginRun() {
    this.endRun();
    this.runErr = null;
    this.run = startRun("mix-doctor-live");
  }
  private endRun() {
    if (!this.run) return;
    this.run.end(this.runErr ? "error" : "ok", this.runErr ?? undefined);
    this.run = null;
  }

  async disconnect(markIdle = true) {
    this.endRun();
    this.link?.close(); this.link = null; this.linkSrc = null; this.linkSr = 0; this.maps = [];
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null; this.node = null; this.rec = null; this.aMid = null; this.aSide = null;
    if (this.ctx) { try { await this.ctx.close(); } catch { /* closed */ } }
    this.ctx = null; this.srcNode = null;
    if (markIdle) { this.state = { ...this.state, status: "idle" }; this.emit(); }
  }

  /** Start a fresh measuring pass (history and change log stay). */
  newPass() {
    this.loopL = 0; this.loopSeen = 0; this.loopMiss = 0; this.nextCycleAt = 0; this.cycleN = 0;
    this.state = { ...this.state, loop: null, cycle: null, prevCycle: null, pinned: null };
    this.ticks = []; this.acc.reset(); this.stCurve = []; this.nTick = 0; this.baseline = null;
    this.node?.port.postMessage({ t: "reset" });
    this.state = { ...this.state, startedAt: Date.now(), seconds: 0, profile: null, ind: null, trans: null, cmp: null };
    this.emit();
  }
  clearLog() { this.state = { ...this.state, history: [], changes: [] }; this.emit(); }

  private prepareBins(sr: number) {
    const binHz = sr / FFT, n = FFT / 2;
    const rng = (lo: number, hi: number): [number, number] => [Math.max(1, Math.floor(lo / binHz)), Math.min(n - 1, Math.max(Math.floor(lo / binHz), Math.ceil(Math.min(hi, sr / 2) / binHz)))];
    this.binHz = binHz;
    this.binsBands = BANDS.map(b => rng(b.lo, b.hi));
    this.binsThird = THIRD_OCTAVES.map(fc => rng(fc / Math.pow(2, 1 / 6), fc * Math.pow(2, 1 / 6)));
    this.binsWidth = WIDTH_BANDS.map(b => rng(b.lo, b.hi));
    this.bin120 = Math.ceil(120 / binHz);
  }

  private onTick(d: TickMsg) {
    if (!this.aMid || !this.aSide || this.paused) return;
    try { this.process(d); }
    catch (e) { this.runErr ??= e; console.error("Mix Doctor Live:", e); } // shows as an error on the admin Engines tab
  }

  /** One 100 ms tick through loudness, spectrum, song map, loop lock and scoring. */
  private process(d: TickMsg) {
    const ms = d.ms[0] + d.ms[1];
    const silent = powerToLufs(ms) < -60;
    // spectrum: computed in the worklet for exactly this tick's audio; the analyser read is only a fallback
    let sp = d.spec;
    if (!sp) {
      if (!this.aMid || !this.aSide) return;
      this.aMid.getFloatFrequencyData(this.fMid); this.aSide.getFloatFrequencyData(this.fSide);
      const pm = this.fMid, ps = this.fSide;
      const P = (arr: Float32Array, [a, b]: [number, number]) => { let s = 0; for (let k = a; k <= b; k++) s += Math.pow(10, arr[k] / 10); return s; };
      let total = 0, cNum = 0;
      for (let k = 1; k < pm.length; k++) { const v = Math.pow(10, pm[k] / 10); total += v; cNum += v * k * this.binHz; }
      sp = { bands: this.binsBands.map(r => P(pm, r)), third: this.binsThird.map(r => P(pm, r)), wMid: this.binsWidth.map(r => P(pm, r)), wSide: this.binsWidth.map(r => P(ps, r)), lowMid: P(pm, [1, this.bin120]), lowSide: P(ps, [1, this.bin120]), total, cNum };
    }
    const tick = this.tickFrom(d, sp, Date.now());
    this.ticks.push(tick);
    if (this.ticks.length > 6000) this.ticks.splice(0, this.ticks.length - 6000); // keep 10 minutes of detail
    if (!silent) this.acc.pushSubBlock(d.ms, d.tp, d.sp);
    this.nTick++;
    const sf = silent ? null : this.songFeature(tick);
    if (this.state.capture?.active) this.state = { ...this.state, capture: { ...this.state.capture, seconds: this.state.capture.seconds + (silent ? 0 : 0.1) } };
    if (this.state.songHold || this.state.capture?.active) {
      // soloed parts must not be written into the song map
      if (this.state.source !== "link") this.trackLoop();
    } else if (this.state.source === "link" && d.frame != null && this.linkSr) {
      // exact position from the DAW: the tick starts 100 ms before its end frame
      const ht = this.hostTimeAt(d.frame - Math.round(this.linkSr * 0.1));
      this.hostLoop(ht);
      this.song.pushHost(pack(tick), sf, silent, tick.t, ht == null ? null : Math.round(ht * 10));
    } else {
      this.trackLoop();
      this.song.push(pack(tick), sf, silent, tick.t);
    }
    if (this.nTick % 10 === 0 && this.song.version !== this.songV) this.recomputeSong();
    if (this.nTick % 10 === 0 && !silent) this.stCurve.push(this.acc.shortTerm);
    const lv = (v: number) => (v > 0 ? 20 * Math.log10(v) : -90);
    this.state = {
      ...this.state, status: silent ? "silent" : "listening",
      seconds: this.state.seconds + (silent ? 0 : 0.1),
      momentary: this.acc.momentary, shortTerm: this.acc.shortTerm, integrated: this.acc.integrated, lra: this.acc.lra,
      truePeak: lv(this.acc.truePeakMax), levels: [lv(Math.sqrt(d.sq[0]) * Math.SQRT2), lv(Math.sqrt(d.sq[1]) * Math.SQRT2)],
      correlation: d.sq[0] > 1e-9 && d.sq[1] > 1e-9 ? d.lr / Math.sqrt(d.sq[0] * d.sq[1]) : this.state.correlation,
      channels: d.chans,
      song: { ...this.song.snapshot(), fresh: this.freshCopy, now: this.songNow },
    };
    if (this.nTick % 5 === 0) this.evaluate(false); else this.emit();
  }

  /** Build the profile for the chosen window and run every engine on it. */
  private evaluate(force: boolean) {
    const win = this.state.window;
    if (win === "song") {
      // the song view changes only when the map does (recomputeSong)
      if (force && this.songNow) this.applyReading(this.songNow, "song", false); else if (force) this.emit();
      return;
    }
    if (win === "loop" && this.state.loop) {
      // the loop view shows complete passes only (see trackLoop); keep the scores still in between
      if (force && this.state.cycle) this.applyReading(this.state.cycle, "loop", false);
      else if (force) this.emit();
      return;
    }
    const all = this.ticks.filter(t => !t.silent);
    const ticks = win !== "pass" ? all.filter(t => t.t >= Date.now() - 10_000) : all; // "loop" with no loop yet → last 10 s
    if (ticks.length < 10) { if (force) this.emit(); return; }
    const prof = this.profileOf(ticks, win);
    const ind = industryCheck(prof, this.genre);
    const trans = translationReport(prof, this.genre);
    const cmp = this.reference ? compareTracks(this.reference, prof) : null;
    const envs = Object.fromEntries(trans.results.map(r => [r.env.id, r.score]));
    // score history: one point per second
    const hist = this.state.history;
    const now = Date.now();
    const hold = this.state.songHold; // soloing instruments: don't log solo readings as mix changes
    const history = !hold && (!hist.length || now - hist[hist.length - 1].t >= 1000)
      ? [...hist, { t: now, ind: ind.rating, trans: trans.overall, match: cmp?.rating ?? null, envs }].slice(-900) : hist;
    const changes = hold ? this.state.changes : this.detectChange(prof, ind.rating, trans, envs);
    const coverage: Coverage = { kind: win === "pass" ? "pass" : "now", seconds: ticks.length / 10, from: ticks[0].t, to: ticks[ticks.length - 1].t };
    this.state = { ...this.state, profile: prof, ind, trans, cmp, history, changes, coverage };
    this.emit();
  }

  // ── loop focus ────────────────────────────────────────────────────────────
  private loopL = 0; private loopSeen = 0; private loopMiss = 0; private nextCycleAt = 0; private cycleN = 0; private candL = 0;

  /** Pin the current pass as "before"; later passes are compared with it. */
  pinCycle(c: CycleReading | null) { this.state = { ...this.state, pinned: c }; this.emit(); }

  /**
   * Is the DAW looping a section? Compare the recent feature sequence with
   * itself shifted by every lag from 2 s to 45 s. A static EQ / gain change
   * shifts a band by the same amount everywhere, so that offset is removed
   * first — the loop is still recognised while you tweak.
   */
  private detectLoop(): { L: number; dist: number[]; med: number } {
    const none = { L: 0, dist: [] as number[], med: Infinity };
    const T = this.ticks.slice(-900), N = T.length;
    if (N < 50) return none;
    const dims = 11, dist: number[] = new Array(N).fill(Infinity);
    for (let L = 20; L <= Math.floor(N / 2); L++) {
      const off = new Float64Array(dims); let n = 0;
      for (let i = N - L; i < N; i += 2) { const a = T[i].f, b = T[i - L].f; if (!a || !b) continue; for (let k = 0; k < dims; k++) off[k] += a[k] - b[k]; n++; }
      if (n < 0.35 * L) continue;
      for (let k = 0; k < dims; k++) off[k] /= n;
      let d = 0;
      for (let i = N - L; i < N; i += 2) { const a = T[i].f, b = T[i - L].f; if (!a || !b) continue; for (let k = 0; k < dims; k++) d += Math.abs(a[k] - b[k] - off[k]); }
      dist[L] = d / (n * dims);
    }
    const valid = dist.map((d, L) => ({ d, L })).filter(x => Number.isFinite(x.d));
    if (valid.length < 10) return none;
    const med = [...valid].sort((a, b) => a.d - b.d)[valid.length >> 1].d;
    const best = valid.reduce((a, b) => (b.d < a.d ? b : a));
    if (!(best.d < 0.5 * med && best.d < 2.2)) return { L: 0, dist, med };
    // a DAW loop repeats exactly, so 2× and 3× the loop match just as well — take the shortest
    // lag that is (almost) as exact; music that only roughly repeats stays above this bar
    const fund = valid.find(x => x.d <= best.d * 1.06 + 0.02);
    return { L: fund ? fund.L : best.L, dist, med };
  }

  private trackLoop() {
    // look for a loop once a second; a loop must be seen twice before it's trusted
    if (this.nTick % 10 === 0) {
      const { L, dist, med } = this.detectLoop();
      if (this.loopL) {
        // locked: keep the loop as long as it still repeats — don't hop to 2× / ½× or a near match
        const dL = Math.min(dist[this.loopL - 1] ?? Infinity, dist[this.loopL] ?? Infinity, dist[this.loopL + 1] ?? Infinity);
        if (dL < 0.6 * med && dL < 2.6) this.loopMiss = 0; else this.loopMiss++;
        if (this.loopMiss >= 3) { this.loopL = 0; this.loopSeen = 0; this.candL = 0; this.state = { ...this.state, loop: null }; }
        return this.advanceLoop();
      }
      if (L && Math.abs(L - this.candL) <= 2) this.loopSeen++; else { this.loopSeen = L ? 1 : 0; this.candL = L; }
      if (this.loopSeen >= 2) {
        this.loopL = L; this.nextCycleAt = this.nTick; this.cycleN = 0;
        this.state = { ...this.state, loop: { seconds: L / 10, cycles: 0, progress: 0, since: Date.now() }, prevCycle: null };
        this.completeCycle(); // the pass that was just heard already counts
      }
    }
    this.advanceLoop();
  }

  /** With NOKASHI Link the DAW says where the loop is: a pass ends when the playhead jumps back. */
  private hostLoop(ht: number | null) {
    const prev = this.lastHt; this.lastHt = ht;
    const lp = this.state.host?.loop;
    if (ht == null) {
      // stopped: the pass that was playing counts if it covered most of the loop; the reading stays on screen
      if (prev != null && this.loopL && this.nTick - this.nextCycleAt >= this.loopL * 0.8) { this.completeCycle(); this.nextCycleAt = this.nTick; }
      return;
    }
    if (!lp) {
      // playing with loop playback off
      if (this.loopL && this.state.host?.playing) { this.loopL = 0; this.state = { ...this.state, loop: null }; }
      return;
    }
    const L = Math.max(10, Math.round((lp[1] - lp[0]) * 10));
    if (this.loopL !== L) {
      this.loopL = L; this.cycleN = 0; this.nextCycleAt = this.nTick;
      this.state = { ...this.state, loop: { seconds: L / 10, cycles: 0, progress: 0, since: Date.now() }, prevCycle: null, cycle: null };
    }
    const loop = this.state.loop;
    if (prev != null && ht < prev - 0.5) {
      // wrapped: the pass that just finished is complete if it covered most of the loop
      if (this.nTick - this.nextCycleAt >= L * 0.8) this.completeCycle();
      this.nextCycleAt = this.nTick;
    }
    if (loop) this.state = { ...this.state, loop: { ...this.state.loop!, progress: Math.min(1, Math.max(0, (ht - lp[0]) / (lp[1] - lp[0]))) } };
  }

  private advanceLoop() {
    if (!this.loopL) return;
    if (this.nTick - this.nextCycleAt >= this.loopL) { this.nextCycleAt += this.loopL; this.completeCycle(); }
    const loop = this.state.loop;
    if (loop) this.state = { ...this.state, loop: { ...loop, progress: Math.min(1, (this.nTick - this.nextCycleAt) / this.loopL) } };
  }

  private completeCycle() {
    const span = this.state.source === "link" ? Math.min(this.loopL, Math.max(1, this.nTick - this.nextCycleAt)) : this.loopL;
    const ticks = this.ticks.slice(-span).filter(t => !t.silent);
    if (ticks.length < this.loopL * 0.5) return;
    const profile = this.profileOf(ticks, "now");
    profile.name = `Loop pass ${this.cycleN + 1}`; profile.timeline = this.timelineOf(this.ticks.slice(-this.loopL));
    const { c } = this.readingOf(profile, ++this.cycleN);
    const loop = this.state.loop;
    this.state = { ...this.state, prevCycle: this.state.cycle, cycle: c, loop: loop ? { ...loop, cycles: c.n } : loop };
    this.applyReading(c, "loop", true);
  }

  /** Run every engine on a profile → one complete reading. */
  private readingOf(profile: TrackProfile, n: number) {
    const ind = industryCheck(profile, this.genre), trans = translationReport(profile, this.genre);
    const cmp = this.reference ? compareTracks(this.reference, profile) : null;
    const mid = (["lowmid", "mud", "mid", "uppermid", "presence"] as BandKey[]).map(k => profile.bands[k]).sort((a, b) => a - b)[2];
    const bands = {} as Record<BandKey, number>;
    for (const b of BANDS) bands[b.key] = r1(profile.bands[b.key] - mid);
    const c: CycleReading = { n, t: Date.now(), profile, ind: ind.rating, trans: trans.overall, match: cmp?.rating ?? null, envs: Object.fromEntries(trans.results.map(r => [r.env.id, r.score])), bands };
    return { c, ind, trans, cmp };
  }

  /** Show a loop pass / the song map as the main reading and log what changed since the last one. */
  private applyReading(c: CycleReading, kind: "loop" | "song", fresh: boolean) {
    if (this.state.window !== kind) return;
    const ind = industryCheck(c.profile, this.genre), trans = translationReport(c.profile, this.genre);
    const cmp = this.reference ? compareTracks(this.reference, c.profile) : null;
    let changes = this.state.changes;
    if (this.state.songHold) fresh = false;
    if (fresh) {
      this.pending = 1; // a full pass is already stable — log right away
      changes = this.detectChange(c.profile, ind.rating, trans, Object.fromEntries(trans.results.map(r => [r.env.id, r.score])));
    }
    const hist = this.state.history;
    const history = fresh ? [...hist, { t: Date.now(), ind: ind.rating, trans: trans.overall, match: cmp?.rating ?? null, envs: c.envs }].slice(-900) : hist;
    const coverage: Coverage = kind === "loop"
      ? { kind: "loop", seconds: this.loopL / 10, from: c.t - this.loopL * 100, to: c.t, pass: c.n }
      : { kind: "song", seconds: this.song.seconds, from: this.song.recordedAt, to: c.t };
    this.state = { ...this.state, profile: c.profile, ind, trans, cmp, history, changes, coverage };
    this.emit();
  }

  /** Log what moved: bands / loudness / width / peaks, with the score impact. */
  private detectChange(prof: TrackProfile, ind: number, trans: Translation, envs: Record<string, number>): LiveChange[] {
    const b = this.baseline;
    if (!b) { this.baseline = { prof, ind, trans: trans.overall, envs }; return this.state.changes; }
    const items: string[] = [];
    const align = (p: TrackProfile) => { const m = (["lowmid", "mud", "mid", "uppermid", "presence"] as BandKey[]).map(k => p.bands[k]).sort((x, y) => x - y)[2]; return m; };
    const oa = align(b.prof), na = align(prof);
    for (const band of BANDS) {
      const d = (prof.bands[band.key] - na) - (b.prof.bands[band.key] - oa);
      if (Math.abs(d) >= 1.5) items.push(`${band.label} ${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} dB`);
    }
    const dl = prof.integrated - b.prof.integrated;
    if (Number.isFinite(dl) && Math.abs(dl) >= 1) items.push(`Loudness ${dl > 0 ? "+" : "−"}${Math.abs(dl).toFixed(1)} LU`);
    const dw = prof.width - b.prof.width;
    if (Number.isFinite(dw) && Math.abs(dw) >= 2) items.push(`Stereo width ${dw > 0 ? "wider" : "narrower"} (${dw > 0 ? "+" : "−"}${Math.abs(dw).toFixed(1)} dB)`);
    const dt = prof.truePeak - b.prof.truePeak;
    if (Number.isFinite(dt) && Math.abs(dt) >= 1) items.push(`True peak ${dt > 0 ? "+" : "−"}${Math.abs(dt).toFixed(1)} dB`);
    if (prof.psr != null && b.prof.psr != null && Math.abs(prof.psr - b.prof.psr) >= 1.5) items.push(`Punch ${prof.psr > b.prof.psr ? "more open" : "more compressed"} (PSR ${prof.psr.toFixed(1)})`);
    const di = ind - b.ind, dtr = trans.overall - b.trans;
    if (!items.length && Math.abs(di) < 0.3 && Math.abs(dtr) < 0.3) { this.pending = 0; return this.state.changes; }
    // must hold for two evaluations (1 s) so a single drum fill doesn't count as a change
    if (++this.pending < 2) return this.state.changes;
    this.pending = 0;
    const envD = trans.results.map(r => ({ id: r.env.id, label: r.env.short, d: r1(r.score - (b.envs[r.env.id] ?? r.score)) })).filter(e => Math.abs(e.d) >= 0.2).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 3);
    this.baseline = { prof, ind, trans: trans.overall, envs };
    return [{ t: Date.now(), items: items.length ? items : ["Mix balance shifted"], ind: r1(di), trans: r1(dtr), envs: envD }, ...this.state.changes].slice(0, 100);
  }

  private profileOf(ticks: Tick[], win: LiveWindow, acc = this.acc, positions?: Tick[]): TrackProfile {
    const whole = win === "pass" || win === "song";
    const sum = (f: (t: Tick) => number) => ticks.reduce((a, t) => a + f(t), 0);
    const vec = (f: (t: Tick) => number[], n: number) => { const v = new Array(n).fill(0); for (const t of ticks) { const x = f(t); for (let i = 0; i < n; i++) v[i] += x[i]; } return v; };
    const total = sum(t => t.total);
    const bandsP = vec(t => t.bands, BANDS.length), thirdP = vec(t => t.third, THIRD_OCTAVES.length);
    const wMid = vec(t => t.wMid, WIDTH_BANDS.length), wSide = vec(t => t.wSide, WIDTH_BANDS.length);
    const bands = {} as Record<BandKey, number>;
    BANDS.forEach((b, i) => { bands[b.key] = db10(bandsP[i] / total); });
    const pts = BANDS.slice(2, 9).map((b, i) => ({ x: i, y: bands[b.key] }));
    const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    const tilt = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
    const widthBands = {} as TrackProfile["widthBands"];
    WIDTH_BANDS.forEach((b, i) => { widthBands[b.key] = db10(wSide[i] / Math.max(1e-20, wMid[i])); });
    const sqL = sum(t => t.sqL), sqR = sum(t => t.sqR), lr = sum(t => t.lr);
    const correlation = sqL > 0 && sqR > 0 ? lr / Math.sqrt(sqL * sqR) : 1;
    const sideAll = sum(t => t.wSide.reduce((a, v) => a + v, 0));
    const lowSide = db10(sum(t => t.lowSide) / Math.max(1e-20, sum(t => t.lowMid)));
    const tpLin = Math.max(...ticks.map(t => t.tp)), spLin = Math.max(...ticks.map(t => t.sp));
    const truePeak = 20 * Math.log10(Math.max(1e-9, tpLin)), samplePeak = 20 * Math.log10(Math.max(1e-9, spLin));
    const rms = db10(sum(t => t.sq) / ticks.length);
    // loudness: the pass uses the gated BS.1770 accumulator; "now" averages the last 10 s
    const integrated = whole ? acc.integrated : powerToLufs(sum(t => t.ms) / ticks.length);
    const stAll = acc.shortTermHistory();
    const st = (whole ? stAll : stAll.slice(-70)).filter(Number.isFinite).sort((a, b) => a - b);
    const stMed = st.length ? st[st.length >> 1] : integrated;
    const timeline = this.timelineOf(positions ?? (win === "pass" ? ticks : this.ticks.filter(t => t.t >= Date.now() - 60_000)));
    // whole song / an instrument capture: the short-term curve of exactly those ticks
    const stCurve = win === "song" || acc !== this.acc ? stAll.filter((_, i) => i % 10 === 0).map(v => r1(v)) : this.stCurve.slice(-600);
    return {
      name: win === "song" ? "Live — whole song" : win === "pass" ? "Live — this pass" : "Live — last 10 s", duration: ticks.length / 10, sampleRate: this.ctx?.sampleRate ?? 48000, channels: 2,
      integrated, shortTermMax: acc.shortTermMax, momentaryMax: acc.momentaryMax, lra: acc.lra,
      truePeak, samplePeak, plr: Number.isFinite(integrated) ? truePeak - integrated : null, psr: Number.isFinite(stMed) ? truePeak - stMed : null,
      crest: samplePeak - rms, rms, stCurve,
      bands, tilt, centroid: total > 0 ? sum(t => t.cNum) / total : 0,
      correlation, width: db10(sideAll / Math.max(1e-20, total)), widthBands, lowMonoOk: lowSide < -12,
      tempo: null, key: null, analysedAt: new Date().toISOString(), timeline,
      third: thirdP.map(v => Math.max(-90, r1(db10(v / total)))),
    };
  }

  /** 1-second heat-map segments (same features as the offline timeline). */
  private timelineOf(ticks: Tick[]): Timeline | undefined {
    if (ticks.length < 20) return undefined;
    const t0 = ticks[0].t, segs = new Map<number, Tick[]>();
    for (const t of ticks) { const k = Math.floor((t.t - t0) / 1000); (segs.get(k) ?? segs.set(k, []).get(k)!).push(t); }
    const keys = [...segs.keys()].sort((a, b) => a - b).slice(-900);
    const pct = (arr: number[], p: number) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0; };
    const rms: number[] = [], bands: number[][] = [], flat: number[] = [], lowPunch: number[] = [], hiPunch: number[] = [], lowShare: number[] = [], waveMin: number[] = [], waveMax: number[] = [];
    const flatIdx = THIRD_OCTAVES.map((f, i) => (f >= 63 && f <= 12500 ? i : -1)).filter(i => i >= 0);
    for (let k = keys[0]; k <= keys[keys.length - 1]; k++) {
      const s = (segs.get(k) ?? []).filter(t => !t.silent);
      const pk = Math.max(0, ...(segs.get(k) ?? []).map(t => t.sp));
      waveMax.push(Math.round(pk * 100) / 100); waveMin.push(-Math.round(pk * 100) / 100);
      if (!s.length) { rms.push(-90); bands.push(BANDS.map(() => -60)); flat.push(0); lowPunch.push(0); hiPunch.push(0); lowShare.push(-60); continue; }
      const tot = s.reduce((a, t) => a + t.total, 0);
      rms.push(r1(Math.max(-90, db10(s.reduce((a, t) => a + t.sq, 0) / s.length))));
      bands.push(BANDS.map((_, i) => r1(Math.max(-60, db10(s.reduce((a, t) => a + t.bands[i], 0) / tot)))));
      lowShare.push(r1(Math.max(-60, db10(s.reduce((a, t) => a + t.lowMid, 0) / tot))));
      let lg = 0, ar = 0;
      for (const i of flatIdx) { const v = s.reduce((a, t) => a + t.third[i], 0) / s.length + 1e-20; lg += Math.log(v); ar += v; }
      flat.push(Math.round((Math.exp(lg / flatIdx.length) / (ar / flatIdx.length)) * 1000) / 1000);
      const lo = s.flatMap(t => t.low).map(db10), hi = s.flatMap(t => t.high).map(db10);
      lowPunch.push(lo.length ? r1(pct(lo, 0.9) - pct(lo, 0.5)) : 0);
      hiPunch.push(hi.length ? r1(pct(hi, 0.9) - pct(hi, 0.5)) : 0);
    }
    return { seg: 1, duration: rms.length, waveMin, waveMax, rms, bands, flat, lowPunch, hiPunch, lowShare };
  }
}

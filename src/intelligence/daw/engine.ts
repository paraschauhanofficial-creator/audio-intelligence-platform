/**
 * Live DAW engine — src/intelligence/daw/engine.ts
 *
 * Owns the AudioContext, the channel strips, FX returns and the master chain
 * (all built by ./graph.ts — the same code the AI and the exporter use).
 * UI components never touch Web Audio directly; they call this class and
 * poll it for meter data from requestAnimationFrame (no React re-render per
 * frame).
 */

import { LoudnessAccumulator, linToDb } from "../loudness/bs1770";
import {
  buildFxReturns, buildMaster, buildStrip, updateStrip, applyMaster, isAudible, renderPremix, updateFx,
  trackEnd, type FxReturns, type MasterNodes, type StripNodes,
} from "./graph";
import type { ChannelSettings, FxSettings, MasterSettings } from "./types";
import { defaultFx } from "./types";
import { masterBuffer, type MasterResult } from "../master/auraMaster";
import { startRun, type RunHandle } from "@/lib/engineTelemetry";

export interface EngineTrack { id: string; buffer: AudioBuffer; start?: number } // start: timeline position in seconds
export interface ChannelLevel { peakL: number; peakR: number; rmsL: number; rmsR: number } // dBFS
export interface MasterLevel {
  peakL: number; peakR: number; tpL: number; tpR: number; rmsL: number; rmsR: number; // dB
  momentary: number; shortTerm: number; integrated: number; lra: number | null;
  momentaryMax: number; shortTermMax: number; truePeakMax: number; // LUFS / dBTP
  gainReduction: number; // dB, limiter
}

const SILENT = -120;
const toDb = (v: number) => (v > 1e-6 ? linToDb(v) : SILENT);

export class DawEngine {
  ctx: AudioContext;
  private tracks: EngineTrack[] = [];
  private strips: Record<string, StripNodes> = {};
  private sources: Record<string, AudioBufferSourceNode> = {};
  private bus!: GainNode;
  private fx!: FxReturns;
  private master!: MasterNodes;
  private channels: Record<string, ChannelSettings> = {};
  private masterSettings!: MasterSettings;
  private fxSettings: FxSettings = defaultFx();
  private compGr: Record<string, number> = {};
  private compIn: Record<string, number> = {};
  private glueGr = 0;
  private glueInDb = -120;
  private specBuf: Float32Array<ArrayBuffer> | null = null;
  private scratch = new Float32Array(1024);

  duration = 0;
  playing = false;
  private startedAt = 0;   // ctx time when playback (re)started
  private offset = 0;      // song position at startedAt
  onEnded: (() => void) | null = null;

  readonly loudness = new LoudnessAccumulator();
  private stHistory: number[] = [];
  private mHistory: number[] = [];
  private fast = { pk: [0, 0], tp: [0, 0], ms: [0, 0] };
  private gr = 0;

  private run: RunHandle | null = null;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
  }

  async init(tracks: EngineTrack[], channels: Record<string, ChannelSettings>, master: MasterSettings, fx: FxSettings = defaultFx()) {
    // telemetry: one "daw" run per open session (ends on dispose)
    this.run?.end("ok");
    this.run = startRun("daw", { audioSec: tracks[0]?.buffer.duration });
    this.fxSettings = fx;
    this.tracks = tracks;
    this.channels = { ...channels };
    this.masterSettings = master;
    this.duration = Math.max(0, ...tracks.map(trackEnd));
    this.master = await buildMaster(this.ctx, master, this.ctx.destination, true);
    this.bus = this.master.busTrim; // strips sum straight into the bus-trim node
    this.fx = buildFxReturns(this.ctx, this.bus, fx);
    this.master.glue.port.onmessage = (e: MessageEvent) => { if (e.data.t === "gr") { this.glueGr = e.data.gr; this.glueInDb = e.data.in ?? -120; } };
    for (const t of tracks) this.buildStripFor(t);
    this.master.meter!.port.onmessage = (e: MessageEvent) => {
      const d = e.data;
      if (d.t === "lb") {
        if (!this.playing) return;
        this.loudness.pushSubBlock(d.ms, d.tp, d.sp);
        this.mHistory.push(this.loudness.momentary);
        this.stHistory.push(this.loudness.shortTerm);
        if (this.stHistory.length > 6000) { this.stHistory.shift(); this.mHistory.shift(); }
      } else if (d.t === "pk") {
        this.fast = d;
      }
    };
    this.master.limiter.port.onmessage = (e: MessageEvent) => { if (e.data.t === "gr") this.gr = e.data.gr; };
  }

  private buildStripFor(t: EngineTrack) {
    const s = this.channels[t.id];
    if (!s) return;
    this.strips[t.id] = buildStrip(this.ctx, s, { bus: this.bus, reverb: this.fx.reverbIn, delay: this.fx.delayIn },
      { live: true, mono: t.buffer.numberOfChannels === 1, audible: isAudible(t.id, this.channels) });
    this.strips[t.id].comp.port.onmessage = (e: MessageEvent) => { if (e.data.t === "gr") { this.compGr[t.id] = e.data.gr; this.compIn[t.id] = e.data.in ?? -120; } };
  }

  private disposeStrip(id: string) {
    const n = this.strips[id];
    if (!n) return;
    for (const node of [n.trim, n.hpf, n.lpf, n.eqLow, n.eqLowMid, n.eqMid, n.eqHigh, n.comp, n.fader, n.panner, n.mute, n.reverbSend, n.delaySend, n.reverbPreSend, n.delayPreSend, n.analyser, n.meterL, n.meterR, ...n.extra]) {
      try { node?.disconnect(); } catch { /* already gone */ }
    }
    delete this.strips[id];
  }

  // ── tracks added / changed / removed while the session is open ───────────
  /** Add a track (e.g. a generated instrument). Playback carries on from the same spot. */
  addTrack(t: EngineTrack, ch: ChannelSettings) {
    const was = this.playing, pos = this.position;
    if (was) this.pause();
    this.channels[t.id] = ch;
    this.tracks = [...this.tracks.filter(x => x.id !== t.id), t];
    this.disposeStrip(t.id);
    this.buildStripFor(t);
    this.duration = Math.max(0, ...this.tracks.map(trackEnd));
    if (was) { this.offset = pos; void this.play(); }
  }
  /** Swap a track's audio (new variation, moved part) — same channel strip settings. */
  replaceTrack(t: EngineTrack) {
    const was = this.playing, pos = this.position;
    if (was) this.pause();
    this.tracks = this.tracks.map(x => (x.id === t.id ? t : x));
    this.duration = Math.max(0, ...this.tracks.map(trackEnd));
    if (was) { this.offset = Math.min(pos, this.duration); void this.play(); }
  }
  /** Move a track's clip on the timeline (Slip / Grid). The audio is not re-rendered. */
  moveTrack(id: string, start: number) {
    const t = this.tracks.find(x => x.id === id); if (!t || t.start === start) return;
    const was = this.playing, pos = this.position;
    if (was) this.pause();
    this.tracks = this.tracks.map(x => (x.id === id ? { ...x, start } : x));
    this.duration = Math.max(0, ...this.tracks.map(trackEnd));
    this.offset = Math.min(was ? pos : this.offset, this.duration);
    if (was) void this.play();
  }
  trackStart(id: string): number { return this.tracks.find(x => x.id === id)?.start ?? 0; }
  removeTrack(id: string) {
    const was = this.playing, pos = this.position;
    if (was) this.pause();
    this.tracks = this.tracks.filter(x => x.id !== id);
    this.disposeStrip(id);
    delete this.channels[id];
    this.duration = Math.max(0, ...this.tracks.map(trackEnd));
    this.offset = Math.min(was ? pos : this.offset, this.duration);
    if (was && this.tracks.length) void this.play();
  }

  // ── transport ────────────────────────────────────────────────────────────
  get position(): number {
    if (!this.playing) return this.offset;
    return Math.min(this.duration, this.offset + (this.ctx.currentTime - this.startedAt));
  }

  async play() {
    if (this.playing) return;
    if (this.ctx.state === "suspended") await this.ctx.resume();
    if (this.offset >= this.duration - 0.05) this.offset = 0;
    if (this.offset === 0) this.resetLoudness();
    const when = this.ctx.currentTime + 0.03;
    for (const t of this.tracks) {
      const strip = this.strips[t.id];
      if (!strip) continue;
      const rel = this.offset - (t.start ?? 0);           // where we are inside this clip
      if (rel >= t.buffer.duration) continue;              // already past its end
      const src = this.ctx.createBufferSource();
      src.buffer = t.buffer;
      src.connect(strip.input);
      src.start(when + Math.max(0, -rel), Math.max(0, rel)); // a clip further right waits for its turn
      this.sources[t.id] = src;
    }
    const first = Object.values(this.sources)[0];
    const longest = this.tracks.filter(t => this.sources[t.id]).reduce<EngineTrack | undefined>((a, b) => (!a || trackEnd(b) > trackEnd(a) ? b : a), undefined);
    const endSrc = longest ? this.sources[longest.id] : first;
    if (endSrc) endSrc.onended = () => {
      if (this.playing && this.position >= this.duration - 0.1) { this.stopSources(); this.playing = false; this.offset = 0; this.onEnded?.(); }
    };
    this.startedAt = when;
    this.playing = true;
  }

  private stopSources() {
    for (const s of Object.values(this.sources)) { try { s.onended = null; s.stop(); s.disconnect(); } catch { /* */ } }
    this.sources = {};
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.position;
    this.stopSources();
    this.playing = false;
  }

  stop() {
    this.stopSources();
    this.playing = false;
    this.offset = 0;
  }

  async seek(sec: number) {
    const was = this.playing;
    if (was) this.pause();
    this.offset = Math.max(0, Math.min(this.duration, sec));
    if (was) await this.play();
  }

  // ── parameters ───────────────────────────────────────────────────────────
  setChannels(all: Record<string, ChannelSettings>) {
    const prev = this.channels;
    this.channels = { ...all };
    for (const t of this.tracks) {
      const s = all[t.id];
      if (!s) continue;
      if (prev[t.id] && prev[t.id].width !== s.width) {
        // width network changes the node topology → rebuild this strip
        const was = this.playing, pos = this.position;
        if (was) this.pause();
        this.disposeStrip(t.id);
        this.buildStripFor(t);
        if (was) { this.offset = pos; this.play(); }
        continue;
      }
      const n = this.strips[t.id];
      if (n) updateStrip(this.ctx, n, s, isAudible(t.id, all));
    }
  }

  setFx(fx: FxSettings) {
    this.fxSettings = fx;
    if (this.fx) updateFx(this.ctx, this.fx, fx);
  }

  /** Current gain reduction (dB) of a channel compressor / the glue compressor. */
  channelGr(id: string): number { return this.playing ? (this.compGr[id] ?? 0) : 0; }
  glueGainReduction(): number { return this.playing ? this.glueGr : 0; }
  /** Compressor input peak (dBFS) over the last ~33 ms — for the transfer-curve dot. */
  channelCompIn(id: string): number { return this.playing ? (this.compIn[id] ?? -120) : -120; }
  glueIn(): number { return this.playing ? this.glueInDb : -120; }

  /** Post-EQ spectrum (dB per FFT bin) of a channel, or of the master ("master"). */
  spectrum(id: string): { db: Float32Array; sampleRate: number } | null {
    const a = id === "master" ? this.master?.analyser : this.strips[id]?.analyser;
    if (!a || !this.playing) return null;
    if (!this.specBuf || this.specBuf.length !== a.frequencyBinCount) this.specBuf = new Float32Array(a.frequencyBinCount);
    a.getFloatFrequencyData(this.specBuf);
    return { db: this.specBuf, sampleRate: this.ctx.sampleRate };
  }
  get sampleRate() { return this.ctx.sampleRate; }

  setMaster(m: MasterSettings) {
    this.masterSettings = m;
    applyMaster(this.ctx, this.master, m, true);
  }

  // ── metering ─────────────────────────────────────────────────────────────
  channelLevel(id: string): ChannelLevel {
    const n = this.strips[id];
    if (!n || !n.meterL || !n.meterR || !this.playing) return { peakL: SILENT, peakR: SILENT, rmsL: SILENT, rmsR: SILENT };
    const read = (a: AnalyserNode) => {
      const buf = this.scratch.length === a.fftSize ? this.scratch : (this.scratch = new Float32Array(a.fftSize));
      a.getFloatTimeDomainData(buf);
      let pk = 0, sq = 0;
      for (let i = 0; i < buf.length; i++) { const v = buf[i]; const av = v < 0 ? -v : v; if (av > pk) pk = av; sq += v * v; }
      return [toDb(pk), toDb(Math.sqrt(sq / buf.length))];
    };
    const [pL, rL] = read(n.meterL);
    const [pR, rR] = read(n.meterR);
    return { peakL: pL, peakR: pR, rmsL: rL, rmsR: rR };
  }

  masterLevel(): MasterLevel {
    const f = this.playing ? this.fast : { pk: [0, 0], tp: [0, 0], ms: [0, 0] };
    const L = this.loudness;
    return {
      peakL: toDb(f.pk[0]), peakR: toDb(f.pk[1]), tpL: toDb(f.tp[0]), tpR: toDb(f.tp[1]),
      rmsL: toDb(Math.sqrt(f.ms[0])), rmsR: toDb(Math.sqrt(f.ms[1])),
      momentary: this.playing ? L.momentary : -Infinity,
      shortTerm: this.playing ? L.shortTerm : -Infinity,
      integrated: L.integrated, lra: L.lra,
      momentaryMax: L.momentaryMax, shortTermMax: L.shortTermMax, truePeakMax: toDb(L.truePeakMax),
      gainReduction: this.playing ? this.gr : 0,
    };
  }

  loudnessHistory(): { st: number[]; m: number[] } { return { st: this.stHistory, m: this.mHistory }; }

  resetLoudness() {
    this.loudness.reset();
    this.stHistory = []; this.mHistory = [];
    this.master?.meter?.port.postMessage({ t: "reset" });
  }

  // ── export (offline, same graph) ─────────────────────────────────────────
  async exportMaster(): Promise<MasterResult> {
    const sr = this.tracks[0]?.buffer.sampleRate ?? 44100;
    const premix = await renderPremix(this.tracks, this.channels, this.masterSettings.busTrimDb, sr, this.fxSettings);
    return masterBuffer(premix, { settings: { ...this.masterSettings } });
  }

  /** Bus audio before the master chain (for AI re-planning in the DAW). */
  async renderPremix(): Promise<AudioBuffer> {
    const sr = this.tracks[0]?.buffer.sampleRate ?? 44100;
    return renderPremix(this.tracks, this.channels, this.masterSettings.busTrimDb, sr, this.fxSettings);
  }

  async dispose() {
    this.run?.end("ok"); this.run = null;
    this.stopSources();
    try { await this.ctx.close(); } catch { /* */ }
  }
}

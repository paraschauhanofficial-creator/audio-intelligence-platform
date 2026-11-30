/**
 * Mix Doctor LIVE — src/intelligence/compare/live.ts
 *
 * Listens to the producer's own DAW (Pro Tools, Logic, Ableton…) through an
 * audio input — the DAW's master / print bus routed to a loopback device — and
 * keeps a rolling TrackProfile of what's playing. The same engines as the
 * offline Mix Doctor run on it twice a second: industry standard (genre),
 * reference match, playback check (six systems) and the heat-map timeline.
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

const FFT = 8192;
const db10 = (v: number) => 10 * Math.log10(Math.max(1e-20, v));
const r1 = (v: number) => Math.round(v * 10) / 10;

export type LiveWindow = "now" | "pass";
export const WINDOW_LABEL: Record<LiveWindow, string> = { now: "Last 10 s", pass: "This pass" };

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
}

/** Audio inputs (labels appear once the browser has microphone permission). */
export async function listInputs(): Promise<MediaDeviceInfo[]> {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter(d => d.kind === "audioinput");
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
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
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
  setPaused(p: boolean) { this.paused = p; }

  constructor(cache?: LiveCache | null) {
    this.state = {
      status: "idle", startedAt: Date.now(), seconds: 0, device: "", sampleRate: 0, channels: 0,
      momentary: -Infinity, shortTerm: -Infinity, integrated: -Infinity, lra: null, truePeak: -Infinity, correlation: 1, levels: [-90, -90],
      profile: cache?.profile ?? null, ind: null, trans: null, cmp: null,
      history: cache?.history ?? [], changes: cache?.changes ?? [], window: "now",
    };
  }

  subscribe(fn: (s: LiveState) => void) { this.listeners.add(fn); fn(this.state); return () => { this.listeners.delete(fn); }; }
  private emit() { for (const f of this.listeners) f(this.state); }
  setGenre(g: string) { this.genre = g; this.baseline = null; this.evaluate(true); }
  setReference(r: TrackProfile | null) { this.reference = r; this.evaluate(true); }
  setWindow(w: LiveWindow) { this.state = { ...this.state, window: w }; this.evaluate(true); }

  async connect(deviceId: string, label: string) {
    await this.disconnect();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        },
      });
      const ctx = new AudioContext({ latencyHint: "playback" });
      this.ctx = ctx;
      await ensureWorklets(ctx);
      const src = ctx.createMediaStreamSource(this.stream);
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
      this.prepareBins(ctx.sampleRate);
      node.port.onmessage = e => { if (e.data?.t === "tick") this.onTick(e.data); };
      const settings = this.stream.getAudioTracks()[0]?.getSettings();
      this.state = { ...this.state, status: "silent", error: undefined, device: label, sampleRate: ctx.sampleRate, channels: settings?.channelCount ?? 2 };
      if (ctx.state === "suspended") await ctx.resume();
      this.emit();
    } catch (e) {
      this.state = { ...this.state, status: "error", error: e instanceof Error ? e.message : String(e) };
      this.emit();
      await this.disconnect(false);
    }
  }

  async disconnect(markIdle = true) {
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null; this.node = null; this.aMid = null; this.aSide = null;
    if (this.ctx) { try { await this.ctx.close(); } catch { /* closed */ } }
    this.ctx = null;
    if (markIdle) { this.state = { ...this.state, status: "idle" }; this.emit(); }
  }

  /** Start a fresh measuring pass (history and change log stay). */
  newPass() {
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

  private onTick(d: { ms: number[]; sq: number[]; lr: number; tp: number; sp: number; low: number[]; high: number[]; chans: number }) {
    if (!this.aMid || !this.aSide || this.paused) return;
    this.aMid.getFloatFrequencyData(this.fMid); this.aSide.getFloatFrequencyData(this.fSide);
    const pm = this.fMid, ps = this.fSide;
    const P = (arr: Float32Array, [a, b]: [number, number]) => { let s = 0; for (let k = a; k <= b; k++) s += Math.pow(10, arr[k] / 10); return s; };
    const ms = d.ms[0] + d.ms[1];
    const silent = powerToLufs(ms) < -60;
    let total = 0, cNum = 0;
    for (let k = 1; k < pm.length; k++) { const v = Math.pow(10, pm[k] / 10); total += v; cNum += v * k * this.binHz; }
    const tick: Tick = {
      t: Date.now(), silent, ms, sq: (d.sq[0] + d.sq[1]) / 2, sqL: d.sq[0], sqR: d.sq[1], lr: d.lr, tp: d.tp, sp: d.sp,
      bands: this.binsBands.map(r => P(pm, r)), third: this.binsThird.map(r => P(pm, r)),
      wMid: this.binsWidth.map(r => P(pm, r)), wSide: this.binsWidth.map(r => P(ps, r)),
      lowMid: P(pm, [1, this.bin120]), lowSide: P(ps, [1, this.bin120]), total, cNum, low: d.low, high: d.high,
    };
    this.ticks.push(tick);
    if (this.ticks.length > 6000) this.ticks.splice(0, this.ticks.length - 6000); // keep 10 minutes of detail
    if (!silent) this.acc.pushSubBlock(d.ms, d.tp, d.sp);
    this.nTick++;
    if (this.nTick % 10 === 0 && !silent) this.stCurve.push(this.acc.shortTerm);
    const lv = (v: number) => (v > 0 ? 20 * Math.log10(v) : -90);
    this.state = {
      ...this.state, status: silent ? "silent" : "listening",
      seconds: this.state.seconds + (silent ? 0 : 0.1),
      momentary: this.acc.momentary, shortTerm: this.acc.shortTerm, integrated: this.acc.integrated, lra: this.acc.lra,
      truePeak: lv(this.acc.truePeakMax), levels: [lv(Math.sqrt(d.sq[0]) * Math.SQRT2), lv(Math.sqrt(d.sq[1]) * Math.SQRT2)],
      correlation: d.sq[0] > 1e-9 && d.sq[1] > 1e-9 ? d.lr / Math.sqrt(d.sq[0] * d.sq[1]) : this.state.correlation,
      channels: d.chans,
    };
    if (this.nTick % 5 === 0) this.evaluate(false); else this.emit();
  }

  /** Build the profile for the chosen window and run every engine on it. */
  private evaluate(force: boolean) {
    const win = this.state.window;
    const all = this.ticks.filter(t => !t.silent);
    const ticks = win === "now" ? all.filter(t => t.t >= Date.now() - 10_000) : all;
    if (ticks.length < 10) { if (force) this.emit(); return; }
    const prof = this.profileOf(ticks, win);
    const ind = industryCheck(prof, this.genre);
    const trans = translationReport(prof, this.genre);
    const cmp = this.reference ? compareTracks(this.reference, prof) : null;
    const envs = Object.fromEntries(trans.results.map(r => [r.env.id, r.score]));
    // score history: one point per second
    const hist = this.state.history;
    const now = Date.now();
    const history = !hist.length || now - hist[hist.length - 1].t >= 1000
      ? [...hist, { t: now, ind: ind.rating, trans: trans.overall, match: cmp?.rating ?? null, envs }].slice(-900) : hist;
    const changes = this.detectChange(prof, ind.rating, trans, envs);
    this.state = { ...this.state, profile: prof, ind, trans, cmp, history, changes };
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

  private profileOf(ticks: Tick[], win: LiveWindow): TrackProfile {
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
    const integrated = win === "pass" ? this.acc.integrated : powerToLufs(sum(t => t.ms) / ticks.length);
    const st = (win === "pass" ? this.acc.shortTermHistory() : this.acc.shortTermHistory().slice(-70)).filter(Number.isFinite).sort((a, b) => a - b);
    const stMed = st.length ? st[st.length >> 1] : integrated;
    const timeline = this.timelineOf(win === "pass" ? ticks : this.ticks.filter(t => t.t >= Date.now() - 60_000));
    return {
      name: win === "pass" ? "Live — this pass" : "Live — last 10 s", duration: ticks.length / 10, sampleRate: this.ctx?.sampleRate ?? 48000, channels: 2,
      integrated, shortTermMax: this.acc.shortTermMax, momentaryMax: this.acc.momentaryMax, lra: this.acc.lra,
      truePeak, samplePeak, plr: Number.isFinite(integrated) ? truePeak - integrated : null, psr: Number.isFinite(stMed) ? truePeak - stMed : null,
      crest: samplePeak - rms, rms, stCurve: this.stCurve.slice(-600),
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
    const keys = [...segs.keys()].sort((a, b) => a - b).slice(-400);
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

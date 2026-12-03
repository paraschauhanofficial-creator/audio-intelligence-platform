/**
 * Shared audio graph — src/intelligence/daw/graph.ts
 *
 * ONE builder for every place audio is processed:
 *   • the live DAW (AudioContext)
 *   • the AI mixer render and AI mastering (OfflineAudioContext)
 *   • DAW export (OfflineAudioContext)
 * Because they share this code, the DAW plays back exactly what the AI made,
 * and export renders exactly what the person hears.
 *
 * Channel strip:  src → HPF → LPF → EQ(low shelf · bell · high shelf) → COMP → FADER
 *                 → WIDTH (M/S | Haas | –) → PAN → MUTE ─┬→ mix bus
 *                                                         ├→ reverb send
 *                                                         └→ delay send
 * Mix bus:        Σ → BUS TRIM → MASTER
 * Master:         GLUE COMP → INPUT GAIN → LOW SHELF → HIGH SHELF → CLIP (4× OS)
 *                 → TRUE-PEAK LIMITER → [meter] → out
 */

import type { ChannelSettings, CompSettings, DelaySettings, FxSettings, MasterSettings, ReverbSettings, WidthMode } from "./types";
import { defaultFx, delayOf, delaySeconds, reverbOf } from "./types";
import { irKey, irSeconds, reverbImpulse } from "./reverb";

export const WORKLET_URL = "/worklets/nokashi-dsp.js";
const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

export function ensureWorklets(ctx: BaseAudioContext): Promise<void> {
  let p = loaded.get(ctx);
  if (!p) {
    p = ctx.audioWorklet.addModule(WORKLET_URL);
    loaded.set(ctx, p);
  }
  return p;
}

/** Push compressor settings into an nk-comp node. */
export function applyComp(node: AudioWorkletNode, c: CompSettings) {
  const p = (n: string) => node.parameters.get(n)!;
  p("active").value = c.on ? 1 : 0;
  p("threshold").value = c.threshold; p("ratio").value = c.ratio;
  p("attack").value = c.attack; p("release").value = c.release;
  p("knee").value = c.knee; p("makeup").value = c.makeup;
  p("mix").value = c.mix ?? 1; p("schpf").value = c.scHpf ?? 0;
}

function compNode(ctx: BaseAudioContext, channels: number, c: CompSettings, report: boolean): AudioWorkletNode {
  const n = new AudioWorkletNode(ctx, "nk-comp", {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [channels],
    channelCount: channels, channelCountMode: "explicit", processorOptions: { report },
  });
  applyComp(n, c);
  return n;
}

/** Master-chain latency in samples (clipper 31 + limiter W+7). */
export function masterLatency(sampleRate: number): number {
  const W = Math.max(8, Math.round(sampleRate * 0.0015));
  return 31 + W + 7;
}

export const dbToLin = (db: number) => Math.pow(10, db / 20);
const HAAS_DELAY_SEC = 0.012;
const HAAS_SIDE_LEVEL = 0.85;

const ramp = (p: AudioParam, v: number, ctx: BaseAudioContext, live: boolean) => {
  if (live) p.setTargetAtTime(v, ctx.currentTime, 0.015);
  else p.value = v;
};

// ── Channel strip ───────────────────────────────────────────────────────────

export interface StripNodes {
  input: AudioNode;            // connect the source here
  trim: GainNode;
  hpf: BiquadFilterNode;
  lpf: BiquadFilterNode;
  eqLow: BiquadFilterNode;
  eqLowMid: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  comp: AudioWorkletNode;
  fader: GainNode;
  panner: StereoPannerNode;
  mute: GainNode;              // post-pan; mute/solo
  reverbSend: GainNode;        // post-fader sends
  delaySend: GainNode;
  reverbPreSend: GainNode;     // pre-fader sends (after the inserts)
  delayPreSend: GainNode;
  analyser: AnalyserNode | null; // live only — post-EQ spectrum for the EQ plugin
  meterL: AnalyserNode | null; // live only
  meterR: AnalyserNode | null;
  width: WidthMode;
  side: GainNode | null;       // M/S side gain (width === "ms")
  extra: AudioNode[];          // width network nodes (for disconnect)
}

function buildWidth(ctx: BaseAudioContext, input: AudioNode, mode: WidthMode, sideBoost: number, extra: AudioNode[], mono: boolean): { out: AudioNode; side: GainNode | null } {
  if (mode === "ms" && !mono) {
    const split = ctx.createChannelSplitter(2);
    input.connect(split);
    const mid = ctx.createGain();
    const lH = ctx.createGain(); lH.gain.value = 0.5;
    const rH = ctx.createGain(); rH.gain.value = 0.5;
    split.connect(lH, 0); split.connect(rH, 1); lH.connect(mid); rH.connect(mid);
    const side = ctx.createGain(); side.gain.value = sideBoost;
    const lP = ctx.createGain(); lP.gain.value = 0.5;
    const rN = ctx.createGain(); rN.gain.value = -0.5;
    split.connect(lP, 0); split.connect(rN, 1); lP.connect(side); rN.connect(side);
    const sideInv = ctx.createGain(); sideInv.gain.value = -1; side.connect(sideInv);
    const merger = ctx.createChannelMerger(2);
    const oL = ctx.createGain(), oR = ctx.createGain();
    mid.connect(oL); side.connect(oL); mid.connect(oR); sideInv.connect(oR);
    oL.connect(merger, 0, 0); oR.connect(merger, 0, 1);
    extra.push(split, mid, lH, rH, side, lP, rN, sideInv, merger, oL, oR);
    return { out: merger, side };
  }
  if (mode === "haas" || (mode === "ms" && mono)) {
    const delay = ctx.createDelay(0.05); delay.delayTime.value = HAAS_DELAY_SEC;
    const wet = ctx.createGain(); wet.gain.value = HAAS_SIDE_LEVEL;
    input.connect(delay); delay.connect(wet);
    const merger = ctx.createChannelMerger(2);
    input.connect(merger, 0, 0); wet.connect(merger, 0, 1);
    extra.push(delay, wet, merger);
    return { out: merger, side: null };
  }
  return { out: input, side: null };
}

export function buildStrip(
  ctx: BaseAudioContext, s: ChannelSettings, out: { bus: AudioNode; reverb: AudioNode | null; delay: AudioNode | null },
  opts: { live: boolean; mono: boolean; audible: boolean },
): StripNodes {
  const nyq = ctx.sampleRate / 2;
  const trim = ctx.createGain(); trim.gain.value = dbToLin(s.trimDb ?? 0);
  const hpf = ctx.createBiquadFilter(); hpf.type = "highpass"; hpf.Q.value = 0.707;
  hpf.frequency.value = Math.max(10, s.hpfHz);
  trim.connect(hpf);
  const lpf = ctx.createBiquadFilter(); lpf.type = "lowpass"; lpf.Q.value = 0.707;
  lpf.frequency.value = s.lpfHz == null ? nyq : Math.min(nyq, s.lpfHz);
  const eqLow = ctx.createBiquadFilter(); eqLow.type = "lowshelf";
  const eqLowMid = ctx.createBiquadFilter(); eqLowMid.type = "peaking";
  eqLowMid.frequency.value = s.eq.lowMidFreq; eqLowMid.gain.value = s.eq.lowMidGain; eqLowMid.Q.value = s.eq.lowMidQ;
  const eqMid = ctx.createBiquadFilter(); eqMid.type = "peaking";
  const eqHigh = ctx.createBiquadFilter(); eqHigh.type = "highshelf";
  eqLow.frequency.value = s.eq.lowFreq; eqLow.gain.value = s.eq.lowGain;
  eqMid.frequency.value = s.eq.midFreq; eqMid.gain.value = s.eq.midGain; eqMid.Q.value = s.eq.midQ;
  eqHigh.frequency.value = Math.min(nyq * 0.95, s.eq.highFreq); eqHigh.gain.value = s.eq.highGain;
  const fader = ctx.createGain(); fader.gain.value = dbToLin(s.gainDb);
  const comp = compNode(ctx, opts.mono ? 1 : 2, s.comp, opts.live);
  hpf.connect(lpf); lpf.connect(eqLow); eqLow.connect(eqLowMid); eqLowMid.connect(eqMid); eqMid.connect(eqHigh); eqHigh.connect(comp); comp.connect(fader);

  const extra: AudioNode[] = [];
  const w = buildWidth(ctx, fader, s.width, s.sideBoost, extra, opts.mono);
  const panner = ctx.createStereoPanner(); panner.pan.value = s.width === "normal" ? s.pan : 0;
  w.out.connect(panner);
  const mute = ctx.createGain(); mute.gain.value = opts.audible ? 1 : 0;
  panner.connect(mute);
  mute.connect(out.bus);

  const g = sendGains(s, opts.audible);
  const reverbSend = ctx.createGain(); reverbSend.gain.value = g.revPost;
  const delaySend = ctx.createGain(); delaySend.gain.value = g.dlyPost;
  mute.connect(reverbSend); mute.connect(delaySend);
  // pre-fader sends tap after the inserts; they ignore the fader but still obey mute/solo
  const reverbPreSend = ctx.createGain(); reverbPreSend.gain.value = g.revPre;
  const delayPreSend = ctx.createGain(); delayPreSend.gain.value = g.dlyPre;
  comp.connect(reverbPreSend); comp.connect(delayPreSend);
  if (out.reverb) { reverbSend.connect(out.reverb); reverbPreSend.connect(out.reverb); }
  if (out.delay) { delaySend.connect(out.delay); delayPreSend.connect(out.delay); }

  let analyser: AnalyserNode | null = null;
  if (opts.live) { analyser = ctx.createAnalyser(); analyser.fftSize = 4096; analyser.smoothingTimeConstant = 0.82; eqHigh.connect(analyser); }

  let meterL: AnalyserNode | null = null, meterR: AnalyserNode | null = null;
  if (opts.live) {
    const split = ctx.createChannelSplitter(2);
    mute.connect(split);
    meterL = ctx.createAnalyser(); meterR = ctx.createAnalyser();
    meterL.fftSize = meterR.fftSize = 1024;
    split.connect(meterL, 0); split.connect(meterR, 1);
    extra.push(split);
  }
  return { input: trim, trim, hpf, lpf, eqLow, eqLowMid, eqMid, eqHigh, comp, fader, panner, mute, reverbSend, delaySend, reverbPreSend, delayPreSend, analyser, meterL, meterR, width: s.width, side: w.side, extra };
}

/** Send gains: post-fader sends ride the mute node; pre-fader sends get mute/solo here. */
function sendGains(s: ChannelSettings, audible: boolean) {
  const a = audible ? 1 : 0;
  return {
    revPost: s.reverbPre ? 0 : s.reverbSend, revPre: s.reverbPre ? s.reverbSend * a : 0,
    dlyPost: s.delayPre ? 0 : s.delaySend, dlyPre: s.delayPre ? s.delaySend * a : 0,
  };
}

/** Apply settings to an existing strip (width-mode changes need a rebuild). */
export function updateStrip(ctx: BaseAudioContext, n: StripNodes, s: ChannelSettings, audible: boolean) {
  const nyq = ctx.sampleRate / 2;
  ramp(n.trim.gain, dbToLin(s.trimDb ?? 0), ctx, true);
  ramp(n.hpf.frequency, Math.max(10, s.hpfHz), ctx, true);
  ramp(n.lpf.frequency, s.lpfHz == null ? nyq : Math.min(nyq, s.lpfHz), ctx, true);
  ramp(n.eqLow.frequency, s.eq.lowFreq, ctx, true); ramp(n.eqLow.gain, s.eq.lowGain, ctx, true);
  ramp(n.eqLowMid.frequency, s.eq.lowMidFreq, ctx, true); ramp(n.eqLowMid.gain, s.eq.lowMidGain, ctx, true); ramp(n.eqLowMid.Q, s.eq.lowMidQ, ctx, true);
  ramp(n.eqMid.frequency, s.eq.midFreq, ctx, true); ramp(n.eqMid.gain, s.eq.midGain, ctx, true); ramp(n.eqMid.Q, s.eq.midQ, ctx, true);
  ramp(n.eqHigh.frequency, Math.min(nyq * 0.95, s.eq.highFreq), ctx, true); ramp(n.eqHigh.gain, s.eq.highGain, ctx, true);
  applyComp(n.comp, s.comp);
  ramp(n.fader.gain, dbToLin(s.gainDb), ctx, true);
  ramp(n.panner.pan, s.width === "normal" ? s.pan : 0, ctx, true);
  ramp(n.mute.gain, audible ? 1 : 0, ctx, true);
  const g = sendGains(s, audible);
  ramp(n.reverbSend.gain, g.revPost, ctx, true); ramp(n.reverbPreSend.gain, g.revPre, ctx, true);
  ramp(n.delaySend.gain, g.dlyPost, ctx, true); ramp(n.delayPreSend.gain, g.dlyPre, ctx, true);
  if (n.side) ramp(n.side.gain, s.sideBoost, ctx, true);
}

export function isAudible(id: string, all: Record<string, ChannelSettings>): boolean {
  const s = all[id];
  if (!s || s.mute) return false;
  const anySolo = Object.values(all).some(c => c.solo);
  return !anySolo || s.solo;
}

// ── FX returns (our own reverb + delay) ────────────────────────────────────

/** Legacy helper kept for callers that only need an impulse (default plate). */
export function makeReverbImpulse(ctx: BaseAudioContext, seconds = 2.2): AudioBuffer {
  return impulseBuffer(ctx, { ...reverbOf({ ...defaultFx(), reverbSeconds: seconds }) });
}
function impulseBuffer(ctx: BaseAudioContext, r: ReverbSettings): AudioBuffer {
  const [L, R] = reverbImpulse(r, ctx.sampleRate);
  const buf = ctx.createBuffer(2, L.length, ctx.sampleRate);
  buf.copyToChannel(L, 0); buf.copyToChannel(R, 1);
  return buf;
}
const eqPower = (mix: number) => ({ wet: Math.sin((Math.max(0, Math.min(1, mix)) * Math.PI) / 2), dry: Math.cos((Math.max(0, Math.min(1, mix)) * Math.PI) / 2) });
function driveCurve(drive: number): Float32Array<ArrayBuffer> | null {
  if (drive <= 0.001) return null;
  const k = 1 + drive * 5, n = 1024, c = new Float32Array(n), norm = Math.tanh(k);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / norm; }
  return c;
}

export interface ReverbReturn {
  input: GainNode; pre: DelayNode; lowCut: BiquadFilterNode; highCut: BiquadFilterNode; conv: ConvolverNode;
  wet: GainNode; dry: GainNode; ret: GainNode; key: string; timer: ReturnType<typeof setTimeout> | null;
}
export interface DelayReturn {
  input: GainNode; split: ChannelSplitterNode; merge: ChannelMergerNode;
  dl: [DelayNode, DelayNode]; hp: [BiquadFilterNode, BiquadFilterNode]; lp: [BiquadFilterNode, BiquadFilterNode]; sat: [WaveShaperNode, WaveShaperNode];
  inLL: GainNode; inRL: GainNode; inRR: GainNode;                    // input routing (normal vs ping-pong)
  fbLL: GainNode; fbLR: GainNode; fbRR: GainNode; fbRL: GainNode;    // feedback matrix
  wLL: GainNode; wLR: GainNode; wRR: GainNode; wRL: GainNode;        // width matrix
  lfo: OscillatorNode; lfoL: GainNode; lfoR: GainNode;
  wet: GainNode; dry: GainNode; ret: GainNode; drive: number;
}
export interface FxReturns {
  reverbIn: GainNode; delayIn: GainNode; reverb: ReverbReturn; delay: DelayReturn; nodes: AudioNode[];
  /** kept for older callers */ conv: ConvolverNode; seconds: number;
}

function buildReverb(ctx: BaseAudioContext, bus: AudioNode, r: ReverbSettings, nodes: AudioNode[]): ReverbReturn {
  const input = ctx.createGain(); input.channelCount = 2; input.channelCountMode = "explicit";
  const pre = ctx.createDelay(0.5); pre.delayTime.value = r.preDelayMs / 1000;
  const lowCut = ctx.createBiquadFilter(); lowCut.type = "highpass"; lowCut.Q.value = 0.707; lowCut.frequency.value = r.lowCut;
  const highCut = ctx.createBiquadFilter(); highCut.type = "lowpass"; highCut.Q.value = 0.707; highCut.frequency.value = Math.min(ctx.sampleRate * 0.45, r.highCut);
  const conv = ctx.createConvolver(); conv.normalize = false; conv.buffer = impulseBuffer(ctx, r);
  const { wet: w, dry: d } = eqPower(r.mix);
  const wet = ctx.createGain(); wet.gain.value = w;
  const dry = ctx.createGain(); dry.gain.value = d;
  const ret = ctx.createGain(); ret.gain.value = dbToLin(r.returnDb);
  input.connect(pre); pre.connect(lowCut); lowCut.connect(highCut); highCut.connect(conv); conv.connect(wet); wet.connect(ret);
  input.connect(dry); dry.connect(ret); ret.connect(bus);
  nodes.push(input, pre, lowCut, highCut, conv, wet, dry, ret);
  return { input, pre, lowCut, highCut, conv, wet, dry, ret, key: irKey(r), timer: null };
}

function buildDelay(ctx: BaseAudioContext, bus: AudioNode, d: DelaySettings, nodes: AudioNode[]): DelayReturn {
  const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; nodes.push(n); return n; };
  const input = g(); input.channelCount = 2; input.channelCountMode = "explicit";
  const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
  input.connect(split);
  const mk = () => {
    const dl = ctx.createDelay(4); dl.delayTime.value = delaySeconds(d);
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.Q.value = 0.6;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.6;
    const sat = ctx.createWaveShaper(); sat.oversample = "2x";
    dl.connect(hp); hp.connect(lp); lp.connect(sat);
    nodes.push(dl, hp, lp, sat);
    return { dl, hp, lp, sat };
  };
  const L = mk(), R = mk();
  const inLL = g(), inRL = g(), inRR = g();
  split.connect(inLL, 0); split.connect(inRL, 1); split.connect(inRR, 1);
  inLL.connect(L.dl); inRL.connect(L.dl); inRR.connect(R.dl);
  const fbLL = g(), fbLR = g(), fbRR = g(), fbRL = g();
  L.sat.connect(fbLL); fbLL.connect(L.dl); L.sat.connect(fbLR); fbLR.connect(R.dl);
  R.sat.connect(fbRR); fbRR.connect(R.dl); R.sat.connect(fbRL); fbRL.connect(L.dl);
  const wLL = g(), wLR = g(), wRR = g(), wRL = g();
  L.sat.connect(wLL); wLL.connect(merge, 0, 0); L.sat.connect(wLR); wLR.connect(merge, 0, 1);
  R.sat.connect(wRR); wRR.connect(merge, 0, 1); R.sat.connect(wRL); wRL.connect(merge, 0, 0);
  const lfo = ctx.createOscillator(); lfo.type = "sine";
  const lfoL = g(0), lfoR = g(0);
  lfo.connect(lfoL); lfo.connect(lfoR); lfoL.connect(L.dl.delayTime); lfoR.connect(R.dl.delayTime);
  lfo.start();
  const wet = g(), dry = g(), ret = g();
  merge.connect(wet); wet.connect(ret); input.connect(dry); dry.connect(ret); ret.connect(bus);
  nodes.push(split, merge, lfo);
  const dr: DelayReturn = {
    input, split, merge, dl: [L.dl, R.dl], hp: [L.hp, R.hp], lp: [L.lp, R.lp], sat: [L.sat, R.sat],
    inLL, inRL, inRR, fbLL, fbLR, fbRR, fbRL, wLL, wLR, wRR, wRL, lfo, lfoL, lfoR, wet, dry, ret, drive: -1,
  };
  applyDelay(ctx, dr, d, false);
  return dr;
}

function applyDelay(ctx: BaseAudioContext, r: DelayReturn, d: DelaySettings, live: boolean) {
  const t = delaySeconds(d), fb = Math.max(0, Math.min(0.95, d.feedback)), pp = d.pingPong ? 1 : 0;
  const nyq = ctx.sampleRate * 0.45;
  for (let c = 0; c < 2; c++) {
    ramp(r.dl[c].delayTime, t, ctx, live);
    ramp(r.hp[c].frequency, Math.max(20, Math.min(nyq, d.hpf)), ctx, live);
    ramp(r.lp[c].frequency, Math.max(200, Math.min(nyq, d.lpf)), ctx, live);
  }
  if (Math.abs(r.drive - d.drive) > 1e-4) { const cv = driveCurve(d.drive); r.sat[0].curve = cv; r.sat[1].curve = cv; r.drive = d.drive; }
  // input: normal = L→L, R→R · ping-pong = (L+R)/2 → left line only
  ramp(r.inLL.gain, pp ? 0.5 : 1, ctx, live); ramp(r.inRL.gain, pp ? 0.5 : 0, ctx, live); ramp(r.inRR.gain, pp ? 0 : 1, ctx, live);
  // feedback: normal = each line into itself · ping-pong = each line into the other
  ramp(r.fbLL.gain, pp ? 0 : fb, ctx, live); ramp(r.fbRR.gain, pp ? 0 : fb, ctx, live);
  ramp(r.fbLR.gain, pp ? fb : 0, ctx, live); ramp(r.fbRL.gain, pp ? fb : 0, ctx, live);
  // width: 0 = mono, 1 = full
  const w = Math.max(0, Math.min(1, d.width)), self = (1 + w) / 2, cross = (1 - w) / 2;
  ramp(r.wLL.gain, self, ctx, live); ramp(r.wRR.gain, self, ctx, live); ramp(r.wLR.gain, cross, ctx, live); ramp(r.wRL.gain, cross, ctx, live);
  // modulation (ms of wobble, L and R in opposite phase)
  const depth = Math.max(0, Math.min(20, d.modDepth)) / 1000;
  ramp(r.lfo.frequency, Math.max(0.05, Math.min(8, d.modRate)), ctx, live);
  ramp(r.lfoL.gain, depth, ctx, live); ramp(r.lfoR.gain, -depth, ctx, live);
  const m = eqPower(d.mix);
  ramp(r.wet.gain, m.wet, ctx, live); ramp(r.dry.gain, m.dry, ctx, live); ramp(r.ret.gain, dbToLin(d.returnDb), ctx, live);
}

function applyReverb(ctx: BaseAudioContext, r: ReverbReturn, rv: ReverbSettings, live: boolean) {
  ramp(r.pre.delayTime, Math.max(0, Math.min(0.5, rv.preDelayMs / 1000)), ctx, live);
  ramp(r.lowCut.frequency, Math.max(20, rv.lowCut), ctx, live);
  ramp(r.highCut.frequency, Math.min(ctx.sampleRate * 0.45, rv.highCut), ctx, live);
  const m = eqPower(rv.mix);
  ramp(r.wet.gain, m.wet, ctx, live); ramp(r.dry.gain, m.dry, ctx, live); ramp(r.ret.gain, dbToLin(rv.returnDb), ctx, live);
  const key = irKey(rv);
  if (key !== r.key) {
    r.key = key;
    if (!live) { r.conv.buffer = impulseBuffer(ctx, rv); return; }
    // regenerating a long impulse on every knob step would stutter — settle first
    if (r.timer) clearTimeout(r.timer);
    r.timer = setTimeout(() => { r.timer = null; r.conv.buffer = impulseBuffer(ctx, rv); }, 140);
  }
}

export function buildFxReturns(ctx: BaseAudioContext, bus: AudioNode, fx: FxSettings = defaultFx()): FxReturns {
  const nodes: AudioNode[] = [];
  const reverb = buildReverb(ctx, bus, reverbOf(fx), nodes);
  const delay = buildDelay(ctx, bus, delayOf(fx), nodes);
  return { reverbIn: reverb.input, delayIn: delay.input, reverb, delay, nodes, conv: reverb.conv, seconds: reverbOf(fx).decay };
}

export function updateFx(ctx: BaseAudioContext, r: FxReturns, fx: FxSettings) {
  applyReverb(ctx, r.reverb, reverbOf(fx), true);
  applyDelay(ctx, r.delay, delayOf(fx), true);
  r.seconds = reverbOf(fx).decay;
}

/** How long the returns ring after the music stops (for offline renders). */
export function fxTail(fx: FxSettings): number {
  const rv = reverbOf(fx), d = delayOf(fx);
  const rvT = rv.preDelayMs / 1000 + irSeconds(rv);
  const fb = Math.min(0.95, d.feedback), dt = delaySeconds(d);
  const dlT = fb > 0.01 ? dt * Math.min(40, Math.log(0.001) / Math.log(fb)) : dt;
  return Math.min(16, Math.max(rvT, dlT) + 0.2);
}

// ── Master chain ───────────────────────────────────────────────────────────

export interface MasterNodes {
  busTrim: GainNode;       // mix bus lands here
  glue: AudioWorkletNode;  // mix-bus compressor
  input: GainNode;
  lowShelf: BiquadFilterNode;
  bell1: BiquadFilterNode;
  bell2: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  analyser: AnalyserNode | null; // live: post-EQ spectrum
  clipper: AudioWorkletNode;
  limiter: AudioWorkletNode;
  meter: AudioWorkletNode | null;
  output: AudioNode;
}

export async function buildMaster(ctx: BaseAudioContext, m: MasterSettings, dest: AudioNode, live: boolean): Promise<MasterNodes> {
  await ensureWorklets(ctx);
  const busTrim = ctx.createGain(); busTrim.gain.value = dbToLin(m.busTrimDb);
  busTrim.channelCount = 2; busTrim.channelCountMode = "explicit";
  const input = ctx.createGain(); input.gain.value = dbToLin(m.inputGain);
  const lowShelf = ctx.createBiquadFilter(); lowShelf.type = "lowshelf";
  const highShelf = ctx.createBiquadFilter(); highShelf.type = "highshelf";
  const bell1 = ctx.createBiquadFilter(); bell1.type = "peaking";
  const bell2 = ctx.createBiquadFilter(); bell2.type = "peaking";
  const clipper = new AudioWorkletNode(ctx, "nk-clipper", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
  const limiter = new AudioWorkletNode(ctx, "nk-limiter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit", processorOptions: { report: live } });
  const glue = compNode(ctx, 2, m.glue, live);
  busTrim.connect(glue); glue.connect(input); input.connect(lowShelf); lowShelf.connect(bell1); bell1.connect(bell2); bell2.connect(highShelf); highShelf.connect(clipper); clipper.connect(limiter);
  let analyser: AnalyserNode | null = null;
  if (live) { analyser = ctx.createAnalyser(); analyser.fftSize = 4096; analyser.smoothingTimeConstant = 0.82; highShelf.connect(analyser); }
  let meter: AudioWorkletNode | null = null;
  if (live) {
    meter = new AudioWorkletNode(ctx, "nk-meter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
    limiter.connect(meter); meter.connect(dest);
  } else {
    limiter.connect(dest);
  }
  const nodes: MasterNodes = { busTrim, glue, input, lowShelf, bell1, bell2, highShelf, analyser, clipper, limiter, meter, output: meter ?? limiter };
  applyMaster(ctx, nodes, m, false);
  return nodes;
}

export function applyMaster(ctx: BaseAudioContext, n: MasterNodes, m: MasterSettings, live = true) {
  const nyq = ctx.sampleRate / 2;
  ramp(n.busTrim.gain, dbToLin(m.busTrimDb), ctx, live);
  applyComp(n.glue, m.glue);
  ramp(n.input.gain, dbToLin(m.inputGain), ctx, live);
  ramp(n.lowShelf.frequency, m.lowShelfFreq, ctx, live);
  ramp(n.lowShelf.gain, m.bypass.eq ? 0 : m.lowShelfGain, ctx, live);
  const eqOff = m.bypass.eq;
  ramp(n.bell1.frequency, Math.min(nyq * 0.9, m.bell1Freq ?? 350), ctx, live); ramp(n.bell1.Q, m.bell1Q ?? 0.9, ctx, live); ramp(n.bell1.gain, eqOff ? 0 : m.bell1Gain ?? 0, ctx, live);
  ramp(n.bell2.frequency, Math.min(nyq * 0.9, m.bell2Freq ?? 3000), ctx, live); ramp(n.bell2.Q, m.bell2Q ?? 0.9, ctx, live); ramp(n.bell2.gain, eqOff ? 0 : m.bell2Gain ?? 0, ctx, live);
  ramp(n.highShelf.frequency, Math.min(nyq * 0.95, m.highShelfFreq), ctx, live);
  ramp(n.highShelf.gain, m.bypass.eq ? 0 : m.highShelfGain, ctx, live);
  const p = (node: AudioWorkletNode, name: string) => node.parameters.get(name)!;
  p(n.clipper, "threshold").value = m.bypass.clip ? 1 : Math.max(0.5, Math.min(1, m.saturationDrive));
  p(n.limiter, "ceiling").value = m.limiterCeiling;
  p(n.limiter, "release").value = m.limiterRelease;
  p(n.limiter, "active").value = m.bypass.limiter ? 0 : 1;
}

// ── Offline renders ────────────────────────────────────────────────────────

export interface RenderTrack { id: string; buffer: AudioBuffer; start?: number } // start: timeline position (s), may be < 0 (clip trimmed at the front)
/** Where a track ends on the timeline. */
export const trackEnd = (t: RenderTrack) => (t.start ?? 0) + t.buffer.duration;

/** Render the mix bus (pre-master, post bus-trim) for the given tracks. */
export async function renderPremix(
  tracks: RenderTrack[], channels: Record<string, ChannelSettings>, busTrimDb: number, sampleRate: number, fx: FxSettings = defaultFx(),
): Promise<AudioBuffer> {
  const dur = Math.max(...tracks.map(trackEnd));
  const anySend = tracks.some(t => (channels[t.id]?.reverbSend ?? 0) > 0 || (channels[t.id]?.delaySend ?? 0) > 0);
  const tail = anySend ? fxTail(fx) : 0;
  const ctx = new OfflineAudioContext(2, Math.ceil((dur + tail) * sampleRate), sampleRate);
  await ensureWorklets(ctx);
  const bus = ctx.createGain(); bus.gain.value = dbToLin(busTrimDb);
  bus.channelCount = 2; bus.channelCountMode = "explicit";
  bus.connect(ctx.destination);
  const fxr = anySend ? buildFxReturns(ctx, bus, fx) : null;
  for (const t of tracks) {
    const s = channels[t.id];
    if (!s) continue;
    const src = ctx.createBufferSource(); src.buffer = t.buffer;
    const strip = buildStrip(ctx, s, { bus, reverb: fxr?.reverbIn ?? null, delay: fxr?.delayIn ?? null },
      { live: false, mono: t.buffer.numberOfChannels === 1, audible: isAudible(t.id, channels) });
    src.connect(strip.input);
    const at = t.start ?? 0;
    if (at + t.buffer.duration <= 0) continue;
    src.start(Math.max(0, at), Math.max(0, -at)); // a clip moved left of 0 starts part-way in
  }
  return ctx.startRendering();
}

/** Run a stereo buffer through the master chain (latency compensated). */
export async function renderMaster(premix: AudioBuffer, m: MasterSettings): Promise<AudioBuffer> {
  const sr = premix.sampleRate, lat = masterLatency(sr);
  const ctx = new OfflineAudioContext(2, premix.length + lat, sr);
  const nodes = await buildMaster(ctx, { ...m, busTrimDb: 0 }, ctx.destination, false);
  const src = ctx.createBufferSource(); src.buffer = premix; src.connect(nodes.busTrim); src.start(0);
  const rendered = await ctx.startRendering();
  const out = new AudioBuffer({ numberOfChannels: 2, length: premix.length, sampleRate: sr });
  for (let c = 0; c < 2; c++) out.copyToChannel(rendered.getChannelData(c).subarray(lat, lat + premix.length), c);
  return out;
}

/**
 * Render ONE channel pre-fader (filters + EQ + comp, fader 0 dB, centred, dry)
 * so the AI can measure exactly what its processing did to the level.
 */
export async function renderStripPreFader(buffer: AudioBuffer, s: ChannelSettings): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, buffer.length, buffer.sampleRate);
  await ensureWorklets(ctx);
  const flat: ChannelSettings = { ...s, gainDb: 0, pan: 0, width: "normal", reverbSend: 0, delaySend: 0, mute: false, solo: false };
  const src = ctx.createBufferSource(); src.buffer = buffer;
  const strip = buildStrip(ctx, flat, { bus: ctx.destination, reverb: null, delay: null }, { live: false, mono: buffer.numberOfChannels === 1, audible: true });
  src.connect(strip.input); src.start(0);
  return ctx.startRendering();
}

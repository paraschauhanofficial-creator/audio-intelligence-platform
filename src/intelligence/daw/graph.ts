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

import type { ChannelSettings, CompSettings, FxSettings, MasterSettings, WidthMode } from "./types";
import { defaultFx } from "./types";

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
  reverbSend: GainNode;
  delaySend: GainNode;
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

  const reverbSend = ctx.createGain(); reverbSend.gain.value = s.reverbSend;
  const delaySend = ctx.createGain(); delaySend.gain.value = s.delaySend;
  mute.connect(reverbSend); mute.connect(delaySend);
  if (out.reverb) reverbSend.connect(out.reverb);
  if (out.delay) delaySend.connect(out.delay);

  let meterL: AnalyserNode | null = null, meterR: AnalyserNode | null = null;
  if (opts.live) {
    const split = ctx.createChannelSplitter(2);
    mute.connect(split);
    meterL = ctx.createAnalyser(); meterR = ctx.createAnalyser();
    meterL.fftSize = meterR.fftSize = 1024;
    split.connect(meterL, 0); split.connect(meterR, 1);
    extra.push(split);
  }
  return { input: trim, trim, hpf, lpf, eqLow, eqLowMid, eqMid, eqHigh, comp, fader, panner, mute, reverbSend, delaySend, meterL, meterR, width: s.width, side: w.side, extra };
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
  ramp(n.reverbSend.gain, s.reverbSend, ctx, true);
  ramp(n.delaySend.gain, s.delaySend, ctx, true);
  if (n.side) ramp(n.side.gain, s.sideBoost, ctx, true);
}

export function isAudible(id: string, all: Record<string, ChannelSettings>): boolean {
  const s = all[id];
  if (!s || s.mute) return false;
  const anySolo = Object.values(all).some(c => c.solo);
  return !anySolo || s.solo;
}

// ── FX returns (our own reverb + delay) ────────────────────────────────────

/** Deterministic stereo plate-ish impulse (2.2 s, pre-delay 18 ms). */
export function makeReverbImpulse(ctx: BaseAudioContext, seconds = 2.2): AudioBuffer {
  const sr = ctx.sampleRate, len = Math.floor(sr * Math.min(4, seconds + 0.3)), pre = Math.floor(sr * 0.018);
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 0x1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sr;
      const env = Math.exp(-t * (6.9 / seconds));    // −60 dB at `seconds` (RT60)
      const damp = 0.35 + 0.6 * Math.exp(-t * 2.5); // highs decay faster
      lp = lp + damp * (rnd() - lp);
      d[i] = lp * env * 0.35;
    }
  }
  return buf;
}

export interface FxReturns { reverbIn: GainNode; delayIn: GainNode; conv: ConvolverNode; delay: DelayNode; feedback: GainNode; nodes: AudioNode[]; seconds: number }

export function buildFxReturns(ctx: BaseAudioContext, bus: AudioNode, fx: FxSettings = defaultFx()): FxReturns {
  const reverbIn = ctx.createGain();
  const conv = ctx.createConvolver(); conv.normalize = false; conv.buffer = makeReverbImpulse(ctx, fx.reverbSeconds);
  const revHp = ctx.createBiquadFilter(); revHp.type = "highpass"; revHp.frequency.value = 180;
  reverbIn.connect(revHp); revHp.connect(conv); conv.connect(bus);

  const delayIn = ctx.createGain();
  const dl = ctx.createDelay(2); dl.delayTime.value = Math.min(1.9, fx.delayMs / 1000); // tempo-synced by the AI
  const fb = ctx.createGain(); fb.gain.value = Math.min(0.9, Math.max(0, fx.delayFeedback));
  const tone = ctx.createBiquadFilter(); tone.type = "lowpass"; tone.frequency.value = 5000;
  delayIn.connect(dl); dl.connect(tone); tone.connect(fb); fb.connect(dl); tone.connect(bus);
  return { reverbIn, delayIn, conv, delay: dl, feedback: fb, nodes: [conv, revHp, dl, fb, tone], seconds: fx.reverbSeconds };
}

export function updateFx(ctx: BaseAudioContext, r: FxReturns, fx: FxSettings) {
  if (Math.abs(r.seconds - fx.reverbSeconds) > 0.01) { r.conv.buffer = makeReverbImpulse(ctx, fx.reverbSeconds); r.seconds = fx.reverbSeconds; }
  ramp(r.delay.delayTime, Math.min(1.9, fx.delayMs / 1000), ctx, true);
  ramp(r.feedback.gain, Math.min(0.9, Math.max(0, fx.delayFeedback)), ctx, true);
}

// ── Master chain ───────────────────────────────────────────────────────────

export interface MasterNodes {
  busTrim: GainNode;       // mix bus lands here
  glue: AudioWorkletNode;  // mix-bus compressor
  input: GainNode;
  lowShelf: BiquadFilterNode;
  highShelf: BiquadFilterNode;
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
  const clipper = new AudioWorkletNode(ctx, "nk-clipper", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
  const limiter = new AudioWorkletNode(ctx, "nk-limiter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit", processorOptions: { report: live } });
  const glue = compNode(ctx, 2, m.glue, live);
  busTrim.connect(glue); glue.connect(input); input.connect(lowShelf); lowShelf.connect(highShelf); highShelf.connect(clipper); clipper.connect(limiter);
  let meter: AudioWorkletNode | null = null;
  if (live) {
    meter = new AudioWorkletNode(ctx, "nk-meter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
    limiter.connect(meter); meter.connect(dest);
  } else {
    limiter.connect(dest);
  }
  const nodes: MasterNodes = { busTrim, glue, input, lowShelf, highShelf, clipper, limiter, meter, output: meter ?? limiter };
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
  ramp(n.highShelf.frequency, Math.min(nyq * 0.95, m.highShelfFreq), ctx, live);
  ramp(n.highShelf.gain, m.bypass.eq ? 0 : m.highShelfGain, ctx, live);
  const p = (node: AudioWorkletNode, name: string) => node.parameters.get(name)!;
  p(n.clipper, "threshold").value = m.bypass.clip ? 1 : Math.max(0.5, Math.min(1, m.saturationDrive));
  p(n.limiter, "ceiling").value = m.limiterCeiling;
  p(n.limiter, "release").value = m.limiterRelease;
  p(n.limiter, "active").value = m.bypass.limiter ? 0 : 1;
}

// ── Offline renders ────────────────────────────────────────────────────────

export interface RenderTrack { id: string; buffer: AudioBuffer }

/** Render the mix bus (pre-master, post bus-trim) for the given tracks. */
export async function renderPremix(
  tracks: RenderTrack[], channels: Record<string, ChannelSettings>, busTrimDb: number, sampleRate: number, fx: FxSettings = defaultFx(),
): Promise<AudioBuffer> {
  const dur = Math.max(...tracks.map(t => t.buffer.duration));
  const anySend = tracks.some(t => (channels[t.id]?.reverbSend ?? 0) > 0 || (channels[t.id]?.delaySend ?? 0) > 0);
  const tail = anySend ? Math.min(4, fx.reverbSeconds + 0.5) : 0;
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
    src.start(0);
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

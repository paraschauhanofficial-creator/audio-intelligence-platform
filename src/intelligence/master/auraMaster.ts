/**
 * Aura Master V2 — src/intelligence/master/auraMaster.ts
 *
 * Chain (shared with the live DAW via ../daw/graph.ts, so DAW playback,
 * AI mastering and export are the same DSP):
 *   INPUT GAIN → LOW SHELF → HIGH SHELF → SOFT CLIP (4× OS) → TRUE-PEAK LIMITER
 *
 * Fixes vs V1:
 *   – Loudness was measured without K-weighting plus a "+3.8 LU" fudge, and the
 *     input gain was computed BEFORE limiting, so masters missed the target
 *     (usually quieter than asked). V2 measures with our BS.1770 engine and
 *     iterates the input gain on the real chain until integrated loudness is
 *     within ±0.2 LU of the target.
 *   – The limiter was a sample-peak follower with no look-ahead (overshoot,
 *     inter-sample overs). V2 uses a 4× true-peak look-ahead limiter.
 *   – EQ was a fixed −1.5/+1.5 dB smile. V2 sets the shelves from the mix's
 *     own tonal balance against a pink-noise reference (gentle, clamped).
 *   – 16-bit export now uses TPDF dither.
 *   – V2.1 genre intelligence: tonal reference tilted per genre (hip-hop &
 *     EDM expect more low end, jazz/folk/lo-fi a softer top), genre clip
 *     threshold and limiter release, and a mix-bus glue compressor planned to
 *     the genre's gain-reduction target on this exact mix.
 */
import { measureLoudness, integratedLufs, DEFAULT_TARGET_LUFS } from "../loudness/bs1770";
import { renderMaster } from "../daw/graph";
import { defaultMaster, type MasterSettings } from "../daw/types";
import { planThreshold } from "../dsp/compressor";
import { resolveGenre, type GenreProfile } from "../genre/profiles";
import { trackEngine } from "@/lib/engineTelemetry";

export interface MasterParams {
  inputGain?: number;
  lowShelfGain?: number;
  lowShelfFreq?: number;
  highShelfGain?: number;
  highShelfFreq?: number;
  saturationDrive?: number;
  limiterCeiling?: number;
  targetLUFS?: number;
}

export interface MasterResult {
  masterBlob: Blob;
  lufs: number | null;
  truePeak: number | null;
  dynamicRange: number | null;
  lra: number | null;
  rms: number | null;
  freqSub: number | null;
  freqBass: number | null;
  freqLowMid: number | null;
  freqMid: number | null;
  freqHighMid: number | null;
  freqAir: number | null;
  stereoCorrelation: number | null;
  stereoWidth: number | null;
  // Chain params used
  inputGain: number;
  lowShelfGain: number;
  lowShelfFreq: number;
  highShelfGain: number;
  highShelfFreq: number;
  saturationDrive: number;
  limiterCeiling: number;
  targetLUFS: number;
  settings: MasterSettings;
  masterBuffer: AudioBuffer;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const chOf = (b: AudioBuffer) => { const o: Float32Array[] = []; for (let c = 0; c < b.numberOfChannels; c++) o.push(b.getChannelData(c)); return o; };

/** Stereo copy of any buffer (mono → dual mono). */
export function toStereo(b: AudioBuffer): AudioBuffer {
  if (b.numberOfChannels === 2) return b;
  const out = new AudioBuffer({ numberOfChannels: 2, length: b.length, sampleRate: b.sampleRate });
  out.copyToChannel(b.getChannelData(0), 0);
  out.copyToChannel(b.getChannelData(b.numberOfChannels > 1 ? 1 : 0), 1);
  return out;
}

// ── Tonal balance (pink reference) ─────────────────────────────────────────
const BANDS = [
  { key: "sub", lo: 20, hi: 60 }, { key: "bass", lo: 60, hi: 200 }, { key: "lowMid", lo: 200, hi: 500 },
  { key: "mid", lo: 500, hi: 2000 }, { key: "highMid", lo: 2000, hi: 6000 }, { key: "air", lo: 6000, hi: 20000 },
] as const;
const pinkRef = (lo: number, hi: number) => 10 * Math.log10(Math.log(hi / lo) / (hi - lo));

/** Gentle shelf corrections (dB) that move the mix toward a pink balance. */
export function planTonalBalance(premix: AudioBuffer, genre?: GenreProfile): { low: number; high: number } {
  const f = analyzeChannelsFrequency(chOf(premix) as Float32Array<ArrayBuffer>[], premix.sampleRate);
  if (f.mid == null || f.bass == null || f.highMid == null) return { low: 0, high: 0 };
  const refMid = pinkRef(500, 2000);
  const dev = (k: (typeof BANDS)[number]["key"]) => {
    const b = BANDS.find(x => x.key === k)!;
    const v = (f as Record<string, number | null>)[k];
    return v == null ? 0 : (v - f.mid!) - (pinkRef(b.lo, b.hi) - refMid);
  };
  // genre reference: how much more (or less) low end / top than pink is "right"
  const lowDev = 0.4 * dev("sub") + 0.6 * dev("bass") - (genre?.master.lowTilt ?? 0);
  const highDev = 0.6 * dev("highMid") + 0.4 * dev("air") - (genre?.master.highTilt ?? 0);
  const shape = (d: number, lo: number, hi: number) => {
    if (Math.abs(d) < 1.5) return 0;               // dead band — leave good mixes alone
    return Math.max(lo, Math.min(hi, -d * 0.4));   // correct 40 % of the deviation
  };
  return { low: r2(shape(lowDev, -3, 2)), high: r2(shape(highDev, -2, 3)) };
}

// ── Planning (AI decisions) ─────────────────────────────────────────────────

export interface MasterPlan { settings: MasterSettings; mastered: AudioBuffer; lufs: number; passes: number }

/** Telemetry wrapper — see lib/engineTelemetry.ts (engine "mastering"). */
export function planMaster(...args: Parameters<typeof planMasterImpl>) {
  return trackEngine("mastering", () => planMasterImpl(...args), { audioSec: args[0].duration });
}
/**
 * Plan + render a master for a stereo premix. Iterates input gain on the real
 * chain (secant method) until integrated loudness hits the target.
 */
async function planMasterImpl(premixIn: AudioBuffer, opts: Partial<MasterSettings> & { autoEq?: boolean; genre?: string | null } = {}): Promise<MasterPlan> {
  const premix = toStereo(premixIn);
  const { genre: genreText, autoEq, ...rest } = opts;
  const g = genreText !== undefined ? resolveGenre(genreText) : null;
  const d = defaultMaster();
  const base: MasterSettings = { ...d, ...rest, glue: { ...d.glue, ...(rest.glue ?? {}) }, bypass: { ...d.bypass, ...(rest.bypass ?? {}) } };
  if (g) {
    // genre character — only where the caller didn't pin a value
    if (rest.saturationDrive === undefined) base.saturationDrive = g.master.clip;
    if (rest.limiterRelease === undefined) base.limiterRelease = g.master.release;
    if (rest.limiterCeiling === undefined) base.limiterCeiling = g.master.ceiling;
    if (rest.targetLUFS === undefined) base.targetLUFS = g.master.targetLUFS;
    if (rest.glue === undefined) {
      if (g.master.glue && g.master.glue.gr > 0) {
        const c = { ratio: g.master.glue.ratio, attack: g.master.glue.attack, release: g.master.glue.release, knee: 6 };
        const ch: Float32Array[] = [premix.getChannelData(0), premix.getChannelData(1)];
        base.glue = { on: true, ...c, makeup: 0, threshold: planThreshold(ch, premix.sampleRate, c, g.master.glue.gr) };
      } else base.glue = { ...d.glue, on: false };
    }
  }
  const target = base.targetLUFS ?? DEFAULT_TARGET_LUFS;
  if (autoEq !== false && rest.lowShelfGain === undefined && rest.highShelfGain === undefined) {
    const tb = planTonalBalance(premix, g ?? undefined);
    base.lowShelfGain = tb.low; base.highShelfGain = tb.high;
  }
  const inLufs = integratedLufs(chOf(premix), premix.sampleRate);
  if (!Number.isFinite(inLufs)) {
    const mastered = await renderMaster(premix, { ...base, inputGain: 0 });
    return { settings: { ...base, inputGain: 0 }, mastered, lufs: -Infinity, passes: 1 };
  }
  let g0 = Math.min(24, target - inLufs);
  let s = { ...base, inputGain: r2(g0) };
  let out = await renderMaster(premix, s);
  let l0 = integratedLufs(chOf(out), premix.sampleRate);
  let passes = 1;
  let g1 = Math.min(24, g0 + (target - l0));
  while (passes < 5 && Math.abs(target - l0) > 0.2) {
    const s1 = { ...base, inputGain: r2(g1) };
    const o1 = await renderMaster(premix, s1);
    const l1 = integratedLufs(chOf(o1), premix.sampleRate);
    passes++;
    s = s1; out = o1;
    if (Math.abs(target - l1) <= 0.2 || g1 >= 24) { l0 = l1; break; }
    const slope = (l1 - l0) / (g1 - g0 || 1e-6);
    const next = g1 + (target - l1) / Math.max(0.25, Math.min(1.5, slope));
    g0 = g1; l0 = l1; g1 = Math.min(24, next);
  }
  const lufs = integratedLufs(chOf(out), premix.sampleRate);
  console.log(`[Aura Master V2] in ${inLufs.toFixed(1)} LUFS → gain ${s.inputGain} dB → ${lufs.toFixed(2)} LUFS (target ${target}, ${passes} passes)`);
  return { settings: s, mastered: out, lufs, passes };
}

/** Full analysis of a finished master (feeds the projects.master_* columns). */
export function analyseMaster(mastered: AudioBuffer) {
  const ch = chOf(mastered) as Float32Array<ArrayBuffer>[];
  const rep = measureLoudness(ch, mastered.sampleRate, true);
  let sq = 0, n = 0;
  for (const c of ch) for (let i = 0; i < c.length; i++) { sq += c[i] * c[i]; n++; }
  const win = Math.round(0.5 * mastered.sampleRate), w: number[] = [];
  for (let s = 0; s + win <= mastered.length; s += win) {
    let ws = 0;
    for (const c of ch) for (let i = s; i < s + win; i++) ws += c[i] * c[i];
    const r = Math.sqrt(ws / (win * ch.length));
    if (r > 0.001) w.push(20 * Math.log10(r));
  }
  w.sort((a, b) => a - b);
  const freq = analyzeChannelsFrequency(ch, mastered.sampleRate);
  const st = analyzeChannelsStereo(ch);
  return {
    lufs: Number.isFinite(rep.integrated) ? r2(rep.integrated) : null,
    truePeak: Number.isFinite(rep.truePeakDb) ? r2(rep.truePeakDb) : null,
    lra: rep.lra != null ? r2(rep.lra) : null,
    dynamicRange: w.length > 1 ? r2(w[w.length - 1] - w[0]) : null,
    rms: n > 0 && sq > 0 ? r2(10 * Math.log10(sq / n)) : null,
    report: rep, freq, stereo: st,
  };
}

/**
 * auraMaster — master a FILE. With no params the AI plans everything
 * (tonal balance + auto gain to target). With params (DAW), it renders
 * exactly those settings; if inputGain is omitted it is solved for targetLUFS.
 */
export async function auraMaster(file: File | Blob, params?: MasterParams & { settings?: MasterSettings; genre?: string | null }): Promise<MasterResult> {
  const ac = new AudioContext();
  let decoded: AudioBuffer;
  try { decoded = await ac.decodeAudioData(await file.arrayBuffer()); } finally { ac.close(); }
  return masterBuffer(decoded, params);
}

export async function masterBuffer(input: AudioBuffer, params?: MasterParams & { settings?: MasterSettings; genre?: string | null }): Promise<MasterResult> {
  const premix = toStereo(input);
  let settings: MasterSettings, mastered: AudioBuffer;
  if (params?.settings) {
    settings = params.settings;
    mastered = await renderMaster(premix, settings);
  } else {
    const p: Partial<MasterSettings> & { genre?: string | null } = {};
    if (params && "genre" in params) p.genre = params.genre ?? null;
    if (params?.targetLUFS != null) p.targetLUFS = params.targetLUFS;
    if (params?.limiterCeiling != null) p.limiterCeiling = params.limiterCeiling;
    if (params?.lowShelfGain != null) p.lowShelfGain = params.lowShelfGain;
    if (params?.lowShelfFreq != null) p.lowShelfFreq = params.lowShelfFreq;
    if (params?.highShelfGain != null) p.highShelfGain = params.highShelfGain;
    if (params?.highShelfFreq != null) p.highShelfFreq = params.highShelfFreq;
    if (params?.saturationDrive != null) p.saturationDrive = params.saturationDrive;
    if (params?.inputGain != null) {
      const { genre: _g, ...pp } = p; void _g;
      settings = { ...defaultMaster(), ...pp, inputGain: params.inputGain };
      mastered = await renderMaster(premix, settings);
    } else {
      const plan = await planMaster(premix, p);
      settings = plan.settings; mastered = plan.mastered;
    }
  }
  const a = analyseMaster(mastered);
  const masterBlob = encodeWAV(mastered);
  return {
    masterBlob, masterBuffer: mastered,
    lufs: a.lufs, truePeak: a.truePeak, dynamicRange: a.dynamicRange, lra: a.lra, rms: a.rms,
    freqSub: a.freq.sub, freqBass: a.freq.bass, freqLowMid: a.freq.lowMid, freqMid: a.freq.mid,
    freqHighMid: a.freq.highMid, freqAir: a.freq.air,
    stereoCorrelation: a.stereo.correlation, stereoWidth: a.stereo.stereoWidth,
    inputGain: settings.inputGain, lowShelfGain: settings.lowShelfGain, lowShelfFreq: settings.lowShelfFreq,
    highShelfGain: settings.highShelfGain, highShelfFreq: settings.highShelfFreq,
    saturationDrive: settings.saturationDrive, limiterCeiling: settings.limiterCeiling, targetLUFS: settings.targetLUFS,
    settings,
  };
}

/** 16-bit PCM WAV with TPDF dither (or 24-bit, no dither). */
export function encodeWAV(audioBuffer: AudioBuffer, bitDepth: 16 | 24 = 16): Blob {
  const nCh = audioBuffer.numberOfChannels, sr = audioBuffer.sampleRate, len = audioBuffer.length;
  const bps = bitDepth / 8, blockAlign = nCh * bps, dataSize = len * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const ws = (o: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, "RIFF"); view.setUint32(4, 36 + dataSize, true); ws(8, "WAVE"); ws(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, nCh, true);
  view.setUint32(24, sr, true); view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true); view.setUint16(34, bitDepth, true);
  ws(36, "data"); view.setUint32(40, dataSize, true);
  const chans: Float32Array[] = [];
  for (let c = 0; c < nCh; c++) chans.push(audioBuffer.getChannelData(c));
  let off = 44, seed = 22222;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < nCh; c++) {
      const s = chans[c][i];
      if (bitDepth === 16) {
        const v = Math.round(s * 32767 + (rnd() - rnd())); // TPDF ±1 LSB
        view.setInt16(off, Math.max(-32768, Math.min(32767, v)), true); off += 2;
      } else {
        const v = Math.max(-8388608, Math.min(8388607, Math.round(s * 8388607)));
        view.setUint8(off, v & 0xff); view.setUint8(off + 1, (v >> 8) & 0xff); view.setUint8(off + 2, (v >> 16) & 0xff); off += 3;
      }
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

// MP3 encoding using MediaRecorder API (built into browser, no library needed)
// Real MP3 (320 kbps) with lamejs, served from /vendor/lame.min.js (same file the DeMixer
// worker uses). Works the same in Safari/iPhone, Chrome/Android, Firefox and Edge, runs
// faster than real time and needs no AudioContext. (It used to record the song through
// MediaRecorder in real time, which fails on Safari/iOS and saved WebM/Opus as ".mp3".)
type Lame = { Mp3Encoder: new (ch: number, sr: number, kbps: number) => { encodeBuffer(l: Int16Array, r?: Int16Array): Int8Array; flush(): Int8Array } };
let lameLoad: Promise<Lame> | null = null;
function loadLame(): Promise<Lame> {
  const w = globalThis as unknown as { lamejs?: Lame };
  if (w.lamejs) return Promise.resolve(w.lamejs);
  lameLoad ??= new Promise<Lame>((resolve, reject) => {
    const sc = document.createElement("script");
    sc.src = "/vendor/lame.min.js"; sc.async = true;
    sc.onload = () => (w.lamejs ? resolve(w.lamejs) : reject(new Error("MP3 encoder didn't load")));
    sc.onerror = () => { lameLoad = null; reject(new Error("MP3 encoder didn't load — check your connection")); };
    document.head.appendChild(sc);
  });
  return lameLoad;
}

const toInt16 = (f: Float32Array) => {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i])); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
  return out;
};

export async function encodeMp3(audioBuffer: AudioBuffer, kbps = 320): Promise<Blob> {
  const lame = await loadLame();
  // MP3 supports 32 / 44.1 / 48 kHz here; anything else is resampled to 44.1 kHz first
  let buf = audioBuffer;
  if (![32000, 44100, 48000].includes(buf.sampleRate)) {
    const sr = 44100, oc = new OfflineAudioContext(Math.min(2, buf.numberOfChannels), Math.ceil(buf.duration * sr), sr);
    const src = oc.createBufferSource(); src.buffer = buf; src.connect(oc.destination); src.start();
    buf = await oc.startRendering();
  }
  const stereo = buf.numberOfChannels > 1;
  const L = toInt16(buf.getChannelData(0)), R = stereo ? toInt16(buf.getChannelData(1)) : L;
  const enc = new lame.Mp3Encoder(2, buf.sampleRate, kbps);
  const parts: BlobPart[] = [], BLOCK = 1152 * 40;
  for (let i = 0; i < L.length; i += BLOCK) {
    const out = enc.encodeBuffer(L.subarray(i, i + BLOCK), R.subarray(i, i + BLOCK));
    if (out.length) parts.push(new Uint8Array(out.buffer, out.byteOffset, out.length).slice());
    if ((i / BLOCK) % 25 === 24) await new Promise(r => setTimeout(r, 0)); // keep the page responsive on phones
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end.buffer, end.byteOffset, end.length).slice());
  return new Blob(parts, { type: "audio/mpeg" });
}

// Measure frequency bands directly from processed channel arrays
function analyzeChannelsFrequency(
  channels: Float32Array<ArrayBuffer>[],
  sampleRate: number
) {
  const BANDS = [
    { name: "sub",     lo: 20,   hi: 60    },
    { name: "bass",    lo: 60,   hi: 200   },
    { name: "lowMid",  lo: 200,  hi: 500   },
    { name: "mid",     lo: 500,  hi: 2000  },
    { name: "highMid", lo: 2000, hi: 6000  },
    { name: "air",     lo: 6000, hi: 20000 },
  ];

  const fftSize = 8192;
  const hopSize = 4096;
  const freqResolution = sampleRate / fftSize;
  const channelData = channels[0];

  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const bandEnergy: Record<string, number> = {
    sub: 0, bass: 0, lowMid: 0, mid: 0, highMid: 0, air: 0
  };
  let windowCount = 0;

  for (let start = 0; start + fftSize <= channelData.length; start += hopSize) {
    const windowed = new Float32Array(fftSize);
    let energy = 0;
    for (let i = 0; i < fftSize; i++) {
      windowed[i] = channelData[start + i] * hann[i];
      energy += windowed[i] * windowed[i];
    }
    if (energy / fftSize < 0.00001) continue;

    const spectrum = computeMasterFFT(windowed);
    windowCount++;

    for (const band of BANDS) {
      let sum = 0;
      const loBin = Math.floor(band.lo / freqResolution);
      const hiBin = Math.min(Math.ceil(band.hi / freqResolution), spectrum.length - 1);
      for (let b = loBin; b <= hiBin; b++) {
        sum += spectrum[b] * spectrum[b];
      }
      bandEnergy[band.name] += sum / (hiBin - loBin + 1);
    }
  }

  if (windowCount === 0) {
    return { sub: null, bass: null, lowMid: null, mid: null, highMid: null, air: null };
  }

  const toDb = (v: number) =>
    v > 0 ? parseFloat((10 * Math.log10(v / windowCount)).toFixed(2)) : null;

  return {
    sub:     toDb(bandEnergy.sub),
    bass:    toDb(bandEnergy.bass),
    lowMid:  toDb(bandEnergy.lowMid),
    mid:     toDb(bandEnergy.mid),
    highMid: toDb(bandEnergy.highMid),
    air:     toDb(bandEnergy.air),
  };
}

// Measure stereo directly from processed channel arrays
function analyzeChannelsStereo(channels: Float32Array<ArrayBuffer>[]) {
  if (channels.length < 2) return { correlation: 1.0, stereoWidth: 0 };

  const left = channels[0];
  const right = channels[1];
  const length = left.length;

  let sumL = 0, sumR = 0;
  for (let i = 0; i < length; i++) { sumL += left[i]; sumR += right[i]; }
  const meanL = sumL / length;
  const meanR = sumR / length;

  let numerator = 0, denomL = 0, denomR = 0;
  for (let i = 0; i < length; i++) {
    const dL = left[i] - meanL;
    const dR = right[i] - meanR;
    numerator += dL * dR;
    denomL += dL * dL;
    denomR += dR * dR;
  }

  const correlation = parseFloat(
    (numerator / Math.sqrt(denomL * denomR)).toFixed(3)
  );

  let midRMS = 0, sideRMS = 0;
  for (let i = 0; i < length; i++) {
    const mid = (left[i] + right[i]) * 0.5;
    const side = (left[i] - right[i]) * 0.5;
    midRMS += mid * mid;
    sideRMS += side * side;
  }
  midRMS = Math.sqrt(midRMS / length);
  sideRMS = Math.sqrt(sideRMS / length);

  const stereoWidth = midRMS > 0
    ? parseFloat(Math.min(100, (sideRMS / midRMS) * 100).toFixed(1))
    : 0;

  return { correlation, stereoWidth };
}

// FFT for master frequency analysis
function computeMasterFFT(signal: Float32Array): Float32Array {
  const n = signal.length;
  const real = new Float32Array(signal);
  const imag = new Float32Array(n);

  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wReal = Math.cos(angle);
    const wImag = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curReal = 1, curImag = 0;
      for (let k = 0; k < len / 2; k++) {
        const uReal = real[i + k];
        const uImag = imag[i + k];
        const vReal = real[i + k + len / 2] * curReal - imag[i + k + len / 2] * curImag;
        const vImag = real[i + k + len / 2] * curImag + imag[i + k + len / 2] * curReal;
        real[i + k] = uReal + vReal;
        imag[i + k] = uImag + vImag;
        real[i + k + len / 2] = uReal - vReal;
        imag[i + k + len / 2] = uImag - vImag;
        const nextReal = curReal * wReal - curImag * wImag;
        curImag = curReal * wImag + curImag * wReal;
        curReal = nextReal;
      }
    }
  }

  const magnitude = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    magnitude[i] = Math.sqrt(real[i] * real[i] + imag[i] * imag[i]);
  }
  return magnitude;
}
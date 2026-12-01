/**
 * Instrument voices V3 — src/intelligence/generator/synth/voices.ts
 *
 * Our own sample-domain synthesis (no samples, no downloads, no egress):
 *  • Plucked strings — extended Karplus-Strong physical model: shaped pick
 *    excitation, pick-position comb, tunable decay/brightness, fractional
 *    delay (glides, meend, gamak), courses of detuned strings, body formants,
 *    and the sitar's jawari bridge buzz.
 *  • Bowed / blown — band-limited (PolyBLEP) sources with delayed natural
 *    vibrato, bow / breath noise and body formant filters.
 *  • Synths — supersaw pad, filtered lead with glide, synth bass, 808 with
 *    pitch punch, saturation and slides; FM electric piano.
 *  • Drums — modern kit (pitch-swept kick, tuned snare, clap bursts, 808
 *    metallic hats, rim, shaker) and modal hand drums (tabla dayan/bayan
 *    partials, bayan "ge" pitch bend, membrane mode ratios for dhol, cajon,
 *    congas, djembe…), stroke chosen by the bol.
 * The grand piano stays in ../instruments/piano/grand.ts (Web Audio).
 */
import { Osc, Svf, Biquad, adsr, midiToHz, addPanned, noiseGen } from "./dsp";

export interface SynthNote { midi: number; start: number; dur: number; vel: number; glideFrom?: number; gamak?: boolean; pan?: number }
export interface SynthHit { time: number; vel: number; voice: string; bol?: string }

export type VoiceId =
  | "guitar" | "sitar" | "santoor" | "veena" | "oud"
  | "violin" | "cello" | "sarangi" | "harmonium" | "sax" | "flute"
  | "pad" | "lead" | "bass" | "808" | "epiano";

/** Which voice plays an instrument name (null = the grand piano renderer). */
export function voiceFor(instrument: string): VoiceId | null {
  const m: Record<string, VoiceId> = {
    "Guitar": "guitar", "Sitar": "sitar", "Santoor": "santoor", "Veena": "veena", "Oud": "oud",
    "Violin": "violin", "Cello": "cello", "Sarangi": "sarangi", "Harmonium": "harmonium", "Saxophone": "sax", "Flute": "flute",
    "Synth Pad": "pad", "Synth Lead": "lead", "Synth Bass": "bass", "808 Bass": "808", "Electric Piano": "epiano",
  };
  return m[instrument] ?? null;
}

// ── plucked strings: extended Karplus-Strong ─────────────────────────────────
interface PluckCfg { t60: number; bright: number; pick: number; buzz?: number; course?: number; cents?: number; ring?: boolean; body: [number, number, number][]; lp: number; gain: number; pan: number }
const PLUCKS: Partial<Record<VoiceId, PluckCfg>> = {
  guitar:  { t60: 3.2, bright: 0.42, pick: 0.18, body: [[110, 1.4, 5], [210, 1.6, 3], [2400, 1.2, 2]], lp: 6000, gain: 0.9, pan: -0.15 },
  oud:     { t60: 2.2, bright: 0.47, pick: 0.25, course: 2, cents: 3, body: [[140, 1.3, 6], [380, 1.6, 2]], lp: 4200, gain: 0.85, pan: 0.15 },
  sitar:   { t60: 4.5, bright: 0.28, pick: 0.1, buzz: 0.9, body: [[300, 2, 4], [1800, 2.5, 5], [3500, 2, 3]], lp: 8000, gain: 0.8, pan: 0.1 },
  veena:   { t60: 4.0, bright: 0.38, pick: 0.14, buzz: 0.35, body: [[180, 1.4, 5], [900, 2, 3]], lp: 5000, gain: 0.85, pan: -0.1 },
  santoor: { t60: 5.0, bright: 0.25, pick: 0.07, course: 3, cents: 2.5, ring: true, body: [[500, 1.5, 3], [2600, 1.5, 3]], lp: 9000, gain: 0.55, pan: 0.2 },
};

function pluck(n: SynthNote, sr: number, L: Float32Array, R: Float32Array, c: PluckCfg, seed: number) {
  const strings = c.course ?? 1;
  const tail = c.ring ? Math.min(c.t60, 5) : 0.12;
  const len = Math.min(Math.round((n.dur + tail) * sr), L.length - Math.round(n.start * sr));
  if (len <= 0) return;
  const body = c.body.map(([f, q, g]) => Biquad.peak(f, q, g, sr));
  const lp = Biquad.lowpass(c.lp * (0.55 + 0.45 * n.vel), 0.7, sr);
  const out = new Float32Array(len);
  for (let s = 0; s < strings; s++) {
    const rnd = noiseGen(seed * 7 + s * 131 + n.midi);
    const det = strings > 1 ? ((s - (strings - 1) / 2) * (c.cents ?? 2)) : 0;
    const f = midiToHz(n.midi) * Math.pow(2, det / 1200);
    const S = c.bright;                                   // loop filter: averaging weight = brightness (also its delay)
    const ring = new Float32Array(1 << Math.ceil(Math.log2(sr / 20 + 8)));
    const mask = ring.length - 1;
    const g0 = Math.pow(10, -3 / (f * c.t60));            // loss per period for the wanted T60
    const gOff = Math.pow(10, -3 / (f * 0.09));           // damped after the note ends (unless it rings)
    // excitation: one period of noise, darker when played softly, with the pick-position comb
    const P = Math.max(2, Math.round(sr / f));
    const ex = new Float32Array(P);
    let lpe = 0;
    const kSoft = 0.15 + 0.7 * (1 - n.vel);
    for (let i = 0; i < P; i++) { lpe = lpe * kSoft + rnd() * (1 - kSoft); ex[i] = lpe; }
    const pp = Math.max(1, Math.round(c.pick * P));
    for (let i = P - 1; i >= pp; i--) ex[i] -= ex[i - pp];
    let w = 0, prev = 0, bz = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let fr = f;
      if (n.glideFrom && t < 0.08) fr = n.glideFrom + (f - n.glideFrom) * (t / 0.08);
      if (n.gamak) fr *= 1 + 0.028 * Math.sin(2 * Math.PI * 4.5 * t) * Math.min(1, t / 0.15); // andolan / meend wobble
      const D = sr / fr - S - bz;
      const rd = w - D;
      const i0 = Math.floor(rd), fr2 = rd - i0;
      const y = ring[i0 & mask] * (1 - fr2) + ring[(i0 + 1) & mask] * fr2;
      if (c.buzz) bz = c.buzz * Math.max(0, y) * 0.02 * D; // jawari: the string wraps onto the curved bridge (shortens the next pass)
      const filt = (1 - S) * y + S * prev; prev = y;
      const g = !c.ring && t > n.dur ? gOff : g0;
      ring[w & mask] = (i < P ? ex[i] * n.vel : 0) + g * filt;
      w++;
      out[i] += y / strings;
    }
  }
  const i0 = Math.round(n.start * sr);
  for (let i = 0; i < len; i++) {
    let v = out[i];
    for (const b of body) v = b.process(v);
    v = lp.process(v) * c.gain;
    addPanned(L, R, i0 + i, v, n.pan ?? c.pan);
  }
}

// ── sustained voices: bowed / reed / wind ───────────────────────────────────
interface SusCfg {
  src: "saw" | "pulse" | "flute"; a: number; d: number; s: number; r: number;
  vib: number; vibRate: number; vibDelay: number; noise: number; noiseF: number;
  formants: [number, number, number][]; lp: number; gain: number; pan: number; octave?: number;
}
const SUSTAINS: Partial<Record<VoiceId, SusCfg>> = {
  violin:    { src: "saw", a: 0.09, d: 0.2, s: 0.85, r: 0.18, vib: 0.006, vibRate: 5.6, vibDelay: 0.22, noise: 0.05, noiseF: 3200, formants: [[290, 2, 6], [1100, 2.5, 3], [2800, 2, 6], [4700, 2, -8]], lp: 7000, gain: 0.32, pan: 0.2 },
  cello:     { src: "saw", a: 0.12, d: 0.25, s: 0.88, r: 0.22, vib: 0.005, vibRate: 5.0, vibDelay: 0.28, noise: 0.04, noiseF: 1800, formants: [[200, 1.6, 6], [580, 2, 3], [1500, 2, 3], [3500, 2, -8]], lp: 4200, gain: 0.36, pan: -0.2 },
  sarangi:   { src: "saw", a: 0.07, d: 0.2, s: 0.8, r: 0.25, vib: 0.009, vibRate: 5.2, vibDelay: 0.12, noise: 0.05, noiseF: 2600, formants: [[620, 3, 7], [1250, 3, 6], [2500, 3, 5]], lp: 4500, gain: 0.3, pan: 0.1 },
  harmonium: { src: "pulse", a: 0.04, d: 0.08, s: 0.95, r: 0.12, vib: 0, vibRate: 0, vibDelay: 0, noise: 0.015, noiseF: 1500, formants: [[700, 1.2, 3], [2200, 1.5, 2]], lp: 3600, gain: 0.22, pan: 0 },
  sax:       { src: "saw", a: 0.05, d: 0.15, s: 0.82, r: 0.14, vib: 0.005, vibRate: 5.2, vibDelay: 0.3, noise: 0.05, noiseF: 2000, formants: [[520, 2.5, 7], [1450, 3, 6], [2600, 3, 4]], lp: 5200, gain: 0.3, pan: 0.15 },
  flute:     { src: "flute", a: 0.07, d: 0.1, s: 0.9, r: 0.12, vib: 0.004, vibRate: 5.0, vibDelay: 0.25, noise: 0.09, noiseF: 0, formants: [], lp: 9000, gain: 0.45, pan: -0.15 },
};

function sustain(n: SynthNote, sr: number, L: Float32Array, R: Float32Array, c: SusCfg, seed: number) {
  const len = Math.min(Math.round((n.dur + c.r + 0.02) * sr), L.length - Math.round(n.start * sr));
  if (len <= 0) return;
  const rnd = noiseGen(seed + n.midi * 17);
  const f0 = midiToHz(n.midi);
  const o1 = new Osc(rnd() * 0.5 + 0.5), o2 = new Osc(rnd() * 0.5 + 0.5), o3 = new Osc(0);
  const forms = c.formants.map(([f, q, g]) => Biquad.peak(f, q, g, sr));
  const lp = Biquad.lowpass(c.lp * (0.6 + 0.4 * n.vel), 0.7, sr);
  const nb = c.noiseF ? Biquad.bandpass(c.noiseF, 1.2, sr) : Biquad.bandpass(f0 * 2, 2, sr);
  const vr = c.vibRate * (0.95 + rnd() * 0.1);
  const i0 = Math.round(n.start * sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let f = f0;
    if (n.glideFrom && t < 0.09) f = n.glideFrom + (f0 - n.glideFrom) * (t / 0.09);
    const vibAmt = n.gamak ? 0.03 : c.vib * Math.min(1, Math.max(0, (t - c.vibDelay) / 0.35));
    if (vibAmt) f *= 1 + vibAmt * Math.sin(2 * Math.PI * (n.gamak ? 4.5 : vr) * t);
    const dt = f / sr;
    let v: number;
    if (c.src === "saw") v = o1.saw(dt) * 0.7 + o2.saw(dt * 1.0035) * 0.3;
    else if (c.src === "pulse") v = o1.square(dt, 0.32) * 0.5 + o2.square(dt * 1.0017, 0.36) * 0.4 + o3.square(dt * 2, 0.4) * 0.18; // two reeds + an octave reed
    else v = o1.sine(dt) + 0.16 * Math.sin(4 * Math.PI * o1.phase) + 0.05 * Math.sin(6 * Math.PI * o1.phase);
    const env = adsr(t, n.dur, c.a, c.d, c.s, c.r);
    const breath = nb.process(rnd()) * c.noise * (c.src === "flute" ? 1 + 3 * Math.exp(-t / 0.03) : 1); // flute chiff at the start
    let y = v + breath;
    for (const fm of forms) y = fm.process(y);
    y = lp.process(y) * env * (0.35 + 0.65 * n.vel) * c.gain;
    addPanned(L, R, i0 + i, y, n.pan ?? c.pan);
  }
}

// ── synths ───────────────────────────────────────────────────────────────────
function pad(n: SynthNote, sr: number, L: Float32Array, R: Float32Array, seed: number) {
  const rel = 1.3, len = Math.min(Math.round((n.dur + rel) * sr), L.length - Math.round(n.start * sr));
  if (len <= 0) return;
  const rnd = noiseGen(seed + n.midi);
  const det = [-0.11, -0.065, -0.025, 0, 0.025, 0.065, 0.11];
  const oscs = det.map(() => new Osc(rnd() * 0.5 + 0.5));
  const fl = new Svf(), fr = new Svf();
  const f0 = midiToHz(n.midi), i0 = Math.round(n.start * sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr, env = adsr(t, n.dur, 0.45, 0.6, 0.8, rel);
    let l = 0, r = 0;
    for (let k = 0; k < oscs.length; k++) {
      const v = oscs[k].saw(f0 * Math.pow(2, det[k] / 12) / sr);
      const p = (k / (oscs.length - 1)) * 2 - 1;
      l += v * (1 - p) * 0.5; r += v * (1 + p) * 0.5;
    }
    const cut = 500 + 1900 * Math.min(1, t / 0.8) + 300 * Math.sin(2 * Math.PI * 0.2 * t);
    const g = env * 0.09 * (0.5 + 0.5 * n.vel);
    const pi = i0 + i;
    if (pi < L.length) { L[pi] += fl.process(l, cut, 0.8, sr) * g; R[pi] += fr.process(r, cut, 0.8, sr) * g; }
  }
}

function lead(n: SynthNote, sr: number, L: Float32Array, R: Float32Array, seed: number) {
  const rel = 0.15, len = Math.min(Math.round((n.dur + rel) * sr), L.length - Math.round(n.start * sr));
  if (len <= 0) return;
  const rnd = noiseGen(seed + n.midi);
  const a = new Osc(rnd()), b = new Osc(rnd()), sub = new Osc(0), flt = new Svf();
  const f0 = midiToHz(n.midi), i0 = Math.round(n.start * sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let f = f0;
    if (n.glideFrom && t < 0.07) f = n.glideFrom * Math.pow(f0 / n.glideFrom, t / 0.07);
    f *= 1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, Math.max(0, (t - 0.3) / 0.3));
    const v = a.saw(f / sr) * 0.5 + b.saw(f * 1.004 / sr) * 0.4 + sub.square(f / 2 / sr) * 0.25;
    const fenv = Math.exp(-t / 0.22);
    const y = flt.process(v, 700 + 4200 * fenv * n.vel + 900, 2.6, sr);
    addPanned(L, R, i0 + i, y * adsr(t, n.dur, 0.01, 0.2, 0.75, rel) * 0.28 * (0.4 + 0.6 * n.vel), n.pan ?? 0.05);
  }
}

function bass(n: SynthNote, sr: number, L: Float32Array, R: Float32Array, kind: "bass" | "808", seed: number) {
  const rel = kind === "808" ? 0.12 : 0.07;
  const len = Math.min(Math.round((n.dur + rel) * sr), L.length - Math.round(n.start * sr));
  if (len <= 0) return;
  const o = new Osc(0), s = new Osc(0), flt = new Svf();
  const f0 = midiToHz(n.midi), i0 = Math.round(n.start * sr);
  void seed;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let f = f0;
    if (n.glideFrom) { const gl = kind === "808" ? 0.11 : 0.05; if (t < gl) f = n.glideFrom * Math.pow(f0 / n.glideFrom, t / gl); }
    let y: number;
    if (kind === "808") {
      f *= 1 + 0.9 * Math.exp(-t / 0.018);                       // the punch: a fast downward pitch sweep
      const v = o.sine(f / sr);
      const amp = Math.exp(-t / 1.4) * adsr(t, n.dur, 0.002, 0.01, 1, rel);
      y = Math.tanh(v * 2.2 * (0.6 + 0.4 * n.vel)) * amp * 0.55; // saturation adds the harmonics small speakers need
    } else {
      const v = o.saw(f / sr) * 0.6 + s.sine(f / sr) * 0.7;
      y = flt.process(v, 260 + 1400 * n.vel * Math.exp(-t / 0.12), 1.3, sr) * adsr(t, n.dur, 0.004, 0.15, 0.8, rel) * 0.5;
    }
    addPanned(L, R, i0 + i, y, 0);
  }
}

function epiano(n: SynthNote, sr: number, L: Float32Array, R: Float32Array, seed: number) {
  const rel = 0.3, len = Math.min(Math.round((n.dur + rel) * sr), L.length - Math.round(n.start * sr));
  if (len <= 0) return;
  void seed;
  const f = midiToHz(n.midi), i0 = Math.round(n.start * sr);
  let pc = 0, pm = 0, pb = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const idx = (0.4 + 2.6 * n.vel) * Math.exp(-t / 0.35) + 0.25;       // FM index: bright tine attack, mellow sustain
    pm += f / sr; pb += (f * 4.02) / sr; pc += f / sr;
    const mod = Math.sin(2 * Math.PI * pm) * idx;
    const v = Math.sin(2 * Math.PI * pc + mod) + 0.25 * n.vel * Math.sin(2 * Math.PI * pb) * Math.exp(-t / 0.05);
    const amp = Math.exp(-t / (2.2 - Math.min(1.2, (n.midi - 48) / 40))) * adsr(t, n.dur, 0.002, 0.01, 1, rel) * (0.3 + 0.7 * n.vel) * 0.32;
    const trem = Math.sin(2 * Math.PI * 4.2 * t) * 0.5;                  // stereo tremolo (suitcase)
    addPanned(L, R, i0 + i, v * amp, trem);
  }
}

/** Render melodic notes of one voice into L/R (adds). */
export function renderNotes(voice: VoiceId, notes: SynthNote[], sr: number, L: Float32Array, R: Float32Array, seed = 1) {
  notes.forEach((n, k) => {
    const sd = seed * 1000 + k;
    const pc = PLUCKS[voice], sc = SUSTAINS[voice];
    if (pc) pluck(n, sr, L, R, pc, sd);
    else if (sc) sustain(n, sr, L, R, sc, sd);
    else if (voice === "pad") pad(n, sr, L, R, sd);
    else if (voice === "lead") lead(n, sr, L, R, sd);
    else if (voice === "bass" || voice === "808") bass(n, sr, L, R, voice, sd);
    else if (voice === "epiano") epiano(n, sr, L, R, sd);
  });
}

// ── drums ────────────────────────────────────────────────────────────────────
type Rnd = () => number;
function env(t: number, a: number, d: number) { return t < a ? t / a : Math.exp(-(t - a) / d); }

function kick(L: Float32Array, R: Float32Array, i0: number, sr: number, v: number, rnd: Rnd, f0 = 52, decay = 0.32) {
  const len = Math.round(sr * (decay * 3)); let ph = 0;
  const hp = Biquad.highpass(3000, 0.7, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr, f = f0 * (1 + 3.2 * Math.exp(-t / 0.032));
    ph += f / sr;
    const body = Math.sin(2 * Math.PI * ph) * env(t, 0.0015, decay);
    const click = hp.process(rnd()) * Math.exp(-t / 0.004) * 0.5;
    addPanned(L, R, i0 + i, Math.tanh((body + click) * 1.6) * v * 0.8, 0);
  }
}
function snare(L: Float32Array, R: Float32Array, i0: number, sr: number, v: number, rnd: Rnd, tone = 185) {
  const len = Math.round(sr * 0.35); let p1 = 0, p2 = 0;
  const bp = Biquad.bandpass(3500, 0.8, sr), hp = Biquad.highpass(1200, 0.7, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr; p1 += tone / sr; p2 += (tone * 1.78) / sr;
    const body = (Math.sin(2 * Math.PI * p1) * 0.7 + Math.sin(2 * Math.PI * p2) * 0.4) * env(t, 0.001, 0.06);
    const n = hp.process(bp.process(rnd())) * env(t, 0.001, 0.13) * 1.6;
    addPanned(L, R, i0 + i, (body + n) * v * 0.55, 0.05);
  }
}
function clap(L: Float32Array, R: Float32Array, i0: number, sr: number, v: number, rnd: Rnd) {
  const len = Math.round(sr * 0.4);
  const bp = Biquad.bandpass(1250, 1.4, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    // three fast "hands" then the room tail
    const bursts = [0, 0.011, 0.022].reduce((a, s) => a + (t >= s ? Math.exp(-(t - s) / 0.006) : 0), 0) * 0.6;
    const e = t < 0.03 ? bursts : Math.exp(-(t - 0.03) / 0.14) * 0.7;
    addPanned(L, R, i0 + i, bp.process(rnd()) * e * v * 1.2, -0.05);
  }
}
function rim(L: Float32Array, R: Float32Array, i0: number, sr: number, v: number, rnd: Rnd) {
  const len = Math.round(sr * 0.08); let p = 0;
  const bp = Biquad.bandpass(1800, 3, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr; p += 470 / sr;
    addPanned(L, R, i0 + i, (Math.sin(2 * Math.PI * p) * 0.6 + bp.process(rnd()) * 1.5) * Math.exp(-t / 0.018) * v * 0.6, 0.15);
  }
}
const HAT_RATIOS = [2.0, 3.0, 4.16, 5.43, 6.79, 8.21];
function hat(L: Float32Array, R: Float32Array, i0: number, sr: number, v: number, open: boolean, rnd: Rnd) {
  const len = Math.round(sr * (open ? 0.55 : 0.09));
  const ph = HAT_RATIOS.map(() => rnd() * 0.5 + 0.5);
  const bp = Biquad.bandpass(10000, 1.2, sr), hp = Biquad.highpass(7000, 0.7, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let m = 0;
    for (let k = 0; k < 6; k++) { ph[k] += (HAT_RATIOS[k] * 155) / sr; m += (ph[k] % 1) < 0.5 ? 1 : -1; } // 808-style metallic square cluster
    const s = hp.process(bp.process(m / 6 + rnd() * 0.3));
    addPanned(L, R, i0 + i, s * Math.exp(-t / (open ? 0.18 : 0.022)) * v * 0.55, 0.25);
  }
}
function shaker(L: Float32Array, R: Float32Array, i0: number, sr: number, v: number, rnd: Rnd) {
  const len = Math.round(sr * 0.12);
  const bp = Biquad.bandpass(6500, 1.5, sr);
  for (let i = 0; i < len; i++) { const t = i / sr; addPanned(L, R, i0 + i, bp.process(rnd()) * env(t, 0.012, 0.03) * v * 0.7, -0.3); }
}

/** Modal hit: a struck membrane / body = a sum of decaying partials (+ optional pitch bend, slap noise). */
function modal(L: Float32Array, R: Float32Array, i0: number, sr: number, v: number, rnd: Rnd,
  f0: number, ratios: number[], amps: number[], decays: number[], o: { bend?: number; bendT?: number; slap?: number; pan?: number } = {}) {
  const dmax = Math.max(...decays), len = Math.round(sr * dmax * 4.5);
  const ph = ratios.map(() => 0);
  const hp = Biquad.highpass(1500, 0.7, sr);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const bend = o.bend ? 1 + o.bend * Math.sin(Math.min(1, t / (o.bendT ?? 0.15)) * Math.PI * 0.5) * Math.exp(-t / 0.5) : 1;
    let s = 0;
    for (let k = 0; k < ratios.length; k++) { ph[k] += (f0 * ratios[k] * bend) / sr; s += Math.sin(2 * Math.PI * ph[k]) * amps[k] * Math.exp(-t / decays[k]); }
    if (o.slap) s += hp.process(rnd()) * Math.exp(-t / 0.006) * o.slap;
    addPanned(L, R, i0 + i, s * Math.min(1, t / 0.0008) * v * 0.6, o.pan ?? 0);
  }
}
const MEMBRANE = [1, 1.59, 2.14, 2.3, 2.65, 2.92]; // ideal circular membrane modes

/** Render drum hits for a kit into L/R (adds). */
export function renderHits(kit: string, hits: SynthHit[], sr: number, L: Float32Array, R: Float32Array, seed = 1) {
  hits.forEach((h, k) => {
    const rnd = noiseGen(seed * 977 + k * 31 + 7);
    const i0 = Math.round(h.time * sr), v = h.vel;
    const bol = (h.bol ?? "").toLowerCase();
    switch (kit) {
      case "Tabla": case "Pakhawaj": case "Mridangam": case "Khol": {
        const low = kit === "Pakhawaj" ? 75 : kit === "Mridangam" ? 95 : kit === "Khol" ? 80 : 90;
        const hi = kit === "Pakhawaj" ? 260 : kit === "Mridangam" ? 290 : kit === "Khol" ? 300 : 340;
        const dayan = (ring: number, damp: number) => modal(L, R, i0, sr, v, rnd, hi, [1, 2, 3, 4, 5], [1, 0.6 * ring, 0.4 * ring, 0.25, 0.15], [0.35 * ring + 0.03, 0.25 * ring + 0.02, 0.15, 0.08, 0.05].map(d => d * damp), { slap: 0.15, pan: 0.18 });
        const bayan = (ge: boolean) => modal(L, R, i0, sr, v, rnd, low, [1, 1.5, 2.0], [1, 0.3, 0.15], [ge ? 0.45 : 0.22, 0.12, 0.08], { bend: ge ? 0.22 : 0, bendT: 0.12, pan: -0.15 });
        if (h.voice === "kick" || /^(dha|dhin|dhi|ge|ga|dhage)/.test(bol)) { bayan(/ge|dha|dhin/.test(bol) || !bol); if (/^dh/.test(bol)) dayan(bol.startsWith("dhin") ? 0.7 : 1, 1); }
        else if (/^(ka|ke|kat|ki)/.test(bol)) modal(L, R, i0, sr, v * 0.8, rnd, low * 1.4, [1, 1.7], [1, 0.4], [0.03, 0.02], { slap: 0.6, pan: -0.15 });
        else if (/^(tin|tun|tu)/.test(bol)) dayan(1.2, 1.1);
        else if (/^(na|ta)$/.test(bol) || h.voice === "snare") dayan(1, 1);
        else dayan(0.25, 0.4); // ti, ra, ki, te, ne — short closed strokes
        break;
      }
      case "Dhol": case "Dholak":
        if (h.voice === "kick") modal(L, R, i0, sr, v, rnd, kit === "Dhol" ? 58 : 82, MEMBRANE, [1, 0.5, 0.3, 0.2, 0.15, 0.1], [0.4, 0.2, 0.12, 0.1, 0.08, 0.06], { bend: kit === "Dholak" ? 0.12 : 0, slap: 0.3, pan: -0.1 });
        else if (h.voice === "snare" || h.voice === "rim") modal(L, R, i0, sr, v, rnd, kit === "Dhol" ? 310 : 260, MEMBRANE, [0.6, 0.5, 0.4, 0.3, 0.2, 0.2], [0.07, 0.05, 0.04, 0.03, 0.03, 0.02], { slap: 1.1, pan: 0.15 });
        else modal(L, R, i0, sr, v * 0.7, rnd, 190, MEMBRANE, [0.7, 0.4, 0.3, 0.2, 0.1, 0.1], [0.09, 0.06, 0.05, 0.04, 0.03, 0.02], { slap: 0.4, pan: 0.05 });
        break;
      case "Cajon":
        if (h.voice === "kick") modal(L, R, i0, sr, v, rnd, 85, [1, 1.9, 2.8], [1, 0.3, 0.1], [0.18, 0.06, 0.04], { slap: 0.3 });
        else if (h.voice === "snare" || h.voice === "clap" || h.voice === "rim") { modal(L, R, i0, sr, v * 0.6, rnd, 210, [1, 2.3], [0.5, 0.3], [0.05, 0.03], { slap: 1.4, pan: 0.1 }); }
        else shaker(L, R, i0, sr, v * 0.8, rnd);
        break;
      case "Congas": case "Djembe": {
        const base = kit === "Djembe" ? 95 : 180;
        if (h.voice === "kick") modal(L, R, i0, sr, v, rnd, base, MEMBRANE, [1, 0.4, 0.25, 0.2, 0.1, 0.1], [0.3, 0.15, 0.1, 0.08, 0.06, 0.05], { pan: -0.1 });
        else if (h.voice === "snare" || h.voice === "clap" || h.voice === "rim") modal(L, R, i0, sr, v, rnd, base * 2.1, MEMBRANE, [0.8, 0.5, 0.3, 0.3, 0.2, 0.2], [0.06, 0.05, 0.04, 0.03, 0.03, 0.02], { slap: 1.2, pan: 0.15 });
        else modal(L, R, i0, sr, v * 0.7, rnd, base * 1.5, MEMBRANE, [1, 0.5, 0.3, 0.2, 0.1, 0.1], [0.15, 0.08, 0.06, 0.05, 0.04, 0.03], { pan: 0.25 });
        break;
      }
      default: { // modern kits: Kick+Snare+Hat, Drum Machine
        const machine = kit === "Drum Machine";
        if (h.voice === "kick") kick(L, R, i0, sr, v, rnd, machine ? 48 : 55, machine ? 0.42 : 0.28);
        else if (h.voice === "snare") snare(L, R, i0, sr, v, rnd, machine ? 200 : 180);
        else if (h.voice === "clap") clap(L, R, i0, sr, v, rnd);
        else if (h.voice === "rim") rim(L, R, i0, sr, v, rnd);
        else if (h.voice === "ohh") hat(L, R, i0, sr, v, true, rnd);
        else if (h.voice === "shaker") shaker(L, R, i0, sr, v, rnd);
        else if (h.voice === "perc") modal(L, R, i0, sr, v * 0.8, rnd, 220, [1, 1.5], [1, 0.3], [0.12, 0.05], { pan: 0.3 });
        else hat(L, R, i0, sr, v, false, rnd);
      }
    }
  });
}

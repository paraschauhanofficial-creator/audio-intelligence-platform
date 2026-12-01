/*
 * NOKASHI DSP worklets — public/worklets/nokashi-dsp.js
 *
 * Runs in the audio thread (AudioWorkletGlobalScope). Loaded by both the live
 * DAW AudioContext and the OfflineAudioContext used for AI mastering and
 * export, so what you hear in the DAW is bit-for-bit what gets exported.
 *
 *   nk-clipper  — 4× oversampled soft clipper (the "SAT / CLIP" stage)
 *   nk-limiter  — true-peak, look-ahead brickwall limiter
 *   nk-meter    — BS.1770 K-weighted loudness + true peak + peak/RMS metering
 *
 * The maths mirrors src/intelligence/loudness/bs1770.ts (kept in sync by hand;
 * both are covered by the same reference tests).
 */

/* ── shared helpers ─────────────────────────────────────────────────────── */

function kWeightingCoeffs(fs) {
  let f0 = 1681.974450955533, Q = 0.7071752369554196;
  const G = 3.999843853973347;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s1 = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0,
              (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  const s2 = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  return [s1, s2];
}

/** Polyphase interpolation FIR (factor 4). phases[p][j]; phase 0 ≈ identity. */
function polyphase(tapsPerPhase, blackman) {
  const F = 4, L = tapsPerPhase * F, c = L / 2, out = [];
  for (let p = 0; p < F; p++) {
    const t = new Float64Array(tapsPerPhase); let s = 0;
    for (let j = 0; j < tapsPerPhase; j++) {
      const k = j * F + p, x = (k - c) / F;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = blackman
        ? 0.42 + 0.5 * Math.cos((Math.PI * (k - c)) / (c + 1)) + 0.08 * Math.cos((2 * Math.PI * (k - c)) / (c + 1))
        : kaiser((k - c) / (c + 1), 8);
      t[j] = sinc * w; s += t[j];
    }
    for (let j = 0; j < tapsPerPhase; j++) t[j] /= s;
    out.push(t);
  }
  return out;
}
function besselI0(x) { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; } return s; }
function kaiser(r, beta) { const a = 1 - r * r; return a <= 0 ? 0 : besselI0(beta * Math.sqrt(a)) / besselI0(beta); }

/** Streaming 4× true-peak detector (12 taps / phase, BS.1770 Annex 2 style). */
class TruePeak {
  constructor() { this.ph = polyphase(12, true); this.h = new Float64Array(12); this.pos = 0; }
  /** push one sample, return max |interpolated| of the 4 phases */
  push(x) {
    const h = this.h, ph = this.ph; h[this.pos] = x;
    let pk = x < 0 ? -x : x;
    for (let p = 0; p < 4; p++) {
      const c = ph[p]; let acc = 0, idx = this.pos;
      for (let j = 0; j < 12; j++) { acc += h[idx] * c[j]; idx = idx === 0 ? 11 : idx - 1; }
      if (acc < 0) acc = -acc; if (acc > pk) pk = acc;
    }
    this.pos = this.pos === 11 ? 0 : this.pos + 1;
    return pk;
  }
}

/* ── nk-meter ───────────────────────────────────────────────────────────── */

class NkMeter extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.report = o.report !== false;
    this.ch = 2;
    this.k = kWeightingCoeffs(sampleRate);
    this.st = [new Float64Array(8), new Float64Array(8)];
    this.tp = [new TruePeak(), new TruePeak()];
    this.hop = Math.round(sampleRate * 0.1);
    this.n = 0;
    this.kAcc = new Float64Array(2); this.tpBlk = 0; this.spBlk = 0;
    this.fast = 0; this.fastN = Math.round(sampleRate / 30);
    this.fPk = new Float64Array(2); this.fTp = new Float64Array(2); this.fSq = new Float64Array(2); this.fCnt = 0;
    this.port.onmessage = (e) => { if (e.data && e.data.t === "reset") { this.n = 0; this.kAcc.fill(0); this.tpBlk = this.spBlk = 0; } };
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!inp || inp.length === 0) { if (out) for (const o of out) o.fill(0); return true; }
    const L = inp[0], R = inp[1] || inp[0], frames = L.length;
    if (out) { if (out[0]) out[0].set(L); if (out[1]) out[1].set(R); }
    if (!this.report) return true;
    const a = this.k[0], b = this.k[1], sL = this.st[0], sR = this.st[1];
    const tpL = this.tp[0], tpR = this.tp[1], hop = this.hop;
    for (let i = 0; i < frames; i++) {
      // left
      let x0 = L[i];
      let y0 = a[0] * x0 + a[1] * sL[0] + a[2] * sL[1] - a[3] * sL[2] - a[4] * sL[3];
      sL[1] = sL[0]; sL[0] = x0; sL[3] = sL[2]; sL[2] = y0;
      let z0 = y0 - 2 * sL[4] + sL[5] - b[3] * sL[6] - b[4] * sL[7];
      sL[5] = sL[4]; sL[4] = y0; sL[7] = sL[6]; sL[6] = z0;
      this.kAcc[0] += z0 * z0;
      let ax = x0 < 0 ? -x0 : x0, t = tpL.push(x0);
      if (ax > this.fPk[0]) this.fPk[0] = ax; if (t > this.fTp[0]) this.fTp[0] = t; this.fSq[0] += x0 * x0;
      if (ax > this.spBlk) this.spBlk = ax; if (t > this.tpBlk) this.tpBlk = t;
      // right
      x0 = R[i];
      y0 = a[0] * x0 + a[1] * sR[0] + a[2] * sR[1] - a[3] * sR[2] - a[4] * sR[3];
      sR[1] = sR[0]; sR[0] = x0; sR[3] = sR[2]; sR[2] = y0;
      z0 = y0 - 2 * sR[4] + sR[5] - b[3] * sR[6] - b[4] * sR[7];
      sR[5] = sR[4]; sR[4] = y0; sR[7] = sR[6]; sR[6] = z0;
      this.kAcc[1] += z0 * z0;
      ax = x0 < 0 ? -x0 : x0; t = tpR.push(x0);
      if (ax > this.fPk[1]) this.fPk[1] = ax; if (t > this.fTp[1]) this.fTp[1] = t; this.fSq[1] += x0 * x0;
      if (ax > this.spBlk) this.spBlk = ax; if (t > this.tpBlk) this.tpBlk = t;
      if (++this.n >= hop) {
        // mono sources arrive duplicated on L/R by the graph; BS.1770 treats a
        // dual-mono stereo file as two channels too, so no special case.
        this.port.postMessage({ t: "lb", ms: [this.kAcc[0] / hop, this.kAcc[1] / hop], tp: this.tpBlk, sp: this.spBlk });
        this.n = 0; this.kAcc[0] = this.kAcc[1] = 0; this.tpBlk = this.spBlk = 0;
      }
    }
    this.fCnt += frames;
    if (this.fCnt >= this.fastN) {
      const cnt = this.fCnt;
      this.port.postMessage({ t: "pk", pk: [this.fPk[0], this.fPk[1]], tp: [this.fTp[0], this.fTp[1]], ms: [this.fSq[0] / cnt, this.fSq[1] / cnt] });
      this.fPk.fill(0); this.fTp.fill(0); this.fSq.fill(0); this.fCnt = 0;
    }
    return true;
  }
}
registerProcessor("nk-meter", NkMeter);

/* ── nk-clipper ─────────────────────────────────────────────────────────── */
/*
 * 4× oversampled soft clipper, residual form:
 *   u  = 4× interpolation of x            (32 taps / phase, Kaiser β=8)
 *   e  = shape(u) − u                     (zero unless a peak crosses threshold)
 *   y  = x[n − 31] + decimate(e)          (127-tap anti-alias filter)
 * When nothing clips, y is EXACTLY the input delayed by 31 samples — the
 * clipper is perfectly transparent until it has work to do (and cheap).
 */
const CLIP_T = 32, CLIP_DEC = 127, CLIP_LAT = 31;
class NkClipper extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "threshold", defaultValue: 0.95, minValue: 0.5, maxValue: 1, automationRate: "k-rate" }];
  }
  constructor() {
    super();
    this.up = polyphase(CLIP_T, false);
    let absMax = 0;
    for (const ph of this.up) { let s = 0; for (const v of ph) s += Math.abs(v); if (s > absMax) absMax = s; }
    this.hotTh = 0.5 / absMax;           // below this, no interpolated point can reach 0.5
    const c = (CLIP_DEC - 1) / 2; this.dec = new Float64Array(CLIP_DEC); let s = 0;
    for (let k = 0; k < CLIP_DEC; k++) {
      const x = (k - c) / 4, sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      this.dec[k] = sinc * kaiser((k - c) / (c + 1), 8); s += this.dec[k];
    }
    for (let k = 0; k < CLIP_DEC; k++) this.dec[k] /= s;
    this.ch = [];
  }
  state(c) {
    if (!this.ch[c]) this.ch[c] = {
      h: new Float64Array(CLIP_T), hot: new Uint8Array(CLIP_T), hp: 0, nHot: 0,
      e: new Float64Array(CLIP_DEC), ep: 0, nNz: 0,
      d: new Float32Array(CLIP_LAT + 1), dp: 0,
    };
    return this.ch[c];
  }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0];
    if (!out || out.length === 0) return true;
    const th = Math.min(0.9999, params.threshold[0]), kk = 1 - th;
    const up = this.up, dec = this.dec, hotTh = this.hotTh;
    for (let c = 0; c < out.length; c++) {
      const src = inp && inp.length ? (inp[c] || inp[0]) : null, o = out[c], S = this.state(c);
      const h = S.h, hot = S.hot, E = S.e, dl = S.d;
      for (let i = 0; i < o.length; i++) {
        const x = src ? src[i] : 0;
        // history + hot-sample bookkeeping
        if (hot[S.hp]) S.nHot--;
        h[S.hp] = x;
        const isHot = (x < 0 ? -x : x) > hotTh ? 1 : 0; hot[S.hp] = isHot; S.nHot += isHot;
        for (let p = 0; p < 4; p++) {
          let ev = 0;
          if (S.nHot > 0) {
            const cf = up[p]; let u = 0, idx = S.hp;
            for (let j = 0; j < CLIP_T; j++) { u += h[idx] * cf[j]; idx = idx === 0 ? CLIP_T - 1 : idx - 1; }
            const a = u < 0 ? -u : u;
            if (a > th) { const y = th + kk * Math.tanh((a - th) / kk); ev = (u < 0 ? -y : y) - u; }
          }
          if (E[S.ep] !== 0) S.nNz--;
          E[S.ep] = ev; if (ev !== 0) S.nNz++;
          S.ep = S.ep + 1 === CLIP_DEC ? 0 : S.ep + 1;
        }
        // dry path delay
        dl[S.dp] = x;
        let rd = S.dp - CLIP_LAT; if (rd < 0) rd += CLIP_LAT + 1;
        let y = dl[rd];
        S.dp = S.dp + 1 === CLIP_LAT + 1 ? 0 : S.dp + 1;
        if (S.nNz > 0) {
          let acc = 0, idx = S.ep === 0 ? CLIP_DEC - 1 : S.ep - 1;
          for (let k = 0; k < CLIP_DEC; k++) { acc += dec[k] * E[idx]; idx = idx === 0 ? CLIP_DEC - 1 : idx - 1; }
          y += acc;
        }
        o[i] = y;
        S.hp = S.hp + 1 === CLIP_T ? 0 : S.hp + 1;
      }
    }
    return true;
  }
}
registerProcessor("nk-clipper", NkClipper);

/* ── nk-limiter ─────────────────────────────────────────────────────────── */
/*
 * Gain computer per sample n (detector time):
 *   g_req = min(1, ceiling / truePeak(n))                (both channels linked)
 *   r     = release-smoothed g_req (instant down, exponential up)
 *   held  = min(r over the last H samples)               (H = W + 2)
 *   G     = mean(held over the last W samples)            (smooth attack)
 * Audio is delayed so G reaches each peak's requirement exactly at the peak.
 */
class NkLimiter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "ceiling", defaultValue: -1, minValue: -12, maxValue: 0, automationRate: "k-rate" },
      { name: "release", defaultValue: 120, minValue: 10, maxValue: 1000, automationRate: "k-rate" },
      { name: "active", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: "k-rate" },
    ];
  }
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.report = o.report !== false;
    this.W = Math.max(8, Math.round(sampleRate * 0.0015)); // 1.5 ms look-ahead / attack
    this.H = this.W + 2;
    this.D = 6;                                          // true-peak detector group delay
    this.delayLen = this.W - 1 + this.D + 2;
    this.tp = [new TruePeak(), new TruePeak()];
    this.buf = [new Float32Array(this.delayLen + 1), new Float32Array(this.delayLen + 1)];
    this.bpos = 0;
    this.r = 1;
    // monotonic deque for running min over H
    this.dqV = new Float64Array(this.H + 1); this.dqI = new Int32Array(this.H + 1);
    this.dqHead = 0; this.dqTail = 0; this.t = 0;
    this.box = new Float64Array(this.W); this.boxPos = 0; this.boxSum = this.W; this.box.fill(1);
    this.minG = 1; this.repN = 0; this.repEvery = Math.round(sampleRate / 30);
  }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0];
    if (!out || out.length === 0) return true;
    const L = inp && inp.length ? inp[0] : null;
    const R = inp && inp.length ? (inp[1] || inp[0]) : null;
    const active = params.active[0] >= 0.5;
    const ceilLin = active ? Math.pow(10, (params.ceiling[0] - 0.05) / 20) : Infinity; // 0.05 dB safety margin
    const relA = 1 - Math.exp(-1 / (Math.max(10, params.release[0]) * 0.001 * sampleRate));
    const W = this.W, H = this.H, cap = this.H + 1, dl = this.delayLen + 1;
    const oL = out[0], oR = out[1] || null;
    const frames = oL.length;
    for (let i = 0; i < frames; i++) {
      const xl = L ? L[i] : 0, xr = R ? R[i] : 0;
      const pk = Math.max(this.tp[0].push(xl), this.tp[1].push(xr));
      const gReq = pk > ceilLin ? ceilLin / pk : 1;
      this.r = gReq < this.r ? gReq : this.r + (gReq - this.r) * relA;
      // running min over last H
      const t = this.t++;
      while (this.dqTail !== this.dqHead) {
        const last = this.dqTail === 0 ? cap - 1 : this.dqTail - 1;
        if (this.dqV[last] >= this.r) this.dqTail = last; else break;
      }
      this.dqV[this.dqTail] = this.r; this.dqI[this.dqTail] = t; this.dqTail = this.dqTail + 1 === cap ? 0 : this.dqTail + 1;
      while (this.dqI[this.dqHead] <= t - H) this.dqHead = this.dqHead + 1 === cap ? 0 : this.dqHead + 1;
      const held = this.dqV[this.dqHead];
      // box average over W
      this.boxSum += held - this.box[this.boxPos];
      this.box[this.boxPos] = held; this.boxPos = this.boxPos + 1 === W ? 0 : this.boxPos + 1;
      let G = this.boxSum / W; if (G > 1) G = 1;
      if (G < this.minG) this.minG = G;
      // delay line
      const bl = this.buf[0], br = this.buf[1];
      bl[this.bpos] = xl; br[this.bpos] = xr;
      let rd = this.bpos - this.delayLen; if (rd < 0) rd += dl;
      oL[i] = bl[rd] * G;
      if (oR) oR[i] = br[rd] * G;
      this.bpos = this.bpos + 1 === dl ? 0 : this.bpos + 1;
    }
    if (this.report) {
      this.repN += frames;
      if (this.repN >= this.repEvery) {
        this.port.postMessage({ t: "gr", gr: -20 * Math.log10(this.minG) });
        this.repN = 0; this.minG = 1;
      }
    }
    return true;
  }
}
registerProcessor("nk-limiter", NkLimiter);

/* ── nk-comp ────────────────────────────────────────────────────────────── */
/*
 * Feed-forward, log-domain compressor (Giannoulis/Massberg/Reiss 2012):
 *   level = 20·log10(max |x_c|)            (channels linked)
 *   soft-knee static curve → gain computer gc ≤ 0 dB
 *   branching one-pole smoothing (attack when gain falls, release when it rises)
 *   y = x · 10^((gs + makeup)/20)
 * Zero latency. Mirrors src/intelligence/dsp/compressor.ts exactly (the AI
 * uses that copy to plan thresholds before anything is rendered).
 */
class NkComp extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "threshold", defaultValue: -18, minValue: -60, maxValue: 0, automationRate: "k-rate" },
      { name: "ratio", defaultValue: 2, minValue: 1, maxValue: 20, automationRate: "k-rate" },
      { name: "attack", defaultValue: 10, minValue: 0.1, maxValue: 300, automationRate: "k-rate" },
      { name: "release", defaultValue: 120, minValue: 5, maxValue: 3000, automationRate: "k-rate" },
      { name: "knee", defaultValue: 6, minValue: 0, maxValue: 24, automationRate: "k-rate" },
      { name: "makeup", defaultValue: 0, minValue: -24, maxValue: 24, automationRate: "k-rate" },
      { name: "active", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "mix", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: "k-rate" },      // parallel blend
      { name: "schpf", defaultValue: 0, minValue: 0, maxValue: 2000, automationRate: "k-rate" }, // detector high-pass (Hz, 0 = off)
    ];
  }
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.report = o.report !== false;
    this.gs = 0; this.minGs = 0; this.repN = 0; this.repEvery = Math.round(sampleRate / 30);
    this.hx = [0, 0]; this.hy = [0, 0]; this.inPk = 0;
  }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0];
    if (!out || out.length === 0) return true;
    const T = params.threshold[0], R = Math.max(1, params.ratio[0]), W = params.knee[0];
    const aA = Math.exp(-1 / (Math.max(0.1, params.attack[0]) * 0.001 * sampleRate));
    const aR = Math.exp(-1 / (Math.max(5, params.release[0]) * 0.001 * sampleRate));
    const mk = params.makeup[0], active = params.active[0] >= 0.5, slope = 1 / R - 1;
    const mix = Math.max(0, Math.min(1, params.mix[0])), fc = params.schpf[0];
    const hpA = fc > 20 ? 1 / (1 + 2 * Math.PI * fc / sampleRate) : 0;
    const n = out[0].length, nc = out.length;
    if (!active) {   // bypass: straight copy (also resets the envelope)
      for (let c = 0; c < nc; c++) { const s = inp && inp.length ? (inp[c] || inp[0]) : null; if (s) out[c].set(s); else out[c].fill(0); }
      this.gs = 0;
      return true;
    }
    let gs = this.gs, minGs = this.minGs, inPk = this.inPk;
    const hx = this.hx, hy = this.hy;
    for (let i = 0; i < n; i++) {
      let pk = 0, raw = 0;
      for (let c = 0; c < nc; c++) {
        const s = inp && inp.length ? (inp[c] || inp[0]) : null;
        let v = s ? s[i] : 0;
        const av = v < 0 ? -v : v; if (av > raw) raw = av;
        if (hpA) { const y = hpA * (hy[c & 1] + v - hx[c & 1]); hx[c & 1] = v; hy[c & 1] = y; v = y; } // sidechain HPF
        const a = v < 0 ? -v : v; if (a > pk) pk = a;
      }
      if (raw > inPk) inPk = raw;
      let g = 0;
      {
        const x = 8.685889638065035 * Math.log(pk > 1e-9 ? pk : 1e-9), d = x - T; // 20·log10
        let gc;
        if (2 * d < -W) gc = 0;
        else if (W > 0 && 2 * Math.abs(d) <= W) { const k = d + W / 2; gc = slope * k * k / (2 * W); }
        else gc = slope * d;
        gs = gc < gs ? aA * gs + (1 - aA) * gc : aR * gs + (1 - aR) * gc;
        if (gs < minGs) minGs = gs;
        g = gs + mk;
      }
      const lin = Math.exp(0.11512925464970229 * g); // 10^(g/20)
      const gain = mix * lin + (1 - mix);             // parallel ("New York") blend
      for (let c = 0; c < nc; c++) {
        const s = inp && inp.length ? (inp[c] || inp[0]) : null;
        out[c][i] = s ? s[i] * gain : 0;
      }
    }
    this.gs = gs;
    if (this.report) {
      this.repN += n;
      if (this.repN >= this.repEvery) {
        this.port.postMessage({ t: "gr", gr: -minGs, in: inPk > 1e-6 ? 20 * Math.log10(inPk) : -120 });
        this.repN = 0; minGs = 0; inPk = 0;
      }
    }
    this.minGs = minGs; this.inPk = inPk;
    return true;
  }
}
registerProcessor("nk-comp", NkComp);

// ── nk-live: live mix analysis for Mix Doctor (DAW input) ────────────────────
// Every 100 ms: BS.1770 K-weighted mean squares (L, R), true / sample peak,
// plain mean squares, L·R correlation sums, and ten 10 ms envelopes of the low
// band (≤ 120 Hz) and high band (≥ 5 kHz) for punch / buried-kick detection.
class NkLive extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.k = kWeightingCoeffs(sampleRate);
    this.st = [new Float64Array(8), new Float64Array(8)];
    this.tp = [new TruePeak(), new TruePeak()];
    this.hop = Math.round(sampleRate * 0.1); this.eh = Math.round(sampleRate * 0.01);
    this.a = Math.exp((-2 * Math.PI * 120) / sampleRate); this.ah = Math.exp((-2 * Math.PI * 5000) / sampleRate);
    this.l1 = 0; this.l2 = 0; this.h1 = 0; this.h2 = 0;
    this.reset();
    // spectrum on the audio thread: every tick snapshots the last N mid/side samples, and the FFT
    // is spread over the following render quanta (one stage each) so no quantum gets a big job.
    // The spectrum therefore belongs exactly to the tick's audio, however busy the page is.
    this.N = 0; this.bins = null; this.pending = [];
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d && d.t === "reset") this.reset();
      else if (d && d.t === "bins") this.setupFft(d);
    };
    // offline measuring passes the FFT bins up front (a port message can arrive after rendering has run)
    const pb = options && options.processorOptions && options.processorOptions.bins;
    if (pb) this.setupFft(pb);
  }
  reset() {
    this.n = 0; this.e = 0; this.kAcc = [0, 0]; this.sq = [0, 0]; this.lr = 0; this.tpB = 0; this.spB = 0;
    this.le = 0; this.he = 0; this.low = []; this.high = []; this.chans = 2;
  }
  setupFft(d) {
    const N = d.N; this.N = N; this.bins = d;
    this.mid = new Float32Array(N); this.side = new Float32Array(N); this.w = 0;
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / N) + 0.08 * Math.cos((4 * Math.PI * i) / N); // Blackman, as AnalyserNode
    this.rev = new Uint32Array(N);
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.cos = new Float64Array(N / 2); this.sin = new Float64Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / N); this.sin[i] = -Math.sin((2 * Math.PI * i) / N); }
    this.re = new Float64Array(N); this.im = new Float64Array(N);
    this.job = null; this.pending = [];
  }
  /** One step of the running FFT job (called once per render quantum). */
  fftStep() {
    const j = this.job; if (!j) return;
    const N = this.N, re = this.re, im = this.im;
    if (j.stage === 0) {
      // windowed snapshot, oldest sample first; mid in the real part, side in the imaginary part
      for (let i = 0; i < N; i++) { const k = (j.at + i) % N, r = this.rev[i]; re[r] = j.m[k] * this.win[i]; im[r] = j.s[k] * this.win[i]; }
      j.stage = 1; j.size = 2; return;
    }
    if (j.size <= N) {
      const size = j.size, half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) {
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half, c = this.cos[k * step], sn = this.sin[k * step];
          const tr = re[b] * c - im[b] * sn, ti = re[b] * sn + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
      j.size <<= 1; return;
    }
    // split the two real spectra and sum the band powers (|X|² / N², the AnalyserNode scale)
    const B = this.bins, half = N / 2, n2 = N * N;
    const pm = new Float64Array(half), ps = new Float64Array(half);
    for (let k = 1; k < half; k++) {
      const kr = re[k], ki = im[k], nr = re[N - k], ni = im[N - k];
      const mr = (kr + nr) / 2, mi = (ki - ni) / 2, sr = (ki + ni) / 2, si = -(kr - nr) / 2;
      pm[k] = (mr * mr + mi * mi) / n2; ps[k] = (sr * sr + si * si) / n2;
    }
    const P = (arr, r) => { let t = 0; for (let k = r[0]; k <= r[1]; k++) t += arr[k]; return t; };
    let total = 0, cNum = 0;
    for (let k = 1; k < half; k++) { total += pm[k]; cNum += pm[k] * k * B.binHz; }
    const msg = j.msg;
    msg.spec = {
      bands: B.bands.map(r => P(pm, r)), third: B.third.map(r => P(pm, r)),
      wMid: B.width.map(r => P(pm, r)), wSide: B.width.map(r => P(ps, r)),
      lowMid: P(pm, [1, B.bin120]), lowSide: P(ps, [1, B.bin120]), total, cNum,
    };
    this.port.postMessage(msg);
    this.job = null;
  }
  process(inputs) {
    const inp = inputs[0];
    if (!inp || inp.length === 0) return true;
    const L = inp[0], R = inp[1] || inp[0], frames = L.length;
    this.chans = inp.length;
    if (this.job) this.fftStep();
    const a = this.k[0], b = this.k[1], sL = this.st[0], sR = this.st[1];
    for (let i = 0; i < frames; i++) {
      let x = L[i];
      let y = a[0] * x + a[1] * sL[0] + a[2] * sL[1] - a[3] * sL[2] - a[4] * sL[3];
      sL[1] = sL[0]; sL[0] = x; sL[3] = sL[2]; sL[2] = y;
      let z = y - 2 * sL[4] + sL[5] - b[3] * sL[6] - b[4] * sL[7];
      sL[5] = sL[4]; sL[4] = y; sL[7] = sL[6]; sL[6] = z;
      this.kAcc[0] += z * z;
      const xr = R[i];
      y = a[0] * xr + a[1] * sR[0] + a[2] * sR[1] - a[3] * sR[2] - a[4] * sR[3];
      sR[1] = sR[0]; sR[0] = xr; sR[3] = sR[2]; sR[2] = y;
      z = y - 2 * sR[4] + sR[5] - b[3] * sR[6] - b[4] * sR[7];
      sR[5] = sR[4]; sR[4] = y; sR[7] = sR[6]; sR[6] = z;
      this.kAcc[1] += z * z;
      this.sq[0] += x * x; this.sq[1] += xr * xr; this.lr += x * xr;
      const t0 = this.tp[0].push(x), t1 = this.tp[1].push(xr);
      const ax = Math.max(x < 0 ? -x : x, xr < 0 ? -xr : xr), tt = Math.max(t0, t1);
      if (ax > this.spB) this.spB = ax; if (tt > this.tpB) this.tpB = tt;
      // mono low / high envelopes (2-pole one-pole cascades, as in the offline timeline)
      const m = (x + xr) * 0.5;
      if (this.N) { this.mid[this.w] = m; this.side[this.w] = (x - xr) * 0.5; this.w = (this.w + 1) % this.N; }
      this.l1 = (1 - this.a) * m + this.a * this.l1; this.l2 = (1 - this.a) * this.l1 + this.a * this.l2;
      this.h1 = (1 - this.ah) * m + this.ah * this.h1; this.h2 = (1 - this.ah) * this.h1 + this.ah * this.h2;
      const hv = m - this.h2;
      this.le += this.l2 * this.l2; this.he += hv * hv;
      if (++this.e >= this.eh) { this.low.push(this.le / this.eh); this.high.push(this.he / this.eh); this.le = this.he = 0; this.e = 0; }
      if (++this.n >= this.hop) {
        const h = this.hop;
        const msg = { t: "tick", ms: [this.kAcc[0] / h, this.kAcc[1] / h], sq: [this.sq[0] / h, this.sq[1] / h], lr: this.lr / h,
          tp: this.tpB, sp: this.spB, low: this.low, high: this.high, chans: this.chans, frame: currentFrame + i + 1 };
        if (this.N && !this.job) {
          // snapshot now (the copy is cheap); the FFT runs over the next quanta
          this.job = { m: this.mid.slice(), s: this.side.slice(), at: this.w, stage: 0, size: 0, msg };
        } else this.port.postMessage(msg); // no spectrum set up (or a job still running): levels only
        this.n = 0; this.kAcc = [0, 0]; this.sq = [0, 0]; this.lr = 0; this.tpB = 0; this.spB = 0; this.low = []; this.high = [];
      }
    }
    return true;
  }
}
registerProcessor("nk-live", NkLive);

// ── nk-link-src: plays the master feed from the NOKASHI Link plugin ──────────
// Chunks of 16-bit stereo PCM arrive over the port (from the plugin window or a
// localhost WebSocket). A small jitter buffer (150 ms) absorbs delivery bumps;
// the plugin's clock and this context's clock differ slightly, so the buffer is
// trimmed back when it grows past 0.5 s and refilled after an underrun. For
// every chunk that starts playing, the frame it starts at and the DAW time it
// belongs to are posted back, so each analysis tick knows its song position.
class NkLinkSrc extends AudioWorkletProcessor {
  constructor() {
    super();
    this.q = []; this.qn = 0; this.cur = null; this.off = 0; this.started = false;
    this.target = Math.round(sampleRate * 0.15); this.max = Math.round(sampleRate * 0.5);
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d && d.pcm) {
        this.q.push(d); this.qn += d.n;
        while (this.qn > this.max && this.q.length > 1) { const x = this.q.shift(); this.qn -= x.n; }
      } else if (d && d.t === "flush") { this.q = []; this.qn = 0; this.cur = null; this.started = false; }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0], N = L.length;
    let i = 0;
    if (!this.started && this.qn >= this.target) this.started = true;
    while (this.started && i < N) {
      if (!this.cur) {
        this.cur = this.q.shift() || null; this.off = 0;
        if (!this.cur) { this.started = false; break; }
        this.port.postMessage({ t: "map", frame: currentFrame + i, ht: this.cur.ht, play: this.cur.play });
      }
      const c = this.cur, pcm = c.pcm, take = Math.min(N - i, c.n - this.off);
      for (let k = 0; k < take; k++) { const j = (this.off + k) * 2; L[i + k] = pcm[j] / 32768; R[i + k] = pcm[j + 1] / 32768; }
      i += take; this.off += take; this.qn -= take;
      if (this.off >= c.n) this.cur = null;
    }
    for (; i < N; i++) { L[i] = 0; R[i] = 0; }
    return true;
  }
}
registerProcessor("nk-link-src", NkLinkSrc);

// ── nk-rec: keeps the raw stereo audio of an instrument capture ──────────────
// Only while asked ({t:"rec", on:true}); stops itself at `max` seconds. On
// {t:"rec", on:false} it posts the recording ({t:"pcm", l, r, sr}) and forgets it.
// The audio never leaves this device — it is only used to pick one instrument
// out of the full mix (stem separation in the browser).
class NkRec extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.l = []; this.r = []; this.n = 0; this.max = Math.round(sampleRate * 30);
    this.port.onmessage = (e) => {
      const d = e.data;
      if (!d || d.t !== "rec") return;
      if (d.on) { this.on = true; this.l = []; this.r = []; this.n = 0; if (d.max) this.max = Math.round(sampleRate * d.max); return; }
      this.on = false;
      const L = new Float32Array(this.n), R = new Float32Array(this.n);
      let o = 0;
      for (let i = 0; i < this.l.length; i++) { L.set(this.l[i], o); R.set(this.r[i], o); o += this.l[i].length; }
      this.l = []; this.r = []; this.n = 0;
      this.port.postMessage({ t: "pcm", l: L, r: R, sr: sampleRate }, [L.buffer, R.buffer]);
    };
  }
  process(inputs) {
    if (!this.on || this.n >= this.max) return true;
    const inp = inputs[0];
    if (!inp || !inp[0]) return true;
    this.l.push(new Float32Array(inp[0])); this.r.push(new Float32Array(inp[1] || inp[0])); this.n += inp[0].length;
    return true;
  }
}
registerProcessor("nk-rec", NkRec);

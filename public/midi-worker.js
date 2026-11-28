/* public/midi-worker.js  (module worker)
 * Nokashi MIDI engine — turns a decoded stem into notes, in the browser.
 *
 *   mode "mono"  → our own pitch tracker (YIN, FFT-accelerated) + note
 *                  segmentation. For one-note-at-a-time parts: vocals, bass.
 *   mode "drums" → our own onset detector: kick / snare / hi-hat.
 *   mode "poly"  → chords (piano, guitar, other). None of our engines can
 *                  separate several simultaneous notes, so this one uses
 *                  Spotify's Basic Pitch (Apache-2.0), loaded only when needed.
 *
 * In : { type: "transcribe", id, mode, audio: Float32Array (22,050 Hz mono), minMidi, maxMidi }
 * Out: { type: "progress", id, pct } | { type: "done", id, notes: [{ pitch, start, duration, velocity }] }
 *      | { type: "error", id, message }
 */

const SR = 22050;
const BASIC_PITCH = "https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@1.0.1/+esm";
const BASIC_PITCH_MODEL = "https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@1.0.1/model/model.json";

const post = (m) => self.postMessage(m);

// ── FFT (radix-2, in place) ─────────────────────────────────────────────────
function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? 2 : -2) * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// ── Mono: YIN pitch per frame (FFT-based difference function) ───────────────
function yinTrack(audio, minHz, maxHz, id) {
  const W = 2048, H = W / 2, HOP = 256, N = 4096, THRESH = 0.15;
  const tauMin = Math.max(2, Math.floor(SR / maxHz));
  const tauMax = Math.min(H - 1, Math.ceil(SR / minHz));
  const frames = Math.max(0, Math.floor((audio.length - W) / HOP) + 1);
  const pitch = new Float32Array(frames);   // MIDI (float), 0 = unvoiced
  const level = new Float32Array(frames);   // RMS
  const ar = new Float64Array(N), ai = new Float64Array(N), xr = new Float64Array(N), xi = new Float64Array(N);
  const d = new Float64Array(H), sq = new Float64Array(W + 1);

  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    sq[0] = 0;
    for (let i = 0; i < W; i++) sq[i + 1] = sq[i] + audio[o + i] * audio[o + i];
    const rms = Math.sqrt(sq[W] / W);
    level[f] = rms;
    if (rms < 0.006) { pitch[f] = 0; continue; } // about -45 dBFS

    ar.fill(0); ai.fill(0); xr.fill(0); xi.fill(0);
    for (let i = 0; i < H; i++) ar[i] = audio[o + i];
    for (let i = 0; i < W; i++) xr[i] = audio[o + i];
    fft(ar, ai, false); fft(xr, xi, false);
    for (let k = 0; k < N; k++) { // conj(A) * X
      const r = ar[k] * xr[k] + ai[k] * xi[k];
      const im = ar[k] * xi[k] - ai[k] * xr[k];
      ar[k] = r; ai[k] = im;
    }
    fft(ar, ai, true); // ar[tau] = sum_j x[j] x[j+tau], j < H

    const e0 = sq[H];
    let running = 0, best = -1;
    d[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      const raw = e0 + (sq[tau + H] - sq[tau]) - 2 * ar[tau];
      running += raw;
      d[tau] = running > 0 ? (raw * tau) / running : 1;
    }
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau] < THRESH) {
        while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
        best = tau; break;
      }
    }
    if (best < 0) { pitch[f] = 0; continue; }
    // parabolic interpolation
    let t = best;
    if (best > 1 && best < tauMax) {
      const a = d[best - 1], b = d[best], c = d[best + 1];
      const den = a + c - 2 * b;
      if (den !== 0) t = best + (a - c) / (2 * den);
    }
    const hz = SR / t;
    pitch[f] = 69 + 12 * Math.log2(hz / 440);
    if (f % 400 === 0) post({ type: "progress", id, pct: Math.round((f / frames) * 90) });
  }
  return { pitch, level, hop: HOP };
}

function monoToNotes({ pitch, level, hop }, minMidi, maxMidi) {
  const n = pitch.length, sec = hop / SR;
  // median-of-5 to remove single-frame glitches
  const p = new Float32Array(n);
  const win = [];
  for (let i = 0; i < n; i++) {
    win.length = 0;
    for (let k = -2; k <= 2; k++) { const v = pitch[i + k]; if (v > 0) win.push(v); }
    p[i] = pitch[i] > 0 && win.length >= 3 ? win.sort((a, b) => a - b)[win.length >> 1] : 0;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) if (level[i] > peak) peak = level[i];

  const notes = [];
  let cur = null;
  const close = (end) => {
    if (!cur) return;
    const dur = (end - cur.s) * sec;
    if (dur >= 0.06) {
      const lvl = cur.lvl / Math.max(1, end - cur.s);
      notes.push({
        pitch: Math.round(cur.sum / (end - cur.s)),
        start: cur.s * sec,
        duration: dur,
        velocity: Math.max(30, Math.min(127, Math.round(40 + 87 * Math.sqrt(lvl / (peak || 1))))),
      });
    }
    cur = null;
  };
  for (let i = 0; i < n; i++) {
    const m = p[i];
    const valid = m > 0 && m >= minMidi - 0.5 && m <= maxMidi + 0.5;
    if (!valid) { close(i); continue; }
    const r = Math.round(m);
    if (cur && Math.abs(m - cur.ref) <= 0.6) { cur.sum += m; cur.lvl += level[i]; continue; }
    close(i);
    cur = { s: i, ref: r, sum: m, lvl: level[i] };
  }
  close(n);

  // join same-pitch notes split by a tiny gap (< 40 ms)
  const out = [];
  for (const nt of notes) {
    const prev = out[out.length - 1];
    if (prev && prev.pitch === nt.pitch && nt.start - (prev.start + prev.duration) < 0.04) {
      prev.duration = nt.start + nt.duration - prev.start;
      prev.velocity = Math.max(prev.velocity, nt.velocity);
    } else out.push(nt);
  }
  return out;
}

// ── Drums: our own onset detector (kick / snare / hi-hat) ───────────────────
function biquad(x, type, freq, q) {
  const w = 2 * Math.PI * freq / SR, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === "lp") { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; }
  else if (type === "hp") { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; }
  else { b0 = al; b1 = 0; b2 = -al; } // band-pass
  const a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

function bandEnvelope(band, hop) {
  const frames = Math.floor(band.length / hop);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) s += band[i] * band[i];
    env[f] = Math.sqrt(s / hop);
  }
  return env;
}

// 1) find every hit from the combined rise in all bands,
// 2) decide what each hit was from how much each band jumped.
function drumsToNotes(audio) {
  const HOP = 128; // ~5.8 ms
  const bands = {
    low:  bandEnvelope(biquad(audio, "lp", 110, 0.707), HOP),  // kick
    body: bandEnvelope(biquad(audio, "bp", 220, 1.2), HOP),    // snare body
    mid:  bandEnvelope(biquad(audio, "bp", 2500, 0.7), HOP),   // snare crack
    high: bandEnvelope(biquad(audio, "hp", 7000, 0.707), HOP), // hi-hat
  };
  const names = Object.keys(bands);
  const frames = bands.low.length;
  const peaks = {};
  for (const n of names) { let p = 0; for (const v of bands[n]) if (v > p) p = v; peaks[n] = p || 1; }

  // onset strength = biggest dB rise across bands
  const db = {};
  for (const n of names) db[n] = bands[n].map(v => 20 * Math.log10(v / peaks[n] + 1e-6));
  const flux = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let m = 0;
    for (const n of names) {
      if (db[n][f] < -42) continue;
      const prev = f >= 2 ? Math.max(db[n][f - 1], db[n][f - 2]) : -120;
      m = Math.max(m, db[n][f] - prev);
    }
    flux[f] = m;
  }

  const hits = [];
  const half = Math.round(0.4 * SR / HOP);
  let last = -1e9;
  for (let f = 0; f < frames; f++) {
    if (flux[f] < 8) continue;
    if (f > 0 && flux[f] < flux[f - 1]) continue;
    if (f + 1 < frames && flux[f] < flux[f + 1]) continue;
    let mean = 0, c = 0;
    for (let k = Math.max(0, f - half); k < Math.min(frames, f + half); k++) { mean += flux[k]; c++; }
    if (flux[f] < mean / c + 5) continue;
    if (f - last < 7) continue; // ~40 ms
    // how much each band jumped: energy just after vs just before the hit
    const jump = {};
    for (const n of names) {
      let after = 0, before = 0;
      for (let k = f; k < Math.min(frames, f + 8); k++) after = Math.max(after, bands[n][k]);
      for (let k = Math.max(0, f - 4); k < f; k++) before = Math.max(before, bands[n][k]);
      jump[n] = Math.max(0, after - before);
    }
    hits.push({ f, jump });
    last = f;
  }

  const maxJump = {};
  for (const n of names) maxJump[n] = Math.max(1e-6, ...hits.map(h => h.jump[n]));
  const notes = [];
  const vel = (x) => Math.max(30, Math.min(127, Math.round(35 + 92 * x)));
  for (const h of hits) {
    const r = {}; for (const n of names) r[n] = h.jump[n] / maxJump[n];
    const t = h.f * HOP / SR;
    const isKick = r.low >= 0.3 && h.jump.low >= h.jump.body * 0.8;
    const isSnare = r.body >= 0.3 && r.mid >= 0.35 && r.mid >= r.low * 0.6;
    const isHat = r.high >= 0.2 && !isSnare && r.mid < 0.7;
    if (isKick) notes.push({ pitch: 36, start: t, duration: 0.1, velocity: vel(r.low) });
    if (isSnare) notes.push({ pitch: 38, start: t, duration: 0.1, velocity: vel(r.mid) });
    if (isHat) notes.push({ pitch: 42, start: t, duration: 0.05, velocity: vel(r.high) });
  }
  return notes;
}

// ── Poly: Basic Pitch (loaded on first use) ─────────────────────────────────
let basicPitch = null;
async function polyToNotes(audio, id, minMidi, maxMidi) {
  const mod = await import(BASIC_PITCH);
  if (!basicPitch) basicPitch = new mod.BasicPitch(BASIC_PITCH_MODEL);
  const frames = [], ons = [], contours = [];
  await basicPitch.evaluateModel(
    audio,
    (f, o, c) => { frames.push(...f); ons.push(...o); contours.push(...c); },
    (pct) => post({ type: "progress", id, pct: Math.round(pct * 95) }),
  );
  const events = mod.noteFramesToTime(
    mod.addPitchBendsToNoteEvents(contours, mod.outputToNotesPoly(frames, ons, 0.5, 0.3, 11)),
  );
  return events
    .filter(e => e.pitchMidi >= minMidi && e.pitchMidi <= maxMidi)
    .map(e => ({
      pitch: e.pitchMidi,
      start: e.startTimeSeconds,
      duration: e.durationSeconds,
      velocity: Math.max(30, Math.min(127, Math.round(e.amplitude * 127))),
    }))
    .sort((a, b) => a.start - b.start);
}

self.onmessage = async (e) => {
  const { type, id, mode, audio, minMidi = 21, maxMidi = 108 } = e.data || {};
  if (type !== "transcribe") return;
  try {
    let notes;
    if (mode === "drums") notes = drumsToNotes(audio);
    else if (mode === "mono") {
      const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
      notes = monoToNotes(yinTrack(audio, hz(minMidi), hz(maxMidi), id), minMidi, maxMidi);
    } else notes = await polyToNotes(audio, id, minMidi, maxMidi);
    post({ type: "done", id, notes });
  } catch (err) {
    post({ type: "error", id, message: (err && err.message) || String(err) });
  }
};

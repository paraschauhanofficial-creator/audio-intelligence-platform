/**
 * 3D Sound Space — placement engine (src/intelligence/space3d/engine.ts)
 *
 * Where each part of a stereo mix is heard around the listener. v2: a stereo panning spectrum
 * (our own build): every frequency slice of the FFT is placed on its own, so two instruments in
 * the same band that are panned apart become two lights instead of one averaged centre light.
 *   left / right  — level of L vs R in that slice                   → azimuth
 *   wide          — side energy beyond what the panning explains     → mirrored lights at the sides
 *   behind        — side stronger than mid (out of phase)            → mirrored lights behind
 *   depth         — transient-to-sustain ratio of the band + the room → punchy = close, washed = far
 *   height        — perceived elevation of the band (higher pitches are heard higher) + width
 * Each band's energy is collected on a 24-step ring around the head; its peaks (up to 3) are its lights.
 * A stereo file has no real height or rear channels: those are perceptual estimates and are labelled so in the UI.
 * Pure maths, no rendering, no network.
 */

export interface SpaceBand { key: string; name: string; lo: number; hi: number; color: number; elev: number }
export const SPACE_BANDS: SpaceBand[] = [
  { key: "sub", name: "Sub", lo: 20, hi: 60, color: 0xf0a500, elev: -0.55 },
  { key: "bass", name: "Bass", lo: 60, hi: 250, color: 0xff6b4a, elev: -0.35 },
  { key: "lowmid", name: "Low-mid", lo: 250, hi: 500, color: 0xf472b6, elev: -0.12 },
  { key: "mid", name: "Mid (vocal)", lo: 500, hi: 2000, color: 0x2dd4bf, elev: 0.0 },
  { key: "upmid", name: "Upper-mid", lo: 2000, hi: 4000, color: 0x00b7ff, elev: 0.12 },
  { key: "pres", name: "Presence", lo: 4000, hi: 6000, color: 0xa78bfa, elev: 0.26 },
  { key: "brill", name: "Brilliance", lo: 6000, hi: 10000, color: 0xa3e635, elev: 0.42 },
  { key: "air", name: "Air", lo: 10000, hi: 20000, color: 0xe5e7eb, elev: 0.6 },
];

export type SpaceRoom = "studio" | "small" | "hall" | "open" | "cathedral";
export const SPACE_ROOMS: Record<SpaceRoom, { name: string; decay: number; wet: number; size: [number, number, number] | null; far: number }> = {
  studio: { name: "Studio (neutral)", decay: 0.25, wet: 0.08, size: [4.2, 3.2, 5.2], far: 0.0 },
  small: { name: "Small room", decay: 0.55, wet: 0.2, size: [3.4, 2.7, 3.8], far: 0.1 },
  hall: { name: "Concert hall", decay: 2.2, wet: 0.35, size: [9, 6, 12], far: 0.35 },
  open: { name: "Open space", decay: 0.05, wet: 0.0, size: null, far: 0.2 },
  cathedral: { name: "Cathedral", decay: 4.8, wet: 0.45, size: [10, 10, 16], far: 0.5 },
};

export type SpaceMode = "stereo" | "s51" | "s71" | "atmos" | "binaural";
export const SPACE_MODES: Record<SpaceMode, { name: string; sp: [number, number, string][] }> = {
  stereo: { name: "Stereo", sp: [[-30, 0, "Front L"], [30, 0, "Front R"]] },
  s51: { name: "Surround 5.1", sp: [[-30, 0, "Front L"], [0, 0, "Center"], [30, 0, "Front R"], [-110, 0, "Rear L"], [110, 0, "Rear R"]] },
  s71: { name: "Surround 7.1", sp: [[-30, 0, "Front L"], [0, 0, "Center"], [30, 0, "Front R"], [-90, 0, "Side L"], [90, 0, "Side R"], [-140, 0, "Rear L"], [140, 0, "Rear R"]] },
  atmos: { name: "Dolby Atmos 7.1.4", sp: [[-30, 0, "Front L"], [0, 0, "Center"], [30, 0, "Front R"], [-90, 0, "Side L"], [90, 0, "Side R"], [-140, 0, "Rear L"], [140, 0, "Rear R"], [-45, 45, "Top Front L"], [45, 45, "Top Front R"], [-135, 45, "Top Rear L"], [135, 45, "Top Rear R"]] },
  binaural: { name: "Binaural (headphones)", sp: [] },
};

export const SPOTS = 3;              // lights per band
export const RING = 24;              // azimuth steps (15° each)
const STEP = 360 / RING;

/** One light of a band. az/el in degrees, dist in metres, share = part of the band's energy (0–1). */
export interface Spot { az: number; el: number; dist: number; share: number; level: number; kind: "direct" | "wide" | "behind" }
/** Live placement of one band. */
export interface BandPlace {
  az: number; el: number; dist: number; width: number; corr: number; level: number; trans: number; envFast: number; envSlow: number;
  ring: Float32Array; ringWide: Float32Array; spots: Spot[];
}
const newSpot = (b: SpaceBand): Spot => ({ az: 0, el: b.elev * 55, dist: 1.2, share: 0, level: 0, kind: "direct" });
export const newPlace = (b: SpaceBand): BandPlace => ({
  az: 0, el: b.elev * 55, dist: 1.2, width: 0, corr: 1, level: 0, trans: 0, envFast: 0, envSlow: 0,
  ring: new Float32Array(RING), ringWide: new Float32Array(RING), spots: Array.from({ length: SPOTS }, () => newSpot(b)),
});

/** Magnitude spectra (dB from AnalyserNode.getFloatFrequencyData) of left, right, mid (L+R)/2 and side (L−R)/2. */
export interface StereoSpectrum { L: Float32Array; R: Float32Array; M: Float32Array; S: Float32Array; sampleRate: number; fftSize: number }

const lin = (db: number) => (db > -140 ? Math.pow(10, db / 20) : 0);
const bucket = (az: number) => ((Math.round(az / STEP) % RING) + RING) % RING;
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
const tmp = new Float32Array(RING), tmpW = new Float32Array(RING);

/** One analysis step for a band from the stereo spectrum. Mutates `p`. */
export function placeBand(p: BandPlace, band: SpaceBand, sp: StereoSpectrum, dt: number, room: SpaceRoom, maxDist: number) {
  const hz = sp.sampleRate / sp.fftSize;
  const k0 = Math.max(1, Math.floor(band.lo / hz)), k1 = Math.min(sp.L.length - 1, Math.ceil(band.hi / hz));
  tmp.fill(0); tmpW.fill(0);
  let eTot = 0, eM = 0, eS = 0, eWide = 0;
  for (let k = k0; k <= k1; k++) {
    const l = lin(sp.L[k]), r = lin(sp.R[k]), m = lin(sp.M[k]), s = lin(sp.S[k]);
    const e = l * l + r * r; if (e < 1e-14) continue;
    eTot += e; eM += m * m; eS += s * s;
    const bal = (r - l) / (r + l + 1e-12);                                 // −1 left … +1 right
    const az0 = Math.asin(Math.max(-1, Math.min(1, bal))) * (180 / Math.PI); // hard pan = ±90°
    const sr = s / (m + 1e-12);                                             // side / mid in this slice
    const ab = Math.abs(bal);
    const wide = Math.max(0, Math.min(1, (Math.min(sr, 1) - ab) / Math.max(0.3, 1 - ab)));  // side not explained by panning (stable near hard pan)
    const anti = Math.max(0, Math.min(1, (sr - 1.4) * 1.2));                // clearly out of phase → behind
    const direct = e * (1 - wide), spread = e * wide;
    tmp[bucket(az0)] += direct;
    const sideAz = 60 + 20 * wide;                                          // decorrelated: heard to both sides
    const w1 = spread * (1 - anti) * 0.5, w2 = spread * anti * 0.5;
    tmp[bucket(-sideAz)] += w1; tmp[bucket(sideAz)] += w1; tmpW[bucket(-sideAz)] += w1; tmpW[bucket(sideAz)] += w1;
    tmp[bucket(-150)] += w2; tmp[bucket(150)] += w2; tmpW[bucket(-150)] += w2; tmpW[bucket(150)] += w2;
    eWide += spread;
  }
  // band level + punch (depth)
  const n = Math.max(1, k1 - k0 + 1);
  const rms = Math.sqrt(eTot / 2) * Math.sqrt(sp.fftSize / n) * 0.5;
  const sm = Math.min(1, dt * 6);
  p.envFast += (rms - p.envFast) * Math.min(1, dt * 30);
  p.envSlow += (rms - p.envSlow) * Math.min(1, dt * 1.5);
  const trans = p.envSlow > 1e-6 ? Math.max(0, Math.min(1, (p.envFast / p.envSlow - 1) * 1.5)) : 0;
  p.trans += (trans - p.trans) * Math.min(1, dt * 4);
  const db = 20 * Math.log10(rms + 1e-9);
  p.level += (Math.max(0, Math.min(1, (db + 54) / 48)) - p.level) * sm;
  const corr = eM + eS > 1e-14 ? (eM - eS) / (eM + eS) : 1;
  p.corr += (corr - p.corr) * sm;
  p.width += ((eTot > 1e-14 ? Math.min(1, (eWide / eTot) * 1.2) : 0) - p.width) * sm;

  // smooth the ring (time), blur it a little (space), normalise
  if (eTot > 1e-14) for (let i = 0; i < RING; i++) { tmp[i] /= eTot; tmpW[i] /= eTot; }
  const ra = Math.min(1, dt * 5);
  for (let i = 0; i < RING; i++) { p.ring[i] += (tmp[i] - p.ring[i]) * ra; p.ringWide[i] += (tmpW[i] - p.ringWide[i]) * ra; }
  const bl = new Float32Array(RING);   // light blur, so neighbouring parts (centre vs 30°) stay apart
  for (let i = 0; i < RING; i++) bl[i] = p.ring[i] * 0.7 + (p.ring[(i + 1) % RING] + p.ring[(i + RING - 1) % RING]) * 0.15;

  // peaks → lights
  const peaks: { az: number; v: number; wf: number }[] = [];
  for (let i = 0; i < RING; i++) {
    const a = bl[(i + RING - 1) % RING], c = bl[i], b = bl[(i + 1) % RING];
    // energy around the peak (±1 step) decides if it is a light, so spread-out wide energy still counts
    const w0 = p.ring[(i + RING - 1) % RING], w1 = p.ring[i], w2 = p.ring[(i + 1) % RING], tw = w0 + w1 + w2;
    if (c >= a && c > b && tw > 0.1) {
      const off = tw > 0 ? (w2 - w0) / tw : 0;
      peaks.push({ az: wrap((i + off) * STEP), v: Math.min(1, tw), wf: w1 > 0 ? p.ringWide[i] / w1 : 0 });
    }
  }
  peaks.sort((x, y) => y.v - x.v);
  const top = peaks.slice(0, SPOTS);
  const total = top.reduce((s, x) => s + x.v, 0) || 1;

  // keep lights stable: match each peak to the nearest existing light
  const free = p.spots.map((_, i) => i), used = new Set<number>();
  const r = SPACE_ROOMS[room];
  const baseDist = 0.75 + (1 - p.trans) * 1.0 + r.far * 1.2 + r.wet * 0.6;
  for (const pk of top) {
    // nearest live light within 40°, else the weakest free light jumps there (never slides across the head)
    let best = -1, bd = 40;
    for (const i of free) { if (used.has(i)) continue; const s = p.spots[i]; const d = Math.abs(wrap(pk.az - s.az)); if (s.share > 0.02 && d < bd) { bd = d; best = i; } }
    let jump = false;
    if (best < 0) { let lo = 2; for (const i of free) if (!used.has(i) && p.spots[i].share < lo) { lo = p.spots[i].share; best = i; } jump = true; }
    if (best < 0) break;
    used.add(best);
    const s = p.spots[best];
    if (jump) { s.az = pk.az; s.share = Math.min(s.share, 0.03); }
    else s.az = wrap(s.az + wrap(pk.az - s.az) * sm);
    const off = Math.abs(s.az);
    s.kind = pk.wf > 0.5 ? (off > 120 ? "behind" : "wide") : "direct";   // built from side energy, or from a panned part
    s.share += (pk.v / total - s.share) * sm;
    s.level = p.level * Math.sqrt(s.share);
    s.el = band.elev * 55 + (s.kind === "direct" ? 0 : 10);
    s.dist = Math.min(maxDist, baseDist + (s.kind === "direct" ? 0 : 0.35));
  }
  p.spots.forEach((s, i) => { if (!used.has(i)) { s.share += (0 - s.share) * sm; s.level = p.level * Math.sqrt(Math.max(0, s.share)); } });

  // band summary = its strongest light
  const main = p.spots.reduce((a, b) => (b.share > a.share ? b : a));
  p.az = main.az; p.el = main.el; p.dist = main.dist;
}

/** Fade a band out when nothing is playing. */
export function decayBand(p: BandPlace, dt: number) {
  const k = Math.min(1, dt * 3);
  p.level += (0 - p.level) * k;
  for (const s of p.spots) s.level += (0 - s.level) * k;
}

/** "Left 35°", "Front", "Behind" for an azimuth relative to where the head faces. */
export function heardFrom(relAz: number) {
  const a = Math.abs(relAz);
  return a < 12 ? "Front" : a > 150 ? "Behind" : `${relAz < 0 ? "Left" : "Right"} ${Math.round(a)}°`;
}

/** Simple room impulse (decaying noise) for the listening preview. */
export function roomImpulse(ctx: BaseAudioContext, decay: number) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * Math.max(0.05, decay)));
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
  return ir;
}

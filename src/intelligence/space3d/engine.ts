/**
 * 3D Sound Space — placement engine (src/intelligence/space3d/engine.ts)
 *
 * Where each part of a stereo mix is heard around the listener, measured live per band
 * with the same maths as our stereo engine (ears/stereoAnalyzer):
 *   left / right  — level difference L vs R                  → azimuth
 *   width, behind — L/R correlation (Pearson) + side/mid RMS → wide or out-of-phase sound wraps to the sides and behind
 *   depth         — transient-to-sustain ratio + the room     → punchy = close, washed = far
 *   height        — perceived elevation of the band (higher pitches are heard higher) + width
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

/** Live placement of one band (degrees, metres, 0–1). */
export interface BandPlace { az: number; el: number; dist: number; width: number; corr: number; level: number; trans: number; envFast: number; envSlow: number }
export const newPlace = (b: SpaceBand): BandPlace => ({ az: 0, el: b.elev * 55, dist: 1.2, width: 0, corr: 1, level: 0, trans: 0, envFast: 0, envSlow: 0 });

/** One analysis step for a band from its left/right time-domain blocks (band-filtered). Mutates `p`. */
export function placeBand(p: BandPlace, band: SpaceBand, L: Float32Array, R: Float32Array, dt: number, room: SpaceRoom, maxDist: number) {
  let eL = 0, eR = 0, x = 0, mid = 0, side = 0;
  for (let i = 0; i < L.length; i++) { const l = L[i], r = R[i]; eL += l * l; eR += r * r; x += l * r; const m = (l + r) * 0.5, s = (l - r) * 0.5; mid += m * m; side += s * s; }
  const rms = Math.sqrt((eL + eR) / (2 * L.length));
  const corr = eL > 1e-9 && eR > 1e-9 ? x / Math.sqrt(eL * eR) : 1;            // Pearson, as stereoAnalyzer
  const width = mid > 1e-12 ? Math.min(1.5, Math.sqrt(side / mid)) : 0;         // side / mid RMS, as stereoAnalyzer
  const aL = Math.sqrt(eL), aR = Math.sqrt(eR);
  const balance = (aR - aL) / (aR + aL + 1e-9);                                 // −1 left … +1 right
  p.envFast += (rms - p.envFast) * Math.min(1, dt * 30);
  p.envSlow += (rms - p.envSlow) * Math.min(1, dt * 1.5);
  const trans = p.envSlow > 1e-6 ? Math.max(0, Math.min(1, (p.envFast / p.envSlow - 1) * 1.5)) : 0;
  const sm = Math.min(1, dt * 6);
  p.level += (Math.min(1, rms * 9) - p.level) * sm;
  p.corr += (corr - p.corr) * sm;
  p.width += (width - p.width) * sm;
  p.trans += (trans - p.trans) * Math.min(1, dt * 4);
  let az = Math.asin(Math.max(-1, Math.min(1, balance))) * (180 / Math.PI) * 1.6;
  const behind = Math.max(0, -p.corr);                                          // anti-phase wraps behind the head
  if (behind > 0.05) az = (az >= 0 ? 1 : -1) * (Math.abs(az) + (180 - Math.abs(az)) * Math.min(1, behind * 1.4));
  p.az += ((((az - p.az + 540) % 360) + 360) % 360 - 180) * sm;
  p.el = band.elev * 55 + Math.min(18, p.width * 14);
  const r = SPACE_ROOMS[room];
  p.dist = Math.min(maxDist, 0.75 + (1 - p.trans) * 1.0 + r.far * 1.2 + r.wet * 0.6);
}

/** Fade a band out when nothing is playing. */
export function decayBand(p: BandPlace, dt: number) { p.level += (0 - p.level) * Math.min(1, dt * 3); }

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

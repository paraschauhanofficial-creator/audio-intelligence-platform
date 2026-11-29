/**
 * Mix Doctor — track timeline analyser — src/intelligence/compare/timeline.ts
 *
 * Splits a track into short segments (≥ 0.5 s, ≤ 400 segments) and measures,
 * for each one: level, octave-band balance (same bands as the main tonal
 * chart), spectral density ("how busy"), and low-end punch (does the kick
 * still poke out of the bass?). Only these numbers are stored (in the
 * browser, with the profile) — never the audio.
 *
 * `timelineInsights` then reads the segments against the genre standard curve
 * (industry.ts) to find muddy, dull, harsh and boomy passages, buried kicks,
 * the busiest and lightest moments and the clearest ones, and writes tips.
 */
import { fft, hann, monoOf } from "@/intelligence/vocal/fft";
import { BANDS, type BandKey } from "./analyze";
import type { Standards } from "./industry";

export interface Timeline {
  /** seconds per segment */
  seg: number;
  duration: number;
  /** waveform overview: min/max pairs, ~800 points */
  waveMin: number[]; waveMax: number[];
  /** per segment: RMS dBFS (−90 = silent) */
  rms: number[];
  /** per segment: dB share of each octave band (BANDS order) */
  bands: number[][];
  /** per segment: spectral flatness 0..1 (pink-compensated, 63 Hz–12.5 kHz) */
  flat: number[];
  /** per segment: low-band (≤120 Hz) punch in dB (90th pct − median of the 10 ms envelope) */
  lowPunch: number[];
  /** per segment: high-band (≥5 kHz) punch in dB — drums/hats playing */
  hiPunch: number[];
  /** per segment: dB share of energy below 120 Hz */
  lowShare: number[];
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const db = (v: number) => 10 * Math.log10(Math.max(1e-20, v));

/** One-pole low/high split → 10 ms power envelope of a band. */
function bandEnvelope(x: Float32Array, sr: number, fc: number, high: boolean, hop: number): Float32Array {
  const a = Math.exp((-2 * Math.PI * fc) / sr), n = Math.floor(x.length / hop), env = new Float32Array(n);
  let y1 = 0, y2 = 0;
  for (let f = 0; f < n; f++) {
    let e = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) {
      y1 = (1 - a) * x[i] + a * y1; y2 = (1 - a) * y1 + a * y2; // 2-pole low-pass
      const v = high ? x[i] - y2 : y2;
      e += v * v;
    }
    env[f] = e / hop;
  }
  return env;
}
const pct = (arr: number[], p: number) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0; };

export async function computeTimeline(buffer: AudioBuffer): Promise<Timeline> {
  const sr = buffer.sampleRate, chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const x = monoOf(chans), len = x.length, duration = len / sr;
  const seg = Math.max(0.5, duration / 400), segN = Math.max(1, Math.ceil(duration / seg));
  // waveform overview
  const P = Math.min(800, len), waveMin: number[] = [], waveMax: number[] = [];
  for (let p = 0; p < P; p++) {
    const a = Math.floor((p * len) / P), b = Math.floor(((p + 1) * len) / P);
    let lo = 0, hi = 0;
    for (let i = a; i < b; i += Math.max(1, Math.floor((b - a) / 300))) { const v = x[i]; if (v < lo) lo = v; else if (v > hi) hi = v; }
    waveMin.push(Math.round(lo * 100) / 100); waveMax.push(Math.round(hi * 100) / 100);
  }
  // spectra per segment
  const N = 4096, hop = 2048, win = hann(N), re = new Float64Array(N), im = new Float64Array(N), binHz = sr / N;
  const segPow = Array.from({ length: segN }, () => new Float64Array(N / 2));
  const segFrames = new Int32Array(segN);
  for (let s = 0, f = 0; s + N <= len; s += hop, f++) {
    if (f % 400 === 0 && f) await new Promise(r => setTimeout(r, 0));
    for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const k = Math.min(segN - 1, Math.floor((s + N / 2) / sr / seg)), acc = segPow[k];
    for (let b = 1; b < N / 2; b++) acc[b] += re[b] * re[b] + im[b] * im[b];
    segFrames[k]++;
  }
  // 1/3-octave grid for flatness
  const thirds: [number, number][] = [];
  for (let c = 63; c <= 12500; c *= Math.pow(2, 1 / 3)) thirds.push([Math.floor((c / Math.pow(2, 1 / 6)) / binHz), Math.ceil((c * Math.pow(2, 1 / 6)) / binHz)]);
  const bandBins = BANDS.map(b => [Math.max(1, Math.floor(b.lo / binHz)), Math.min(N / 2 - 1, Math.ceil(Math.min(b.hi, sr / 2) / binHz))]);
  // envelopes for punch
  const eh = Math.round(sr * 0.01), lowEnv = bandEnvelope(x, sr, 120, false, eh), hiEnv = bandEnvelope(x, sr, 5000, true, eh);
  const perSeg = Math.max(1, Math.round(seg / 0.01));

  const rms: number[] = [], bands: number[][] = [], flat: number[] = [], lowPunch: number[] = [], hiPunch: number[] = [], lowShare: number[] = [];
  for (let k = 0; k < segN; k++) {
    const a = Math.floor(k * seg * sr), b = Math.min(len, Math.floor((k + 1) * seg * sr));
    let e = 0; for (let i = a; i < b; i += 2) e += x[i] * x[i];
    const lv = db(e / Math.max(1, (b - a) / 2));
    rms.push(r1(Math.max(-90, lv)));
    const pw = segPow[k];
    let tot = 0; for (let i = 1; i < pw.length; i++) tot += pw[i];
    if (!segFrames[k] || tot <= 0 || lv < -70) {
      bands.push(BANDS.map(() => -60)); flat.push(0); lowPunch.push(0); hiPunch.push(0); lowShare.push(-60); continue;
    }
    bands.push(bandBins.map(([lo, hi]) => { let s = 0; for (let i = lo; i <= hi; i++) s += pw[i]; return r1(Math.max(-60, db(s / tot))); }));
    let low = 0; for (let i = 1; i <= Math.ceil(120 / binHz); i++) low += pw[i];
    lowShare.push(r1(Math.max(-60, db(low / tot))));
    // flatness of pink-compensated third-octave powers
    let lg = 0, ar = 0, m = 0;
    for (const [lo, hi] of thirds) {
      let s = 0; for (let i = Math.max(1, lo); i <= Math.min(N / 2 - 1, hi); i++) s += pw[i];
      const v = s + 1e-20; lg += Math.log(v); ar += v; m++;
    }
    flat.push(Math.round(Math.exp(lg / m) / (ar / m) * 1000) / 1000);
    const e0 = Math.floor(k * perSeg), e1 = Math.min(lowEnv.length, e0 + perSeg);
    const lowDb: number[] = [], hiDb: number[] = [];
    for (let i = e0; i < e1; i++) { lowDb.push(db(lowEnv[i])); hiDb.push(db(hiEnv[i])); }
    lowPunch.push(lowDb.length ? r1(pct(lowDb, 0.9) - pct(lowDb, 0.5)) : 0);
    hiPunch.push(hiDb.length ? r1(pct(hiDb, 0.9) - pct(hiDb, 0.5)) : 0);
  }
  return { seg, duration, waveMin, waveMax, rms, bands, flat, lowPunch, hiPunch, lowShare };
}

// ─────────────────────────── insights ───────────────────────────
export type IssueKind = "mud" | "dull" | "harsh" | "boom" | "kick" | "busy";
export const ISSUE_LABEL: Record<IssueKind, string> = {
  mud: "Muddy low mids", dull: "Dull / missing air", harsh: "Harsh / pinching treble", boom: "Boomy low end", kick: "Kick buried by bass", busy: "Very busy",
};
export interface Region { kind: IssueKind; start: number; end: number; severity: number }
export interface Tip { kind: IssueKind | "clear" | "light"; title: string; detail: string; actions: string[]; regions: { start: number; end: number }[]; seconds: number; weight: number }
export interface TimelineRows {
  /** 0..1 per segment (null = silent) */
  busy: (number | null)[];
  mud: (number | null)[];
  dull: (number | null)[];
  harsh: (number | null)[];
  boom: (number | null)[];
  kick: (number | null)[];
  clarity: (number | null)[];
}
export interface TimelineInsights { rows: TimelineRows; regions: Region[]; tips: Tip[]; busiest: { start: number; end: number } | null; lightest: { start: number; end: number } | null; clearest: { start: number; end: number } | null }

// lazy: analyze.ts imports this module, so BANDS isn't ready at load time
const idx = (k: BandKey) => BANDS.findIndex(b => b.key === k);
const ALIGN: BandKey[] = ["lowmid", "mud", "mid", "uppermid", "presence"];
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (a: (number | null)[], r = 1) => a.map((v, i) => {
  if (v == null) return null;
  let s = 0, c = 0;
  for (let k = -r; k <= r; k++) { const w = a[i + k]; if (w != null) { s += w; c++; } }
  return s / c;
});
export const fmtT = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function timelineInsights(t: Timeline, S: Standards): TimelineInsights {
  const n = t.rms.length, loud = t.rms.filter(v => v > -70);
  const maxRms = loud.length ? Math.max(...loud) : -90;
  const live = t.rms.map(v => v > Math.max(-60, maxRms - 30));
  const dev = (k: number, keys: BandKey[]) => {
    const b = t.bands[k];
    const al = ALIGN.map(q => b[idx(q)] - S.bands[q].target).sort((x, y) => x - y)[2];
    return keys.reduce((s, q) => s + (b[idx(q)] - al - S.bands[q].target), 0) / keys.length;
  };
  const raw = { mud: [] as (number | null)[], dull: [] as (number | null)[], harsh: [] as (number | null)[], boom: [] as (number | null)[], kick: [] as (number | null)[], busy: [] as (number | null)[] };
  const lowP = t.lowPunch.filter((_, i) => live[i]), lowS = t.lowShare.filter((_, i) => live[i]);
  const kickElsewhere = pct(lowP, 0.75) >= 5; // the track has an audible kick somewhere
  const lowMed = pct(lowS, 0.5);
  for (let k = 0; k < n; k++) {
    if (!live[k]) { for (const r of Object.values(raw)) r.push(null); continue; }
    raw.mud.push(dev(k, ["lowmid", "mud"]));
    raw.dull.push(-dev(k, ["brilliance", "air"]) * 0.7 - dev(k, ["presence"]) * 0.3);
    raw.harsh.push(dev(k, ["uppermid", "presence"]) * 0.6 + dev(k, ["brilliance"]) * 0.4);
    raw.boom.push(dev(k, ["sub", "low", "bass"]));
    // kick buried: little low-end punch while bass is up and the drums are playing
    // (hats/snare activity makes it more certain the drums are actually playing here)
    const buried = kickElsewhere && t.lowShare[k] >= lowMed ? Math.max(0, 4.5 - t.lowPunch[k]) * (t.hiPunch[k] >= 3 ? 1 : 0.85) : 0;
    raw.kick.push(buried);
    raw.busy.push(t.flat[k] * 0.7 + clamp01((t.rms[k] - (maxRms - 24)) / 24) * 0.3);
  }
  const sm = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, smooth(v, 1)])) as typeof raw;
  // busy: rank within the track (busiest = 1, lightest = 0)
  const bv = sm.busy.filter((v): v is number => v != null), lo = pct(bv, 0.05), hi = pct(bv, 0.95);
  const busy = sm.busy.map(v => (v == null ? null : clamp01((v - lo) / Math.max(1e-6, hi - lo))));
  const sev = (v: number | null, start: number, full: number) => (v == null ? null : clamp01((v - start) / (full - start)));
  const rows: TimelineRows = {
    busy,
    mud: sm.mud.map(v => sev(v, 1.5, 6)),
    dull: sm.dull.map(v => sev(v, 2, 8)),
    harsh: sm.harsh.map(v => sev(v, 1.5, 6)),
    boom: sm.boom.map(v => sev(v, 2.5, 8)),
    kick: sm.kick.map(v => sev(v, 1, 3.5)),
    clarity: [],
  };
  rows.clarity = rows.mud.map((m, i) => {
    if (m == null) return null;
    const worst = Math.max(m, rows.dull[i] ?? 0, rows.harsh[i] ?? 0, rows.boom[i] ?? 0, (rows.kick[i] ?? 0) * 0.8);
    return clamp01(1 - worst - (busy[i] ?? 0) * 0.15);
  });

  // regions: ≥ 2 s above 0.25 severity, gaps < 1 s merged
  const regions: Region[] = [];
  const minSegs = Math.max(1, Math.round(2 / t.seg)), gap = Math.max(1, Math.round(1 / t.seg));
  for (const kind of ["mud", "dull", "harsh", "boom", "kick"] as IssueKind[]) {
    const r = rows[kind as keyof TimelineRows];
    let i = 0;
    while (i < n) {
      if ((r[i] ?? 0) < 0.25) { i++; continue; }
      let j = i, last = i, sum = 0, c = 0;
      while (j < n && j - last <= gap) { if ((r[j] ?? 0) >= 0.25) { last = j; sum += r[j]!; c++; } j++; }
      if (last - i + 1 >= minSegs) regions.push({ kind, start: i * t.seg, end: (last + 1) * t.seg, severity: sum / c });
      i = last + 1;
    }
  }
  // busiest / lightest / clearest windows (~8 % of the track, min 4 s)
  const w = Math.max(1, Math.min(n, Math.round(Math.max(4, t.duration * 0.08) / t.seg)));
  const bestWindow = (arr: (number | null)[], wantHigh: boolean) => {
    let best = -1, bv2 = wantHigh ? -Infinity : Infinity;
    for (let s = 0; s + w <= n; s++) {
      let sum = 0, c = 0;
      for (let k = s; k < s + w; k++) if (arr[k] != null) { sum += arr[k]!; c++; }
      if (c < w * 0.8) continue;
      const v = sum / c;
      if (wantHigh ? v > bv2 : v < bv2) { bv2 = v; best = s; }
    }
    return best < 0 ? null : { start: best * t.seg, end: (best + w) * t.seg };
  };
  const busiest = bestWindow(busy, true), lightest = bestWindow(busy, false), clearest = bestWindow(rows.clarity, true);

  // tips
  const tips: Tip[] = [];
  const TIPS: Record<Exclude<IssueKind, "busy">, { title: (s: string) => string; detail: string; actions: string[] }> = {
    kick: {
      title: s => `The kick loses its punch under the bass (${s})`,
      detail: "In these passages the low end stays at one level instead of jumping on each kick — the bass is sitting on top of the kick's attack. (If there's no kick in these bars, ignore this one.)",
      actions: [
        "Sidechain the bass/808 to the kick: 3–5 dB gain reduction, ~5 ms attack, 80–120 ms release.",
        "Give each its own space: cut the bass 2–3 dB around the kick's fundamental (50–70 Hz) or cut the kick where the bass lives (100–150 Hz).",
        "Shorten bass/808 notes so they don't overlap every kick, or tune the 808 to the kick.",
        "High-pass everything that isn't kick or bass at 80–150 Hz.",
      ],
    },
    mud: {
      title: s => `Low mids get muddy (${s})`,
      detail: "Energy between ~160 and 640 Hz builds up above the standard — things blur together and lose definition.",
      actions: [
        "Cut 2–3 dB at 250–400 Hz (Q ~1.2) on guitars, keys, pads and backing vocals — not on the bass.",
        "High-pass non-bass instruments at 100–150 Hz.",
        "Check reverb returns: high-pass them at 300–400 Hz.",
        "Too many parts in the same octave? Move one up an octave or thin the voicing.",
      ],
    },
    dull: {
      title: s => `The mix goes dull — not enough top end (${s})`,
      detail: "Brilliance and air (5–20 kHz) fall below the standard curve in these passages.",
      actions: [
        "Master high shelf +1 to +2 dB at ~10 kHz.",
        "Brighten the source: vocal air shelf at 12 kHz, more cymbal/hat level, less low-pass on synths.",
        "If it's dark only here, an arrangement layer is masking the top — automate it down.",
      ],
    },
    harsh: {
      title: s => `Treble gets harsh / pinching (${s})`,
      detail: "Upper mids and presence (1.2–10 kHz) push above the standard — tiring, brittle, can feel like it 'pinches'.",
      actions: [
        "Dynamic EQ or de-esser at 3–6 kHz on the vocal (2–4 dB on peaks only).",
        "Cut 1.5–3 dB at 2.5–4 kHz on bright guitars/synths competing with the vocal.",
        "Lower cymbals/hi-hats or soften them with a gentle 8–10 kHz cut.",
        "Back off saturation/clipping on the master — it adds upper-mid grit.",
      ],
    },
    boom: {
      title: s => `Low end gets boomy (${s})`,
      detail: "Sub and bass (20–160 Hz) sit well above the standard here — it can sound bloated and eat headroom.",
      actions: [
        "Master low shelf −1 to −2 dB at ~80 Hz, or pull the bass/808 fader down 1–2 dB.",
        "High-pass sub-sonics below 25–30 Hz on the bass and the master.",
        "Shorten 808/bass tails so notes don't pile up.",
      ],
    },
  };
  for (const kind of ["kick", "mud", "harsh", "dull", "boom"] as const) {
    const rs = regions.filter(r => r.kind === kind).sort((a, b) => b.severity * (b.end - b.start) - a.severity * (a.end - a.start));
    if (!rs.length) continue;
    const seconds = rs.reduce((s, r) => s + r.end - r.start, 0), share = seconds / t.duration;
    let where: string;
    if (share > 0.6) {
      // a song-wide tonal issue: name the worst stretch (~8 % of the song) inside it
      const row = rows[kind as keyof TimelineRows], ww = Math.max(1, Math.round(Math.max(4, t.duration * 0.08) / t.seg));
      let best = 0, bvv = -1;
      for (let s0 = 0; s0 + ww <= n; s0++) { let sum = 0; for (let k = s0; k < s0 + ww; k++) sum += row[k] ?? 0; if (sum > bvv) { bvv = sum; best = s0; } }
      where = `most of the song, worst ${fmtT(best * t.seg)}–${fmtT((best + ww) * t.seg)}`;
    } else {
      const list = rs.slice(0, 3).sort((a, b) => a.start - b.start);
      where = list.map(r => `${fmtT(r.start)}–${fmtT(r.end)}`).join(", ") + (rs.length > 3 ? ` +${rs.length - 3} more` : "");
    }
    tips.push({
      kind, title: TIPS[kind].title(where),
      detail: `${TIPS[kind].detail} ${Math.round(seconds)} s in total (${Math.round(share * 100)}% of the track)${share > 0.6 ? " — that's the overall tone, so fix it on the master first (see “Reach industry standard”)" : ""}.`,
      actions: TIPS[kind].actions, regions: rs.map(r => ({ start: r.start, end: r.end })), seconds,
      weight: seconds * rs[0].severity * (share > 0.6 ? 0.5 : 1),
    });
  }
  tips.sort((a, b) => b.weight - a.weight);
  if (busiest) tips.push({
    kind: "busy", title: `Busiest passage: ${fmtT(busiest.start)}–${fmtT(busiest.end)}`,
    detail: "The fullest, densest part of the song. It's where masking is most likely — if anything sounds crowded, start here.",
    actions: ["Mute parts one by one here: if you don't miss one, cut it or automate it down.", "Spread doubled parts wider; duck reverbs/delays under the vocal (sidechain 2–3 dB).", "Make sure the lead vocal is 1–2 dB louder in this section than in the verses."],
    regions: [busiest], seconds: busiest.end - busiest.start, weight: 0,
  });
  if (clearest) tips.push({
    kind: "clear", title: `Clearest passage: ${fmtT(clearest.start)}–${fmtT(clearest.end)}`,
    detail: "Here the balance is closest to the standard with nothing masking — use it as your tonal reference for the rest of the mix.",
    actions: ["Loop this section next to the problem passages and match their EQ/levels to it."],
    regions: [clearest], seconds: clearest.end - clearest.start, weight: 0,
  });
  return { rows, regions, tips, busiest, lightest, clearest };
}

/**
 * Engine self-test — runs every engine on generated test audio in the admin's
 * own browser and checks the answer, not just that it didn't crash. Nothing is
 * uploaded and nothing is recorded as user activity (telemetry is muted).
 */
import type { EngineId } from "@/lib/engines";
import { withoutTelemetry } from "@/lib/engineTelemetry";

export interface SelfTestResult { engine: EngineId; ok: boolean; ms: number; detail: string; at: string }

const SR = 44100;
const sine = (n: number, f: number, a: number, sr = SR) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = a * Math.sin((2 * Math.PI * f * i) / sr); return x; };
const buffer = (chs: Float32Array[], sr = SR) => { const b = new AudioBuffer({ numberOfChannels: chs.length, length: chs[0].length, sampleRate: sr }); chs.forEach((c, i) => b.copyToChannel(new Float32Array(c), i)); return b; };
let seed = 11;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** A short synthetic "vocal": harmonic notes with attacks; optional detune (cents) and lateness (s). */
function vocalLike(notes: number, bpm: number, detune: (i: number) => number, late: (i: number) => number, sr = SR) {
  const beat = 60 / bpm, dur = 0.5 + notes * beat * 0.5 + 1, x = new Float32Array(Math.round(dur * sr));
  const scale = [57, 60, 62, 64, 65, 67, 69, 72];
  for (let i = 0; i < notes; i++) {
    const t = 0.5 + i * beat * 0.5 + late(i), d = beat * 0.5 - 0.07, s0 = Math.round(t * sr), L = Math.round(d * sr);
    const f = 440 * Math.pow(2, (scale[(i * 5) % 8] + detune(i) / 100 - 69) / 12);
    for (let k = 0; k < Math.round(0.012 * sr); k++) x[s0 + k] += (rnd() * 2 - 1) * 0.2 * (1 - k / (0.012 * sr));
    for (let k = 0; k < L; k++) {
      const tt = k / sr, env = Math.min(1, tt / 0.01) * Math.min(1, (d - tt) / 0.03);
      let v = 0; for (let h = 1; h <= 10; h++) v += Math.sin(2 * Math.PI * f * h * tt) * (Math.exp(-((f * h - 650) ** 2) / 2e5) + 0.15 / h);
      x[s0 + k] += 0.12 * env * v;
    }
  }
  return x;
}
function wavFile(chs: Float32Array[], name: string, sr = SR): File {
  const n = chs[0].length, nc = chs.length, buf = new ArrayBuffer(44 + n * nc * 2), v = new DataView(buf);
  const ws = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, "RIFF"); v.setUint32(4, 36 + n * nc * 2, true); ws(8, "WAVE"); ws(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * nc * 2, true); v.setUint16(32, nc * 2, true); v.setUint16(34, 16, true); ws(36, "data"); v.setUint32(40, n * nc * 2, true);
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) v.setInt16(44 + (i * nc + c) * 2, Math.max(-1, Math.min(1, chs[c][i])) * 32767, true);
  return new File([buf], name, { type: "audio/wav" });
}
/** Drum-ish loop at a known tempo (kick on beats, noise hats on off-beats). */
function loop(bpm: number, sec: number) {
  const n = sec * SR, x = new Float32Array(n), beat = 60 / bpm;
  for (let t = 0.2; t < sec - 0.3; t += beat) {
    const s = Math.round(t * SR);
    for (let i = 0; i < 5000 && s + i < n; i++) x[s + i] += Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-i / 1500)) * i / SR) * Math.exp(-i / 4000) * 0.7;
    const h = Math.round((t + beat / 2) * SR);
    for (let i = 0; i < 1500 && h + i < n; i++) x[h + i] += (rnd() * 2 - 1) * 0.15 * Math.exp(-i / 250);
  }
  for (let i = 0; i < n; i++) x[i] += 0.05 * Math.sin(2 * Math.PI * 220 * i / SR) + 0.04 * Math.sin(2 * Math.PI * 330 * i / SR);
  return x;
}

type Test = () => Promise<{ ok: boolean; detail: string }>;

const TESTS: Record<EngineId, Test> = {
  loudness: async () => {
    const { integratedLufs, truePeakDb } = await import("@/intelligence/loudness/bs1770");
    const s = sine(SR * 6, 997, 0.1), l = integratedLufs([s, s], SR), tp = truePeakDb([s, s]);
    return { ok: Math.abs(l + 20) < 0.2 && Math.abs(tp + 20) < 0.2, detail: `997 Hz at −20 dBFS → ${l.toFixed(2)} LUFS, ${tp.toFixed(2)} dBTP (expect −20.0)` };
  },
  genre: async () => {
    const { resolveGenre, GENRES } = await import("@/intelligence/genre/profiles");
    const ok = resolveGenre("trap").id === "hiphop" && resolveGenre("bhajan").id === "devotional" && GENRES.length >= 16;
    return { ok, detail: `${GENRES.length} profiles · "trap" → ${resolveGenre("trap").label}` };
  },
  "stem-id": async () => {
    const { identifyStems } = await import("@/intelligence/stems/stemsIdentifier");
    const r = identifyStems([{ fileName: "Kick.wav", fingerprint: null }, { fileName: "Lead Vocal.wav", fingerprint: null }, { fileName: "808.wav", fingerprint: null }]);
    const ok = r[0].slotBase === "kick" && r[1].section === "vocals";
    return { ok, detail: r.map(x => x.slot).join(", ") };
  },
  ears: async () => {
    const { analyzeAudio } = await import("@/intelligence/ears/audioAnalyzer");
    const x = loop(120, 12);
    const a = (await analyzeAudio(wavFile([x, x], "selftest.wav"))) as unknown as Record<string, unknown>;
    const tempo = Number((a.tempo as number | undefined) ?? (a as { bpm?: number }).bpm ?? NaN);
    return { ok: Math.abs(tempo - 120) <= 1, detail: `120 BPM loop → ${Number.isFinite(tempo) ? tempo : "no"} BPM` };
  },
  "stem-analysis": async () => {
    const { analyzeStem } = await import("@/intelligence/stems/stemsAnalyzer");
    // a drum loop (not a pure tone) so the stem's tempo detector has beats to find
    const { integratedLufs } = await import("@/intelligence/loudness/bs1770");
    const x = loop(120, 8), expect = integratedLufs([x, x], SR);
    const r = (await analyzeStem(wavFile([x, x], "selftest-loop.wav"), false)) as unknown as Record<string, number>;
    const lufs = Number(r.integratedLufs ?? r.integrated_lufs ?? r.lufs ?? NaN);
    return { ok: Number.isFinite(lufs) && Math.abs(lufs - expect) < 1, detail: `drum loop → ${Number.isFinite(lufs) ? lufs.toFixed(1) : "—"} LUFS (expect ${expect.toFixed(1)})${r.tempo ? ` · ${r.tempo} BPM` : ""}` };
  },
  mixing: async () => {
    const { mixStemsWithDecisions } = await import("@/intelligence/mixer");
    const { integratedLufs } = await import("@/intelligence/loudness/bs1770");
    const drums = loop(100, 10), keys = sine(SR * 10, 330, 0.2);
    const rec = (slot: string, section: string) => ({ section, slot, slot_index: 1, mix_role: "", integrated_lufs: null, true_peak: null, freq_sub: null, freq_bass: null, freq_low_mid: null, freq_mid: null, freq_high_mid: null, freq_air: null, stereo_width: null, musical_key: null, scale: null });
    const m = await mixStemsWithDecisions([buffer([drums, drums]), buffer([keys, keys])], [rec("kick", "drums"), rec("keys", "instruments")], SR, { genre: "pop", tempo: 100 });
    const l = integratedLufs([m.premix.getChannelData(0), m.premix.getChannelData(1)], SR);
    return { ok: Number.isFinite(l) && Object.keys(m.channels).length === 2, detail: `2 stems → premix ${l.toFixed(1)} LUFS (${m.genre.label})` };
  },
  mastering: async () => {
    const { planMaster } = await import("@/intelligence/master/auraMaster");
    const x = loop(100, 12).map(v => v * 0.3);
    const p = await planMaster(buffer([x, x]), { targetLUFS: -14, genre: "pop" });
    const { truePeakDb } = await import("@/intelligence/loudness/bs1770");
    const tp = truePeakDb([p.mastered.getChannelData(0), p.mastered.getChannelData(1)]);
    return { ok: Math.abs(p.lufs + 14) < 0.6 && tp <= -0.9, detail: `target −14 → ${p.lufs.toFixed(2)} LUFS, ${tp.toFixed(2)} dBTP` };
  },
  daw: async () => {
    const ctx = new OfflineAudioContext(2, SR, SR);
    await ctx.audioWorklet.addModule("/worklets/nokashi-dsp.js");
    const src = ctx.createBufferSource(); src.buffer = buffer([sine(SR, 100, 1.4), sine(SR, 100, 1.4)]);
    const lim = new AudioWorkletNode(ctx, "nk-limiter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    src.connect(lim).connect(ctx.destination); src.start();
    const out = await ctx.startRendering();
    let peak = 0; for (const c of [out.getChannelData(0), out.getChannelData(1)]) for (let i = SR / 4; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
    const db = 20 * Math.log10(peak);
    return { ok: db <= -0.8 && db > -6, detail: `worklets loaded · +3 dB sine through limiter → ${db.toFixed(2)} dBFS peak` };
  },
  demixer: async () => {
    const r = await fetch("/decoder-worker.js", { method: "HEAD" });
    let cached = false;
    try { cached = (await (await caches.open("nokashi-models-v1")).keys()).length > 0; } catch { /* */ }
    return { ok: r.ok, detail: `${r.ok ? "engine script OK" : `engine script HTTP ${r.status}`} · ${cached ? "model cached on this device" : "model downloads on first use (≈136 MB)"} · ${navigator.hardwareConcurrency || 1} cores, ${self.crossOriginIsolated ? "multi-thread" : "single-thread here"}` };
  },
  midi: async () => {
    const r = await fetch("/midi-worker.js", { method: "HEAD" });
    return { ok: r.ok, detail: r.ok ? "engine script OK" : `engine script HTTP ${r.status}` };
  },
  "mix-doctor": async () => {
    const { analyzeTrack } = await import("@/intelligence/compare/analyze");
    const { compareTracks } = await import("@/intelligence/compare/compare");
    const { industryCheck } = await import("@/intelligence/compare/industry");
    const x = loop(100, 12);
    const p = await analyzeTrack(buffer([x, x.map(v => v * 0.9)]), "selftest");
    const c = compareTracks(p, p), ind = industryCheck(p, "pop");
    return { ok: c.rating >= 9.5 && Number.isFinite(ind.rating), detail: `track vs itself ${c.rating}/10 · industry ${ind.rating}/10 · ${p.integrated.toFixed(1)} LUFS` };
  },
  "mix-doctor-live": async () => {
    // a 6 s "song section" (four different chords over a varying beat), looped 5× as if the DAW loops it
    const { LiveAnalyser } = await import("@/intelligence/compare/live");
    const { integratedLufs } = await import("@/intelligence/loudness/bs1770");
    const sec = 6, n = sec * SR, one = new Float32Array(n), chords = [[220, 277, 330], [196, 247, 294], [175, 220, 262], [165, 208, 247]];
    for (let c = 0; c < 4; c++) {
      const s0 = Math.round(c * 1.5 * SR), L = Math.round(1.5 * SR);
      for (let i = 0; i < L; i++) { const t = i / SR; one[s0 + i] += chords[c].reduce((a, f) => a + Math.sin(2 * Math.PI * f * t), 0) * 0.06 * Math.min(1, t / 0.02); }
    }
    const kicks = [0, 0.75, 1.5, 2.6, 3.0, 3.75, 4.5, 5.25, 5.6];
    for (const k of kicks) { const s = Math.round(k * SR); for (let i = 0; i < 5000 && s + i < n; i++) one[s + i] += Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-i / 1500)) * i / SR) * Math.exp(-i / 4000) * 0.6; }
    const left = new Float32Array(n * 5), right = new Float32Array(n * 5);
    for (let r = 0; r < 5; r++) { left.set(one, r * n); for (let i = 0; i < n; i++) right[r * n + i] = one[i] * 0.85; }
    const expect = integratedLufs([left, right], SR);
    const { ticks, state } = await new LiveAnalyser(null).selfTest(left, right, SR);
    const loopSec = state.loop?.seconds ?? 0, lufs = state.integrated, passes = state.loop?.cycles ?? 0;
    const systems = state.cycle ? Object.keys(state.cycle.envs).length : 0;
    const ok = Math.abs(loopSec - sec) <= 0.2 && Math.abs(lufs - expect) < 0.5 && passes >= 2 && Number.isFinite(state.cycle?.ind ?? NaN) && systems === 9;
    return { ok, detail: `30 s of a 6 s loop → ${ticks} ticks · loop ${loopSec ? `${loopSec.toFixed(1)} s locked, ${passes} passes scored` : "not found"} · ${Number.isFinite(lufs) ? lufs.toFixed(1) : "—"} LUFS (expect ${expect.toFixed(1)}) · ${systems} playback systems · industry ${state.cycle ? state.cycle.ind : "—"}/10` };
  },
  "vocal-timing": async () => {
    const V = await import("@/intelligence/vocal");
    const x = vocalLike(24, 96, () => 0, i => ((i * 37) % 9 - 4) * 0.01 + 0.02);
    const ons = await V.detectOnsets([x], SR), ref = V.gridRef({ bpm: 96, offset: 0.5 }, "1/8");
    const before = V.timingStats(ons, ref), slip = V.medianOffsetMs(ons, ref, 90);
    const an = V.planAnchors(ons, ref, { sub: "1/8", strength: 1, windowMs: 90, slipMs: slip });
    const [y] = await V.wsolaWarp([x], SR, V.buildWarp(an, x.length / SR, slip), undefined, ons.map(o => o.time));
    const after = V.timingStats(await V.detectOnsets([y], SR), ref);
    return { ok: after.medianAbsMs < 8 && after.within20 > 0.9, detail: `typical offset ${before.medianAbsMs.toFixed(1)} → ${after.medianAbsMs.toFixed(1)} ms · ${Math.round(after.within20 * 100)}% within ±20 ms` };
  },
  "vocal-pitch": async () => {
    const V = await import("@/intelligence/vocal");
    const x = vocalLike(16, 96, i => ((i * 53) % 9 - 4) * 10, () => 0);
    const tr = await V.trackPitch(x, SR), notes = V.segmentNotes(tr, V.scaleNotes(9, "minor"));
    const before = V.pitchStats(tr, notes), c = V.correctionCurve(tr, notes, { ...V.TUNE_DEFAULT, tolerance: 0 });
    const [y] = await V.psolaShift([x], SR, tr, c.ratio);
    const after = V.pitchStats(await V.trackPitch(y, SR), notes);
    return { ok: after.meanCents < 8 && after.notesIn15 >= 0.9, detail: `average ${before.meanCents.toFixed(1)} → ${after.meanCents.toFixed(1)} cents · ${notes.length} notes` };
  },
  generator: async () => {
    const { generateMelodyPattern } = await import("@/intelligence/generator/patternGenerator");
    const { synthMelodyToWav } = await import("@/intelligence/generator/wavSynthesis");
    const notes = generateMelodyPattern({ style: "western", rootNote: "C", activeNotes: ["C", "D", "E", "F", "G", "A", "B"], scaleId: "major", intervals: [0, 2, 4, 5, 7, 9, 11], phraseLength: 2, octaveRange: [4, 5], instrument: "Piano" });
    const wav = await synthMelodyToWav(notes, 100, "Piano");
    return { ok: notes.length > 0 && wav.size > 44 * 1000, detail: `${notes.length} notes → ${(wav.size / 1024).toFixed(0)} KB WAV` };
  },
};

export async function runSelfTest(engine: EngineId): Promise<SelfTestResult> {
  const t0 = performance.now();
  try {
    const r = await withoutTelemetry(TESTS[engine]);
    return { engine, ...r, ms: Math.round(performance.now() - t0), at: new Date().toISOString() };
  } catch (e) {
    return { engine, ok: false, ms: Math.round(performance.now() - t0), detail: e instanceof Error ? e.message : String(e), at: new Date().toISOString() };
  }
}

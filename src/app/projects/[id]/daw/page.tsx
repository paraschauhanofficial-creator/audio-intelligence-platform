"use client";
/**
 * NOKASHI DAW — src/app/projects/[id]/daw/page.tsx
 *
 * Opens exactly where the AI (Aura Mixer V4 + Aura Master V2) left off:
 * faders, pans, filters, width and the full master chain come from
 * projects.daw_state. Every change is live, autosaves, and export renders the
 * same graph offline — so what you hear is what you get.
 *
 * Egress: audio comes from the browser cache; Supabase is hit only on a miss
 * (budget-checked + logged). Exported masters are cached on upload.
 */

import VersionTag from "@/components/VersionTag";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Download, Pause, Play, RotateCcw, SkipBack, Square, Upload, Sparkles, Check, CloudOff, Loader2, Wand2, Dices, Trash2, ChevronLeft, ChevronRight } from "lucide-react";
import { supabase } from "@/lib/supabase";
import DawProjectSwitcher from "@/components/DawProjectSwitcher";
import { fetchAndLogAudio, checkEgressBudget, checkUsageSlabsAndNotify, notifyEgressBlocked } from "@/lib/usageTracking";
import { getCachedAudio, setCachedAudio, deleteCachedAudio } from "@/lib/audioCache";
import { SLOT_LABELS } from "@/intelligence/stems/stemsIdentifier";
import { DawEngine } from "@/intelligence/daw/engine";
import { defaultChannel, normaliseChannel, type ChannelSettings, type DawState, type MasterSettings, type GeneratedTrack } from "@/intelligence/daw/types";
import { generateClip, renderClip, clipHash, newSeed, beatsPerBarOf, clipLabel, type Clip } from "@/intelligence/generator/clip";
import { audioBufferToWav } from "@/intelligence/generator/wavSynthesis";
import { GenerateTrack } from "@/components/daw/GenerateTrack";
import { loadState, saveState, makeAiSnapshot, freshState, masterFromColumns, type SaveResult } from "@/intelligence/daw/session";
import type { MixDecisionSnapshot, FxSettings } from "@/intelligence/daw/types";
import { GENRES, genreById, resolveGenre } from "@/intelligence/genre/profiles";
import { mixStemsWithDecisions, genreFx, type MixerStemRecord } from "@/intelligence/mixer";
import { planMaster, toStereo } from "@/intelligence/master/auraMaster";
import { measureBufferLoudness, type LoudnessReport } from "@/intelligence/loudness/bs1770";
import { ChannelStrip, ChannelInspector, type PluginKind } from "@/components/daw/ChannelStrip";
import { PluginWindow } from "@/components/daw/plugins/PluginWindow";
import { EqPlugin, channelBands, masterBands, patchChannel, patchMaster, resetChannelEq } from "@/components/daw/plugins/EqPlugin";
import { CompPlugin } from "@/components/daw/plugins/CompPlugin";
import { ReverbPlugin, DelayPlugin, SendBlock, REVERB_COLOR, DELAY_COLOR } from "@/components/daw/plugins/SpacePlugins";
import { reverbOf, delayOf, withFx } from "@/intelligence/daw/types";
import { SongInfoChip, songInfoFrom, detectSongInfo, detectBarOne, type SongInfo } from "@/components/daw/SongInfo";
import Timeline, { type TLTrack, type TLGrid } from "@/components/daw/Timeline";
import { Fader, LevelMeter } from "@/components/daw/Controls";
import LoudnessPanel from "@/components/daw/LoudnessPanel";
import MasterRack from "@/components/daw/MasterRack";
import { DAW, SECTION_COLORS, fmtDb, fmtLufs, fmtTime } from "@/components/daw/ui";

interface Track { id: string; name: string; section: string; color: string; filePath: string; record?: any; gen?: GeneratedTrack }
const GEN_COLOR = "#38BDF8";
/** Seconds per bar of a generated part (its own tempo / meter). */
const genBarSec = (g: GeneratedTrack) => beatsPerBarOf(g.clip.spec.meter) * 60 / g.clip.spec.tempo;
/**
 * Where a track's clip sits on the timeline (seconds). Moved clips keep their own position;
 * a generated part that was never moved sits on its bar of the song grid (bar 1 = grid start).
 */
function clipStartOf(st: DawState | null, t: { id: string; gen?: GeneratedTrack }): number {
  const own = st?.clipStart?.[t.id];
  if (own != null) return own;
  if (t.gen) return (st?.grid?.start ?? 0) + t.gen.startBar * genBarSec(t.gen);
  return 0;
}
/**
 * A generated part's audio: its render is kept on this device (browser audio cache, keyed by the
 * recipe + notes), so reopening the DAW is instant; otherwise it is rendered here. Never Supabase.
 */
async function genAudio(g: GeneratedTrack, ctx: BaseAudioContext): Promise<AudioBuffer> {
  const clip: Clip = { spec: g.clip.spec, notes: g.clip.notes, events: g.clip.events };
  const key = `gen/${clipHash(clip, ctx.sampleRate)}`;
  const hit = await getCachedAudio(key);
  let part: AudioBuffer | null = null;
  if (hit) { try { part = await ctx.decodeAudioData(await hit.arrayBuffer()); } catch { part = null; } }
  if (!part) { part = await renderClip(clip, { sampleRate: ctx.sampleRate, offsetSec: 0 }); void setCachedAudio(key, audioBufferToWav(part)); }
  return part; // un-shifted: the engine plays it from its clip start
}
const keepGenAudio = (clip: Clip, part: AudioBuffer) => void setCachedAudio(`gen/${clipHash(clip, part.sampleRate)}`, audioBufferToWav(part));
const genTrack = (g: GeneratedTrack): Track => ({ id: g.id, name: g.name, section: "generated", color: GEN_COLOR, filePath: "", gen: g });
/** What has to be saved: mixer + master + the generated parts (their recipes). */
const saveKey = (st: { channels: unknown; master: unknown; generated?: GeneratedTrack[]; clipStart?: unknown; grid?: unknown }) =>
  JSON.stringify({ c: st.channels, m: st.master, g: (st.generated ?? []).map(g => `${g.id}:${g.clip.spec.seed}:${g.startBar}:${g.name}`), p: st.clipStart ?? {}, b: st.grid ?? null });
type SaveUi = "idle" | "dirty" | "saving" | "saved" | "local" | "error";
type MobileTab = "arrange" | "mixer" | "master" | "loudness";

const STEMS_WORKFLOWS = ["stems", "ai_assisted_stems", "producer_mode_stems"];

// Render ONE layout (desktop or phone/tablet) — not both hidden by CSS — so
// meters, canvases and rAF loops only exist once.
const DESKTOP_MQ = "(min-width: 1024px)";
function useIsDesktop() {
  return useSyncExternalStore(
    cb => { const m = window.matchMedia(DESKTOP_MQ); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia(DESKTOP_MQ).matches,
    () => true,
  );
}

/**
 * Run the AI for this session: Aura Mixer V5 (stems) + Aura Master V2.1, both
 * driven by the genre profile. Returns the decisions the DAW loads.
 */
async function planAi(stems: boolean, tracks: Track[], bufs: Record<string, AudioBuffer>, genreText: string | null, tempo: number | null, ceiling?: number): Promise<MixDecisionSnapshot> {
  const g = resolveGenre(genreText);
  let channels: Record<string, ChannelSettings> = {}, busTrimDb = 0, premix: AudioBuffer;
  let fx: FxSettings | undefined;
  if (stems) {
    const recs = tracks.map(t => ({ ...(t.record as MixerStemRecord), id: t.id }));
    const mix = await mixStemsWithDecisions(tracks.map(t => bufs[t.id]), recs, bufs[tracks[0].id].sampleRate, { genre: genreText, tempo });
    channels = mix.channels; busTrimDb = mix.busTrimDb; premix = mix.premix; fx = mix.fx;
  } else {
    channels = { [tracks[0].id]: defaultChannel() };
    premix = toStereo(bufs[tracks[0].id]);
    fx = genreFx(g, tempo); // same genre space + tempo-synced delay as the stems mixer
  }
  const plan = await planMaster(premix, { genre: genreText ?? "", ...(ceiling != null ? { limiterCeiling: ceiling } : {}) });
  return makeAiSnapshot(channels, { ...plan.settings, busTrimDb }, g.id, fx);
}

function stemName(slot: string, index: number) {
  const base = SLOT_LABELS[slot?.replace(/_\d+$/, "")] ?? slot ?? "Stem";
  return index > 1 ? `${base} ${index}` : base;
}

export default function DAWPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = String(params.id);

  const [project, setProject] = useState<any>(null);
  const [engineSr, setEngineSr] = useState(48000);
  const [songInfo, setSongInfo] = useState<SongInfo | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [buffers, setBuffers] = useState<Record<string, AudioBuffer>>({});
  const [state, setState] = useState<DawState | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [status, setStatus] = useState("Loading project…");
  const [egressBlocked, setEgressBlocked] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState<string>("master");
  const [rightTab, setRightTab] = useState<"master" | "channel">("master");
  const [mobileTab, setMobileTab] = useState<MobileTab>("mixer");
  const [saveUi, setSaveUi] = useState<SaveUi>("idle");
  const [saveMsg, setSaveMsg] = useState("");
  const [exporting, setExporting] = useState("");
  const [exportResult, setExportResult] = useState<{ url: string; name: string; lufs: number | null; tp: number | null } | null>(null);
  const [matching, setMatching] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [remixing, setRemixing] = useState("");
  const [fullReport, setFullReport] = useState<(LoudnessReport & { at: number }) | null>(null);

  const engineRef = useRef<DawEngine | null>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const lastSaved = useRef<string>("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateRef = useRef<DawState | null>(null);
  useEffect(() => { stateRef.current = state; }, [state]);

  const [duration, setDuration] = useState(0);
  const isDesktop = useIsDesktop();
  const isStems = STEMS_WORKFLOWS.includes(project?.workflow);

  // ── engine ← state ───────────────────────────────────────────────────────
  useEffect(() => { if (state && phase === "ready") engineRef.current?.setChannels(state.channels); }, [state?.channels, phase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state && phase === "ready") engineRef.current?.setMaster(state.master); }, [state?.master, phase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state && phase === "ready") engineRef.current?.setFx(state.fx); }, [state?.fx, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── autosave ─────────────────────────────────────────────────────────────
  const doSave = useCallback(async () => {
    const st = stateRef.current;
    if (!st) { setSaveUi("idle"); return; }
    const key = saveKey(st);
    if (key === lastSaved.current && !saveTimer.current) { setSaveUi("saved"); return; }
    setSaveUi("saving");
    const r: SaveResult = await saveState(projectId, st);
    if (r.ok) { lastSaved.current = key; setSaveUi("saved"); setSaveMsg("Saved to your project"); }
    else if (r.reason === "missing-column") { setSaveUi("local"); setSaveMsg("Saved in this browser. Cloud save needs the DAW database update (daw_state column)."); }
    else { setSaveUi("error"); setSaveMsg(`Saved in this browser — cloud save failed: ${r.message}`); }
  }, [projectId]);

  const scheduleSave = useCallback((delay = 1200) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveUi("dirty");
    saveTimer.current = setTimeout(() => { saveTimer.current = null; doSave(); }, delay);
  }, [doSave]);

  useEffect(() => {
    const flush = () => {
      const st = stateRef.current;
      if (!st) return;
      try { window.localStorage.setItem(`nokashi-daw-v1:${projectId}`, JSON.stringify({ ...st, updatedAt: new Date().toISOString() })); } catch { /* */ }
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; doSave(); }
    };
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("nokashi:daw-flush", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => { window.removeEventListener("nokashi:daw-flush", flush); window.removeEventListener("pagehide", flush); document.removeEventListener("visibilitychange", onHide); };
  }, [doSave, projectId]);

  const update = useCallback((fn: (s: DawState) => DawState) => {
    setState(prev => (prev ? fn(prev) : prev));
    scheduleSave();
  }, [scheduleSave]);

  // ── load ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const engine = new DawEngine();
    engineRef.current = engine;
    engine.onEnded = () => setPlaying(false);

    (async () => {
      try {
        const { data: proj, error } = await supabase.from("projects").select("*").eq("id", projectId).single();
        if (error || !proj) throw new Error("Project not found");
        if (cancelled) return;
        setProject(proj);
        const stems = STEMS_WORKFLOWS.includes(proj.workflow);

        let list: Track[] = [];
        if (stems) {
          const { data: rows } = await supabase.from("project_stems").select("*").eq("project_id", projectId).order("order_index", { ascending: true });
          list = (rows ?? []).filter((s: any) => s.file_path).map((s: any) => ({
            id: s.id, name: stemName(s.slot, s.slot_index), section: s.section ?? "other",
            color: SECTION_COLORS[s.section] ?? DAW.accent, filePath: s.file_path, record: s,
          }));
        } else {
          const { data: files } = await supabase.from("project_files").select("*").eq("project_id", projectId);
          list = (files ?? []).slice(0, 1).map((f: any) => ({
            id: f.id, name: (f.file_name ?? "Mix").replace(/\.[^/.]+$/, ""), section: "mix",
            color: SECTION_COLORS.mix, filePath: f.file_path,
          }));
        }
        if (list.length === 0) throw new Error("This project has no audio yet.");
        if (cancelled) return;
        setTracks(list);
        const info = songInfoFrom(proj, list.map(t => t.record).filter(Boolean));
        setSongInfo(info);

        // Audio — browser cache first; Supabase only on a miss (egress-gated).
        const bufs: Record<string, AudioBuffer> = {};
        let budget: boolean | null = null, fetched = false;
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          setStatus(`Loading audio ${i + 1}/${list.length} · ${t.name}`);
          let blob = await getCachedAudio(t.filePath);
          if (!blob) {
            if (budget === null) {
              budget = (await checkEgressBudget()).allowed;
              if (!budget) { setEgressBlocked(true); notifyEgressBlocked(); }
            }
            if (!budget) continue;
            const { data: signed } = await supabase.storage.from("project-files").createSignedUrl(t.filePath, 600);
            if (!signed) continue;
            blob = await fetchAndLogAudio(signed.signedUrl, stems ? "daw_stem_load" : "preview_play", projectId);
            fetched = true;
            await setCachedAudio(t.filePath, blob);
          } else console.log("[AudioCache] DAW hit:", t.filePath);
          try { bufs[t.id] = await engine.ctx.decodeAudioData(await blob.arrayBuffer()); }
          catch (e) { console.error("Decode failed:", t.name, e); }
          if (cancelled) return;
        }
        if (fetched) checkUsageSlabsAndNotify();
        const loaded = list.filter(t => bufs[t.id]);
        if (loaded.length === 0) throw new Error(budget === false ? "Monthly playback limit reached — audio isn't cached on this device yet." : "Couldn't decode the audio.");
        setBuffers(bufs);

        // Session — DB or newer browser copy; rebuild the AI decisions if missing.
        let st = loadState(projectId, proj.daw_state);
        const keptGenerated = st?.generated ?? [];
        // Sessions saved before the genre engine (AI v4) are re-planned once with
        // the project's genre. If nobody had edited them, the new mix replaces
        // them; if they had, their edits stay and only "Reset to AI" changes.
        const outdated = !!st?.ai && !/v5/.test(st.ai.engine);
        const untouched = !!st?.ai && JSON.stringify({ c: st.channels, m: st.master }) === JSON.stringify({ c: st.ai.channels, m: st.ai.master });
        if (!st || !st.ai || outdated || (stems && Object.keys(st.ai.channels).length === 0)) {
          setStatus(`Rebuilding the AI mix and master for this project (${resolveGenre(proj.genre).label})…`);
          const legacy = masterFromColumns(proj);
          const ai = await planAi(stems, loaded, bufs, proj.genre ?? null, info.tempo, legacy.limiterCeiling);
          st = !st ? freshState(ai)
            : outdated && untouched ? { ...freshState(ai), lastExport: st.lastExport ?? null }
            : { ...st, ai, genre: ai.genre };
          if (!st.channels || Object.keys(st.channels).length === 0) st.channels = structuredClone(ai.channels);
          st.generated = keptGenerated; // a rebuilt AI mix never drops the generated parts
        }
        // generated instrument tracks: re-made on this device from their saved notes (zero egress)
        for (const g of st.generated ?? []) {
          setStatus(`Rendering generated track · ${g.name}`);
          try {
            bufs[g.id] = await genAudio(g, engine.ctx);
            loaded.push(genTrack(g));
          } catch (e) { console.error("[DAW] generated track failed:", g.name, e); }
          if (cancelled) return;
        }
        if (st.generated?.length) { setTracks([...list, ...(st.generated ?? []).filter(g => bufs[g.id]).map(genTrack)]); setBuffers({ ...bufs }); }
        // every track gets a channel (AI default if it has one)
        for (const t of loaded) {
          if (!st.channels[t.id]) st.channels[t.id] = normaliseChannel(st.ai?.channels[t.id] ?? defaultChannel());
          if (st.ai && !st.ai.channels[t.id]) st.ai.channels[t.id] = normaliseChannel(st.channels[t.id]);
        }
        if (cancelled) return;
        setStatus("Starting audio engine…");
        await engine.init(loaded.map(t => ({ id: t.id, buffer: bufs[t.id], start: clipStartOf(st, t) })), st.channels, st.master, st.fx);
        if (cancelled) return;
        setDuration(engine.duration);
        lastSaved.current = proj.daw_state ? saveKey(proj.daw_state) : "";
        setState(st);
        setSelected(loaded.length === 1 ? loaded[0].id : "master");
        setEngineSr(engine.sampleRate);
        setPhase("ready");
        if (!proj.daw_state) scheduleSave(800); else setSaveUi("saved");
      } catch (e: any) {
        console.error("[DAW] load failed", e);
        if (!cancelled) { setStatus(e?.message ?? "Couldn't open the DAW."); setPhase("error"); }
      }
    })();

    return () => { cancelled = true; engine.dispose(); engineRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  /** A new song tempo flows into the delay: a synced delay follows it; an untouched AI delay gets locked to it. */
  const followTempo = (tempo: number | null) => {
    if (!tempo) return;
    update(st => {
      const d = delayOf(st.fx);
      const g = genreById(st.genre);
      const aiUntouched = !!st.ai && JSON.stringify(st.fx) === JSON.stringify(st.ai.fx);
      if (aiUntouched) { const fx = genreFx(g, tempo); return { ...st, fx, ai: st.ai ? { ...st.ai, fx } : st.ai }; }
      if (d.sync && Math.abs(d.bpm - tempo) > 0.005) return { ...st, fx: withFx(st.fx, { delay: { ...d, bpm: tempo } }) };
      return st;
    });
  };
  const saveSongInfo = async (i: SongInfo) => {
    setSongInfo(i);
    if (i.tempo !== songInfo?.tempo) followTempo(i.tempo);
    const patch = { tempo: i.tempo, musical_key: i.key, scale: i.scale, time_signature: i.meter };
    setProject((p: typeof project) => ({ ...p, ...patch }));
    await supabase.from("projects").update(patch).eq("id", projectId);
  };

  // Tempo / key / meter: fill any gap with our own engines once the audio is in (no upload, no egress),
  // then remember it on the project so it's never worked out twice.
  const detecting = useRef(false);
  useEffect(() => {
    if (phase !== "ready" || !songInfo || detecting.current) return;
    if (songInfo.tempo && songInfo.key && songInfo.meter) return;
    detecting.current = true;
    (async () => {
      const found = await detectSongInfo(songInfo, tracks.filter(t => buffers[t.id]).map(t => ({ buffer: buffers[t.id], section: t.section, name: t.name })));
      setSongInfo(found);
      if (found.tempo !== songInfo.tempo) followTempo(found.tempo);
      const patch: Record<string, unknown> = {};
      if (!project?.tempo && found.tempo) patch.tempo = found.tempo;
      if (!project?.musical_key && found.key) { patch.musical_key = found.key; patch.scale = found.scale; }
      if (!project?.time_signature && found.meter) patch.time_signature = found.meter;
      if (Object.keys(patch).length) { setProject((p: typeof project) => ({ ...p, ...patch })); await supabase.from("projects").update(patch).eq("id", projectId); }
    })();
  }, [phase, songInfo]); // eslint-disable-line react-hooks/exhaustive-deps
  const setChannel = (id: string, s: ChannelSettings) => update(st => ({ ...st, channels: { ...st.channels, [id]: s } }));
  const setMaster = (m: MasterSettings) => update(st => ({ ...st, master: m }));
  const setFx = (fx: FxSettings) => update(st => ({ ...st, fx }));
  // one plugin window at a time (non-modal, like a DAW)
  const [plug, setPlug] = useState<{ kind: PluginKind; target: string } | null>(null);
  const openPlug = (kind: PluginKind, target: string) => setPlug(p => (p && p.kind === kind && p.target === target ? null : { kind, target }));
  const sr = () => engineSr;

  // ── transport ────────────────────────────────────────────────────────────
  const togglePlay = useCallback(async () => {
    const e = engineRef.current; if (!e || phase !== "ready") return;
    if (e.playing) { e.pause(); setPlaying(false); } else { await e.play(); setPlaying(true); }
  }, [phase]);
  const stop = () => { engineRef.current?.stop(); setPlaying(false); };
  const toStart = () => { engineRef.current?.seek(0); };

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const e = engineRef.current;
      if (e) {
        const pos = e.position;
        if (timeRef.current) timeRef.current.textContent = `${fmtTime(pos)} / ${fmtTime(e.duration)}`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (ev.code === "Space") { ev.preventDefault(); togglePlay(); }
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); if (saveTimer.current) clearTimeout(saveTimer.current); saveTimer.current = null; lastSaved.current = ""; doSave(); }
      if (ev.key === "Home" || ev.key === "Enter") { ev.preventDefault(); engineRef.current?.seek(0); }
      if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && ev.key.toLowerCase() === "z") { ev.preventDefault(); undoMoveRef.current(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, doSave]);
  const undoMoveRef = useRef<() => void>(() => {});

  const seekTo = useCallback((sec: number) => { void engineRef.current?.seek(sec); }, []);
  const getPosition = useCallback(() => engineRef.current?.position ?? 0, []);

  // ── AI tools ─────────────────────────────────────────────────────────────
  const matchTarget = async (override?: Partial<MasterSettings>) => {
    const e = engineRef.current, st = stateRef.current; if (!e || !st) return;
    setMatching(true);
    try {
      const m = { ...st.master, ...override };
      const premix = await e.renderPremix();
      const { inputGain: _ig, busTrimDb: _bt, ...rest } = m; void _ig; void _bt;
      const plan = await planMaster(premix, rest);
      update(s => ({ ...s, master: { ...s.master, ...override, inputGain: plan.settings.inputGain } }));
      setFullReport({ ...measureBufferLoudness(plan.mastered), at: Date.now() });
    } catch (err) { console.error(err); }
    finally { setMatching(false); }
  };

  const onTarget = (lufs: number, tp?: number) => {
    const override: Partial<MasterSettings> = { targetLUFS: lufs, ...(tp != null ? { limiterCeiling: tp } : {}) };
    update(s => ({ ...s, master: { ...s.master, ...override } }));
    matchTarget(override);
  };

  // Re-run the AI with a different genre (replaces the AI mix and your edits).
  const remixWithGenre = async (genreId: string) => {
    const g = genreById(genreId);
    if (!project || remixing) return;
    if (!window.confirm(`Re-mix and re-master as ${g.label}? This replaces the current AI mix and your changes.`)) return;
    engineRef.current?.pause(); setPlaying(false);
    setRemixing(g.label);
    try {
      const ai = await planAi(isStems, live.filter(t => !t.gen), buffers, g.label, songInfo?.tempo ?? project.tempo ?? null);
      update(s => {
        // generated tracks aren't part of the AI mix: keep their channel settings
        const keep = Object.fromEntries((s.generated ?? []).filter(x => s.channels[x.id]).map(x => [x.id, s.channels[x.id]]));
        const aiAll = { ...ai, channels: { ...ai.channels, ...structuredClone(keep) } };
        return { ...s, genre: ai.genre, ai: aiAll, channels: { ...structuredClone(ai.channels), ...keep }, master: structuredClone(ai.master), fx: { ...ai.fx } };
      });
      setProject((p: any) => ({ ...p, genre: g.label }));
      supabase.from("projects").update({ genre: g.label }).eq("id", projectId).then(({ error }: { error: any }) => { if (error) console.warn("[DAW] genre not saved:", error.message); });
      setFullReport(null);
    } catch (err) { console.error(err); window.alert("Couldn't re-mix — please try again."); }
    finally { setRemixing(""); }
  };

  // ── generated instrument tracks ────────────────────────────────────────────
  const [genOpen, setGenOpen] = useState(false);
  const [genBusy, setGenBusy] = useState<string | null>(null);
  // ── bar grid (bar 1) and clip positions ───────────────────────────────────
  const songTempo = songInfo?.tempo ?? project?.tempo ?? null;
  const songBpb = beatsPerBarOf(songInfo?.meter ?? "4/4");
  const songBarSec = songTempo ? (songBpb * 60) / songTempo : 0;
  const gridStart = state?.grid?.start ?? 0;
  /** Seconds of a bar index on the song grid (bar index 0 = bar 1). */
  const barToSec = (bar: number, g?: GeneratedTrack) => (state?.grid?.start ?? 0) + bar * (songBarSec || (g ? genBarSec(g) : 2));
  const secToBar = (sec: number, g?: GeneratedTrack) => Math.round((sec - (state?.grid?.start ?? 0)) / (songBarSec || (g ? genBarSec(g) : 2)));

  const tracksRef = useRef<Track[]>([]);
  useEffect(() => { tracksRef.current = tracks; }, [tracks]);
  /** Move a clip on the timeline (drag, nudge, ◀ ▶, undo). Plays on from the same spot; nothing is re-rendered. */
  const moveHistory = useRef<{ id: string; from: number }[]>([]);
  const moveClip = useCallback((id: string, start: number, record = true) => {
    const e = engineRef.current, st = stateRef.current; if (!e || !st) return;
    const t = tracksRef.current.find(x => x.id === id); if (!t) return;
    const from = clipStartOf(st, t);
    const to = Math.max(0, Math.round(start * 1000) / 1000);
    if (Math.abs(to - from) < 0.0005) return;
    if (record) { moveHistory.current.push({ id, from }); if (moveHistory.current.length > 100) moveHistory.current.shift(); }
    e.moveTrack(id, to);
    setDuration(e.duration);
    update(s0 => ({
      ...s0,
      clipStart: { ...(s0.clipStart ?? {}), [id]: to },
      // a generated part also remembers its nearest bar (shown on the lane)
      generated: (s0.generated ?? []).map(g => (g.id === id ? { ...g, startBar: Math.max(0, secToBar(to, g)) } : g)),
    }));
    if (t.gen) setTracks(ts => ts.map(x => (x.id === id && x.gen ? { ...x, gen: { ...x.gen, startBar: Math.max(0, secToBar(to, x.gen)) } } : x)));
  }, [update, songBarSec]); // eslint-disable-line react-hooks/exhaustive-deps
  const undoMove = useCallback(() => {
    const last = moveHistory.current.pop(); if (last) moveClip(last.id, last.from, false);
  }, [moveClip]);
  useEffect(() => { undoMoveRef.current = undoMove; }, [undoMove]);
  /** Set where bar 1 starts. Generated parts sit on the grid, so they move with it; song tracks stay. */
  const setGridStart = useCallback((sec: number, src: "detected" | "you" = "you") => {
    const e = engineRef.current, st = stateRef.current; if (!st) return;
    const prev = st.grid?.start ?? 0, delta = sec - prev;
    const next: DawState = { ...st, grid: { start: Math.max(0, Math.round(sec * 1000) / 1000), src } };
    const clipStart = { ...(st.clipStart ?? {}) };
    for (const g of st.generated ?? []) {
      if (clipStart[g.id] != null) clipStart[g.id] = Math.max(0, Math.round((clipStart[g.id] + delta) * 1000) / 1000);
    }
    next.clipStart = clipStart;
    for (const g of st.generated ?? []) e?.moveTrack(g.id, clipStartOf(next, { id: g.id, gen: g }));
    if (e) setDuration(e.duration);
    update(() => next);
  }, [update]);
  const [detectingGrid, setDetectingGrid] = useState(false);
  const detectGrid = useCallback(async (src: "detected" = "detected") => {
    const tempo = songInfo?.tempo ?? project?.tempo ?? null; if (!tempo) return;
    setDetectingGrid(true);
    try {
      const real = tracksRef.current.filter(t => !t.gen && buffers[t.id]).map(t => ({ buffer: buffers[t.id], section: t.section, name: t.name }));
      const start = await detectBarOne(real, tempo, songInfo?.meter ?? null);
      if (start != null) setGridStart(start, src);
    } finally { setDetectingGrid(false); }
  }, [songInfo, project, buffers, setGridStart]);
  // first open (or a session saved before the grid): find bar 1 from the beat, once
  const gridTried = useRef(false);
  useEffect(() => {
    if (phase !== "ready" || gridTried.current || !state || state.grid || !(songInfo?.tempo ?? project?.tempo)) return;
    gridTried.current = true;
    void detectGrid();
  }, [phase, state, songInfo, project, detectGrid]);

  const addGenerated = (clip: Clip, startBar: number, buffer: AudioBuffer) => {
    const e = engineRef.current; if (!e) return;
    const n = (stateRef.current?.generated ?? []).filter(g => g.clip.spec.instrument === clip.spec.instrument).length;
    const g: GeneratedTrack = {
      id: `gen-${Date.now()}`, name: `${clip.spec.instrument}${n ? ` ${n + 1}` : ""}`, startBar,
      clip: { spec: clip.spec, notes: clip.notes, events: clip.events }, createdAt: new Date().toISOString(),
    };
    const start = Math.max(0, Math.round(barToSec(startBar, g) * 1000) / 1000); // on the song's bar grid
    // new parts sit a little under the mix (−6 dB); the AI snapshot gets the same so "changed from AI" stays honest
    const ch: ChannelSettings = { ...defaultChannel(), gainDb: -6, reverbSend: clip.spec.kind === "melody" && clip.spec.playingStyle !== "bassline" ? 0.12 : 0 };
    e.addTrack({ id: g.id, buffer, start }, ch);
    keepGenAudio(clip, buffer); // the render stays on this device, so the next open is instant
    setBuffers(b => ({ ...b, [g.id]: buffer }));
    setTracks(t => [...t, genTrack(g)]);
    update(s => ({ ...s, generated: [...(s.generated ?? []), g], clipStart: { ...(s.clipStart ?? {}), [g.id]: start }, channels: { ...s.channels, [g.id]: ch }, ai: s.ai ? { ...s.ai, channels: { ...s.ai.channels, [g.id]: { ...ch } } } : s.ai }));
    setDuration(e.duration);
    setSelected(g.id);
    setGenOpen(false);
  };
  /** A new variation of a generated part (same settings, same place). */
  const redoGenerated = async (id: string, change: { seed: number }) => {
    const e = engineRef.current, g0 = stateRef.current?.generated?.find(g => g.id === id); if (!e || !g0) return;
    setGenBusy(id);
    try {
      const clip = generateClip({ ...g0.clip.spec, seed: change.seed });
      const g: GeneratedTrack = { ...g0, clip: { spec: clip.spec, notes: clip.notes, events: clip.events } };
      const buffer = await genAudio(g, e.ctx);
      e.replaceTrack({ id, buffer, start: e.trackStart(id) });
      setBuffers(b => ({ ...b, [id]: buffer }));
      setTracks(t => t.map(x => (x.id === id ? genTrack(g) : x)));
      update(s => ({ ...s, generated: (s.generated ?? []).map(x => (x.id === id ? g : x)) }));
      setDuration(e.duration);
    } catch (err) { console.error(err); }
    finally { setGenBusy(null); }
  };
  const removeGenerated = (id: string) => {
    const g = stateRef.current?.generated?.find(x => x.id === id);
    if (!g || !window.confirm(`Remove the generated track "${g.name}"?`)) return;
    const e = engineRef.current;
    e?.removeTrack(id);
    setTracks(t => t.filter(x => x.id !== id));
    setBuffers(b => { const { [id]: _gone, ...rest } = b; void _gone; return rest; });
    update(s => {
      const { [id]: _c, ...channels } = s.channels; void _c;
      const ai = s.ai ? (() => { const { [id]: _a, ...ac } = s.ai!.channels; void _a; return { ...s.ai!, channels: ac }; })() : s.ai;
      const { [id]: _p, ...clipStart } = s.clipStart ?? {}; void _p;
      return { ...s, generated: (s.generated ?? []).filter(x => x.id !== id), channels, ai, clipStart };
    });
    if (e) setDuration(e.duration);
    setSelected(sel => (sel === id ? "master" : sel));
  };

  const measureFull = async () => {
    const e = engineRef.current; if (!e) return;
    setMeasuring(true);
    try { const r = await e.exportMaster(); setFullReport({ ...measureBufferLoudness(r.masterBuffer), at: Date.now() }); }
    finally { setMeasuring(false); }
  };

  const resetAllToAi = () => {
    if (!state?.ai) return;
    if (!window.confirm("Reset every fader, pan, filter and the master chain to the AI's mix?")) return;
    const ai = state.ai;
    update(s => ({ ...s, channels: structuredClone(ai.channels), master: structuredClone(ai.master), fx: { ...ai.fx } }));
  };

  // ── export ───────────────────────────────────────────────────────────────
  const exportMaster = async () => {
    const e = engineRef.current, st = stateRef.current; if (!e || !st || exporting) return;
    try {
      setExporting("Rendering mix…");
      const res = await e.exportMaster();
      setExporting("Uploading master…");
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Please sign in again.");
      const path = `${user.id}/masters/${projectId}-${Date.now()}-master.wav`;
      const { data: up, error: ue } = await supabase.storage.from("project-files").upload(path, res.masterBlob, { contentType: "audio/wav" });
      if (ue || !up) throw ue ?? new Error("Upload failed");
      await setCachedAudio(up.path, res.masterBlob); // the next play/download is free
      if (project?.master_file_path && project.master_file_path !== up.path) {
        await supabase.storage.from("project-files").remove([project.master_file_path]);
        deleteCachedAudio(project.master_file_path);
      }
      const lastExport = { at: new Date().toISOString(), lufs: res.lufs ?? 0, truePeak: res.truePeak ?? 0, lra: res.lra, path: up.path };
      await supabase.from("projects").update({
        master_file_path: up.path, master_lufs: res.lufs, master_true_peak: res.truePeak,
        master_dynamic_range: res.dynamicRange, master_rms: res.rms,
        master_input_gain: res.inputGain, master_low_shelf_gain: res.lowShelfGain, master_low_shelf_freq: res.lowShelfFreq,
        master_high_shelf_gain: res.highShelfGain, master_high_shelf_freq: res.highShelfFreq,
        master_saturation_drive: res.saturationDrive, master_limiter_ceiling: res.limiterCeiling, master_target_lufs: res.targetLUFS,
        master_freq_sub: res.freqSub, master_freq_bass: res.freqBass, master_freq_low_mid: res.freqLowMid, master_freq_mid: res.freqMid,
        master_freq_high_mid: res.freqHighMid, master_freq_air: res.freqAir,
        master_stereo_correlation: res.stereoCorrelation, master_stereo_width: res.stereoWidth,
        status: "completed", current_task: "Export Ready",
      }).eq("id", projectId);
      setProject((p: any) => ({ ...p, master_file_path: up.path, master_lufs: res.lufs }));
      update(s => ({ ...s, lastExport }));
      setFullReport({ ...measureBufferLoudness(res.masterBuffer), at: Date.now() });
      if (exportResult?.url) URL.revokeObjectURL(exportResult.url);
      setExportResult({ url: URL.createObjectURL(res.masterBlob), name: `${(project?.name ?? "master").replace(/[^\w\- ]+/g, "")}-master.wav`, lufs: res.lufs, tp: res.truePeak });
      setExporting("");
    } catch (err: any) {
      console.error(err);
      setExporting(`Export failed: ${err?.message ?? "unknown error"}`);
      setTimeout(() => setExporting(""), 5000);
    }
  };

  // ── derived ──────────────────────────────────────────────────────────────
  // (React Compiler memoizes these — no manual useMemo needed)
  const live = tracks.filter(t => buffers[t.id] && state?.channels[t.id]);
  const aiChanged = (() => {
    if (!state?.ai) return false;
    return JSON.stringify(state.ai.master) !== JSON.stringify(state.master) || JSON.stringify(state.ai.fx) !== JSON.stringify(state.fx) ||
      live.some(t => JSON.stringify({ ...state.ai!.channels[t.id], mute: false, solo: false }) !== JSON.stringify({ ...state.channels[t.id], mute: false, solo: false }));
  })();
  const selTrack = live.find(t => t.id === selected) ?? null;
  const readMaster = () => engineRef.current?.masterLevel() ?? null;
  const readMasterMeter = () => { const m = engineRef.current?.masterLevel(); return m ? { l: m.tpL, r: m.tpR, rl: m.rmsL, rr: m.rmsR } : { l: -120, r: -120 }; };
  const selectTrack = (id: string) => { setSelected(id); setRightTab("channel"); };

  // ── render helpers ───────────────────────────────────────────────────────
  const saveBadge = (() => {
    const map: Record<SaveUi, { icon: React.ReactNode; text: string; col: string }> = {
      idle: { icon: <Check size={12} />, text: "Ready", col: "var(--text-muted)" },
      dirty: { icon: <Loader2 size={12} className="animate-spin" />, text: "Unsaved…", col: DAW.warn },
      saving: { icon: <Loader2 size={12} className="animate-spin" />, text: "Saving…", col: DAW.warn },
      saved: { icon: <Check size={12} />, text: "Saved", col: DAW.ok },
      local: { icon: <CloudOff size={12} />, text: "Saved locally", col: DAW.warn },
      error: { icon: <CloudOff size={12} />, text: "Saved locally", col: DAW.bad },
    };
    const v = map[saveUi];
    return (
      <span className="flex items-center gap-1 text-[11px] font-medium whitespace-nowrap" style={{ color: v.col }} title={saveMsg || v.text} role="status">
        {v.icon}<span className="hidden sm:inline">{v.text}</span>
      </span>
    );
  })();

  const faderH = 168;

  // ── timeline lanes ──
  const tlGrid: TLGrid | null = songTempo && state ? { start: gridStart, bpm: songTempo, beatsPerBar: songBpb, src: state.grid?.src ?? "detected" } : null;
  const laneHeader = (t: Track) => {
    const s = state!.channels[t.id];
    const at = clipStartOf(state, t), moved = !t.gen && Math.abs(at) > 0.0005;
    return (
      <div className="h-full px-2 py-1 flex flex-col justify-center gap-0.5 cursor-pointer" onClick={() => selectTrack(t.id)}>
        <div className="text-[11px] font-semibold truncate flex items-center gap-1" title={t.gen ? `${t.name} — generated: ${clipLabel(t.gen.clip.spec)} · starts bar ${t.gen.startBar + 1}` : t.name}>
          {t.gen && <Wand2 size={10} className="shrink-0" style={{ color: GEN_COLOR }} />}{t.name}
        </div>
        <div className="flex items-center gap-0.5" onClick={e => e.stopPropagation()}>
          <button onClick={() => setChannel(t.id, { ...s, mute: !s.mute })} className="text-[9px] font-bold w-5 h-4 rounded border" style={s.mute ? { background: "#f59e0b", borderColor: "#f59e0b", color: "#111" } : { borderColor: "var(--border)", color: "var(--text-muted)" }}>M</button>
          <button onClick={() => setChannel(t.id, { ...s, solo: !s.solo })} className="text-[9px] font-bold w-5 h-4 rounded border" style={s.solo ? { background: "#22c55e", borderColor: "#22c55e", color: "#111" } : { borderColor: "var(--border)", color: "var(--text-muted)" }}>S</button>
          {t.gen ? (genBusy === t.id ? <Loader2 size={11} className="animate-spin ml-1" style={{ color: GEN_COLOR }} /> : <>
            <button onClick={() => void redoGenerated(t.id, { seed: newSeed() })} title="New variation (same settings, same place)" className="w-5 h-4 grid place-items-center rounded border" style={{ borderColor: "var(--border)", color: GEN_COLOR }}><Dices size={9} /></button>
            <button onClick={() => moveClip(t.id, barToSec(t.gen!.startBar - 1, t.gen))} disabled={at <= 0.0005} title="Move one bar earlier" className="w-4 h-4 grid place-items-center rounded border disabled:opacity-30" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><ChevronLeft size={9} /></button>
            <span className="text-[9px] font-mono px-0.5 whitespace-nowrap" title={`Starts on bar ${t.gen.startBar + 1}`} style={{ color: "var(--text-muted)" }}>B{t.gen.startBar + 1}</span>
            <button onClick={() => moveClip(t.id, barToSec(t.gen!.startBar + 1, t.gen))} title="Move one bar later" className="w-4 h-4 grid place-items-center rounded border" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><ChevronRight size={9} /></button>
            <button onClick={() => removeGenerated(t.id)} title="Remove this track" className="w-4 h-4 grid place-items-center rounded border ml-auto" style={{ borderColor: "var(--border)", color: DAW.bad }}><Trash2 size={9} /></button>
          </>) : (
            <>
              <span className="text-[9px] font-mono ml-1 truncate" style={{ color: moved ? DAW.accent : "var(--text-muted)" }} title={moved ? "Moved from the song's original position" : "At the song's original position"}>
                {moved ? `${at >= 0 ? "+" : "−"}${Math.abs(at).toFixed(3)} s` : fmtDb(s.gainDb)}
              </span>
              {moved && <button onClick={() => moveClip(t.id, 0)} title="Back to its original position" className="w-4 h-4 grid place-items-center rounded border ml-auto" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><RotateCcw size={9} /></button>}
            </>
          )}
        </div>
      </div>
    );
  };
  const tlTracks: TLTrack[] = state ? live.map(t => {
    const s = state.channels[t.id];
    const audible = !s.mute && (!Object.values(state.channels).some(c => c.solo) || s.solo);
    return { id: t.id, color: t.color, buffer: buffers[t.id] ?? null, start: clipStartOf(state, t), gainDb: s.gainDb, muted: !audible, selected: selected === t.id, label: t.name, header: laneHeader(t) };
  }) : [];

  const Arrange = state && (
    <section className="rounded-xl border flex flex-col min-h-0 overflow-hidden h-full" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Arrange">
      <div className="flex items-center gap-2 px-3 h-8 border-b shrink-0" style={{ borderColor: "var(--border)" }}>
        <span className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--text-muted)" }}>Arrange</span>
        <span className="text-[10px] hidden sm:inline" style={{ color: "var(--text-muted)" }}>{live.length} track{live.length === 1 ? "" : "s"} · drag a clip to move it · Ctrl/⌘ + wheel to zoom · F fits the song · Ctrl/⌘ + Z undoes a move</span>
        <button onClick={() => setGenOpen(o => !o)} className="ml-auto h-6 px-2 rounded-md border text-[10px] font-bold flex items-center gap-1" style={{ borderColor: `${GEN_COLOR}88`, color: GEN_COLOR, background: genOpen ? `${GEN_COLOR}1A` : "transparent" }}
          title="Add a new track made by the Generate Instrument engine — at the song's BPM, key and time signature">
          <Wand2 size={11} />Generate instrument
        </button>
      </div>
      <div className="flex-1 min-h-0">
        <Timeline
          tracks={tlTracks} duration={duration} grid={tlGrid} getPosition={getPosition} playing={playing}
          onSeek={seekTo} onSelect={selectTrack} onMove={moveClip}
          onGridStart={sec => setGridStart(sec, "you")} onDetectGrid={() => void detectGrid()} detectingGrid={detectingGrid} />
      </div>
    </section>
  );

  const Mixer = state && (
    <section className="rounded-xl border flex flex-col min-h-0 overflow-hidden" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Mixer">
      <div className="flex items-center gap-2 px-3 h-8 border-b shrink-0" style={{ borderColor: "var(--border)" }}>
        <span className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--text-muted)" }}>Mixer</span>
        <span className="text-[10px] hidden sm:inline" style={{ color: "var(--text-muted)" }}><span style={{ color: DAW.ai }}>●</span> violet marks = AI setting · double-click a control to return to it</span>
      </div>
      <div className="flex min-h-0">
        <div className="flex gap-1.5 p-2 overflow-x-auto flex-1 min-w-0">
          {live.map(t => (
            <ChannelStrip key={t.id} id={t.id} name={t.name} color={t.color}
              s={state!.channels[t.id]} ai={state!.ai?.channels[t.id] ?? null}
              selected={selected === t.id} onSelect={() => selectTrack(t.id)}
              onChange={s => setChannel(t.id, s)} faderHeight={faderH} readGr={() => engineRef.current?.channelGr(t.id) ?? 0}
              onOpen={k => openPlug(k, t.id)}
              read={() => { const l = engineRef.current?.channelLevel(t.id); return l ? { l: l.peakL, r: l.peakR, rl: l.rmsL, rr: l.rmsR } : { l: -120, r: -120 }; }} />
          ))}
        </div>
        {/* master strip — pinned */}
        <div className="shrink-0 w-[108px] sm:w-[124px] m-2 ml-0 rounded-lg border flex flex-col overflow-hidden cursor-pointer"
          style={{ background: selected === "master" ? `${DAW.master}14` : "var(--card)", borderColor: selected === "master" ? DAW.master : `${DAW.master}66` }}
          onPointerDown={() => { setSelected("master"); setRightTab("master"); }}>
          <div className="h-1" style={{ background: DAW.master }} />
          <div className="px-2 pt-1.5 text-[9px] font-mono flex flex-col gap-0.5" style={{ color: "var(--text-muted)" }}>
            <div className="flex justify-between"><span>IN</span><span style={{ color: DAW.master }}>{fmtDb(state!.master.inputGain)}</span></div>
            <div className="flex justify-between"><span>CEIL</span><span style={{ color: DAW.master }}>{fmtDb(state!.master.limiterCeiling)}</span></div>
            <div className="flex justify-between"><span>TARGET</span><span style={{ color: DAW.master }}>{fmtLufs(state!.master.targetLUFS, 0)}</span></div>
          </div>
          <div className="flex justify-center gap-1 px-1 pt-2">
            <Fader value={state!.master.busTrimDb} aiValue={state!.ai?.master.busTrimDb} color={DAW.master} height={faderH + 30}
              onChange={v => setMaster({ ...state!.master, busTrimDb: v })} label="Master bus" />
            <LevelMeter read={readMasterMeter} height={faderH + 30} width={18} clipAt={state!.master.limiterCeiling + 0.05} showScale />
          </div>
          <div className="text-center text-[10px] font-mono py-0.5" style={{ color: DAW.master }}>{fmtDb(state!.master.busTrimDb)} dB</div>
          <div className="text-[10px] font-bold text-center tracking-[0.2em] py-1 border-t mt-auto" style={{ borderColor: "var(--border)", color: DAW.master }}>MASTER</div>
        </div>
      </div>
    </section>
  );

  const Loudness = state && (
    <LoudnessPanel read={readMaster} history={() => engineRef.current?.loudnessHistory() ?? { st: [], m: [] }}
      target={state.master.targetLUFS} ceiling={state.master.limiterCeiling}
      genreTarget={{ lufs: genreById(state.genre).master.genreLUFS, label: genreById(state.genre).label }}
      onTarget={onTarget} onReset={() => engineRef.current?.resetLoudness()}
      onMeasure={measureFull} measuring={measuring} fullReport={fullReport} />
  );

  const Rack = state && (
    <MasterRack m={state.master} ai={state.ai?.master ?? null} onChange={setMaster}
      fx={state.fx} aiFx={state.ai?.fx ?? null} onFx={setFx} readGlueGr={() => engineRef.current?.glueGainReduction() ?? 0}
      sampleRate={sr()} readSpectrum={() => engineRef.current?.spectrum("master") ?? null} onOpen={k => openPlug(k, "master")}
      onMatchTarget={() => matchTarget()} matching={matching} readGr={() => engineRef.current?.masterLevel().gainReduction ?? 0} />
  );

  const Inspector = state && selTrack && (
    <ChannelInspector name={selTrack.name} color={selTrack.color} s={state.channels[selTrack.id]} ai={state.ai?.channels[selTrack.id] ?? null}
      onChange={s => setChannel(selTrack.id, s)} readGr={() => engineRef.current?.channelGr(selTrack.id) ?? 0}
      readIn={() => engineRef.current?.channelCompIn(selTrack.id) ?? -120} readSpectrum={() => engineRef.current?.spectrum(selTrack.id) ?? null}
      sampleRate={sr()} onOpen={k => openPlug(k, selTrack.id)} />
  );

  const RightTabs = (
    <div className="flex rounded-lg border p-0.5 shrink-0" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
      {(["master", "channel"] as const).map(k => (
        <button key={k} onClick={() => setRightTab(k)} disabled={k === "channel" && !selTrack}
          className="flex-1 text-[11px] font-semibold py-1.5 rounded-md capitalize disabled:opacity-40"
          style={rightTab === k ? { background: k === "master" ? DAW.master : selTrack?.color ?? DAW.accent, color: "#111" } : { color: "var(--text-muted)" }}>
          {k === "master" ? "Master chain" : selTrack ? `Channel · ${selTrack.name}` : "Channel"}
        </button>
      ))}
    </div>
  );

  // ── plugin window ─────────────────────────────────────────────────────────
  const plugTrack = plug && plug.target !== "master" ? live.find(t => t.id === plug.target) ?? null : null;
  const PlugWin = (() => {
    if (!state || !plug) return null;
    const close = () => setPlug(null);
    const isMaster = plug.target === "master";
    const cs = plugTrack ? state.channels[plugTrack.id] : null, cai = plugTrack ? state.ai?.channels[plugTrack.id] ?? null : null;
    if (!isMaster && !cs) return null;
    const where = isMaster ? "Master" : plugTrack!.name, col = isMaster ? DAW.master : plugTrack!.color;
    if (plug.kind === "eq") return (
      <PluginWindow title={`${where} · EQ`} sub={isMaster ? "Low shelf · two bells · high shelf" : "High-pass · low shelf · two bells · high shelf · low-pass"} color={col} onClose={close} width={760}>
        {isMaster
          ? <EqPlugin range={12} bands={masterBands(state.master)} aiBands={state.ai ? masterBands(state.ai.master) : null} sampleRate={sr()} readSpectrum={() => engineRef.current?.spectrum("master") ?? null}
              bypassed={state.master.bypass.eq} onBypass={() => setMaster({ ...state.master, bypass: { ...state.master.bypass, eq: !state.master.bypass.eq } })}
              onBand={(k, p) => setMaster(patchMaster(state.master, k, p))} onReset={() => setMaster({ ...state.master, lowShelfGain: 0, highShelfGain: 0, bell1Gain: 0, bell2Gain: 0 })} />
          : <EqPlugin bands={channelBands(cs!)} aiBands={cai ? channelBands(cai) : null} sampleRate={sr()} readSpectrum={() => engineRef.current?.spectrum(plugTrack!.id) ?? null}
              onBand={(k, p) => setChannel(plugTrack!.id, patchChannel(cs!, k, p))} onReset={() => setChannel(plugTrack!.id, resetChannelEq(cs!))} />}
      </PluginWindow>
    );
    if (plug.kind === "comp") return (
      <PluginWindow title={`${where} · ${isMaster ? "Glue compressor" : "Compressor"}`} sub="Feed-forward, soft knee, parallel mix, sidechain high-pass" color={col} onClose={close} width={720}>
        {isMaster
          ? <CompPlugin c={state.master.glue} ai={state.ai?.master.glue ?? null} color={col} readGr={() => engineRef.current?.glueGainReduction() ?? 0} readIn={() => engineRef.current?.glueIn() ?? -120}
              onChange={c => setMaster({ ...state.master, glue: c })} />
          : <CompPlugin c={cs!.comp} ai={cai?.comp ?? null} color={col} readGr={() => engineRef.current?.channelGr(plugTrack!.id) ?? 0} readIn={() => engineRef.current?.channelCompIn(plugTrack!.id) ?? -120}
              onChange={c => setChannel(plugTrack!.id, { ...cs!, comp: c })} />}
      </PluginWindow>
    );
    const rev = plug.kind === "reverb";
    return (
      <PluginWindow title={rev ? "NOKASHI Space · Reverb" : "NOKASHI Echo · Delay"} sub={rev ? "Send return · room / chamber / plate / hall / airy / cosmic" : "Send return · tempo sync, dotted & triplet, ping-pong"}
        color={rev ? REVERB_COLOR : DELAY_COLOR} onClose={close} width={780}>
        <div className="flex flex-col gap-2.5">
          {cs && plugTrack && (
            <SendBlock name={plugTrack.name} color={rev ? REVERB_COLOR : DELAY_COLOR}
              level={rev ? cs.reverbSend : cs.delaySend} pre={!!(rev ? cs.reverbPre : cs.delayPre)}
              onLevel={v => setChannel(plugTrack.id, rev ? { ...cs, reverbSend: v } : { ...cs, delaySend: v })}
              onPre={p => setChannel(plugTrack.id, rev ? { ...cs, reverbPre: p } : { ...cs, delayPre: p })} />
          )}
          {rev
            ? <ReverbPlugin r={reverbOf(state.fx)} ai={state.ai?.fx ? reverbOf(state.ai.fx) : null} onChange={r => setFx(withFx(state.fx, { reverb: r }))} />
            : <DelayPlugin d={delayOf(state.fx)} ai={state.ai?.fx ? delayOf(state.ai.fx) : null} songBpm={project?.tempo ?? null} onChange={d => setFx(withFx(state.fx, { delay: d }))} />}
        </div>
      </PluginWindow>
    );
  })();

  // ── page ─────────────────────────────────────────────────────────────────
  return (
    <div className="h-screen overflow-hidden flex flex-col" style={{ background: "var(--background)", color: "var(--text)" }}>
      {egressBlocked && (
        <div className="px-4 py-2 text-center text-xs shrink-0" style={{ background: "#FF6B4A15", borderBottom: "1px solid #FF6B4A40", color: "#FF6B4A" }}>
          Monthly preview/playback limit reached — only audio already cached on this device can play.{" "}
          <button onClick={() => router.push("/projects/upgrade")} className="underline font-semibold">Upgrade</button>
        </div>
      )}

      {/* ── top bar ── */}
      <header className="shrink-0 border-b px-2 sm:px-3 py-2 flex flex-wrap items-center gap-x-2 gap-y-2" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
        <button onClick={() => router.push(`/projects/${projectId}`)} className="p-1.5 rounded-lg border shrink-0" style={{ borderColor: "var(--border)" }} aria-label="Back to project" title="Back to project">
          <ArrowLeft size={16} />
        </button>
        {project && <DawProjectSwitcher currentId={projectId} currentName={project.name} accent={DAW.accent} />}
        {isStems && <span className="hidden md:inline text-[10px] font-bold uppercase px-2 py-0.5 rounded border" style={{ borderColor: `${DAW.accent}66`, color: DAW.accent }}>Stems</span>}
        <VersionTag id="daw" className="hidden sm:inline-flex" />
        {state && (
          <label className="flex items-center gap-1 text-[11px] font-semibold pl-2 pr-1 py-1 rounded-lg border min-w-0" style={{ borderColor: `${DAW.ai}88`, color: DAW.ai }}
            title={`${genreById(state.genre).blurb} Change it to re-mix and re-master in that style.`}>
            <Sparkles size={12} className="shrink-0" />
            <span className="hidden sm:inline shrink-0">Genre</span>
            <select value={state.genre} disabled={!!remixing || phase !== "ready"} onChange={e => remixWithGenre(e.target.value)}
              aria-label="Genre — changes how the AI mixes and masters"
              className="bg-transparent outline-none font-bold max-w-[9rem] sm:max-w-[12rem] truncate cursor-pointer" style={{ color: DAW.ai }}>
              {GENRES.map(g => <option key={g.id} value={g.id} style={{ color: "#111" }}>{g.label}</option>)}
            </select>
          </label>
        )}
        {songInfo && <SongInfoChip info={songInfo} onSave={saveSongInfo} />}

        {/* transport */}
        <div className="daw-screen flex items-center gap-1 rounded-lg border px-1 py-0.5 order-last sm:order-none w-full sm:w-auto justify-center" style={{ borderColor: "var(--border)" }}>
          <button onClick={toStart} className="p-1.5 rounded hover:opacity-80" aria-label="Go to start" title="Go to start (Home)"><SkipBack size={15} /></button>
          <button onClick={togglePlay} disabled={phase !== "ready"} className="p-1.5 rounded-md disabled:opacity-40" aria-label={playing ? "Pause" : "Play"} title="Play / pause (Space)"
            style={{ background: playing ? DAW.accent : "transparent", color: playing ? "#111" : DAW.accent }}>
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button onClick={stop} className="p-1.5 rounded hover:opacity-80" aria-label="Stop" title="Stop"><Square size={14} /></button>
          <span ref={timeRef} className="font-mono text-xs sm:text-sm px-2 tabular-nums whitespace-nowrap" style={{ color: DAW.accent }}>0:00.0 / 0:00.0</span>
        </div>

        <div className="ml-auto flex items-center gap-2">
          {state?.ai && (
            <span className="hidden lg:flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-full border whitespace-nowrap"
              style={{ borderColor: `${DAW.ai}66`, color: DAW.ai }} title={`AI engine: ${state.ai.engine}`}>
              <Sparkles size={11} />{aiChanged ? "AI mix · edited" : `AI ${genreById(state.genre).label} mix`}
            </span>
          )}
          {saveBadge}
          <button onClick={resetAllToAi} disabled={!aiChanged} className="flex items-center gap-1 text-[11px] font-semibold px-2 py-1.5 rounded-lg border disabled:opacity-40"
            style={{ borderColor: `${DAW.ai}88`, color: DAW.ai }} title="Reset everything to the AI's mix">
            <RotateCcw size={13} /><span className="hidden md:inline">Reset to AI</span>
          </button>
          <button onClick={exportMaster} disabled={phase !== "ready" || !!exporting} className="flex items-center gap-1 text-[11px] font-bold px-3 py-1.5 rounded-lg disabled:opacity-60"
            style={{ background: DAW.master, color: "#111" }} title="Render the master exactly as you hear it and save it to the project">
            {exporting && !exporting.startsWith("Export failed") ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
            <span>{exporting ? exporting.replace("Export failed: ", "Failed: ").slice(0, 28) : "Export master"}</span>
          </button>
        </div>
      </header>

      {remixing && (
        <div className="shrink-0 px-3 py-1.5 flex items-center gap-2 text-[11px] border-b" style={{ borderColor: "var(--border)", background: `${DAW.ai}14`, color: DAW.ai }} role="status">
          <Loader2 size={13} className="animate-spin" /> Re-mixing and re-mastering as {remixing}… (this runs in your browser — no uploads)
        </div>
      )}
      {exportResult && (
        <div className="shrink-0 px-3 py-1.5 flex items-center gap-3 text-[11px] border-b flex-wrap" style={{ borderColor: "var(--border)", background: `${DAW.ok}12` }}>
          <Check size={13} style={{ color: DAW.ok }} />
          <span>Master saved to the project · <b>{fmtLufs(exportResult.lufs)} LUFS</b> · TP {fmtLufs(exportResult.tp)} dBTP</span>
          <a href={exportResult.url} download={exportResult.name} className="flex items-center gap-1 font-semibold underline" style={{ color: DAW.ok }}><Download size={12} />Download WAV</a>
          <button onClick={() => setExportResult(null)} className="ml-auto" style={{ color: "var(--text-muted)" }} aria-label="Dismiss">✕</button>
        </div>
      )}

      {phase !== "ready" || !state ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 px-6 text-center">
          {phase === "loading" ? <Loader2 className="animate-spin" style={{ color: DAW.accent }} /> : <CloudOff style={{ color: DAW.bad }} />}
          <p className="text-sm" style={{ color: phase === "error" ? DAW.bad : "var(--text-muted)" }}>{status}</p>
          {phase === "error" && <button onClick={() => router.push(`/projects/${projectId}`)} className="text-xs underline">Back to project</button>}
        </div>
      ) : (
        <>
          {!isDesktop && <nav className="lg:hidden shrink-0 flex gap-1 p-2 pb-0" aria-label="DAW sections">
            {(["arrange", "mixer", "master", "loudness"] as MobileTab[]).map(k => (
              <button key={k} onClick={() => setMobileTab(k)} className="flex-1 py-1.5 rounded-lg text-[11px] font-semibold capitalize border"
                style={mobileTab === k ? { background: `${k === "master" || k === "loudness" ? DAW.master : DAW.accent}22`, borderColor: k === "master" || k === "loudness" ? DAW.master : DAW.accent, color: k === "master" || k === "loudness" ? DAW.master : DAW.accent } : { borderColor: "var(--border)", color: "var(--text-muted)" }}>
                {k}
              </button>
            ))}
          </nav>}

          {/* desktop */}
          {isDesktop && <main className="hidden lg:grid flex-1 min-h-0 gap-2 p-2 grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
            <div className="flex flex-col gap-2 min-h-0 min-w-0">
              <div className="flex-1 min-h-[140px]">{Arrange}</div>
              <div className="shrink-0">{Mixer}</div>
            </div>
            <aside className="flex flex-col gap-2 min-h-0 overflow-y-auto pr-0.5">
              {Loudness}
              {RightTabs}
              {rightTab === "channel" && Inspector ? Inspector : Rack}
            </aside>
          </main>}

          {/* phone / tablet */}
          {!isDesktop && <main className="lg:hidden flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-2">
            {mobileTab === "arrange" && <div className="h-[calc(100%-4px)] min-h-[260px]">{Arrange}</div>}
            {mobileTab === "mixer" && (<>
              {Mixer}
              {Inspector}
              <div className="hidden md:block min-h-[320px] flex-1">{Arrange}</div>
            </>)}
            {mobileTab === "master" && Rack}
            {mobileTab === "loudness" && Loudness}
          </main>}
        </>
      )}
      {PlugWin}
      {genOpen && phase === "ready" && (
        <GenerateTrack
          song={{ tempo: songInfo?.tempo ?? project?.tempo ?? null, key: songInfo?.key ?? null, scale: songInfo?.scale ?? null, meter: songInfo?.meter ?? null }}
          playheadSec={engineRef.current?.position ?? 0} gridStart={gridStart} sampleRate={engineSr}
          onAdd={addGenerated} onClose={() => setGenOpen(false)} />
      )}
    </div>
  );
}

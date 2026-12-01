"use client";
/**
 * Vocal Surgeon — src/app/projects/vocal-surgeon/page.tsx  (Pro)
 *
 * One take or a whole batch (lead, doubles, harmonies, ad-libs) for one song.
 *  • Song: an optional reference track — a full song with a singer (a release
 *    or a Suno demo) or just the beat — and an optional guide vocal. Tempo,
 *    beat grid and key are found automatically (from the reference, else from
 *    the vocals); the reference singer is separated with our DeMixer engine
 *    and becomes the timing guide and the melody to tune to.
 *  • Each take: timing pass (WSOLA) then pitch pass (TD-PSOLA), with settings
 *    chosen by its role; before/after analysis from re-measuring the audio;
 *    every word and note editable by hand; A/B against the original.
 *  • Export: each take as a 24-bit WAV, or all of them in one ZIP.
 * Everything runs in the browser — nothing is uploaded.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  MicVocal, Clock3, Music4, Loader2, Play, Pause, Download, Wand2, RotateCcw, Check, Disc3, Users, ChevronLeft, ChevronRight,
  Magnet, Power, Info, Trash2, FileArchive, Pencil, AlertTriangle, Plus, Save, FolderOpen, Repeat, Keyboard, Copy, CloudCheck, Volume2, MousePointer2, BetweenHorizontalStart, Link2, Unlink2, X,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import { encodeWAV } from "@/intelligence/master/auraMaster";
import { buildZip } from "@/intelligence/decoder/zip";
import {
  correctionCurve, pitchStats, pitchScore, noteName, scaleNotes, planAnchors, timingScore, SCALES, NOTES, SUBDIVISIONS,
  TIMING_DEFAULT, TUNE_DEFAULT, ROLE_LABEL, TIMING_REF_LABEL, guessRole, defaultTimingRef, defaultPitchMode, analyseSong,
  planTiming, renderTiming, planPitch, renderPitch, refFnOf,
  type Note, type ScaleId, type TuneSettings, type Anchor, type TimingSettings, type TimingStats, type PitchStats, type PitchTrack,
  type Role, type TimingRefKind, type PitchMode, type SongContext, type TimingPlan, type PitchPlan,
  saveVocalProject, loadVocalProject, rememberReferenceVocal, buildWarp, sourceTime, outputTime, sectionOffset, landingLoad, type SectionMove, listVocalProjects, fetchSavedAudio, removeSavedFiles, WORKFLOW_SQL, WorkflowNotAllowedError,
  type SavedFile, type VocalProjectSummary, type SavedTake,
} from "@/intelligence/vocal";
import { TimingEditor, PitchEditor, clampView, ROSE, GOOD, WARN, BAD, ORIG, GUIDE, SEL, REFC as REF_COLOR, type View, type RefLane } from "@/components/vocal/Editors";
import { DropCard, Slider, Chips, Card, Stepper, BeforeAfter, OffsetHistogram, Legend, fmtTime, fmtMs, pct, scoreCol, type Loaded } from "@/components/vocal/parts";
import { VocalPlayer, type Layer } from "@/components/vocal/player";
import { trackEngine } from "@/lib/engineTelemetry";
import { loadWork, saveWork, packBuffer, unpackBuffer, stableKey, type PackedBuffer } from "@/intelligence/vocal/workcache";

const STORE = "nokashi-vocal-surgeon-v2";
const COI_FLAG = "nokashi-vocal-coi-reload";
const REFC = "#00B7FF";
const MAX_TAKES = 12;
type Tab = "timing" | "pitch";

interface Take {
  id: string; name: string; file: File; buf: AudioBuffer; role: Role;
  timingRef: TimingRefKind | null; // null = automatic for the role
  pitchMode: PitchMode | null;
  tset: TimingSettings; autoSlip: boolean;
  tplan: TimingPlan | null; anchors: Anchor[]; timed: AudioBuffer | null; tAfter: TimingStats | null; tDirty: boolean;
  pFromTimed: boolean;
  pplan: PitchPlan | null; notes: Note[]; tune: TuneSettings; pSrc: AudioBuffer | null; tuned: AudioBuffer | null; afterTrack: PitchTrack | null; pAfter: PitchStats | null; pDirty: boolean;
  status: "waiting" | "working" | "done" | "error"; error?: string;
  /** edits from a saved session, applied after the next engine pass */
  savedEdits?: { anchors: SavedTake["anchorEdits"]; notes: SavedTake["noteEdits"] };
  /** sections moved by hand (source seconds) */
  moves: SectionMove[];
}
type LaneKind = "song" | "refvocal" | "guide" | "lead" | "none";
const LANE_LABEL: Record<LaneKind, string> = { song: "Reference song / beat", refvocal: "Reference singer", guide: "Guide vocal", lead: "Fixed lead take", none: "Off" };

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const base = (n: string) => n.replace(/\.[^.]+$/, "");
const finalOf = (t: Take) => t.tuned ?? t.timed;
const ROLE_ORDER: Record<Role, number> = { lead: 0, double: 1, harmony: 2, adlib: 3 };
async function decode(file: File, sr?: number): Promise<AudioBuffer> {
  if (sr) return new OfflineAudioContext(1, 1, sr).decodeAudioData(await file.arrayBuffer());
  const ctx = new AudioContext();
  try { return await ctx.decodeAudioData(await file.arrayBuffer()); } finally { ctx.close(); }
}

// ── where you left off: kept in this browser (see intelligence/vocal/workcache.ts) ──
type PackedSong = Omit<SongContext, "refVocal">; // the singer's audio is rebuilt from refVocalBlob
interface PackedTake {
  tplan: TimingPlan | null; anchors: Anchor[]; timed: PackedBuffer | null; tAfter: TimingStats | null; tDirty: boolean;
  pplan: PitchPlan | null; notes: Note[]; pSrc: "timed" | "buf" | null; tuned: PackedBuffer | null; afterTrack: PitchTrack | null; pAfter: PitchStats | null; pDirty: boolean;
}
const packTake = (t: Take): PackedTake => ({
  tplan: t.tplan, anchors: t.anchors, timed: packBuffer(t.timed), tAfter: t.tAfter, tDirty: t.tDirty,
  pplan: t.pplan, notes: t.notes, pSrc: !t.pSrc ? null : t.pSrc === t.timed ? "timed" : t.pSrc === t.buf ? "buf" : null,
  tuned: packBuffer(t.tuned), afterTrack: t.afterTrack, pAfter: t.pAfter, pDirty: t.pDirty,
});
function unpackTake(t: Take, p: PackedTake): Partial<Take> {
  const timed = unpackBuffer(p.timed);
  const pSrc = p.pSrc === "timed" ? timed : p.pSrc === "buf" ? t.buf : null;
  return {
    tplan: p.tplan, anchors: p.anchors, timed, tAfter: p.tAfter, tDirty: p.tDirty,
    pplan: p.pSrc === null && p.pplan ? null : p.pplan, notes: p.pSrc === null && p.pplan ? [] : p.notes, pSrc,
    tuned: unpackBuffer(p.tuned), afterTrack: p.afterTrack, pAfter: p.pAfter, pDirty: p.pDirty,
    status: "done", error: undefined, savedEdits: undefined,
  };
}
/** What a take's finished work was made from: its saved settings + hand edits + file. */
const takeSigOf = (entry: Omit<SavedTake, "file">, path: string | undefined) => stableKey({ s: { ...entry, moves: entry.moves ?? [] }, f: path ?? null });
/** The parts of a take that make up its finished work (compared by identity) + its signature last. */
const workRefs = (t: Take, sig: string): unknown[] => [t.tplan, t.anchors, t.timed, t.tAfter, t.tDirty, t.pplan, t.notes, t.pSrc, t.tuned, t.afterTrack, t.pAfter, t.pDirty, sig];
/** What the song analysis was made from. */
const songSigOf = (o: { refHasSinger: boolean; bpmText: string; manualKey: { tonic: number; scale: ScaleId } | null; ref?: string; guide?: string; takes: [string, Role, string | undefined][] }) =>
  stableKey({ ...o, takes: [...o.takes].sort((a, b) => (a[0] < b[0] ? -1 : 1)) }); // take order on screen doesn't matter

export default function VocalSurgeonPage() {
  const router = useRouter();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  // song
  const [reference, setReference] = useState<Loaded | null>(null);
  const [refHasSinger, setRefHasSinger] = useState(true);
  const [guide, setGuide] = useState<Loaded | null>(null);
  const [bpmText, setBpmText] = useState("");
  const [manualKey, setManualKey] = useState<{ tonic: number; scale: ScaleId } | null>(null);
  const [song, setSong] = useState<SongContext | null>(null);
  // takes
  const [takes, setTakes] = useState<Take[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("timing");
  const [defaults, setDefaults] = useState<{ tset: TimingSettings; tune: TuneSettings; autoSlip: boolean }>({ tset: TIMING_DEFAULT, tune: TUNE_DEFAULT, autoSlip: true });
  // ui
  const [busy, setBusy] = useState<{ label: string; pct: number; take?: string } | null>(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState<false | "A" | "B">(false);
  const [listen, setListen] = useState<"A" | "B">("B");
  const [withRef, setWithRef] = useState(false);
  const [refGain, setRefGain] = useState(0.5);
  const [loopOn, setLoopOn] = useState(false);
  const [follow, setFollow] = useState(true);
  const [lane, setLane] = useState<LaneKind | null>(null); // null = automatic
  // saved project
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("");
  const [savedFiles, setSavedFiles] = useState<Record<string, SavedFile>>({});
  const [savedSig, setSavedSig] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [needSql, setNeedSql] = useState(false);
  const [savedList, setSavedList] = useState<VocalProjectSummary[] | null>(null);
  const [openMenu, setOpenMenu] = useState(false);
  const [savedRefVocal, setSavedRefVocal] = useState<Blob | null>(null);
  const [stale, setStale] = useState<string[]>([]); // saved files replaced or removed since the last save
  const pendingFix = useRef(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreTodo, setRestoreTodo] = useState(0);
  // what was last written to this device's work cache, per take (object identities + signature)
  const workSent = useRef(new Map<string, unknown[]>());
  const songSent = useRef<SongContext | null>(null);
  const [secMode, setSecMode] = useState(false);
  const [section, setSection] = useState<{ a: number; b: number } | null>(null);
  const [pendingMs, setPendingMs] = useState(0);
  const [secKind, setSecKind] = useState<"detached" | "glued">("detached");
  const [tSel, setTSel] = useState<number | null>(null);
  const [pSel, setPSel] = useState<number | null>(null);
  const [tView, setTView] = useState<View>({ start: 0, span: 8 });
  const [pView, setPView] = useState<View>({ start: 0, span: 8 });
  const player = useRef<VocalPlayer | null>(null);

  // Pro gate (admin / super_user always in)
  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      const { data: profile } = await supabase.from("profiles").select("plan,role").eq("id", user.id).single();
      const unrestricted = profile?.role === "admin" || profile?.role === "super_user";
      if (!unrestricted && (profile?.plan ?? "free") === "free") { router.replace("/projects/upgrade"); return; }
      setAllowed(true);
    })();
  }, [router]);

  // The DeMixer engine uses every CPU core only on a cross-origin-isolated page;
  // arriving by in-app navigation skips the headers, so reload once.
  useEffect(() => {
    if (window.crossOriginIsolated) { sessionStorage.removeItem(COI_FLAG); return; }
    if (!sessionStorage.getItem(COI_FLAG)) { sessionStorage.setItem(COI_FLAG, "1"); window.location.reload(); }
  }, []);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) ?? "null");
      if (s) setDefaults({ tset: { ...TIMING_DEFAULT, ...s.tset, slipMs: 0 }, tune: { ...TUNE_DEFAULT, ...s.tune }, autoSlip: s.autoSlip ?? true }); // eslint-disable-line react-hooks/set-state-in-effect
    } catch { /* ignore */ }
    return () => player.current?.dispose();
  }, []);
  const remember = (d: typeof defaults) => { setDefaults(d); try { localStorage.setItem(STORE, JSON.stringify({ tset: { ...d.tset, slipMs: 0 }, tune: d.tune, autoSlip: d.autoSlip })); } catch { /* quota */ } };

  const sr = takes[0]?.buf.sampleRate ?? reference?.buf.sampleRate ?? guide?.buf.sampleRate;
  const sel = takes.find(t => t.id === selId) ?? takes[0] ?? null;
  const lead = takes.find(t => t.role === "lead") ?? null;
  const patch = (id: string, p: Partial<Take> | ((t: Take) => Partial<Take>)) =>
    setTakes(ts => ts.map(t => (t.id === id ? { ...t, ...(typeof p === "function" ? p(t) : p) } : t)));

  // ── playback: one player for the whole page ──
  const getP = () => (player.current ??= new VocalPlayer());
  const layersFor = (which: "A" | "B"): Layer[] => {
    if (!sel) return [];
    const a = tab === "timing" ? sel.buf : (sel.pSrc ?? sel.buf);
    const b = tab === "timing" ? sel.timed : sel.tuned;
    const out: Layer[] = [{ buffer: which === "B" && b ? b : a, gain: 1, key: "take" }];
    if (withRef && reference) out.push({ buffer: reference.buf, gain: refGain, key: "ref" });
    return out;
  };
  const view = tab === "timing" ? tView : pView;
  const applyLoop = () => { const pl = getP(); pl.loop = loopOn ? { start: view.start, end: view.start + view.span } : null; };
  // The cue is where playback starts and where it returns on pause, so a word or
  // section can be heard again and again. Clicking the timeline sets it; picking
  // a word or marking a section puts it a little before (pre-roll).
  const cue = useRef(0);
  const [, setCueTick] = useState(0);
  const setCue = (t: number) => { cue.current = Math.max(0, t); if (!player.current?.playing) getP().seek(cue.current); setCueTick(n => n + 1); };
  const play = (which: "A" | "B" = listen, from?: number) => {
    const ls = layersFor(which); if (!ls.length) return;
    const pl = getP(); applyLoop();
    pl.onEnd = () => { setPlaying(false); getP().seek(cue.current); };
    pl.play(ls, from ?? cue.current); setPlaying(which); setListen(which);
  };
  const stop = () => { player.current?.pause(); player.current?.seek(cue.current); setPlaying(false); };
  const switchTo = (w: "A" | "B") => { setListen(w); if (playing) play(w, getPos()); };
  const seek = (t: number) => { setCue(t); if (playing) play(playing, t); };
  const audition = (t: number) => { setCue(t); play(listen, t); };
  const PRE_WORD = 0.5, PRE_SECTION = 1;
  const getPos = () => player.current?.pos() ?? 0;
  const selKey = `${sel?.id ?? ""}|${tab}`;
  // switching take or tab always stops — no more two takes at once
  useEffect(() => { player.current?.stop(); player.current?.seek(0); cue.current = 0; setPlaying(false); setSection(null); setPendingMs(0); }, [selKey]); // eslint-disable-line react-hooks/set-state-in-effect
  // a re-render swaps the audio under the playhead: hand over at the same position
  const handRef = useRef<{ bufs: unknown[]; ref: boolean }>({ bufs: [], ref: false });
  useEffect(() => {
    const now = { bufs: [sel?.timed, sel?.tuned, sel?.pSrc], ref: withRef };
    const changed = now.bufs.some((b, i) => b !== handRef.current.bufs[i]) || now.ref !== handRef.current.ref;
    handRef.current = now;
    if (changed && player.current?.playing && playing) play(playing, player.current.pos());
  });
  useEffect(() => { player.current?.setGain("ref", refGain); }, [refGain]);
  useEffect(() => { if (player.current) player.current.loop = loopOn ? { start: view.start, end: view.start + view.span } : null; }, [loopOn, view.start, view.span]);
  // keyboard: Space play/pause · 1/2 = A/B · R reference · L loop
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyRef.current = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (/input|select|textarea/i.test(tag) || e.metaKey || e.ctrlKey || !sel) return;
      if (e.code === "Space") { e.preventDefault(); if (playing) stop(); else play(); }
      else if (e.key === "1") switchTo("A");
      else if (e.key === "2" && (tab === "timing" ? sel.timed : sel.tuned)) switchTo("B");
      else if ((e.key === "r" || e.key === "R") && reference) setWithRef(w => !w);
      else if (e.key === "l" || e.key === "L") setLoopOn(l => !l);
    };
  });
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);

  // ── loading ──
  const load = async (files: File[], at?: number): Promise<{ file: File; buf: AudioBuffer }[]> => {
    const out: { file: File; buf: AudioBuffer }[] = [];
    let rate = at;
    for (const f of files) {
      setBusy({ label: `Reading ${f.name}…`, pct: out.length / files.length });
      const buf = await decode(f, rate);
      if (buf.duration > 15 * 60) throw new Error(`${f.name} is longer than 15 minutes`);
      rate = buf.sampleRate;
      out.push({ file: f, buf });
    }
    return out;
  };
  const addTakes = async (files: File[]) => {
    setError(""); stop();
    try {
      const room = MAX_TAKES - takes.length;
      if (room <= 0) throw new Error(`up to ${MAX_TAKES} takes at a time`);
      const loaded = await load(files.slice(0, room), sr);
      let hasLead = !!lead;
      const fresh: Take[] = loaded.map(({ file, buf }) => {
        const role = guessRole(file.name, hasLead);
        if (role === "lead") hasLead = true;
        return {
          id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`, name: file.name, file, buf, role, timingRef: null, pitchMode: null,
          tset: defaults.tset, autoSlip: defaults.autoSlip, tplan: null, anchors: [], timed: null, tAfter: null, tDirty: false, pFromTimed: true,
          pplan: null, notes: [], tune: defaults.tune, pSrc: null, tuned: null, afterTrack: null, pAfter: null, pDirty: false, status: "waiting", moves: [],
        };
      });
      setTakes(ts => [...ts, ...fresh].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]));
      if (!selId && fresh[0]) { setSelId(fresh[0].id); const span = Math.min(window.innerWidth < 640 ? 5 : 10, fresh[0].buf.duration); setTView({ start: 0, span }); setPView({ start: 0, span }); }
      if (!reference) setSong(null); // tempo may come from the vocals
      if (files.length > room) setError(`Only the first ${room} files were added (up to ${MAX_TAKES} takes at a time).`);
    } catch (e) { setError(`Couldn't add vocals: ${errMsg(e)}. Try WAV, MP3, FLAC or M4A.`); } finally { setBusy(null); }
  };
  const pickReference = async (f: File) => {
    setError(""); stop();
    try {
      const [l] = await load([f], sr); setReference({ name: f.name, buf: l.buf, file: f }); setSong(null); setWithRef(true);
      forget("reference", "refvocal"); setSavedRefVocal(null);
    }
    catch (e) { setError(`Couldn't read the reference: ${errMsg(e)}`); } finally { setBusy(null); }
  };
  const pickGuide = async (f: File) => {
    setError(""); stop();
    try { const [l] = await load([f], sr); setGuide({ name: f.name, buf: l.buf, file: f }); setSong(null); forget("guide"); }
    catch (e) { setError(`Couldn't read the guide: ${errMsg(e)}`); } finally { setBusy(null); }
  };
  const removeTake = (id: string) => { stop(); setTakes(ts => ts.filter(t => t.id !== id)); if (selId === id) setSelId(null); forget(`take:${id}`); };
  const forget = (...ids: string[]) => {
    const gone = ids.map(id => savedFiles[id]?.path).filter((x): x is string => !!x);
    if (!gone.length) return;
    setStale(st => [...st, ...gone]);
    setSavedFiles(f => { const n = { ...f }; for (const id of ids) delete n[id]; return n; });
  };

  // ── save / open (Supabase, cache-first) ──
  const sessionState = () => ({
    refHasSinger, bpmText, manualKey, refLane: lane ?? "auto",
    takes: takes.map(takeState),
  });
  const takeState = (t: Take): Omit<SavedTake, "file"> => ({
      id: t.id, name: t.name, role: t.role, timingRef: t.timingRef, pitchMode: t.pitchMode, tset: t.tset, autoSlip: t.autoSlip, tune: t.tune, pFromTimed: t.pFromTimed,
      anchorEdits: t.savedEdits && !t.tplan ? t.savedEdits.anchors : t.anchors.filter(a => a.manual).map(a => ({ src: +a.src.toFixed(4), target: +a.target.toFixed(4), enabled: a.enabled })),
      noteEdits: t.savedEdits && !t.pplan ? t.savedEdits.notes : t.pplan ? t.notes.filter(n => n.shift || n.bypass || n.amount != null).map(n => ({ time: +t.pplan!.track.times[n.start].toFixed(3), shift: n.shift, amount: n.amount, bypass: n.bypass })) : [],
      fixed: !!finalOf(t) || !!t.savedEdits, moves: t.moves,
  });
  const blobList = () => [
    ...(reference ? [{ id: "reference", blob: reference.file as Blob, name: reference.name }] : []),
    ...(guide ? [{ id: "guide", blob: guide.file as Blob, name: guide.name }] : []),
    ...(song?.refVocalBlob ? [{ id: "refvocal", blob: song.refVocalBlob, name: "reference-singer.wav" }] : savedRefVocal && savedFiles.refvocal ? [{ id: "refvocal", blob: savedRefVocal, name: "reference-singer.wav" }] : []),
    ...takes.map(t => ({ id: `take:${t.id}`, blob: t.file as Blob, name: t.name })),
  ];
  const sigNow = takes.length ? JSON.stringify([projectName.trim(), sessionState(), blobList().map(b => b.id)]) : null;
  const unsaved = !!sigNow && sigNow !== savedSig;
  const save = async () => {
    if (!takes.length) return;
    setError(""); setSaving(true);
    const name = projectName.trim() || (lead ?? takes[0]).name.replace(/\.[^.]+$/, "");
    try {
      const blobs = blobList();
      const ids = new Set(blobs.map(b => b.id));
      const orphan = Object.entries(savedFiles).filter(([id]) => !ids.has(id)).map(([, f]) => f.path);
      const r = await saveVocalProject({ projectId, name, state: sessionState(), blobs, existing: Object.fromEntries(Object.entries(savedFiles).filter(([id]) => ids.has(id))), onProgress: (label, p) => setBusy({ label, pct: p }) });
      await removeSavedFiles([...stale, ...orphan]).catch(() => {});
      setStale([]); setSavedFiles(r.files); setProjectId(r.projectId); setProjectName(name); setNeedSql(false);
      setSavedSig(JSON.stringify([name, sessionState(), blobs.map(b => b.id)]));
      if (new URLSearchParams(window.location.search).get("project") !== r.projectId) window.history.replaceState(null, "", `?project=${r.projectId}`);
    } catch (e) {
      if (e instanceof WorkflowNotAllowedError) setNeedSql(true);
      else setError(`Couldn't save: ${errMsg(e)}`);
    } finally { setSaving(false); setBusy(null); }
  };
  const openProject = async (id: string) => {
    setError(""); stop(); setOpenMenu(false);
    try {
      setBusy({ label: "Opening the project…", pct: 0 });
      const p = await loadVocalProject(id);
      if (!p) throw new Error("project not found");
      const st = p.state;
      const all = [...st.takes.map(t => t.file), st.reference, st.guide, st.refVocal].filter((f): f is SavedFile => !!f);
      const blobs: Record<string, Blob> = {};
      for (let i = 0; i < all.length; i++) {
        setBusy({ label: `Loading ${all[i].name}…`, pct: i / all.length });
        const b = await fetchSavedAudio(all[i].path, id);
        if (!b) throw new Error(`couldn't load ${all[i].name} (playback budget reached or file missing)`);
        blobs[all[i].path] = b;
      }
      const asFile = (f: SavedFile) => new File([blobs[f.path]], f.name, { type: f.type || "audio/wav" });
      let rate: number | undefined;
      const restored: Take[] = [];
      for (const t of st.takes) {
        const file = asFile(t.file);
        setBusy({ label: `Reading ${t.name}…`, pct: restored.length / Math.max(1, st.takes.length) });
        const buf = await decode(file, rate); rate = buf.sampleRate;
        restored.push({
          id: t.id, name: t.name, file, buf, role: t.role, timingRef: t.timingRef, pitchMode: t.pitchMode,
          tset: { ...TIMING_DEFAULT, ...t.tset }, autoSlip: t.autoSlip, tplan: null, anchors: [], timed: null, tAfter: null, tDirty: false, pFromTimed: t.pFromTimed,
          pplan: null, notes: [], tune: { ...TUNE_DEFAULT, ...t.tune }, pSrc: null, tuned: null, afterTrack: null, pAfter: null, pDirty: false,
          status: "waiting", savedEdits: t.fixed ? { anchors: t.anchorEdits, notes: t.noteEdits } : undefined, moves: t.moves ?? [],
        });
      }
      const ld = async (f: SavedFile | null): Promise<Loaded | null> => { if (!f) return null; const file = asFile(f); return { name: f.name, file, buf: await decode(file, rate) }; };
      const ref = await ld(st.reference), gd = await ld(st.guide);
      const files: Record<string, SavedFile> = {};
      if (st.reference) files.reference = st.reference;
      if (st.guide) files.guide = st.guide;
      if (st.refVocal) files.refvocal = st.refVocal;
      for (const t of st.takes) files[`take:${t.id}`] = t.file;
      // where you left off on this device: the song analysis and each take's finished work
      let cachedSong: SongContext | null = null, reused = 0;
      setBusy({ label: "Picking up where you left off…", pct: 1 });
      const work = await loadWork<PackedSong, PackedTake>(id);
      const sSig = songSigOf({ refHasSinger: st.refHasSinger, bpmText: st.bpmText, manualKey: st.manualKey, ref: st.reference?.path, guide: st.guide?.path, takes: st.takes.map(t => [t.id, t.role, t.file.path]) });
      if (work.meta?.song && work.meta.songSig === sSig) {
        const ps = work.meta.song;
        let refVocal: AudioBuffer | null = null;
        if (ps.refVocalBlob) { try { refVocal = await new OfflineAudioContext(1, 1, ps.sr).decodeAudioData(await ps.refVocalBlob.arrayBuffer()); } catch { refVocal = null; } }
        if (!ps.refVocalBlob || refVocal) {
          cachedSong = { ...ps, refVocal };
          for (let i = 0; i < restored.length; i++) {
            const r = restored[i], entry = st.takes.find(x => x.id === r.id), w = work.takes.find(x => x.takeId === r.id);
            if (!entry || !w) continue;
            const { file: _f, ...rest } = entry; void _f;
            if (w.sig !== takeSigOf(rest, entry.file.path)) continue;
            restored[i] = { ...r, ...unpackTake(r, w.data) };
            reused++;
          }
        }
      }
      setTakes(restored.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role])); setSelId(restored[0]?.id ?? null);
      setReference(ref); setGuide(gd); setRefHasSinger(st.refHasSinger); setBpmText(st.bpmText); setManualKey(st.manualKey);
      setLane(st.refLane && st.refLane !== "auto" ? (st.refLane as LaneKind) : null);
      setSavedRefVocal(st.refVocal ? blobs[st.refVocal.path] : null);
      if (ref && st.refVocal) void rememberReferenceVocal(ref.file, blobs[st.refVocal.path]); setSong(cachedSong); setWithRef(!!ref);
      setProjectId(id); setProjectName(p.name); setSavedFiles(files); setStale([]); setSavedSig(null);
      const span = Math.min(window.innerWidth < 640 ? 5 : 10, restored[0]?.buf.duration ?? 8); setTView({ start: 0, span }); setPView({ start: 0, span });
      if (new URLSearchParams(window.location.search).get("project") !== id) window.history.replaceState(null, "", `?project=${id}`);
      // re-make only the takes whose finished work isn't on this device (or changed elsewhere), hand edits re-applied
      const todo = restored.length - reused;
      workSent.current.clear();
      for (const t of restored) if (t.status === "done") workSent.current.set(t.id, workRefs(t, takeSigOf(takeState(t), files[`take:${t.id}`]?.path)));
      songSent.current = cachedSong;
      pendingFix.current = todo > 0; setRestoring(todo > 0); setRestoreTodo(todo);
      if (!todo) setSavedSig("restore");
    } catch (e) { setError(`Couldn't open the project: ${errMsg(e)}`); } finally { setBusy(null); }
  };
  const showSaved = async () => { setOpenMenu(o => !o); if (!savedList) setSavedList(await listVocalProjects()); };

  // ── engine ──
  const available = (t: Take, s: SongContext | null): Record<TimingRefKind, boolean> => ({
    refvocal: !!s?.refFeat, guide: !!guide, lead: !!lead && lead.id !== t.id, grid: !!s?.grid || !!reference || !!parseFloat(bpmText),
  });
  const refKindOf = (t: Take, s: SongContext | null) => t.timingRef ?? defaultTimingRef(t.role, available(t, s));
  const pitchModeOf = (t: Take, s: SongContext | null) => (t.pitchMode === "melody" && !s?.refTrack ? "key" : t.pitchMode ?? defaultPitchMode(t.role, !!s?.refTrack));

  const ensureSong = async (): Promise<SongContext> => {
    if (song) return song;
    if (!sr) throw new Error("add a vocal first");
    const typed = parseFloat(bpmText);
    const s = await analyseSong({
      sr, reference: reference ? { file: reference.file, buf: reference.buf, key: savedFiles.reference?.path } : null, referenceHasSinger: refHasSinger, savedRefVocal,
      guide: guide?.buf ?? null, takes: takes.map(t => ({ buf: t.buf, role: t.role })), bpm: typed >= 40 && typed <= 240 ? typed : undefined,
      manualKey, progress: (label, p) => setBusy({ label, pct: p }),
    });
    setSong(s);
    return s;
  };

  /** Timing then pitch for one take. `leadTimed` lets doubles follow the fixed lead. */
  const processTake = async (t: Take, s: SongContext, leadTimed: AudioBuffer | null, which: "both" | "timing" | "pitch" = "both"): Promise<Partial<Take>> => {
    const prog = (label: string, p: number) => setBusy({ label, pct: p, take: t.name });
    const out: Partial<Take> = { status: "done", error: undefined };
    let timed = t.timed;
    if (which !== "pitch") {
      const { plan, r } = await trackEngine("vocal-timing", async () => {
        const plan = await planTiming(t.buf, refKindOf(t, s), s, leadTimed, t.tset, t.savedEdits ? false : t.autoSlip, (l, p) => prog(l, p * (which === "both" ? 0.5 : 1)), t.role);
        if (t.savedEdits?.anchors.length) {
          // restore hand-moved words (matched by their onset time)
          plan.anchors = plan.anchors.map(a => { const e = t.savedEdits!.anchors.find(q => Math.abs(q.src - a.src) < 0.004); return e ? { ...a, target: e.target, enabled: e.enabled, manual: true } : a; });
        }
        const r = await renderTiming(t.buf, plan.anchors, plan.tset, plan.spec, s.grid, (l, p) => prog(l, p * (which === "both" ? 0.5 : 1)), t.moves);
        return { plan, r };
      }, { audioSec: t.buf.duration });
      Object.assign(out, { tplan: plan, anchors: plan.anchors, tset: plan.tset, timed: r.timed, tAfter: r.tAfter, tDirty: false });
      timed = r.timed;
    }
    if (which !== "timing") {
      const src = t.pFromTimed && timed ? timed : t.buf;
      const { pp, r } = await trackEngine("vocal-pitch", async () => {
        const pp = await planPitch(src, pitchModeOf(t, s), s.key, s, (l, p) => prog(l, (which === "both" ? 0.5 : 0) + p * (which === "both" ? 0.5 : 1)));
        if (t.savedEdits?.notes.length) {
          pp.notes = pp.notes.map(n => { const e = t.savedEdits!.notes.find(q => Math.abs(q.time - pp.track.times[n.start]) < 0.03); return e ? { ...n, shift: e.shift, amount: e.amount, bypass: e.bypass } : n; });
        }
        const r = await renderPitch(src, pp.track, pp.notes, t.tune, (l, p) => prog(l, (which === "both" ? 0.5 : 0) + p * (which === "both" ? 0.5 : 1)));
        return { pp, r };
      }, { audioSec: src.duration });
      Object.assign(out, { pplan: pp, notes: pp.notes, pSrc: src, tuned: r.tuned, afterTrack: r.afterTrack, pAfter: r.pAfter, pDirty: false, savedEdits: undefined });
    } else if (t.tuned) {
      Object.assign(out, { tuned: null, pplan: null, notes: [], afterTrack: null, pAfter: null }); // timing changed under the tuning
    }
    return out;
  };

  const fixAll = async (onlyPending = false) => {
    setError(""); stop();
    try {
      const s = await ensureSong();
      const order = [...takes].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
      let leadTimed: AudioBuffer | null = null;
      for (const t of order) {
        if (onlyPending && t.status === "done") { if (t.role === "lead" && !leadTimed) leadTimed = finalOf(t); continue; } // picked up from this device
        patch(t.id, { status: "working" });
        try {
          const p = await processTake(t, s, leadTimed);
          patch(t.id, p);
          if (t.role === "lead" && !leadTimed) leadTimed = p.tuned ?? p.timed ?? null;
        } catch (e) { patch(t.id, { status: "error", error: errMsg(e) }); }
      }
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  // a restored session: run the engines once its state is in place, edits re-applied
  useEffect(() => {
    if (!pendingFix.current || !takes.length || busy) return;
    pendingFix.current = false;
    void fixAll(true).then(() => { setSavedSig("restore"); setRestoring(false); });
  });
  // keep "where you left off" on this device: the song analysis + each finished take (changed ones only)
  useEffect(() => {
    if (!projectId || restoring || busy || !song || takes.some(t => t.status === "working")) return;
    const pid = projectId;
    const id = setTimeout(() => {
      const changed: { takeId: string; sig: string; data: PackedTake }[] = [];
      for (const t of takes) {
        if (t.status !== "done") continue;
        const refs = workRefs(t, takeSigOf(takeState(t), savedFiles[`take:${t.id}`]?.path));
        const prev = workSent.current.get(t.id);
        if (prev && prev.length === refs.length && prev.every((v, i) => v === refs[i])) continue;
        changed.push({ takeId: t.id, sig: refs[refs.length - 1] as string, data: packTake(t) });
        workSent.current.set(t.id, refs);
      }
      const songChanged = songSent.current !== song;
      if (!changed.length && !songChanged) return;
      songSent.current = song;
      const sSig = songSigOf({ refHasSinger, bpmText, manualKey, ref: savedFiles.reference?.path, guide: savedFiles.guide?.path, takes: takes.map(t => [t.id, t.role, savedFiles[`take:${t.id}`]?.path]) });
      const { refVocal: _rv, ...ps } = song; void _rv;
      void saveWork<PackedSong, PackedTake>(pid, sSig, songChanged ? ps : undefined, changed, takes.map(t => t.id));
    }, 1500);
    return () => clearTimeout(id);
  }, [projectId, restoring, busy, song, takes, savedFiles, refHasSinger, bpmText, manualKey]);
  // a saved project keeps itself saved: edits and settings auto-save (a small database update, no uploads)
  // the separated reference singer is uploaded automatically too, so it never has to be separated again
  const onlyDerivedMissing = blobList().every(b => savedFiles[b.id] || b.id === "refvocal");
  const canAutoSave = !!projectId && unsaved && !busy && !saving && !restoring && !needSql && onlyDerivedMissing && takes.every(t => t.status !== "working");
  useEffect(() => {
    if (!canAutoSave) return;
    const id = setTimeout(() => { void save(); }, 2000);
    return () => clearTimeout(id);
  }, [canAutoSave, sigNow]); // eslint-disable-line react-hooks/exhaustive-deps
  // the first full render after a restore is the saved baseline
  useEffect(() => { if (savedSig === "restore" && sigNow && !busy) setSavedSig(sigNow); }, [savedSig, sigNow, busy]); // eslint-disable-line react-hooks/set-state-in-effect
  // ?project=<id> opens a saved session
  useEffect(() => {
    if (!allowed) return;
    const id = new URLSearchParams(window.location.search).get("project");
    if (id) void openProject(id); // eslint-disable-line react-hooks/set-state-in-effect
  }, [allowed]); // eslint-disable-line react-hooks/exhaustive-deps
  const rerun = async (t: Take, which: "both" | "timing" | "pitch") => {
    setError(""); stop();
    try {
      const s = await ensureSong();
      patch(t.id, { status: "working" });
      const leadTimed = lead && lead.id !== t.id ? finalOf(lead) : null;
      patch(t.id, await processTake(t, s, leadTimed, which));
    } catch (e) { patch(t.id, { status: "error", error: errMsg(e) }); setError(`${t.name}: ${errMsg(e)}`); } finally { setBusy(null); }
  };

  // manual re-renders on the selected take
  const applyTiming = async (movesNow?: SectionMove[]) => {
    if (!sel?.tplan || !song) return;
    stop();
    try {
      const plan = sel.tplan, moves = movesNow ?? sel.moves;
      const r = await trackEngine("vocal-timing", () => renderTiming(sel.buf, sel.anchors, sel.tset, plan.spec, song.grid, (label, p) => setBusy({ label, pct: p, take: sel.name }), moves), { audioSec: sel.buf.duration });
      patch(sel.id, { moves, timed: r.timed, tAfter: r.tAfter, tDirty: false, ...(sel.tuned && sel.pFromTimed ? { tuned: null, pplan: null, notes: [], afterTrack: null, pAfter: null } : {}) });
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };
  const applyPitch = async () => {
    if (!sel?.pplan || !sel.pSrc) return;
    stop();
    try {
      const src = sel.pSrc, track = sel.pplan.track;
      const r = await trackEngine("vocal-pitch", () => renderPitch(src, track, sel.notes, sel.tune, (label, p) => setBusy({ label, pct: p, take: sel.name })), { audioSec: src.duration });
      patch(sel.id, { tuned: r.tuned, afterTrack: r.afterTrack, pAfter: r.pAfter, pDirty: false });
    } catch (e) { setError(errMsg(e)); } finally { setBusy(null); }
  };

  // timing edits
  const tRef = sel?.tplan && song ? refFnOf(sel.tplan.spec, song.grid, sel.tset.sub) : null;
  const changeTset = (p: Partial<TimingSettings>) => {
    if (!sel) return;
    const st = { ...sel.tset, ...p };
    remember({ ...defaults, tset: st });
    const ref = sel.tplan && song ? refFnOf(sel.tplan.spec, song.grid, st.sub) : null;
    patch(sel.id, t => ({ tset: st, ...(ref && t.tplan ? { anchors: planAnchors(t.tplan.onsets, ref, st, t.anchors), tDirty: true } : {}) }));
  };
  const editAnchor = (id: number, p: Partial<Anchor>) => sel && patch(sel.id, t => ({ anchors: t.anchors.map(a => (a.id === id ? { ...a, ...p } : a)), tDirty: true }));
  const resetAnchor = (id: number) => { if (!sel?.tplan || !tRef) return; const [f] = planAnchors([sel.tplan.onsets[id]], tRef, sel.tset); editAnchor(id, { ...f, id }); };
  const selA = sel?.anchors.find(a => a.id === tSel) ?? null;

  // ── section tool: mark A–B on the fixed take, move it detached or glued ──
  const warpOf = (t: Take) => buildWarp(t.anchors, t.buf.duration, t.tset.slipMs, t.moves.filter(m => m.mode === "glued"));
  /** a moment as heard in the fixed take → the same moment in the original */
  const outToSrc = (t: Take, T: number) => {
    const w = warpOf(t);
    for (const m of t.moves) if (m.mode === "detached") { const d = m.ms / 1000, A = outputTime(w, m.a) + d, B = outputTime(w, m.b) + d; if (T >= A - 0.01 && T <= B + 0.01) { T = Math.min(Math.max(T, A), B) - d; break; } }
    return sourceTime(w, T);
  };
  const movesShown = (t: Take) => { const w = warpOf(t); return t.moves.map(m => { const d = m.mode === "detached" ? m.ms / 1000 : 0; return { A: outputTime(w, m.a) + d, B: outputTime(w, m.b) + d, mode: m.mode }; }); };
  const shownAnchors = (t: Take) => (t.moves.length ? t.anchors.map(a => ({ ...a, target: a.target + sectionOffset(t.moves, a.src) })) : t.anchors);
  const offOf = (id: number) => (sel ? sectionOffset(sel.moves, sel.anchors[id]?.src ?? 0) : 0);
  const applySection = async () => {
    if (!sel?.timed || !section || !pendingMs || working) return;
    const m: SectionMove = { id: Math.random().toString(36).slice(2, 8), a: +outToSrc(sel, section.a).toFixed(4), b: +outToSrc(sel, section.b).toFixed(4), ms: pendingMs, mode: secKind };
    if (m.b - m.a < 0.02) return;
    await applyTiming([...sel.moves, m]);
    setSection({ a: section.a + pendingMs / 1000, b: section.b + pendingMs / 1000 }); setPendingMs(0); setCue(section.a + pendingMs / 1000 - PRE_SECTION);
  };
  const removeMove = (id: string) => { if (sel) void applyTiming(sel.moves.filter(m => m.id !== id)); };
  const tight = !!(sel?.timed && section && pendingMs && secKind === "detached") && landingLoad(sel!.timed!, section!.a, section!.b, pendingMs / 1000) > 0.02;
  const stepAnchor = (dir: 1 | -1) => {
    if (!sel?.anchors.length) return;
    const as = sel.anchors, i = tSel == null ? (dir > 0 ? 0 : as.length - 1) : Math.max(0, Math.min(as.length - 1, as.findIndex(a => a.id === tSel) + dir));
    setTSel(as[i].id); setCue(Math.min(as[i].src, as[i].target) + sectionOffset(sel.moves, as[i].src) - PRE_WORD);
    if (as[i].target < tView.start || as[i].target > tView.start + tView.span) setTView(clampView({ ...tView, start: as[i].target - tView.span / 2 }, sel.buf.duration));
  };

  // pitch edits
  const keyNow = manualKey ?? (song ? { tonic: song.key.tonic, scale: song.key.scale } : null);
  const curve = sel?.pplan ? correctionCurve(sel.pplan.track, sel.notes, sel.tune) : null;
  const pBefore = sel?.pplan ? pitchStats(sel.pplan.track, sel.notes) : null;
  const changeTune = (p: Partial<TuneSettings>) => { if (!sel) return; const tune = { ...sel.tune, ...p }; remember({ ...defaults, tune }); patch(sel.id, t => ({ tune, pDirty: !!t.pplan })); };
  const editNote = (id: number, p: Partial<Note>) => sel && patch(sel.id, t => ({ notes: t.notes.map(n => (n.id === id ? { ...n, ...p } : n)), pDirty: true }));
  const selN = sel?.notes.find(n => n.id === pSel) ?? null;
  const focusNote = (id: number) => {
    const n = sel?.notes.find(q => q.id === id), tr = sel?.pplan?.track;
    if (!n || !tr) return;
    setPSel(id); setPView(clampView({ ...pView, start: tr.times[n.start] - pView.span / 3 }, tr.duration));
  };
  const setKey = (k: { tonic: number; scale: ScaleId } | null) => { setManualKey(k); setSong(s => (s ? { ...s, key: k ? { ...k, source: "manual", confidence: 1 } : s.key } : s)); if (!k) setSong(null); };

  // ── export ──
  const download = (blob: Blob, name: string) => { const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 4000); };
  const fileName = (t: Take) => `${base(t.name)}-vocal-surgeon.wav`;
  const exportTake = (t: Take) => { const b = finalOf(t); if (b) download(encodeWAV(b, 24), fileName(t)); };
  const exportZip = async () => {
    const ready = takes.filter(t => finalOf(t));
    if (!ready.length) return;
    setBusy({ label: "Packing the ZIP…", pct: 0.5 });
    try {
      const zip = await buildZip(ready.map(t => ({ name: fileName(t), data: encodeWAV(finalOf(t)!, 24) })));
      download(zip, `${base(reference?.name ?? ready[0].name)}-vocals-fixed.zip`);
    } finally { setBusy(null); }
  };

  if (allowed !== true) {
    return (
      <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
        <div className="relative z-50"><Navbar accentColor={ROSE} /></div>
        <div className="flex items-center justify-center py-32"><Loader2 className="animate-spin" style={{ color: ROSE }} /></div>
      </div>
    );
  }

  const doneCount = takes.filter(t => t.status === "done").length;
  const anyReady = takes.some(t => finalOf(t));
  const working = !!busy;
  const tStats = sel?.tplan ? { before: sel.tplan.tBefore, after: sel.tAfter } : null;
  const worst = sel ? ((sel.pAfter && !sel.pDirty ? sel.pAfter : pBefore)?.perNote.slice().sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents)).slice(0, 8) ?? []) : [];
  const melodyNotes = sel?.notes.filter(n => n.source === "melody").length ?? 0;
  const hasB = sel ? (tab === "timing" ? !!sel.timed : !!sel.tuned) : false;
  const songLine = song ? [
    song.grid ? `${song.grid.bpm} BPM${song.gridSource === "vocals" ? " (estimated from the vocals — check it)" : song.gridSource === "reference" ? " (from the reference)" : ""}` : "no tempo",
    `${NOTES[song.key.tonic]} ${SCALES[song.key.scale].label.toLowerCase()}${song.key.source === "reference" ? " (reference singer)" : song.key.source === "vocals" ? " (from the vocals)" : ""}`,
    reference && refHasSinger ? (song.refVocal ? "reference singer separated ✓" : song.refVocalError ? `couldn’t separate the reference singer (${song.refVocalError}) — using the beat only` : "no singer found in the reference") : null,
  ].filter(Boolean).join(" · ") : null;

  const laneOptions: LaneKind[] = (["song", "refvocal", "guide", "lead", "none"] as LaneKind[]).filter(k =>
    k === "song" ? !!reference : k === "refvocal" ? !!song?.refVocal : k === "guide" ? !!guide : k === "lead" ? !!lead && lead.id !== sel?.id && !!finalOf(lead) : true);
  const laneNow: LaneKind = lane && laneOptions.includes(lane) ? lane : laneOptions[0];
  const laneBuf = laneNow === "song" ? reference?.buf : laneNow === "refvocal" ? song?.refVocal : laneNow === "guide" ? guide?.buf : laneNow === "lead" && lead ? finalOf(lead) : null;
  const refLane: RefLane | null = laneBuf ? { data: laneBuf.getChannelData(0), sr: laneBuf.sampleRate, label: LANE_LABEL[laneNow], color: laneNow === "guide" ? GUIDE : laneNow === "lead" ? "#A78BFA" : REF_COLOR } : null;
  const laneSelect = (
    <label className="flex items-center gap-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
      <span className="hidden sm:inline">Top lane</span>
      <select value={laneNow} onChange={e => setLane(e.target.value as LaneKind)} className="h-8 rounded-lg border px-2 text-xs font-semibold max-w-[11rem]" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" }} aria-label="What to show above the vocals">
        {laneOptions.map(k => <option key={k} value={k}>{LANE_LABEL[k]}</option>)}
      </select>
    </label>
  );

  const transport = (
    <div className="sticky bottom-0 z-30 -mx-4 sm:mx-0 mt-4 px-3 sm:px-4 py-2.5 sm:rounded-2xl border-t sm:border shadow-lg backdrop-blur"
      style={{ borderColor: "var(--border)", backgroundColor: "color-mix(in srgb, var(--surface) 92%, transparent)", paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}>
      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
        <button onClick={() => (playing ? stop() : play())} disabled={!sel}
          className="w-11 h-11 sm:w-auto sm:h-10 sm:px-4 rounded-xl text-sm font-semibold disabled:opacity-50 flex items-center justify-center gap-2 shrink-0" style={{ backgroundColor: ROSE, color: "#fff" }} aria-label={playing ? "Pause" : "Play"} title="Space">
          {playing ? <Pause size={18} /> : <Play size={18} />}<span className="hidden sm:inline">{playing ? "Pause" : "Play"}</span>
        </button>
        <div role="radiogroup" aria-label="Listen to" className="flex rounded-xl overflow-hidden border shrink-0" style={{ borderColor: "var(--border)" }}>
          {(["A", "B"] as const).map(w => (
            <button key={w} role="radio" aria-checked={listen === w} disabled={w === "B" && !hasB} onClick={() => switchTo(w)} className="h-10 px-3 text-xs font-bold disabled:opacity-40" title={w === "A" ? "1" : "2"}
              style={listen === w ? { backgroundColor: w === "A" ? `${ORIG}33` : `${ROSE}2a`, color: w === "A" ? "var(--text)" : ROSE } : { color: "var(--text-muted)" }}>
              <span className="sm:hidden">{w === "A" ? "Orig" : "Fixed"}</span><span className="hidden sm:inline">{w === "A" ? "A · Original" : "B · Fixed"}</span>
            </button>
          ))}
        </div>
        <button onClick={() => setLoopOn(l => !l)} aria-pressed={loopOn} title="Loop what's on screen (L)" className="h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 shrink-0"
          style={{ borderColor: loopOn ? ROSE : "var(--border)", color: loopOn ? ROSE : "var(--text-muted)", backgroundColor: loopOn ? `${ROSE}14` : undefined }}>
          <Repeat size={14} /><span className="hidden sm:inline">Loop view</span>
        </button>
        {reference && (
          <div className="flex items-center gap-1.5 sm:gap-2 h-10 px-2 sm:px-2.5 rounded-xl border min-w-0" style={{ borderColor: withRef ? REF_COLOR : "var(--border)", backgroundColor: withRef ? `${REF_COLOR}12` : undefined }}>
            <button onClick={() => setWithRef(w => !w)} aria-pressed={withRef} title="Play the reference song along (R)" className="flex items-center gap-1.5 text-xs font-semibold shrink-0" style={{ color: withRef ? REF_COLOR : "var(--text-muted)" }}>
              <Volume2 size={14} /><span>Song</span>
            </button>
            <input type="range" min={0} max={1} step={0.05} value={refGain} onChange={e => setRefGain(+e.target.value)} disabled={!withRef} aria-label="Reference song level"
              className="w-12 sm:w-24 disabled:opacity-40" style={{ accentColor: REF_COLOR }} />
          </div>
        )}
        <span className="hidden lg:flex items-center gap-1.5 text-[11px] ml-auto" style={{ color: "var(--text-muted)" }}>
          <Keyboard size={13} />Space play · 1/2 A/B · R song · L loop · double-click a spot to hear it
        </span>
      </div>
    </div>
  );

  const statusBadge = (t: Take) => {
    if (t.status === "working") return <span className="flex items-center gap-1 text-[11px] font-semibold" style={{ color: ROSE }}><Loader2 size={12} className="animate-spin" />Working</span>;
    if (t.status === "error") return <span className="flex items-center gap-1 text-[11px] font-semibold" style={{ color: BAD }} title={t.error}><AlertTriangle size={12} />{t.error?.slice(0, 40)}</span>;
    if (t.status === "done") return (
      <span className="flex items-center gap-2 text-[11px] font-mono">
        {t.tplan && t.tAfter && <span title="Timing tightness before → after">T <span style={{ color: scoreCol(timingScore(t.tplan.tBefore)) }}>{timingScore(t.tplan.tBefore)}</span>→<span style={{ color: scoreCol(timingScore(t.tAfter)) }}>{timingScore(t.tAfter)}</span></span>}
        {t.pplan && t.pAfter && <span title="Pitch accuracy before → after">P <span style={{ color: scoreCol(pitchScore(pitchStats(t.pplan.track, t.notes))) }}>{pitchScore(pitchStats(t.pplan.track, t.notes))}</span>→<span style={{ color: scoreCol(pitchScore(t.pAfter)) }}>{pitchScore(t.pAfter)}</span></span>}
      </span>
    );
    return <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>Waiting</span>;
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <div className="relative z-50"><Navbar accentColor={ROSE} /></div>

      <main className="relative z-10 w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8 md:py-12">
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-2"><MicVocal size={22} style={{ color: ROSE }} /><h1 className="text-2xl md:text-3xl xl:text-4xl font-bold">Vocal Surgeon</h1></div>
          <p className="text-sm xl:text-base max-w-3xl" style={{ color: "var(--text-muted)" }}>
            Fix the timing and pitch of one vocal or a whole stack — lead, doubles, harmonies and ad-libs. Add the reference song and the engine finds the tempo,
            key and the singer to follow; then check every take before/after and adjust any word or note by hand. Everything runs in your browser; files are uploaded only when you save the project.
          </p>
        </div>

        {/* save / open */}
        <div className="mb-4 rounded-2xl border p-3 flex flex-wrap items-center gap-2 relative" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
          <input value={projectName} onChange={e => setProjectName(e.target.value)} placeholder={takes.length ? (lead ?? takes[0]).name.replace(/\.[^.]+$/, "") : "Project name"}
            aria-label="Project name" className="h-10 flex-1 min-w-[10rem] rounded-xl border px-3 text-sm" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" }} />
          <button onClick={save} disabled={!takes.length || saving || working || (!!projectId && !unsaved)}
            className="h-10 px-4 rounded-xl text-sm font-semibold flex items-center gap-2 disabled:opacity-50" style={{ backgroundColor: ROSE, color: "#fff" }}>
            {saving ? <Loader2 size={15} className="animate-spin" /> : projectId && !unsaved ? <CloudCheck size={15} /> : <Save size={15} />}
            {saving ? "Saving…" : !projectId ? "Save project" : unsaved ? "Save changes" : "Saved"}
          </button>
          <button onClick={showSaved} className="h-10 px-3 rounded-xl border text-sm font-semibold flex items-center gap-2" style={{ borderColor: "var(--border)" }} aria-expanded={openMenu}>
            <FolderOpen size={15} /><span className="hidden sm:inline">Open</span>
          </button>
          <p className="w-full text-[11px]" style={{ color: "var(--text-muted)" }}>
            {projectId ? (saving ? "Saving…" : unsaved ? (onlyDerivedMissing ? "Changes save automatically…" : "New files added — press Save changes to upload them.") : "Saved to your projects — edits save automatically. Fixed audio is re-made when you open it.") : "Saving keeps the takes, the reference and every hand edit in your projects so you can come back to it."}
          </p>
          {openMenu && (
            <div className="absolute right-3 top-14 z-40 w-[min(22rem,calc(100%-1.5rem))] rounded-xl border shadow-xl p-2 max-h-80 overflow-auto" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
              <button onClick={() => window.location.assign("/projects/vocal-surgeon")} className="w-full text-left px-3 py-2 rounded-lg text-sm font-semibold hover:opacity-80" style={{ color: ROSE }}>+ New session</button>
              {!savedList ? <p className="px-3 py-2 text-xs" style={{ color: "var(--text-muted)" }}>Loading…</p>
                : !savedList.length ? <p className="px-3 py-2 text-xs" style={{ color: "var(--text-muted)" }}>No saved Vocal Surgeon projects yet.</p>
                : savedList.map(p => (
                  <button key={p.id} onClick={() => openProject(p.id)} className="w-full text-left px-3 py-2 rounded-lg text-sm flex items-center gap-2 hover:opacity-80" style={p.id === projectId ? { backgroundColor: `${ROSE}14` } : undefined}>
                    <span className="truncate flex-1">{p.name}</span>
                    <span className="text-[11px] shrink-0" style={{ color: "var(--text-muted)" }}>{p.takes} take{p.takes === 1 ? "" : "s"} · {new Date(p.createdAt).toLocaleDateString()}</span>
                  </button>
                ))}
            </div>
          )}
        </div>
        {needSql && (
          <Card className="mb-4">
            <p className="text-sm font-bold mb-1 flex items-center gap-2"><AlertTriangle size={15} style={{ color: WARN }} />One-time database setup needed</p>
            <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>Your database doesn&rsquo;t accept Vocal Surgeon projects yet. Run this once in the Supabase SQL editor, then press Save again.</p>
            <pre className="text-[11px] p-3 rounded-lg overflow-auto" style={{ backgroundColor: "var(--card)" }}>{WORKFLOW_SQL}</pre>
            <button onClick={() => navigator.clipboard?.writeText(WORKFLOW_SQL)} className="mt-2 h-9 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5" style={{ borderColor: "var(--border)" }}><Copy size={13} />Copy SQL</button>
          </Card>
        )}

        {/* 1 · song */}
        <Card className="mb-4">
          <h2 className="text-lg font-bold mb-1">1 · The song</h2>
          <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Both optional. With neither, the tempo and key come from the vocals themselves.</p>
          <div className="grid md:grid-cols-2 gap-3">
            <div>
              <DropCard label="Reference song" optional hint="The full song with a singer (release or Suno demo), or just the beat" color={REFC} loaded={reference} onPick={fs => pickReference(fs[0])} disabled={working} icon={<Disc3 size={20} />} />
              {reference && (
                <label className="flex items-start gap-2 text-xs cursor-pointer mt-2 px-1">
                  <input type="checkbox" checked={refHasSinger} onChange={e => { setRefHasSinger(e.target.checked); setSong(null); }} style={{ accentColor: REFC }} className="mt-0.5" />
                  <span><span className="font-semibold">It has a singer</span><span style={{ color: "var(--text-muted)" }}> — separate their vocal with the DeMixer and follow its timing and melody. Takes about as long as DeMixing the song the first time; it’s remembered after that.</span></span>
                </label>
              )}
            </div>
            <DropCard label="Guide vocal" optional hint="A clean vocal with the timing you want (overrides the reference singer for the lead)" color={GUIDE} loaded={guide} onPick={fs => pickGuide(fs[0])} disabled={working} icon={<Users size={20} />} />
          </div>
          <div className="grid sm:grid-cols-[9rem_1fr] lg:grid-cols-[9rem_auto_1fr] gap-3 items-end mt-4">
            <label className="block">
              <span className="text-xs font-semibold block mb-1">Tempo (BPM)</span>
              <input inputMode="decimal" value={bpmText} onChange={e => { setBpmText(e.target.value.replace(/[^\d.]/g, "")); setSong(null); }} placeholder="Auto"
                className="w-full px-3 py-2 rounded-lg text-sm font-mono border bg-transparent" style={{ borderColor: "var(--border)" }} aria-label="Song tempo in BPM, leave empty to detect" />
            </label>
            <div>
              <span className="text-xs font-semibold block mb-1">Key</span>
              <div className="flex gap-2">
                <select value={manualKey ? String(manualKey.tonic) : "auto"} aria-label="Key"
                  onChange={e => setKey(e.target.value === "auto" ? null : { tonic: +e.target.value, scale: manualKey?.scale ?? song?.key.scale ?? "major" })}
                  className="px-3 py-2 rounded-lg text-sm border" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)" }}>
                  <option value="auto">Auto{song && !manualKey ? ` (${NOTES[song.key.tonic]})` : ""}</option>
                  {NOTES.map((n, i) => <option key={n} value={i}>{n}</option>)}
                </select>
                <select value={keyNow?.scale ?? "major"} aria-label="Scale" disabled={!keyNow}
                  onChange={e => setKey({ tonic: keyNow?.tonic ?? 0, scale: e.target.value as ScaleId })}
                  className="px-3 py-2 rounded-lg text-sm border disabled:opacity-50" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)" }}>
                  {(Object.keys(SCALES) as ScaleId[]).map(s => <option key={s} value={s}>{SCALES[s].label}</option>)}
                </select>
              </div>
            </div>
            <p className="text-xs pb-2" style={{ color: songLine ? "var(--text)" : "var(--text-muted)" }}>
              {songLine ? <><Check size={12} className="inline mr-1" style={{ color: GOOD }} />{songLine}</> : "Detected when you fix the takes. Type a BPM only if you know it."}
            </p>
          </div>
        </Card>

        {/* 2 · takes */}
        <Card className="mb-4">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <h2 className="text-lg font-bold mr-auto">2 · Vocals{takes.length ? ` (${takes.length})` : ""}</h2>
            {takes.length > 0 && (
              <button onClick={() => void fixAll()} disabled={working} className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50" style={{ backgroundColor: ROSE, color: "#fff" }}>
                {working ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />}
                {doneCount ? "Fix all again" : takes.length > 1 ? `Fix all ${takes.length} takes` : "Fix this take"}
              </button>
            )}
          </div>
          <DropCard label={takes.length ? "Add more vocals to correct" : "Drop the vocals to correct"} multiple hint="One take or a whole batch — lead, doubles, harmonies, ad-libs (WAV is best)" color={ROSE} loaded={null}
            onPick={addTakes} disabled={working} icon={takes.length ? <Plus size={20} /> : <MicVocal size={20} />} />
          {takes.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1.5">
              {takes.map(t => (
                <li key={t.id} className="rounded-xl px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5" style={{ backgroundColor: t.id === sel?.id ? `${ROSE}14` : "var(--card)", outline: t.id === sel?.id ? `1px solid ${ROSE}66` : "none" }}>
                  <button onClick={() => { stop(); setSelId(t.id); setTSel(null); setPSel(null); }} className="flex items-center gap-2 min-w-0 basis-full sm:basis-0 flex-1 text-left">
                    <MicVocal size={15} style={{ color: t.id === sel?.id ? ROSE : "var(--text-muted)" }} className="shrink-0" />
                    <span className="text-sm font-semibold truncate">{t.name}</span>
                    <span className="text-[11px] font-mono shrink-0" style={{ color: "var(--text-muted)" }}>{fmtTime(t.buf.duration)}</span>
                  </button>
                  <select value={t.role} aria-label={`Role of ${t.name}`} onChange={e => patch(t.id, { role: e.target.value as Role, timingRef: null, pitchMode: null })}
                    className="px-2 py-1 rounded-lg text-xs border" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
                    {(Object.keys(ROLE_LABEL) as Role[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                  <span className="min-w-[7rem] mr-auto sm:mr-0">{statusBadge(t)}</span>
                  <button onClick={() => { setSelId(t.id); document.getElementById("editor")?.scrollIntoView({ behavior: "smooth" }); }} disabled={t.status !== "done"} aria-label={`Edit ${t.name}`}
                    className="w-8 h-8 rounded-lg border flex items-center justify-center disabled:opacity-30" style={{ borderColor: "var(--border)" }}><Pencil size={13} /></button>
                  <button onClick={() => exportTake(t)} disabled={!finalOf(t) || working} aria-label={`Download ${t.name}`}
                    className="w-8 h-8 rounded-lg border flex items-center justify-center disabled:opacity-30" style={{ borderColor: "var(--border)" }}><Download size={13} /></button>
                  <button onClick={() => removeTake(t.id)} disabled={working} aria-label={`Remove ${t.name}`}
                    className="w-8 h-8 rounded-lg border flex items-center justify-center disabled:opacity-30" style={{ borderColor: "var(--border)" }}><Trash2 size={13} /></button>
                </li>
              ))}
            </ul>
          )}
          {takes.length > 1 && (
            <p className="text-[11px] mt-2 flex items-start gap-1.5" style={{ color: "var(--text-muted)" }}><Info size={12} className="shrink-0 mt-0.5" />
              Roles come from the file names — change them here. The lead follows the guide/reference singer and is tuned to the reference melody; doubles and harmonies follow the fixed lead; ad-libs snap to the beat; harmonies and ad-libs are tuned to the key.</p>
          )}
          {anyReady && (
            <div className="flex flex-wrap items-center gap-2 mt-4 pt-4" style={{ borderTop: "1px solid var(--border)" }}>
              <span className="text-sm font-semibold mr-auto">{doneCount} of {takes.length} fixed — export</span>
              {takes.filter(t => finalOf(t)).length > 1 && (
                <button onClick={exportZip} disabled={working} className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: ROSE, color: "#fff" }}>
                  <FileArchive size={15} />All as ZIP
                </button>
              )}
              <button onClick={() => takes.filter(t => finalOf(t)).forEach((t, i) => setTimeout(() => exportTake(t), i * 400))} disabled={working}
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border disabled:opacity-40" style={{ borderColor: ROSE, color: ROSE }}>
                <Download size={15} />{takes.filter(t => finalOf(t)).length > 1 ? "Each as WAV" : "Download WAV"}
              </button>
            </div>
          )}
        </Card>

        {busy && (
          <div className="mb-4 rounded-xl p-3 flex items-center gap-3 sticky top-2 z-30" style={{ backgroundColor: "var(--surface)", border: `1px solid ${ROSE}55` }} role="status" aria-live="polite">
            <Loader2 size={16} className="animate-spin shrink-0" style={{ color: ROSE }} />
            <span className="text-sm flex-1 min-w-0 truncate">{busy.take && <span className="font-semibold">{busy.take} · </span>}{busy.label}</span>
            <div className="w-28 sm:w-40 h-1.5 rounded-full overflow-hidden shrink-0" style={{ backgroundColor: "var(--card)" }}>
              <div className="h-full rounded-full transition-[width]" style={{ width: `${Math.round(busy.pct * 100)}%`, backgroundColor: ROSE }} />
            </div>
          </div>
        )}
        {restoring && (
          <p className="mb-4 text-xs rounded-xl px-3 py-2" style={{ backgroundColor: `${ROSE}14`, color: "var(--text)" }}>
            Restoring your saved session — {restoreTodo < takes.length ? `${takes.length - restoreTodo} take${takes.length - restoreTodo === 1 ? "" : "s"} picked up from this computer; ` : ""}the engines are re-making {restoreTodo === 1 ? "1 take" : `${restoreTodo} takes`} with your hand edits{restoreTodo < takes.length ? " (changed since, or new on this computer)" : ""}. This takes a few seconds per take.
          </p>
        )}
        {error && <p className="mb-4 text-sm" style={{ color: BAD }} role="alert">{error}</p>}

        {/* 3 · editor for the selected take */}
        {sel && (
          <div id="editor" className="scroll-mt-4">
            <div className="flex items-center gap-2 mb-3 min-w-0">
              <h2 className="text-lg font-bold shrink-0">3 · Check & fine-tune</h2>
              <span className="text-sm truncate" style={{ color: ROSE }}>{sel.name}</span>
              <span className="text-[11px] px-1.5 py-0.5 rounded shrink-0" style={{ backgroundColor: "var(--card)", color: "var(--text-muted)" }}>{ROLE_LABEL[sel.role]}</span>
            </div>
            <div role="tablist" aria-label="Surgeon" className="grid grid-cols-2 gap-2 mb-4">
              {([["timing", "Timing Surgeon", "Time & placement", Clock3, !!sel.timed], ["pitch", "Pitch Surgeon", "Notes & tuning", Music4, !!sel.tuned]] as const).map(([id, t, s, Icon, ok]) => (
                <button key={id} role="tab" aria-selected={tab === id} onClick={() => { stop(); setTab(id); }}
                  className="rounded-2xl p-3 sm:p-4 text-left flex items-center gap-3 border-2 transition"
                  style={tab === id ? { borderColor: ROSE, backgroundColor: `${ROSE}14` } : { borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
                  <Icon size={22} style={{ color: tab === id ? ROSE : "var(--text-muted)" }} className="shrink-0" />
                  <span className="min-w-0"><span className="block font-bold text-sm sm:text-base">{t}</span><span className="block text-xs truncate" style={{ color: "var(--text-muted)" }}>{s}</span></span>
                  {ok && <Check size={16} className="ml-auto shrink-0" style={{ color: GOOD }} />}
                </button>
              ))}
            </div>
            <Stepper steps={tab === "timing"
              ? [{ label: "Engine pass", done: !!sel.timed, active: !sel.timed }, { label: "Analysis", done: !!sel.tAfter, active: false }, { label: "Fine-tune", done: sel.anchors.some(a => a.manual) && !sel.tDirty, active: sel.tDirty }, { label: "Export", done: false, active: !!sel.timed && !sel.tDirty }]
              : [{ label: "Engine pass", done: !!sel.tuned, active: !sel.tuned }, { label: "Analysis", done: !!sel.pAfter, active: false }, { label: "Fine-tune", done: sel.notes.some(n => n.shift || n.bypass || n.amount != null) && !sel.pDirty, active: sel.pDirty }, { label: "Export", done: false, active: !!sel.tuned && !sel.pDirty }]} />

            {/* ─── TIMING ─── */}
            {tab === "timing" && (
              <div className="flex flex-col gap-4">
                <Card>
                  <h3 className="text-base font-bold mb-3">Settings for this take</h3>
                  <div className="grid lg:grid-cols-2 gap-5">
                    <div className="flex flex-col gap-4">
                      <div>
                        <p className="text-xs font-semibold mb-1.5">Line it up with</p>
                        <Chips label="Timing reference" value={refKindOf(sel, song)} onChange={v => patch(sel.id, { timingRef: v })}
                          options={(["refvocal", "guide", "lead", "grid"] as TimingRefKind[]).filter(k => available(sel, song)[k] || (k === "refvocal" && !!reference && refHasSinger && !song)).map(k => ({ id: k, label: TIMING_REF_LABEL[k] }))} />
                      </div>
                      {refKindOf(sel, song) === "grid" && (
                        <div>
                          <p className="text-xs font-semibold mb-1.5">Snap to</p>
                          <Chips label="Grid subdivision" value={sel.tset.sub} onChange={v => changeTset({ sub: v })} options={SUBDIVISIONS.map(s => ({ id: s, label: s }))} />
                        </div>
                      )}
                      <label className="flex items-start gap-2 text-xs cursor-pointer">
                        <input type="checkbox" checked={sel.autoSlip} onChange={e => { patch(sel.id, { autoSlip: e.target.checked }); remember({ ...defaults, autoSlip: e.target.checked }); }} style={{ accentColor: ROSE }} className="mt-0.5" />
                        <span><span className="font-semibold">Fix overall placement</span><span style={{ color: "var(--text-muted)" }}> — if the whole take sits early or late, slide it into place first.</span></span>
                      </label>
                    </div>
                    <div className="flex flex-col gap-4">
                      <Slider label="Strength" value={sel.tset.strength} min={0} max={1} step={0.05} onChange={v => changeTset({ strength: v })} display={pct(sel.tset.strength)} hint="100% lands every word exactly; 70–90% keeps some human feel." />
                      <Slider label="Catch window" value={sel.tset.windowMs} min={20} max={250} step={5} onChange={v => changeTset({ windowMs: v })} display={`±${sel.tset.windowMs} ms`} hint="Words further off than this are left alone." />
                    </div>
                  </div>
                  <button onClick={() => rerun(sel, "timing")} disabled={working} className="mt-4 flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border disabled:opacity-40" style={{ borderColor: ROSE, color: ROSE }}>
                    <Wand2 size={15} />{sel.timed ? "Re-run timing for this take" : "Run timing for this take"}
                  </button>
                  {sel.tuned && <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>Re-running timing clears this take’s tuning — run the Pitch Surgeon again after.</p>}
                </Card>

                {sel.tplan && sel.timed && tStats?.after && (
                  <>
                    <div className="grid lg:grid-cols-2 gap-4">
                      <Card>
                        <h3 className="text-base font-bold mb-3">Analysis</h3>
                        <BeforeAfter title={`Timing tightness · ${sel.tplan.spec.kind === "grid" ? `${sel.tset.sub} grid at ${song?.grid?.bpm} BPM` : `against the ${TIMING_REF_LABEL[refKindOf(sel, song)].toLowerCase()}`}`}
                          before={timingScore(tStats.before)} after={timingScore(tStats.after)} stale={sel.tDirty}
                          rows={[
                            { label: "Words found", b: String(tStats.before.count), a: String(tStats.after.count), better: null },
                            { label: "Typical offset", b: `${tStats.before.medianAbsMs.toFixed(1)} ms`, a: `${tStats.after.medianAbsMs.toFixed(1)} ms`, better: tStats.after.medianAbsMs <= tStats.before.medianAbsMs },
                            { label: "Within ±20 ms", b: pct(tStats.before.within20), a: pct(tStats.after.within20), better: tStats.after.within20 >= tStats.before.within20 },
                            { label: "Within ±35 ms", b: pct(tStats.before.within35), a: pct(tStats.after.within35), better: tStats.after.within35 >= tStats.before.within35 },
                            { label: "Overall placement", b: Math.abs(tStats.before.placementMs) < 1 ? "on time" : `${fmtMs(tStats.before.placementMs)} ${tStats.before.placementMs > 0 ? "late" : "early"}`, a: Math.abs(tStats.after.placementMs) < 1 ? "on time" : `${fmtMs(tStats.after.placementMs)} ${tStats.after.placementMs > 0 ? "late" : "early"}`, better: Math.abs(tStats.after.placementMs) <= Math.abs(tStats.before.placementMs) },
                          ]} />
                      </Card>
                      <Card>
                        <h3 className="text-base font-bold mb-1">Where the words land</h3>
                        <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>How early (−) or late (+) each word starts, in ms. Green band = ±20 ms.</p>
                        <OffsetHistogram before={tStats.before.offsets} after={sel.tDirty ? null : tStats.after.offsets} />
                        <Legend items={[{ color: ORIG, label: "Before" }, { color: ROSE, label: "After" }]} />
                        {sel.tset.slipMs !== 0 && <p className="text-xs mt-3">Whole take moved <span className="font-mono" style={{ color: ROSE }}>{fmtMs(sel.tset.slipMs)}</span> ({sel.tset.slipMs > 0 ? "later" : "earlier"}) first.</p>}
                      </Card>
                    </div>
                    <Card>
                      <div className="flex flex-wrap items-center gap-2 mb-3">
                        <h3 className="text-base font-bold mr-auto">Fine-tune by hand</h3>
                        <div role="radiogroup" aria-label="Edit mode" className="flex rounded-lg overflow-hidden border" style={{ borderColor: "var(--border)" }}>
                          {([[false, MousePointer2, "Words"], [true, BetweenHorizontalStart, "Section"]] as const).map(([v, Icon, label]) => (
                            <button key={label} role="radio" aria-checked={secMode === v} onClick={() => { setSecMode(v); if (!v) { setSection(null); setPendingMs(0); } }}
                              className="h-8 px-2.5 text-xs font-semibold flex items-center gap-1.5" style={secMode === v ? { backgroundColor: `${v ? SEL : ROSE}22`, color: v ? SEL : ROSE } : { color: "var(--text-muted)" }}>
                              <Icon size={13} />{label}
                            </button>
                          ))}
                        </div>
                        {laneSelect}
                        <button onClick={() => applyTiming()} disabled={!sel.tDirty || working} className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: ROSE, color: "#fff" }}><Wand2 size={15} />Apply changes</button>
                      </div>
                      <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
                        Each line is a word, coloured by how far off it was (<span style={{ color: GOOD }}>≤20 ms</span>, <span style={{ color: WARN }}>≤40</span>, <span style={{ color: BAD }}>more</span>). The top lane is what you line up to; below it the take as sung, then the fixed take. Drag a pink handle to move a word<span className="sm:hidden">; long-press to hear that spot.</span><span className="hidden sm:inline">, or select it and use ←/→ (Shift ±1 ms, Alt ±10 ms), S to snap, Delete to leave as sung. Double-click to hear that spot.</span>
                      </p>
                      <TimingEditor duration={sel.buf.duration} sr={sel.buf.sampleRate} original={sel.buf.getChannelData(0)} fixed={sel.timed.getChannelData(0)} refLane={refLane}
                        grid={sel.tplan.spec.kind === "grid" ? song?.grid ?? null : null} sub={sel.tset.sub}
                        anchors={shownAnchors(sel)} selected={tSel} onSelect={id => { setTSel(id); const a = id == null ? null : shownAnchors(sel)[id]; if (a) setCue((a.enabled ? Math.min(a.src, a.target) : a.src) - PRE_WORD); }} onMove={(id, t) => editAnchor(id, { target: t - offOf(id), enabled: true, manual: true })}
                        onNudge={(id, ms) => { const a = sel.anchors[id]; if (a) editAnchor(id, { target: a.target + ms / 1000, enabled: true, manual: true }); }}
                        onSnap={id => { const a = sel.anchors[id]; if (a) editAnchor(id, { target: a.ref - offOf(id), enabled: true, manual: true }); }}
                        onToggle={(id, en) => { const a = sel.anchors[id]; if (a) editAnchor(id, { enabled: en, manual: true, target: en ? a.target : a.src + sel.tset.slipMs / 1000 }); }}
                        onAudition={audition} onSeek={seek} view={tView} onView={setTView} getPos={getPos} playing={!!playing} follow={follow} onFollow={setFollow}
                        sectionMode={secMode} section={section} pendingMs={pendingMs} onSection={r => { setSection(r); if (r) { setSecMode(true); setCue(r.a - PRE_SECTION); } }} onPending={setPendingMs} onApplySection={applySection} moves={movesShown(sel)} />
                      {secMode && (
                        <div className="rounded-xl p-3 sm:p-4 mt-3 border" style={{ borderColor: `${SEL}66`, backgroundColor: `${SEL}0d` }}>
                          {!section ? (
                            <p className="text-xs" style={{ color: "var(--text-muted)" }}>Drag across the take to mark a section from A to B (on a computer, Shift + drag works in Words mode too).</p>
                          ) : (
                            <>
                              <div className="flex flex-wrap items-center gap-2 mb-3">
                                <p className="text-sm font-bold mr-auto">Section <span className="font-mono text-xs font-normal" style={{ color: "var(--text-muted)" }}>A {fmtTime(section.a)} → B {fmtTime(section.b)} · {(section.b - section.a).toFixed(2)} s</span></p>
                                <button onClick={() => audition(Math.max(0, section.a - PRE_SECTION))} className="h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)" }}><Play size={12} />Hear it</button>
                                <button onClick={() => { setSection(null); setPendingMs(0); }} className="h-8 w-8 rounded-lg border flex items-center justify-center" style={{ borderColor: "var(--border)" }} aria-label="Clear the section"><X size={14} /></button>
                              </div>
                              <div role="radiogroup" aria-label="How the section moves" className="grid sm:grid-cols-2 gap-2 mb-3">
                                {([["detached", Unlink2, "Move detached", "Only the section moves. Left and right stay exactly the same; the gap it leaves is silent."], ["glued", Link2, "Move glued", "The section moves and a short stretch either side bends with it. Best in tight spots."]] as const).map(([k, Icon, label, hint]) => (
                                  <button key={k} role="radio" aria-checked={secKind === k} onClick={() => setSecKind(k)} className="text-left rounded-lg border p-2.5"
                                    style={{ borderColor: secKind === k ? SEL : "var(--border)", backgroundColor: secKind === k ? `${SEL}1a` : undefined }}>
                                    <span className="flex items-center gap-1.5 text-xs font-bold" style={{ color: secKind === k ? SEL : undefined }}><Icon size={13} />{label}</span>
                                    <span className="block text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>{hint}</span>
                                  </button>
                                ))}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs mr-1" style={{ color: "var(--text-muted)" }}>Move by</span>
                                {[-10, -1].map(d => <button key={d} onClick={() => setPendingMs(v => v + d)} className="h-9 px-2.5 rounded-lg text-xs font-mono border" style={{ borderColor: "var(--border)" }}>{d} ms</button>)}
                                <input type="number" value={pendingMs} onChange={e => setPendingMs(Math.max(-2000, Math.min(2000, Math.round(+e.target.value || 0))))} aria-label="Move by (ms)"
                                  className="h-9 w-20 rounded-lg border px-2 text-sm font-mono text-center" style={{ borderColor: SEL, backgroundColor: "var(--card)", color: "var(--text)" }} />
                                {[1, 10].map(d => <button key={d} onClick={() => setPendingMs(v => v + d)} className="h-9 px-2.5 rounded-lg text-xs font-mono border" style={{ borderColor: "var(--border)" }}>+{d} ms</button>)}
                                <button onClick={applySection} disabled={!pendingMs || working} className="h-9 px-4 rounded-lg text-sm font-semibold flex items-center gap-1.5 disabled:opacity-40 sm:ml-auto" style={{ backgroundColor: SEL, color: "#fff" }}>
                                  <BetweenHorizontalStart size={14} />Move section
                                </button>
                              </div>
                              <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>Drag inside the marked section, or use ←/→ (Shift ±10 ms), then Enter to move it. Esc clears.</p>
                              {tight && (
                                <p className="text-xs mt-2 flex flex-wrap items-center gap-2" style={{ color: WARN }}>
                                  <AlertTriangle size={13} />It would land on top of singing next to it.
                                  <button onClick={() => setSecKind("glued")} className="underline font-semibold">Use glued instead</button>
                                </p>
                              )}
                            </>
                          )}
                          {sel.moves.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-3 border-t" style={{ borderColor: "var(--border)" }}>
                              <span className="text-xs mr-1" style={{ color: "var(--text-muted)" }}>Moved sections</span>
                              {sel.moves.map(m => (
                                <span key={m.id} className="flex items-center gap-1 pl-2 pr-1 py-1 rounded-md text-[11px] font-mono" style={{ backgroundColor: `${m.mode === "glued" ? ROSE : WARN}1f`, color: m.mode === "glued" ? ROSE : WARN }}>
                                  {fmtTime(m.a)}–{fmtTime(m.b)} {m.ms > 0 ? "+" : ""}{m.ms} ms · {m.mode}
                                  <button onClick={() => removeMove(m.id)} disabled={working} className="w-5 h-5 rounded flex items-center justify-center" aria-label="Undo this section move"><X size={11} /></button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      
                      <div className="grid lg:grid-cols-2 gap-4 mt-5">
                        <div className="rounded-xl p-3 sm:p-4" style={{ backgroundColor: "var(--card)" }}>
                          <div className="flex items-center gap-2 mb-2">
                            <p className="text-sm font-bold mr-auto">{selA ? `Word ${selA.id + 1} of ${sel.anchors.length}` : "No word selected"}</p>
                            <button onClick={() => stepAnchor(-1)} className="w-8 h-8 rounded-lg border flex items-center justify-center" style={{ borderColor: "var(--border)" }} aria-label="Previous word"><ChevronLeft size={15} /></button>
                            <button onClick={() => stepAnchor(1)} className="w-8 h-8 rounded-lg border flex items-center justify-center" style={{ borderColor: "var(--border)" }} aria-label="Next word"><ChevronRight size={15} /></button>
                          </div>
                          {selA ? (
                            <>
                              <p className="text-xs font-mono mb-3" style={{ color: "var(--text-muted)" }}>sung {fmtTime(selA.src)} · was {fmtMs((selA.src - selA.ref) * 1000)} · now {fmtMs((selA.target - selA.ref) * 1000)}</p>
                              <div className="flex flex-wrap gap-1.5">
                                {[-10, -1, 1, 10].map(d => <button key={d} onClick={() => editAnchor(selA.id, { target: selA.target + d / 1000, enabled: true, manual: true })} className="px-2.5 py-1.5 rounded-lg text-xs font-mono border" style={{ borderColor: "var(--border)" }}>{d > 0 ? "+" : "−"}{Math.abs(d)} ms</button>)}
                                <button onClick={() => editAnchor(selA.id, { target: selA.ref, enabled: true, manual: true })} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: ROSE, color: ROSE }}><Magnet size={12} />Snap</button>
                                <button onClick={() => editAnchor(selA.id, { enabled: !selA.enabled, manual: true, target: selA.enabled ? selA.src + sel.tset.slipMs / 1000 : selA.target })} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: "var(--border)" }}><Power size={12} />{selA.enabled ? "Leave as sung" : "Fix this word"}</button>
                                <button onClick={() => resetAnchor(selA.id)} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: "var(--border)" }}><RotateCcw size={12} />Engine’s choice</button>
                              </div>
                            </>
                          ) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>Click a handle in the editor, or step through the words.</p>}
                        </div>
                        <div className="rounded-xl p-3 sm:p-4 flex flex-col gap-3" style={{ backgroundColor: "var(--card)" }}>
                          <Slider label="Overall placement" value={sel.tset.slipMs} min={-150} max={150} step={1} onChange={v => changeTset({ slipMs: v })} display={fmtMs(sel.tset.slipMs)} hint="Slides the whole take; words are tightened on top." />
                          <div className="flex flex-wrap gap-2 text-xs">
                            <span className="px-2 py-1 rounded-md" style={{ backgroundColor: "var(--surface)" }}>{sel.anchors.filter(a => a.enabled).length} fixed</span>
                            <span className="px-2 py-1 rounded-md" style={{ backgroundColor: "var(--surface)" }}>{sel.anchors.filter(a => !a.enabled && !a.manual).length} left as sung</span>
                            <span className="px-2 py-1 rounded-md" style={{ backgroundColor: "var(--surface)" }}>{sel.anchors.filter(a => a.manual).length} moved by hand</span>
                          </div>
                        </div>
                      </div>
                    </Card>
                  </>
                )}
              </div>
            )}

            {/* ─── PITCH ─── */}
            {tab === "pitch" && (
              <div className="flex flex-col gap-4">
                <Card>
                  <h3 className="text-base font-bold mb-3">Settings for this take</h3>
                  <div className="grid lg:grid-cols-2 gap-5">
                    <div className="flex flex-col gap-4">
                      <div>
                        <p className="text-xs font-semibold mb-1.5">Tune to</p>
                        <Chips label="Pitch target" value={pitchModeOf(sel, song)} onChange={v => patch(sel.id, { pitchMode: v })}
                          options={[...(song?.refTrack || (reference && refHasSinger && !song) ? [{ id: "melody" as const, label: "The reference singer's melody" }] : []), { id: "key" as const, label: keyNow ? `The key (${NOTES[keyNow.tonic]} ${SCALES[keyNow.scale].label.toLowerCase()})` : "The song's key" }]} />
                      </div>
                      <div>
                        <p className="text-xs font-semibold mb-1.5">Start from</p>
                        <Chips label="Pitch source" value={sel.pFromTimed ? "timed" : "original"} onChange={v => patch(sel.id, { pFromTimed: v === "timed" })}
                          options={[{ id: "timed", label: "The timing-fixed take" }, { id: "original", label: "The original take" }]} />
                      </div>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <Slider label="Amount" value={sel.tune.amount} min={0} max={1} step={0.05} onChange={v => changeTune({ amount: v })} display={pct(sel.tune.amount)} hint="How far each note is pulled." />
                      <Slider label="Retune speed" value={sel.tune.speedMs} min={0} max={200} step={5} onChange={v => changeTune({ speedMs: v })} display={sel.tune.speedMs === 0 ? "Instant" : `${sel.tune.speedMs} ms`} hint="0 = hard-tune; 30–80 ms = natural." />
                      <Slider label="Flatten vibrato" value={sel.tune.flatten} min={0} max={1} step={0.05} onChange={v => changeTune({ flatten: v })} display={pct(sel.tune.flatten)} hint="0% keeps the vibrato." />
                      <Slider label="Humanise" value={sel.tune.tolerance} min={0} max={30} step={1} onChange={v => changeTune({ tolerance: v })} display={`±${sel.tune.tolerance} c`} hint="Notes this close are left alone." />
                    </div>
                  </div>
                  <button onClick={() => rerun(sel, "pitch")} disabled={working} className="mt-4 flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border disabled:opacity-40" style={{ borderColor: ROSE, color: ROSE }}>
                    <Wand2 size={15} />{sel.tuned ? "Re-run pitch for this take" : "Run pitch for this take"}
                  </button>
                  {sel.pplan && <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>Re-running re-detects the notes and clears note edits. Key and target changes need a re-run.</p>}
                </Card>

                {sel.pplan && sel.tuned && pBefore && sel.pAfter && curve && (
                  <>
                    <div className="grid lg:grid-cols-2 gap-4">
                      <Card>
                        <h3 className="text-base font-bold mb-3">Analysis</h3>
                        <BeforeAfter title={`Pitch accuracy · ${sel.notes.length} notes${melodyNotes ? ` · ${melodyNotes} follow the reference singer` : keyNow ? ` · ${NOTES[keyNow.tonic]} ${SCALES[keyNow.scale].label.toLowerCase()}` : ""}`}
                          before={pitchScore(pBefore)} after={pitchScore(sel.pAfter)} stale={sel.pDirty}
                          rows={[
                            { label: "Average note off-pitch", b: `${pBefore.meanCents.toFixed(1)} c`, a: `${sel.pAfter.meanCents.toFixed(1)} c`, better: sel.pAfter.meanCents <= pBefore.meanCents },
                            { label: "Notes within ±15 c", b: pct(pBefore.notesIn15), a: pct(sel.pAfter.notesIn15), better: sel.pAfter.notesIn15 >= pBefore.notesIn15 },
                            { label: "Time within ±25 c", b: pct(pBefore.framesIn25), a: pct(sel.pAfter.framesIn25), better: sel.pAfter.framesIn25 >= pBefore.framesIn25 },
                          ]} />
                        <p className="text-[11px] mt-3" style={{ color: "var(--text-muted)" }}>“After” is re-measured from the rendered audio. 100 cents = one semitone.</p>
                      </Card>
                      <Card>
                        <h3 className="text-base font-bold mb-1">Notes to check</h3>
                        <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Furthest from their target {sel.pDirty ? "(before)" : "after tuning"}. Click to jump there.</p>
                        <div className="flex flex-col gap-1">
                          {worst.map(w => (
                            <button key={w.id} onClick={() => focusNote(w.id)} className="flex items-center gap-3 text-sm px-2 py-1.5 rounded-lg text-left" style={{ backgroundColor: pSel === w.id ? `${ROSE}1a` : "transparent" }}>
                              <span className="font-mono w-14 shrink-0" style={{ color: "var(--text-muted)" }}>{fmtTime(w.time)}</span>
                              <span className="font-semibold w-10 shrink-0">{noteName(w.target)}</span>
                              <span className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--card)" }}>
                                <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.abs(w.cents) * 2)}%`, backgroundColor: Math.abs(w.cents) <= 15 ? GOOD : Math.abs(w.cents) <= 30 ? WARN : BAD }} />
                              </span>
                              <span className="font-mono text-xs w-14 text-right shrink-0">{w.cents > 0 ? "+" : ""}{w.cents.toFixed(0)} c</span>
                            </button>
                          ))}
                        </div>
                      </Card>
                    </div>
                    <Card>
                      <div className="flex flex-wrap items-center gap-2 mb-3">
                        <h3 className="text-base font-bold mr-auto">Fine-tune by hand</h3>
                        {laneSelect}
                        <button onClick={applyPitch} disabled={!sel.pDirty || working} className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: ROSE, color: "#fff" }}><Wand2 size={15} />Apply changes</button>
                      </div>
                      <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>The top lane is the reference; the dotted blue line is the reference singer&rsquo;s melody. Pink blocks are the target notes, shaded rows are in the key. Drag a block up or down<span className="hidden sm:inline">, or select it and use ↑/↓, B to bypass, 0 to reset. Double-click to hear that spot</span>.</p>
                      <PitchEditor track={sel.pplan.track} planned={curve.out} after={sel.pDirty ? null : sel.afterTrack} refPitch={song?.refTrack ?? null} refLane={refLane}
                        notes={sel.notes} allowed={scaleNotes(keyNow?.tonic ?? 0, keyNow?.scale ?? "chromatic")}
                        selected={pSel} onSelect={id => { setPSel(id); const n = id == null ? null : sel.notes[id]; if (n) setCue(sel.pplan!.track.times[n.start] - PRE_WORD); }} onShift={(id, sh) => editNote(id, { shift: sh })}
                        onBypass={id => { const n = sel.notes[id]; if (n) editNote(id, { bypass: !n.bypass }); }} onReset={id => editNote(id, { shift: 0, bypass: false, amount: null })}
                        onAudition={audition} onSeek={seek} view={pView} onView={setPView} getPos={getPos} playing={!!playing} follow={follow} onFollow={setFollow} />
                      <Legend items={[{ color: ORIG, label: "As sung" }, { color: ROSE, label: "Corrected (plan)" }, { color: GOOD, label: "Measured result", dashed: true }]} />
                      
                      <div className="rounded-xl p-3 sm:p-4 mt-5" style={{ backgroundColor: "var(--card)" }}>
                        {selN ? (
                          <div className="grid md:grid-cols-2 gap-4 items-start">
                            <div>
                              <p className="text-sm font-bold">Note {selN.id + 1} · {noteName(selN.target + selN.shift)}{selN.source === "melody" && <span className="text-[11px] font-normal" style={{ color: REFC }}> · from the reference singer</span>}{selN.shift ? <span style={{ color: WARN }}> (moved {selN.shift > 0 ? "+" : ""}{selN.shift})</span> : null}</p>
                              <p className="text-xs font-mono mt-0.5 mb-3" style={{ color: "var(--text-muted)" }}>{fmtTime(sel.pplan.track.times[selN.start])} · {((selN.end - selN.start) * sel.pplan.track.hop).toFixed(2)} s · sung {((selN.sung - selN.target - selN.shift) * 100).toFixed(0)} c from target</p>
                              <div className="flex flex-wrap gap-1.5">
                                <button onClick={() => editNote(selN.id, { shift: Math.max(-12, selN.shift - 1) })} className="px-2.5 py-1.5 rounded-lg text-xs font-mono border" style={{ borderColor: "var(--border)" }}>−1 semitone</button>
                                <button onClick={() => editNote(selN.id, { shift: Math.min(12, selN.shift + 1) })} className="px-2.5 py-1.5 rounded-lg text-xs font-mono border" style={{ borderColor: "var(--border)" }}>+1 semitone</button>
                                <button onClick={() => editNote(selN.id, { bypass: !selN.bypass })} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: selN.bypass ? WARN : "var(--border)", color: selN.bypass ? WARN : undefined }}><Power size={12} />{selN.bypass ? "Bypassed — as sung" : "Leave as sung"}</button>
                                <button onClick={() => editNote(selN.id, { shift: 0, bypass: false, amount: null })} className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1" style={{ borderColor: "var(--border)" }}><RotateCcw size={12} />Engine’s choice</button>
                              </div>
                            </div>
                            <Slider label="Amount for this note" value={selN.amount ?? sel.tune.amount} min={0} max={1} step={0.05} onChange={v => editNote(selN.id, { amount: v })}
                              display={selN.amount == null ? `${pct(sel.tune.amount)} (global)` : pct(selN.amount)} hint="Pull this note less (or more) than the rest — good for slides and expressive notes." />
                          </div>
                        ) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>Click a note block to select it, or pick one from “Notes to check”.</p>}
                      </div>
                    </Card>
                  </>
                )}
              </div>
            )}

            {finalOf(sel) && (
              <Card className="flex flex-wrap items-center gap-3 mt-4">
                <div className="mr-auto min-w-0">
                  <h3 className="text-base font-bold">Export this take</h3>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>24-bit WAV, same length and start as the take{sel.tuned && sel.timed && sel.pFromTimed ? " — timing and pitch fixed" : sel.tuned ? " — pitch fixed" : " — timing fixed"}.</p>
                </div>
                <button onClick={() => exportTake(sel)} disabled={sel.tDirty || sel.pDirty || working} className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: ROSE, color: "#fff" }}>
                  <Download size={15} />{fileName(sel)}
                </button>
              </Card>
            )}
            {(sel.timed || sel.tuned) && transport}
          </div>
        )}
      </main>
    </div>
  );
}

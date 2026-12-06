"use client";

// src/app/projects/decoder/page.tsx
// Decoder — upload a mixed track, split it into stems (vocals, drums, bass,
// guitar, piano, other) with Nokashi's in-browser engine, save everything to
// Supabase as a "decoder" project, then play/pause and download each stem.
//
//   /projects/decoder               → decode a new track + list of decoded tracks
//   /projects/decoder?project=<id>  → open a saved decoded track
//
// Egress: decoding runs on the copy already in the browser (no download).
// Uploaded files go straight into the browser cache, so play and download
// come from memory/cache; Supabase is hit only on a cache miss (then cached).

import VersionTag from "@/components/VersionTag";
import { Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Upload, Play, Pause, Download, Loader2, AudioLines, Trash2, ArrowLeft, Plus, KeyboardMusic, FileMusic, Archive, FolderDown } from "lucide-react";
import Navbar from "@/components/Navbar";
import PianoRoll from "@/components/PianoRoll";
import { getCachedAudio } from "@/lib/audioCache";
import { supabase } from "@/lib/supabase";
import {
  STEM_ORDER, STEM_META,
  saveBlobAs, stemFileName, baseName, formatTime, formatBytes,
  createDecoderProject, updateDecoderProject, saveStem,
  listDecoderProjects, loadDecoderProject, loadSavedAudio, deleteDecoderProject,
  decodeForEngine, separateInBrowser, warmUpEngine, stopEngine,
  getStemNotes, analyseTrack, getCachedAnalysis, buildMidiFile, buildZip,
  type DecodeFormat, type DecoderProject, type DecoderProjectSummary, type StemKey, type EngineProgress,
  type SavedStem, type StemNotes, type TrackAnalysis, type ZipEntry,
} from "@/intelligence/decoder";

type Phase = "idle" | "uploading" | "decoding" | "saving" | "error";

const ACCENT = "#00B7FF";
const ORIGINAL_COLOR = "#E8E4DC";
const AUDIO_EXT = /\.(wav|mp3|flac|aiff?|aac|ogg|m4a)$/i;
const COI_RELOAD_FLAG = "nokashi-decoder-coi-reload";

// ─────────────────────────────────────────────────────────────────────────────
// One playable row. Audio is loaded lazily on first play.
// ─────────────────────────────────────────────────────────────────────────────
interface StemMidi {
  getNotes: (onProgress: (pct: number) => void) => Promise<StemNotes>;
  onDownloadMidi: () => Promise<void>;
  analysis: TrackAnalysis | null;
}

interface TrackRowProps {
  id: string;
  label: string;
  hint: string;
  color: string;
  size: number;
  isActive: boolean;
  onPlay: (id: string) => void;
  load: () => Promise<string>;
  onDownload: () => Promise<void>;
  midi?: StemMidi;
}

function IconButton({ onClick, label, color, active, busy, children }: {
  onClick: () => void; label: string; color: string; active?: boolean; busy?: boolean; children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex-shrink-0 w-9 h-9 rounded-lg border flex items-center justify-center transition-colors"
      style={{ borderColor: active ? color : "var(--border)", color: active ? color : "var(--text-muted)", backgroundColor: active ? `${color}14` : "transparent" }}
      onMouseEnter={e => { e.currentTarget.style.color = color; e.currentTarget.style.borderColor = color; }}
      onMouseLeave={e => { if (!active) { e.currentTarget.style.color = "var(--text-muted)"; e.currentTarget.style.borderColor = "var(--border)"; } }}
    >
      {busy ? <Loader2 size={15} className="animate-spin" /> : children}
    </button>
  );
}

function TrackRow({ id, label, hint, color, size, isActive, onPlay, load, onDownload, midi }: TrackRowProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const loadedRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<"" | "loading" | "downloading" | "midi">("");
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");
  const [rollOpen, setRollOpen] = useState(false);
  const [roll, setRoll] = useState<StemNotes | null>(null);
  const [rollPct, setRollPct] = useState<number | null>(null);

  // Only one row plays at a time.
  useEffect(() => {
    if (!isActive && audioRef.current && !audioRef.current.paused) audioRef.current.pause();
  }, [isActive]);

  // Smooth playhead for the piano roll while playing.
  useEffect(() => {
    if (!playing || !rollOpen) return;
    let raf = 0;
    const tick = () => { if (audioRef.current) setTime(audioRef.current.currentTime); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rollOpen]);

  const ensureLoaded = async () => {
    const el = audioRef.current;
    if (!el) return false;
    if (loadedRef.current) return true;
    setBusy("loading");
    try {
      el.src = await load();
      loadedRef.current = true;
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load audio");
      return false;
    } finally {
      setBusy("");
    }
  };

  const toggle = async () => {
    const el = audioRef.current;
    if (!el || busy) return;
    if (!el.paused) { el.pause(); return; }
    setError("");
    if (!(await ensureLoaded())) return;
    onPlay(id);
    el.play().catch(err => console.warn("[Decoder] play failed:", err));
  };

  const download = async () => {
    if (busy) return;
    setError("");
    setBusy("downloading");
    try { await onDownload(); }
    catch (e) { setError(e instanceof Error ? e.message : "Download failed"); }
    setBusy("");
  };

  const downloadMidi = async () => {
    if (!midi || busy) return;
    setError("");
    setBusy("midi");
    try { await midi.onDownloadMidi(); }
    catch (e) { setError(e instanceof Error ? e.message : "MIDI export failed"); }
    setBusy("");
  };

  const loadRoll = async () => {
    if (!midi) return;
    setError("");
    setRollPct(0);
    try {
      setRoll(await midi.getNotes(p => setRollPct(p)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read the notes");
      setRollOpen(false);
    }
    setRollPct(null);
  };

  // Open ↔ close. Loading (first time only) carries on in the background if closed.
  const toggleRoll = () => {
    if (rollOpen) { setRollOpen(false); return; }
    setRollOpen(true);
    if (!roll && rollPct === null) loadRoll();
  };

  const seekTo = async (sec: number) => {
    const el = audioRef.current;
    if (!el || !(await ensureLoaded())) return;
    el.currentTime = sec;
    setTime(sec);
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = audioRef.current;
    if (!el || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    el.currentTime = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1) * duration;
  };

  const pct = duration ? (time / duration) * 100 : 0;

  return (
    <div
      className="rounded-xl px-3 md:px-4 py-3"
      style={{ backgroundColor: "var(--surface)", border: `1px solid ${isActive && playing ? color : "var(--border)"}` }}
    >
      <audio
        ref={audioRef}
        preload="auto"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setTime(0); }}
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={e => setDuration(e.currentTarget.duration)}
      />

      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 md:gap-3">
        <button
          onClick={toggle}
          aria-label={playing ? `Pause ${label}` : `Play ${label}`}
          className="flex-shrink-0 w-10 h-10 rounded-full flex items-center justify-center transition-transform active:scale-95"
          style={{ backgroundColor: color, color: "#0A0A0A" }}
        >
          {busy === "loading" ? <Loader2 size={16} className="animate-spin" />
            : playing ? <Pause size={16} fill="currentColor" />
            : <Play size={16} fill="currentColor" className="ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0 basis-[calc(100%-3.5rem)] sm:basis-auto ml-1">
          <div className="flex items-baseline justify-between gap-2 mb-1.5">
            <div className="min-w-0 truncate">
              <span className="text-sm font-semibold" style={{ color: "var(--text)" }}>{label}</span>
              <span className="hidden sm:inline text-xs ml-2" style={{ color: error ? "#FF6B4A" : "var(--text-muted)" }}>
                {error || hint}
              </span>
            </div>
            <span className="text-xs tabular-nums flex-shrink-0" style={{ color: "var(--text-muted)" }}>
              {duration ? `${formatTime(time)} / ${formatTime(duration)}` : formatBytes(size)}
            </span>
          </div>
          <div onClick={seek} className="h-1.5 rounded-full cursor-pointer overflow-hidden" style={{ backgroundColor: "var(--card)" }}>
            <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
          </div>
        </div>

        <div className="flex items-center gap-2 ml-auto sm:ml-0 pl-12 sm:pl-0">
        {midi && (
          <>
            <IconButton onClick={toggleRoll} label={`Piano roll for ${label}`} color={color} active={rollOpen} busy={rollPct !== null}>
              <KeyboardMusic size={15} />
            </IconButton>
            <IconButton onClick={downloadMidi} label={`Download ${label} as MIDI`} color={color} busy={busy === "midi"}>
              <FileMusic size={15} />
            </IconButton>
          </>
        )}
        <IconButton onClick={download} label={`Download ${label} audio`} color={color} busy={busy === "downloading"}>
          <Download size={15} />
        </IconButton>
        </div>
      </div>

      {rollOpen && (
        <div className="mt-3">
          {roll ? (
            <PianoRoll
              notes={roll.notes}
              duration={duration || roll.duration}
              currentTime={time}
              color={color}
              drums={roll.drums}
              bpm={midi?.analysis?.bpm}
              musicalKey={midi?.analysis?.key}
              scale={midi?.analysis?.scale}
              onSeek={seekTo}
              onClose={() => setRollOpen(false)}
            />
          ) : (
            <div className="flex items-center gap-2 text-xs px-1 py-3" style={{ color: "var(--text-muted)" }}>
              <Loader2 size={14} className="animate-spin" style={{ color }} />
              Reading the notes{rollPct ? ` — ${rollPct}%` : "..."} (first time only, then it&apos;s saved on this device)
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FormatPicker({ value, onChange }: { value: DecodeFormat; onChange: (f: DecodeFormat) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs" style={{ color: "var(--text-muted)" }}>Stem format</span>
      {(["mp3", "wav"] as DecodeFormat[]).map(f => (
        <button
          key={f}
          onClick={() => onChange(f)}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors"
          style={{
            borderColor: value === f ? ACCENT : "var(--border)",
            color: value === f ? ACCENT : "var(--text-muted)",
            backgroundColor: value === f ? `${ACCENT}14` : "transparent",
          }}
        >
          {f === "mp3" ? "MP3 320" : "WAV"}
        </button>
      ))}
    </div>
  );
}

const Spinner = () => (
  <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: "var(--background)", color: "var(--text-muted)" }}>
    <Loader2 className="animate-spin" size={20} />
  </div>
);

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────
// Phones (iPhone, Android): splitting loads a ~136 MB AI model and holds the whole song in
// memory. It works on recent phones, but the browser may stop the page if it's sent to the
// background or the phone runs low on memory, so say so up front.
const subscribeNone = () => () => {};
function PhoneNote() {
  const phone = useSyncExternalStore(subscribeNone, () => window.matchMedia("(pointer: coarse) and (max-width: 900px)").matches, () => false);
  if (!phone) return null;
  return (
    <p className="text-xs rounded-xl border px-3 py-2.5" style={{ borderColor: `${ACCENT}55`, background: `${ACCENT}10`, color: "var(--text-muted)" }}>
      <b style={{ color: "var(--text)" }}>On a phone?</b> DeMixing runs on your device: the first time it downloads a 136 MB AI model (use Wi-Fi),
      and a 4-minute song takes several minutes. Keep this screen open and unlocked until it finishes — switching apps can stop it.
      Songs under 6 minutes work best; a computer is faster.
    </p>
  );
}

export default function DecoderPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <DecoderInner />
    </Suspense>
  );
}

function DecoderInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = searchParams.get("project");

  // DeMixer is open to every signed-in user (all plans). It runs in the browser, so it
  // costs no server time; uploads still count toward each plan's storage and egress.
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      setUserId(user.id);
    })();
  }, [router]);

  // ── Audio already in memory, keyed by storage path ──────────────────────────
  const audioRef = useRef(new Map<string, { blob: Blob; url: string }>());
  useEffect(() => {
    const map = audioRef.current;
    return () => { map.forEach(a => URL.revokeObjectURL(a.url)); map.clear(); };
  }, []);

  const primeAudio = (path: string, blob: Blob) => {
    if (!audioRef.current.has(path)) audioRef.current.set(path, { blob, url: URL.createObjectURL(blob) });
  };

  const getAudio = async (path: string, pid: string) => {
    const hit = audioRef.current.get(path);
    if (hit) return hit;
    const blob = await loadSavedAudio(path, pid); // browser cache → Supabase on miss
    const entry = { blob, url: URL.createObjectURL(blob) };
    audioRef.current.set(path, entry);
    return entry;
  };

  // ── Library + open project ──────────────────────────────────────────────────
  const [library, setLibrary] = useState<DecoderProjectSummary[]>([]);
  const [project, setProject] = useState<DecoderProject | null>(null);
  const [projectLoading, setProjectLoading] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [analysis, setAnalysis] = useState<TrackAnalysis | null>(null);
  const [includeMidi, setIncludeMidi] = useState(true);
  const [bulkMsg, setBulkMsg] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  const refreshLibrary = useCallback(async () => {
    if (userId) setLibrary(await listDecoderProjects(userId));
  }, [userId]);

  useEffect(() => { refreshLibrary(); }, [refreshLibrary]);

  const openProject = useCallback(async (pid: string) => {
    setProjectLoading(true);
    const p = await loadDecoderProject(pid);
    setProject(p);
    setNotFound(!p);
    setProjectLoading(false);
  }, []);

  useEffect(() => {
    if (!userId) return;
    if (projectId) openProject(projectId);
    else { setProject(null); setNotFound(false); }
  }, [userId, projectId, openProject]);

  // Tempo + key of the original (our own ears engines). Cached per device.
  const ensureAnalysis = async (p: DecoderProject): Promise<TrackAnalysis | null> => {
    if (!p.original) return null;
    const known = getCachedAnalysis(p.original.path);
    if (known) { setAnalysis(known); return known; }
    const a = await analyseTrack(p.original.path, (await getAudio(p.original.path, p.id)).blob);
    setAnalysis(a);
    return a;
  };

  // On open: show key/BPM straight away if the original is already on this
  // device (no download just to analyse).
  useEffect(() => {
    setAnalysis(null);
    if (!project?.original) return;
    const path = project.original.path;
    let cancelled = false;
    (async () => {
      const known = getCachedAnalysis(path);
      if (known) { if (!cancelled) setAnalysis(known); return; }
      let blob = audioRef.current.get(path)?.blob ?? null;
      if (!blob) {
        blob = await getCachedAudio(path);
        if (blob) primeAudio(path, blob);
      }
      if (!blob || cancelled) return;
      const a = await analyseTrack(path, blob);
      if (!cancelled) setAnalysis(a);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  const stemNotes = (p: DecoderProject, s: SavedStem, onProgress?: (pct: number) => void) =>
    getStemNotes(s.key, s.path, async () => (await getAudio(s.path, p.id)).blob, onProgress);

  const stemMidi = (p: DecoderProject, s: SavedStem) => ({
    analysis,
    getNotes: (onProgress: (pct: number) => void) => stemNotes(p, s, onProgress),
    onDownloadMidi: async () => {
      const [notes, a] = await Promise.all([stemNotes(p, s), ensureAnalysis(p)]);
      const label = STEM_META[s.key].label;
      saveBlobAs(buildMidiFile([{ name: label, key: s.key, notes: notes.notes }], a), `${p.name} - ${label}.mid`);
    },
  });

  /** Every file for "Download all" / ZIP — audio from memory/cache, MIDI on this device. */
  const collectFiles = async (p: DecoderProject): Promise<ZipEntry[]> => {
    const files: ZipEntry[] = [];
    if (p.original) {
      setBulkMsg("Gathering the original...");
      files.push({ name: p.original.fileName, data: (await getAudio(p.original.path, p.id)).blob });
    }
    for (let i = 0; i < p.stems.length; i++) {
      const s = p.stems[i];
      setBulkMsg(`Gathering ${STEM_META[s.key].label} (${i + 1}/${p.stems.length})...`);
      files.push({ name: stemFileName(p.name, s.key, s.path.endsWith(".wav") ? "wav" : "mp3"), data: (await getAudio(s.path, p.id)).blob });
    }
    if (includeMidi && p.stems.length) {
      const a = await ensureAnalysis(p);
      const tracks = [];
      for (let i = 0; i < p.stems.length; i++) {
        const s = p.stems[i];
        const label = STEM_META[s.key].label;
        const n = await stemNotes(p, s, pct => setBulkMsg(`Reading ${label} notes (${i + 1}/${p.stems.length}) — ${pct}%`));
        tracks.push({ name: label, key: s.key, notes: n.notes });
        files.push({ name: `${p.name} - ${label}.mid`, data: buildMidiFile([{ name: label, key: s.key, notes: n.notes }], a) });
      }
      files.push({ name: `${p.name} - All stems.mid`, data: buildMidiFile(tracks, a) });
    }
    return files;
  };

  const handleDownloadAll = async (p: DecoderProject) => {
    setBulkBusy(true); setErrorMsg("");
    try {
      const files = await collectFiles(p);
      for (let i = 0; i < files.length; i++) {
        setBulkMsg(`Saving ${i + 1} of ${files.length}...`);
        saveBlobAs(files[i].data, files[i].name);
        await new Promise(r => setTimeout(r, 450)); // browsers drop rapid-fire downloads
      }
      setBulkMsg(`Saved ${files.length} files. If only some arrived, allow multiple downloads for this site.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Download failed.");
      setBulkMsg("");
    }
    setBulkBusy(false);
  };

  const handleDownloadZip = async (p: DecoderProject) => {
    setBulkBusy(true); setErrorMsg("");
    try {
      const files = await collectFiles(p);
      setBulkMsg("Building the ZIP...");
      saveBlobAs(await buildZip(files), `${p.name} - Stems.zip`);
      setBulkMsg(`ZIP saved with ${files.length} files.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "ZIP failed.");
      setBulkMsg("");
    }
    setBulkBusy(false);
  };

  // ── Decode state ────────────────────────────────────────────────────────────
  const [phase, setPhase]         = useState<Phase>("idle");
  const [progress, setProgress]   = useState<number | null>(null); // 0–100 while decoding
  const [file, setFile]           = useState<File | null>(null);
  const [format, setFormat]       = useState<DecodeFormat>("mp3");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg]   = useState("");
  const [elapsed, setElapsed]     = useState(0);
  const [skipped, setSkipped]     = useState<StemKey[]>([]);
  const [activeId, setActiveId]   = useState<string | null>(null);
  const [dragOver, setDragOver]   = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting]   = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);
  useEffect(() => {
    cancelledRef.current = false;
    return () => { cancelledRef.current = true; stopEngine(); };
  }, []);

  // The engine uses every CPU core only on a "cross-origin isolated" page,
  // which needs a full page load of /projects/decoder (next.config.ts headers).
  // Arriving via in-app navigation skips that, so reload once. Browsers that
  // don't support it (Safari) just run on one core.
  useEffect(() => {
    if (window.crossOriginIsolated) { sessionStorage.removeItem(COI_RELOAD_FLAG); return; }
    if (!sessionStorage.getItem(COI_RELOAD_FLAG)) {
      sessionStorage.setItem(COI_RELOAD_FLAG, "1");
      window.location.reload();
    }
  }, []);

  const busy = phase === "uploading" || phase === "decoding" || phase === "saving";

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsed(0);
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
  }, [busy]);

  const pickFile = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    if (!f.type.startsWith("audio/") && !AUDIO_EXT.test(f.name)) {
      setErrorMsg("That doesn't look like an audio file. Use WAV, MP3, FLAC, AIFF, M4A or OGG.");
      return;
    }
    setErrorMsg(""); setPhase("idle"); setFile(f);
    warmUpEngine(); // start loading the model while the user picks a format
  };

  /** Split a track in the browser and save its stems. `source` is the audio already in memory. */
  const runDecode = async (uid: string, pid: string, source: Blob, trackName: string, fmt: DecodeFormat, originalPath: string) => {
    try {
      setPhase("decoding");
      setProgress(0);
      setStatusMsg("Reading the track...");
      await updateDecoderProject(pid, { status: "processing", processing_stage: "analysing", progress: 30, current_task: "DeMixing stems..." });

      const { left, right } = await decodeForEngine(source);
      if (cancelledRef.current) return;

      const started = Date.now();
      const stems = await separateInBrowser(left, right, fmt, (p: EngineProgress) => {
        if (p.stage === "model") {
          if (p.cached) setStatusMsg("Loading the separation engine...");
          else setStatusMsg(`Downloading the separation engine (one time only): ${formatBytes(p.done)}${p.total ? ` of ${formatBytes(p.total)}` : ""}`);
          setProgress(p.total ? Math.round((p.done / p.total) * 100) : null);
        } else if (p.stage === "ready") {
          setStatusMsg("Starting separation...");
          setProgress(0);
        } else {
          const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
          let eta = "";
          if (p.done > 0 && p.done < p.total) {
            const left = ((Date.now() - started) / p.done) * (p.total - p.done) / 1000;
            eta = ` · about ${formatTime(left)} left`;
          }
          setStatusMsg(`Separating vocals, drums, bass, guitar, piano and other — ${pct}%${eta}`);
          setProgress(pct);
        }
      });
      if (cancelledRef.current) return;

      // Save the stems that have sound; skip the silent ones.
      setPhase("saving");
      setProgress(null);
      await updateDecoderProject(pid, { progress: 70, current_task: "Saving stems..." });
      const byKey = new Map(stems.map(s => [s.key, s]));
      const keys = STEM_ORDER.filter(k => byKey.has(k));
      const empty: StemKey[] = [];
      let saved = 0;
      for (let i = 0; i < keys.length; i++) {
        if (cancelledRef.current) return;
        const stem = byKey.get(keys[i])!;
        if (stem.silent) { empty.push(stem.key); continue; }
        setStatusMsg(`Saving ${STEM_META[stem.key].label} (${i + 1}/${keys.length})...`);
        const row = await saveStem(uid, pid, trackName, stem.key, stem.blob, fmt, saved);
        primeAudio(row.path, stem.blob); // already in memory — no download later
        saved++;
      }

      // Tempo + key from the original we already have in memory (our ears engines).
      setStatusMsg("Finding the key and tempo...");
      try { await analyseTrack(originalPath, source); } catch { /* optional extra */ }

      await updateDecoderProject(pid, {
        status: "completed", processing_stage: "completed", progress: 100,
        stem_count: saved, current_task: `DeMixed ${saved} stem${saved === 1 ? "" : "s"}`,
      });

      setSkipped(empty);
      setPhase("idle");
      setProgress(null);
      setStatusMsg("");
      setFile(null);
      await openProject(pid);
      router.replace(`/projects/decoder?project=${pid}`);
      refreshLibrary();
    } catch (err) {
      console.error("[Decoder] failed:", err);
      const msg = err instanceof Error ? err.message : "Something went wrong while decoding.";
      await updateDecoderProject(pid, { status: "processing", processing_stage: "error", current_task: msg.slice(0, 200) });
      setErrorMsg(msg);
      setPhase("error");
      setProgress(null);
      setFile(null);
      // Show the saved project, where "Decode" retries without re-uploading.
      await openProject(pid);
      router.replace(`/projects/decoder?project=${pid}`);
      refreshLibrary();
    }
  };

  /** New track: create the project, upload the original, then decode. */
  const handleDecode = async () => {
    if (!file || !userId) return;
    setErrorMsg(""); setSkipped([]);
    setPhase("uploading");
    setStatusMsg("Uploading your track...");
    try {
      const name = baseName(file.name);
      const { projectId: pid, originalPath } = await createDecoderProject(userId, file, name);
      primeAudio(originalPath, file);
      await runDecode(userId, pid, file, name, format, originalPath);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed.");
      setPhase("error");
    }
  };

  /** Saved project whose decode never finished — decode again without re-uploading. */
  const handleRetry = async () => {
    if (!project?.original || !userId) return;
    setErrorMsg(""); setSkipped([]);
    setPhase("decoding");
    setStatusMsg("Loading your track...");
    try {
      // Memory → browser cache → Supabase (only on a cache miss, then cached).
      const { blob } = await getAudio(project.original.path, project.id);
      await runDecode(userId, project.id, blob, project.name, format, project.original.path);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load the original track.");
      setPhase("error");
    }
  };

  const handleDelete = async () => {
    if (!project) return;
    setDeleting(true);
    try {
      await deleteDecoderProject(project);
      [project.original?.path, ...project.stems.map(s => s.path)].forEach(p => {
        const a = p ? audioRef.current.get(p) : undefined;
        if (a && p) { URL.revokeObjectURL(a.url); audioRef.current.delete(p); }
      });
      setConfirmDelete(false);
      router.replace("/projects/decoder");
      refreshLibrary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not delete this track.");
    }
    setDeleting(false);
  };

  const startNew = () => {
    setErrorMsg(""); setSkipped([]); setPhase("idle"); setFile(null); setConfirmDelete(false);
    router.push("/projects/decoder");
  };

  if (!userId) return <Spinner />;

  const projectFormat = project?.format ?? "mp3";

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <div className="relative z-50">
        <Navbar accentColor={ACCENT} />
      </div>

      {/* Fluid width: phone → tablet → laptop → wide desktop */}
      <main className="relative z-10 w-full max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8 md:py-12">
        {/* Header */}
        <div className="mb-6 md:mb-8">
          <div className="flex items-center gap-2 mb-2">
            <AudioLines size={22} style={{ color: ACCENT }} />
            <h1 className="text-2xl md:text-3xl xl:text-4xl font-bold">DeMixer <VersionTag id="decoder" className="ml-1" /></h1>
          </div>
          <p className="text-sm xl:text-base max-w-3xl" style={{ color: "var(--text-muted)" }}>
            Drop in a finished track and get every part back on its own: vocals, drums, bass, guitar, piano and the rest.
            It runs right here in your browser, and everything is saved to your projects and counts toward your storage.
          </p>
        </div>

        {/* Working */}
        {busy && (
          <div className="rounded-2xl px-4 sm:px-6 py-8 sm:py-10 text-center mb-6 max-w-3xl mx-auto" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
            <Loader2 size={28} className="animate-spin mx-auto mb-4" style={{ color: ACCENT }} />
            <p className="text-sm font-semibold mb-3">{statusMsg}</p>
            {progress !== null && (
              <div className="max-w-sm mx-auto h-1.5 rounded-full overflow-hidden mb-3" style={{ backgroundColor: "var(--card)" }}>
                <div className="h-full rounded-full transition-all" style={{ width: `${progress}%`, backgroundColor: ACCENT }} />
              </div>
            )}
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {formatTime(elapsed)} elapsed · runs on your device, so it takes a few minutes for a full song. Keep this tab open.
            </p>
          </div>
        )}

        {/* Error */}
        {errorMsg && !busy && (
          <div className="rounded-xl px-4 py-3 mb-6 text-sm" style={{ backgroundColor: "#FF6B4A14", border: "1px solid #FF6B4A55", color: "#FF6B4A" }}>
            {errorMsg}
          </div>
        )}

        {/* ── Saved project view ─────────────────────────────────────────── */}
        {projectId && !busy && (
          projectLoading && !project ? (
            <div className="py-16 flex justify-center"><Loader2 className="animate-spin" size={20} style={{ color: "var(--text-muted)" }} /></div>
          ) : notFound || !project ? (
            <div className="text-center py-16">
              <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>This DeMixed track couldn&apos;t be found.</p>
              <button onClick={startNew} className="text-sm font-semibold" style={{ color: ACCENT }}>DeMix a new track</button>
            </div>
          ) : (
            <div>
              <div className="flex flex-wrap items-start sm:items-center justify-between gap-3 mb-4">
                <div className="min-w-0 flex-1">
                  <button onClick={startNew} className="flex items-center gap-1 text-xs mb-2" style={{ color: "var(--text-muted)" }}>
                    <ArrowLeft size={13} /> All DeMixed tracks
                  </button>
                  <p className="text-lg md:text-xl xl:text-2xl font-semibold break-words">{project.name}</p>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                    {new Date(project.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                    {" · "}{project.stems.length} stem{project.stems.length === 1 ? "" : "s"} · {projectFormat.toUpperCase()}
                    {analysis?.key && ` · ${analysis.key} ${analysis.scale ?? ""}`}
                    {analysis?.bpm && ` · ${analysis.bpm} BPM`}
                  </p>
                </div>

                {confirmDelete ? (
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-xs" style={{ color: "var(--text-muted)" }}>Delete song and stems?</span>
                    <button onClick={handleDelete} disabled={deleting}
                      className="text-xs font-semibold px-3 py-2 rounded-lg disabled:opacity-50"
                      style={{ backgroundColor: "#FF6B4A", color: "#0A0A0A" }}>
                      {deleting ? "Deleting..." : "Delete"}
                    </button>
                    <button onClick={() => setConfirmDelete(false)} className="text-xs px-2 py-2" style={{ color: "var(--text-muted)" }}>Cancel</button>
                  </div>
                ) : (
                  <button onClick={() => setConfirmDelete(true)}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg border flex-shrink-0"
                    style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
                    <Trash2 size={13} /> Delete
                  </button>
                )}
              </div>

              {project.stems.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  <button
                    onClick={() => handleDownloadAll(project)}
                    disabled={bulkBusy}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg border disabled:opacity-50"
                    style={{ borderColor: "var(--border)", color: "var(--text)" }}
                  >
                    <FolderDown size={14} /> Download all
                  </button>
                  <button
                    onClick={() => handleDownloadZip(project)}
                    disabled={bulkBusy}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg disabled:opacity-50"
                    style={{ backgroundColor: ACCENT, color: "#0A0A0A" }}
                  >
                    <Archive size={14} /> Download all as ZIP
                  </button>
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none ml-1" style={{ color: "var(--text-muted)" }}>
                    <input type="checkbox" checked={includeMidi} onChange={e => setIncludeMidi(e.target.checked)} disabled={bulkBusy} />
                    Include MIDI files
                  </label>
                  {bulkMsg && (
                    <span className="flex items-center gap-1.5 text-xs w-full sm:w-auto sm:ml-auto" style={{ color: "var(--text-muted)" }}>
                      {bulkBusy && <Loader2 size={13} className="animate-spin" />} {bulkMsg}
                    </span>
                  )}
                </div>
              )}

              <div className="space-y-3">
                {project.original && (
                  <TrackRow
                    id="original" label="Original" hint={project.original.fileName} color={ORIGINAL_COLOR}
                    size={project.original.size} isActive={activeId === "original"} onPlay={setActiveId}
                    load={async () => (await getAudio(project.original!.path, project.id)).url}
                    onDownload={async () => {
                      const a = await getAudio(project.original!.path, project.id);
                      saveBlobAs(a.blob, project.original!.fileName);
                    }}
                  />
                )}
                {project.stems.map(s => (
                  <TrackRow
                    key={s.rowId}
                    id={s.rowId}
                    label={STEM_META[s.key].label}
                    hint={STEM_META[s.key].hint}
                    color={STEM_META[s.key].color}
                    size={s.size}
                    isActive={activeId === s.rowId}
                    onPlay={setActiveId}
                    load={async () => (await getAudio(s.path, project.id)).url}
                    onDownload={async () => {
                      const a = await getAudio(s.path, project.id);
                      saveBlobAs(a.blob, stemFileName(project.name, s.key, s.path.endsWith(".wav") ? "wav" : "mp3"));
                    }}
                    midi={stemMidi(project, s)}
                  />
                ))}
              </div>

              {skipped.length > 0 && (
                <p className="text-xs mt-4" style={{ color: "var(--text-muted)" }}>
                  Not in this track (silent, so not saved): {skipped.map(k => STEM_META[k].label).join(", ")}
                </p>
              )}

              {/* Decode never finished — offer to run it again on the saved original */}
              {project.stems.length === 0 && project.original && (
                <div className="mt-6 rounded-xl px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
                  <div>
                    <p className="text-sm font-semibold">This track hasn&apos;t been DeMixed yet</p>
                    <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                      {project.stage === "error" && project.currentTask ? `${project.currentTask.replace(/[.\s]*$/, "")}.` : "The last DeMix didn't finish."}{" "}Your original is saved, so there&apos;s no need to upload it again.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0">
                    <FormatPicker value={format} onChange={setFormat} />
                    <button onClick={handleRetry} className="button-text text-sm px-4 py-2 rounded-xl" style={{ backgroundColor: ACCENT, color: "#0A0A0A" }}>
                      DeMix
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        )}

        {/* ── New decode + library ───────────────────────────────────────── */}
        {!projectId && !busy && (
          <div className="grid gap-8 lg:gap-10 lg:grid-cols-5 items-start">
            <div className="lg:col-span-3">
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={e => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={e => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files); }}
              className="rounded-2xl border-2 border-dashed px-4 sm:px-6 py-10 sm:py-14 xl:py-20 text-center cursor-pointer transition-colors mb-4"
              style={{ borderColor: dragOver ? ACCENT : "var(--border)", backgroundColor: dragOver ? `${ACCENT}0D` : "var(--surface)" }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.wav,.mp3,.flac,.aif,.aiff,.m4a,.ogg"
                className="hidden"
                onChange={e => { pickFile(e.target.files); e.target.value = ""; }}
              />
              <Upload size={28} className="mx-auto mb-3" style={{ color: ACCENT }} />
              {file ? (
                <>
                  <p className="text-sm font-semibold break-all">{file.name}</p>
                  <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                    {formatBytes(file.size)} · click to choose a different track
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold">Drop a track here or click to browse</p>
                  <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>WAV, MP3, FLAC, AIFF, M4A or OGG</p>
                </>
              )}
            </div>

            <PhoneNote />

            {file && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <FormatPicker value={format} onChange={setFormat} />
                <button
                  onClick={handleDecode}
                  className="button-text text-sm px-6 py-3 sm:py-2.5 rounded-xl transition-opacity hover:opacity-90 w-full sm:w-auto"
                  style={{ backgroundColor: ACCENT, color: "#0A0A0A" }}
                >
                  DeMix stems
                </button>
              </div>
            )}

            </div>

            {/* Library — beside the upload on large screens, below it on phones/tablets */}
            <div className="lg:col-span-2 lg:sticky lg:top-6">
              <h2 className="text-sm font-semibold mb-3" style={{ color: "var(--text-muted)" }}>
                Your DeMixed tracks {library.length > 0 && `(${library.length})`}
              </h2>
              {library.length === 0 ? (
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>Nothing DeMixed yet.</p>
              ) : (
                <div className="space-y-2 lg:max-h-[70vh] lg:overflow-y-auto lg:pr-1">
                  {library.map(p => {
                    const done = p.stage === "completed";
                    const failed = p.stage === "error";
                    const badge = done ? "#00C9A7" : failed ? "#FF6B4A" : "#F0A500";
                    return (
                      <button
                        key={p.id}
                        onClick={() => router.push(`/projects/decoder?project=${p.id}`)}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-colors"
                        style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}
                        onMouseEnter={e => (e.currentTarget.style.borderColor = ACCENT)}
                        onMouseLeave={e => (e.currentTarget.style.borderColor = "var(--border)")}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">{p.name}</p>
                          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                            {new Date(p.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                            {done && ` · ${p.stemCount} stem${p.stemCount === 1 ? "" : "s"}`}
                          </p>
                        </div>
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full flex-shrink-0"
                          style={{ backgroundColor: `${badge}20`, color: badge, border: `1px solid ${badge}40` }}>
                          {done ? "DeMixed" : failed ? "Failed" : "Not finished"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {projectId && !busy && project && (
          <button onClick={startNew} className="mt-10 flex items-center gap-1.5 text-xs font-semibold" style={{ color: ACCENT }}>
            <Plus size={14} /> DeMix another track
          </button>
        )}
      </main>
    </div>
  );
}

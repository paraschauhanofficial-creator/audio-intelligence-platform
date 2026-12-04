"use client";
/**
 * Project page — src/app/projects/[id]/page.tsx
 *
 * Shows one project: the processing pipeline (analysis → mastering run right
 * here in the browser), before/after A/B player, measurements, spectrum,
 * stereo, files and downloads.
 *
 * Egress: every upload is written to the browser cache when it's uploaded, so
 * analysis, mastering, playback and downloads read it from this device. The
 * network is only used on a cache miss (another device / cleared cache), and
 * then it's logged against the playback budget and cached.
 */
import { useEffect, useRef, useState } from "react";
import {
  Trash2, Plus, Pencil, Check, X, Download, SlidersVertical, ChevronLeft, Clock, FileAudio, Music2, Waves, Activity,
  Gauge, Sparkles, Info, HardDriveDownload, Loader2, MonitorSmartphone,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useParams, useRouter } from "next/navigation";
import { analyzeAudio } from "@/intelligence/ears/audioAnalyzer";
import { auraMaster, encodeMp3 } from "@/intelligence/master/auraMaster";
import { saveBlobAs } from "@/intelligence/decoder/client";
import { makeAiSnapshot, freshState } from "@/intelligence/daw/session";
import { resolveGenre, GENRE_OPTIONS } from "@/intelligence/genre/profiles";
import Navbar from "@/components/Navbar";
import { fetchAndLogAudio, checkEgressBudget, checkUsageSlabsAndNotify, notifyEgressBlocked, notifyStorageBlocked } from "@/lib/usageTracking";
import { cacheFirst, setCachedAudio, hasCachedAudio, deleteCachedAudio } from "@/lib/audioCache";
import { Pipeline, Pill, Card, Compare, ABPlayer, MASTER_GOLD, type Step } from "@/components/project/ProjectParts";

type Live = { stage: "analysing" | "mastering" | "saving"; label: string; startedAt: number };
const STAGE_SPAN: Record<Live["stage"], [number, number, number]> = {
  // [from %, to %, typical seconds]
  analysing: [22, 45, 12],
  mastering: [50, 88, 25],
  saving: [88, 98, 8],
};

export default function ProjectPage() {
  const params = useParams();
  const router = useRouter();

  const [project, setProject] = useState<any>(null);
  const [missing, setMissing] = useState(false);   // deleted, someone else's, or a wrong link — don't show the loading skeleton forever
  const [files, setFiles] = useState<any[]>([]);
  const [daysRemaining, setDaysRemaining] = useState(0);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editGenre, setEditGenre] = useState("");
  const [editPrompt, setEditPrompt] = useState("");
  const [egressBlocked, setEgressBlocked] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [cachedMap, setCachedMap] = useState<Record<string, boolean>>({});
  const [downloading, setDownloading] = useState<string | null>(null);
  const analysisRunning = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const inputBg = "var(--card)";

  useEffect(() => { loadProject(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // tick while something runs (drives the progress estimate + elapsed time)
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [live]);

  // which files are already on this device (free to play)
  const masterPath: string | null = project?.master_file_path ?? null;
  const mixPath: string | null = files[0]?.file_path ?? null;
  useEffect(() => {
    let off = false;
    (async () => {
      const m: Record<string, boolean> = {};
      for (const p of [mixPath, masterPath]) if (p) m[p] = await hasCachedAudio(p);
      if (!off) setCachedMap(m);
    })();
    return () => { off = true; };
  }, [mixPath, masterPath]);

  /** Cache-first audio: this device → (budget check) → Supabase, then cached. */
  const loadAudio = async (filePath: string, reason: "waveform_load" | "master_waveform_load" | "preview_play" | "download"): Promise<Blob | null> => {
    const blob = await cacheFirst(filePath, async () => {
      const budget = await checkEgressBudget();
      if (!budget.allowed) { setEgressBlocked(true); notifyEgressBlocked(); return null; }
      const { data, error } = await supabase.storage.from("project-files").createSignedUrl(filePath, 600);
      if (error || !data) return null;
      const b = await fetchAndLogAudio(data.signedUrl, reason, project?.id);
      checkUsageSlabsAndNotify();
      return b;
    });
    if (blob) setCachedMap(m => ({ ...m, [filePath]: true }));
    return blob;
  };

  // Start — or resume after the tab was closed mid-way — analysis + mastering.
  // Runs on this device; the uploaded file comes from the browser cache.
  const startProcessing = async () => {
    if (!project || !files[0] || analysisRunning.current) return;
    analysisRunning.current = true;
    setRunError(null);
    try {
      setLive({ stage: "analysing", label: "Getting your mix ready", startedAt: Date.now() });
      const blob = await loadAudio(files[0].file_path, "waveform_load");
      if (!blob) { setLive(null); setRunError("Couldn't read your mix — your playback budget may be used up."); return; }
      const file = new File([blob], files[0].file_name, { type: files[0].file_type });
      if (project.integrated_lufs != null && ["analysed", "mastering"].includes(project.processing_stage)) await runMastering(file, project.id);
      else await runAudioAnalysis(file, project.id);
    } finally { analysisRunning.current = false; }
  };
  useEffect(() => {
    if (
      project && files.length > 0 && project.audio_type === "mix" && !project.master_file_path &&
      ["uploaded", "analysing", "analysed", "mastering"].includes(project.processing_stage) &&
      !analysisRunning.current && !live && !runError
    ) startProcessing();
  }, [project, files]); // eslint-disable-line react-hooks/exhaustive-deps

  const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;

const runMastering = async (
  file: File,
  projectId: string
) => {
  setLive({ stage: "mastering", label: "Mastering your track", startedAt: Date.now() });
  setRunError(null);
  try {
    // Update progress — mastering started
    await supabase
      .from("projects")
      .update({
        progress: 50,
        current_task: "Mastering Audio...",
        processing_stage: "mastering",
      })
      .eq("id", projectId);

    await loadProject();

    console.log("[Aura Master] Starting...");
    const { data: gRow } = await supabase.from("projects").select("genre").eq("id", projectId).single();
    const genre = resolveGenre(gRow?.genre ?? null);
    const result = await auraMaster(file, { genre: gRow?.genre ?? null });
    console.log("[Aura Master] Complete", genre.label, result);
    const dawState = freshState(makeAiSnapshot({}, result.settings, genre.id)); // mix track channel added by the DAW

    // Upload master WAV to Supabase Storage
    setLive({ stage: "saving", label: "Saving your master", startedAt: Date.now() });
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setLive(null); return; }

    const masterPath = `${user.id}/masters/${projectId}-${Date.now()}-master.wav`;

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from("project-files")
      .upload(masterPath, result.masterBlob, {
        contentType: "audio/wav",
        upsert: false,
      });

    if (uploadError) {
      console.error("[Aura Master] Upload failed", uploadError);
      throw new Error(uploadError.message.includes("row-level security") ? "Your storage is full — delete older projects or upgrade, then try again." : `Couldn't save the master (${uploadError.message})`);
    }

    console.log("[Aura Master] Master uploaded to", uploadData.path);
    await setCachedAudio(uploadData.path, result.masterBlob); // first play = zero egress

    // Save master metrics and file path
    const { error } = await supabase
      .from("projects")
      .update({
        progress: 100,
        current_task: "Export Ready",
        processing_stage: "completed",
        status: "completed",
        master_file_path: uploadData.path,
        master_lufs: result.lufs,
        master_true_peak: result.truePeak,
        master_dynamic_range: result.dynamicRange,
        master_rms: result.rms,
        master_freq_sub: result.freqSub,
        master_freq_bass: result.freqBass,
        master_freq_low_mid: result.freqLowMid,
        master_freq_mid: result.freqMid,
        master_freq_high_mid: result.freqHighMid,
        master_freq_air: result.freqAir,
        master_stereo_correlation: result.stereoCorrelation,
        master_stereo_width: result.stereoWidth,
        master_input_gain: result.inputGain,
        master_low_shelf_gain: result.lowShelfGain,
        master_low_shelf_freq: result.lowShelfFreq,
        master_high_shelf_gain: result.highShelfGain,
        master_high_shelf_freq: result.highShelfFreq,
        master_saturation_drive: result.saturationDrive,
        master_limiter_ceiling: result.limiterCeiling,
        master_target_lufs: result.targetLUFS,
      })
      .eq("id", projectId);

    if (error) throw error;
    const { error: dawErr } = await supabase.from("projects").update({ daw_state: dawState }).eq("id", projectId);
    if (dawErr) console.warn("[DAW] daw_state not saved (run the DAW SQL migration):", dawErr.message);

    console.log("[Aura Master] Project updated with master data");

    await loadProject();
    setLive(null);

  } catch (error) {
    console.error("[Aura Master] Mastering Failed", error);
    setLive(null);
    setRunError(error instanceof Error ? error.message : "Mastering failed");
  }
};





const runAudioAnalysis = async (
  file: File,
  projectId: string
) => {
  setLive({ stage: "analysing", label: "Analysing your mix", startedAt: Date.now() });
  setRunError(null);
  try {
    // Step 1 — Mark analysis started
    await supabase
      .from("projects")
      .update({
        progress: 25,
        current_task: "Analysing Audio...",
        processing_stage: "analysing",
      })
      .eq("id", projectId);

    console.log("[Aura Ears] Running Analysis");
    const analysis = await analyzeAudio(file);
    console.log("[Aura Ears] Analysis Result", analysis);

    // Step 2 — Save all analysis results
    const { error } = await supabase
      .from("projects")
      .update({
        progress: 40,
        current_task: "Analysis Complete",
        processing_stage: "analysed",
        status: "processing",

        tempo: analysis.tempo,
        time_signature: analysis.timeSignature,
        musical_key: analysis.key,
        scale: analysis.scale,
        sample_rate: analysis.sampleRate,
        bitrate: analysis.bitrate,
        integrated_lufs: analysis.integratedLUFS,
        short_term_lufs: analysis.shortTermLUFS,
        momentary_lufs: analysis.momentaryLUFS,
        loudness_range: analysis.loudnessRange,
        true_peak: analysis.truePeak,
        sample_peak: analysis.samplePeak,
        average_peak: analysis.averagePeak,
        rms: analysis.rms,
        crest_factor: analysis.crestFactor,
        dynamic_range: analysis.dynamicRange,

        // Frequency analysis
        freq_sub: analysis.sub,
        freq_bass: analysis.bass,
        freq_low_mid: analysis.lowMid,
        freq_mid: analysis.mid,
        freq_high_mid: analysis.highMid,
        freq_air: analysis.air,

        // Stereo analysis
        stereo_correlation: analysis.correlation,
        stereo_width: analysis.stereoWidth,
      })
      .eq("id", projectId);

    if (error) throw error;

    console.log("[Aura Ears] Project Updated");

    // Step 3 — Run mastering engine
    await runMastering(file, projectId);

  } catch (error) {
    console.error("[Aura Ears] Analysis Failed", error);
    setLive(null);
    setRunError(error instanceof Error ? error.message : "Analysis failed");
  }
};




const loadProject = async () => {

    
    const { data, error } = await supabase
      .from("projects")
      .select("*")
      .eq("id", params.id)
      .single();

    if (error || !data) {
      if (error) console.error(error);
      setMissing(true);
      return;
    }

    if (data.workflow === "ai_assisted_stems" || data.workflow === "producer_mode_stems") {
      if (!data.master_file_path) {
        router.push(`/projects/${params.id}/stems`);
        return;
      }
      // Master exists — show this page with results
    }
    setProject(data);

    setEditName(
  data.name || ""
);

setEditGenre(
  data.genre || ""
);

setEditPrompt(
  data.project_prompt || ""
);

    const expiryDate = new Date(data.expires_at);
    const today = new Date();

    const diffTime =
      expiryDate.getTime() - today.getTime();

    const diffDays = Math.max(
      0,
      Math.ceil(diffTime / (1000 * 60 * 60 * 24))
    );

    setDaysRemaining(diffDays);

    // For stems projects load from project_stems, for mix load from project_files
    if (data.workflow === "ai_assisted_stems" || data.workflow === "producer_mode_stems") {
      const { data: stemFiles } = await supabase
        .from("project_stems")
        .select("id, original_name as file_name, file_path, file_type")
        .eq("project_id", params.id);
      setFiles(stemFiles || []);
    } else {
      const { data: projectFiles, error: filesError } = await supabase
        .from("project_files")
        .select("*")
        .eq("project_id", params.id);
      if (filesError) { console.error(filesError); return; }
      setFiles(projectFiles || []);
      console.log(projectFiles);
    }
  };




const addFilesToProject = async (
  event: React.ChangeEvent<HTMLInputElement>
) => {

  const selectedFiles =
    event.target.files ? Array.from(event.target.files) : null;
  event.target.value = "";

  if (
    !selectedFiles ||
    !project
  ) {
    return;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return;
  }

  // MIX PROJECT
  if (
    project.audio_type === "mix"
  ) {

    const newFile =
      selectedFiles[0];

    if (!newFile) {
      return;
    }

    // delete existing files
    for (const oldFile of files) {

      await supabase.storage
        .from("project-files")
        .remove([
          oldFile.file_path,
        ]);

      await supabase
        .from("project_files")
        .delete()
        .eq(
          "id",
          oldFile.id
        );
    }

    const filePath =
      `${user.id}/${Date.now()}-${newFile.name}`;

    const {
      data,
      error,
    } = await supabase.storage
      .from("project-files")
      .upload(
        filePath,
        newFile
      );

    if (error) {
      alert(error.message);
      return;
    }

    const {
      error: insertError,
    } = await supabase
      .from("project_files")
      .insert({
        project_id:
          project.id,
        user_id:
          user.id,
        file_name:
          newFile.name,
        file_path:
          data.path,
        file_type:
          newFile.type,
        file_size:
          newFile.size,
      });

    if (insertError) {
      if (insertError.message?.includes("row-level security")) {
        alert("You've reached your plan's storage limit. Delete older projects or upgrade your plan to keep uploading.");
        notifyStorageBlocked();
      } else {
        alert(insertError.message);
      }
      // Clean up the orphaned storage object since the DB row was rejected
      await supabase.storage.from("project-files").remove([filePath]);
      return;
    }


// Keep the new file in this browser — analysis, mastering and playback read it from here (zero egress)
await setCachedAudio(data.path, newFile);
setCachedMap({});
setRunError(null);

// Delete old master WAV from storage if exists
if (project.master_file_path) {
  await supabase.storage
    .from("project-files")
    .remove([project.master_file_path]);
}

// Reset master data so fresh analysis + mastering runs cleanly
await supabase
  .from("projects")
  .update({
    progress: 20,
    current_task: "Upload Complete — Starting Analysis",
    processing_stage: "uploaded",
    status: "processing",
    integrated_lufs: null,
    master_file_path: null,
    master_lufs: null,
    master_true_peak: null,
    master_dynamic_range: null,
    master_rms: null,
    master_freq_sub: null,
    master_freq_bass: null,
    master_freq_low_mid: null,
    master_freq_mid: null,
    master_freq_high_mid: null,
    master_freq_air: null,
    master_stereo_correlation: null,
    master_stereo_width: null,
    freq_sub: null,
    freq_bass: null,
    freq_low_mid: null,
    freq_mid: null,
    freq_high_mid: null,
    freq_air: null,
    stereo_correlation: null,
    stereo_width: null,
  })
  .eq("id", project.id);

// Reset analysisRunning so it can trigger again
analysisRunning.current = false;

// Reload immediately so UI shows reset state before analysis starts
await loadProject();

await runAudioAnalysis(newFile, project.id);
await loadProject();
return;



  }

  // STEMS PROJECT

  const uploadedRows = [];

  for (const file of selectedFiles) {

    const filePath =
      `${user.id}/${Date.now()}-${file.name}`;

    const {
      data,
      error,
    } = await supabase.storage
      .from("project-files")
      .upload(
        filePath,
        file
      );

    if (error) {
      alert(error.message);
      return;
    }

    setCachedAudio(data.path, file); // zero-egress playback later
    uploadedRows.push({
      project_id:
        project.id,
      user_id:
        user.id,
      file_name:
        file.name,
      file_path:
        data.path,
      file_type:
        file.type,
      file_size:
        file.size,
    });
  }

  const { error } =
    await supabase
      .from("project_files")
      .insert(
        uploadedRows
      );

  if (error) {
    if (error.message?.includes("row-level security")) {
      alert("You've reached your plan's storage limit. Delete older projects or upgrade your plan to keep uploading.");
      notifyStorageBlocked();
    } else {
      alert(error.message);
    }
    // Clean up orphaned storage objects since the DB rows were rejected
    await supabase.storage.from("project-files").remove(uploadedRows.map(r => r.file_path));
    return;
  }

  loadProject();
};







const deleteFile = async (
  fileId: string
) => {

  const confirmed =
    confirm(
      "Remove this file?"
    );

  if (!confirmed) {
    return;
  }

  const fileToDelete =
    files.find(
      (file) =>
        file.id === fileId
    );

  if (!fileToDelete) {
    return;
  }

  const {
    error: storageError,
  } = await supabase.storage
    .from("project-files")
    .remove([
      fileToDelete.file_path,
    ]);

  if (storageError) {
    console.error(
      storageError
    );
  }

  const { error } =
    await supabase
      .from("project_files")
      .delete()
      .eq(
        "id",
        fileId
      );

  if (error) {
    alert(
      error.message
    );
    return;
  }

deleteCachedAudio(fileToDelete.file_path);
  
  loadProject();
};




const saveProjectDetails = async () => {

  const { error } =
    await supabase
      .from("projects")
      .update({
        name: editName,
        genre: editGenre,
        project_prompt: editPrompt,
      })
      .eq(
        "id",
        project.id
      );

  if (error) {
    alert(error.message);
    return;
  }

  setEditing(false);

  loadProject();
};









  const isProducer = project?.workflow === "producer_mode" || project?.workflow === "producer_mode_stems";
  const isStems = project?.workflow === "ai_assisted_stems" || project?.workflow === "producer_mode_stems";
  const accentColor = isProducer ? "#14D8C4" : "#00B7FF";
  const workflowLabel = isProducer ? "Take Control" : "You Handle It";

  if (!project && missing) {
    return (
      <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
        <Navbar accentColor="#00B7FF" />
        <div className="max-w-xl mx-auto px-4 sm:px-8 pt-28 pb-16 text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: "#00B7FF" }}>Project not found</p>
          <h1 className="text-2xl font-extrabold tracking-tight mt-2">This project isn&apos;t available</h1>
          <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>It may have been deleted, or the link is wrong. Your other projects are safe.</p>
          <button onClick={() => router.push("/projects/list")} className="mt-6 h-10 px-5 rounded-md text-sm font-bold" style={{ backgroundColor: "#00B7FF", color: "#00141c" }}>Go to my projects</button>
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
        <Navbar accentColor="#00B7FF" />
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-10 animate-pulse">
          <div className="h-9 w-72 rounded-lg mb-3" style={{ backgroundColor: "var(--surface)" }} />
          <div className="h-4 w-40 rounded mb-8" style={{ backgroundColor: "var(--surface)" }} />
          <div className="grid lg:grid-cols-[1.6fr_1fr] gap-5">
            <div className="h-56 rounded-2xl" style={{ backgroundColor: "var(--surface)" }} />
            <div className="h-56 rounded-2xl" style={{ backgroundColor: "var(--surface)" }} />
          </div>
        </div>
      </div>
    );
  }

  // ── pipeline state ──
  const done = !!project.master_file_path || project.processing_stage === "completed";
  const stage: string = live?.stage ?? project.processing_stage ?? "uploaded";
  const order = isStems ? ["upload", "analysis", "mixing", "mastering", "ready"] : ["upload", "analysis", "mastering", "ready"];
  const activeKey = done ? "ready" : stage === "uploaded" || stage === "analysing" ? "analysis" : stage === "analysed" || stage === "mastering" || stage === "saving" ? "mastering" : "analysis";
  const activeIdx = done ? order.length : order.indexOf(activeKey);
  const LABEL: Record<string, string> = { upload: "Upload", analysis: "Analysis", mixing: "Mixing", mastering: "Mastering", ready: "Ready" };
  const steps: Step[] = order.map((k, i) => ({ key: k, label: LABEL[k], status: i < activeIdx ? "done" : i === activeIdx ? (runError ? "error" : "active") : "pending" }));
  let pct = done ? 100 : Number(project.progress ?? 20);
  if (live && !done) {
    const [a, b, typical] = STAGE_SPAN[live.stage];
    const t = (now - live.startedAt) / 1000;
    pct = a + (b - a) * (1 - Math.exp(-t / typical));
  }
  const elapsed = live ? Math.max(0, Math.round((now - live.startedAt) / 1000)) : 0;
  const pipeLabel = done ? "Your master is ready" : live ? live.label : project.current_task || "Waiting to start";
  const pipeSub = done
    ? `Mastered${project.genre ? ` for ${resolveGenre(project.genre).label}` : ""} to ${project.master_lufs != null ? `${project.master_lufs.toFixed(1)} LUFS` : "the target"}, true peak ${project.master_true_peak != null ? `${project.master_true_peak.toFixed(1)} dBTP` : "—"}.`
    : live ? `${elapsed}s · runs on this device — keep this tab open` : "Starts automatically on this device.";

  const fmt1 = (v: number | null | undefined, unit = "") => (v == null || !Number.isFinite(v) ? "—" : `${v.toFixed(1)}${unit}`);
  const genreLabel = project.genre ? resolveGenre(project.genre).label : null;

  const download = async (kind: "wav" | "mp3") => {
    if (!masterPath) return;
    setDownloading(kind);
    try {
      const blob = await loadAudio(masterPath, "download");
      if (!blob) return;
      let out = blob;
      if (kind === "mp3") {
        const ctx = new AudioContext();
        try { out = await encodeMp3(await ctx.decodeAudioData(await blob.arrayBuffer())); } finally { ctx.close(); }
      }
      saveBlobAs(out, `${project.name}-master.${kind}`);
    } finally { setDownloading(null); }
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <Navbar accentColor={accentColor} />

      {egressBlocked && (
        <div className="px-4 sm:px-8 py-3 text-center text-sm" style={{ backgroundColor: "#FF6B4A15", borderBottom: "1px solid #FF6B4A40", color: "#FF6B4A" }}>
          You&apos;ve hit this month&apos;s playback limit — files already on this device still play. It resets on the 1st —{" "}
          <button onClick={() => router.push("/projects/upgrade")} className="underline font-semibold">upgrade for more</button>.
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-10">
        {/* ── header ── */}
        <button onClick={() => router.push("/projects/list")} className="flex items-center gap-1 text-xs mb-4 hover:underline" style={{ color: "var(--text-muted)" }}>
          <ChevronLeft size={14} />My projects
        </button>
        <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 mb-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.16em] px-2 py-1 rounded-md" style={{ backgroundColor: `${accentColor}1f`, color: accentColor }}>{workflowLabel}</span>
              {genreLabel && <span className="text-[11px] font-semibold px-2 py-1 rounded-md" style={{ backgroundColor: "var(--card)" }}>{genreLabel}</span>}
              <span className="text-[11px] font-semibold px-2 py-1 rounded-md flex items-center gap-1" style={{ backgroundColor: "var(--card)", color: daysRemaining <= 2 ? "#F59E0B" : "var(--text-muted)" }}>
                <Clock size={11} />{daysRemaining} day{daysRemaining === 1 ? "" : "s"} left
              </span>
            </div>
            <h1 className="text-3xl sm:text-4xl xl:text-5xl font-bold tracking-tight break-words">{project.name}</h1>
            {project.project_prompt && <p className="mt-2 text-sm max-w-2xl italic" style={{ color: "var(--text-muted)" }}>“{project.project_prompt}”</p>}
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button onClick={() => setEditing(e => !e)} className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border" style={{ borderColor: "var(--border)" }}>
              {editing ? <X size={15} /> : <Pencil size={15} />}{editing ? "Close" : "Edit details"}
            </button>
            {isProducer && (
              <button onClick={() => router.push(`/projects/${project.id}/daw`)} className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold" style={{ backgroundColor: accentColor, color: "#000" }}>
                <SlidersVertical size={15} />Open DAW
              </button>
            )}
            {done && (
              <button onClick={() => download("wav")} disabled={!!downloading} className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-60" style={{ backgroundColor: MASTER_GOLD, color: "#000" }}>
                {downloading === "wav" ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}Download master
              </button>
            )}
          </div>
        </header>

        {editing && (
          <Card className="mb-5" title="Project details">
            <div className="grid md:grid-cols-2 gap-4">
              <label className="block">
                <span className="text-xs font-semibold block mb-1">Name</span>
                <input value={editName} onChange={e => setEditName(e.target.value)} className="w-full rounded-lg px-3 py-2 border" style={{ backgroundColor: inputBg, borderColor: "var(--border)" }} />
              </label>
              <label className="block">
                <span className="text-xs font-semibold block mb-1">Genre</span>
                <select value={editGenre} onChange={e => setEditGenre(e.target.value)} className="w-full rounded-lg px-3 py-2 border" style={{ backgroundColor: inputBg, borderColor: "var(--border)" }}>
                  <option value="">Select genre</option>
                  {editGenre && !GENRE_OPTIONS.includes(editGenre) && <option>{editGenre}</option>}
                  {GENRE_OPTIONS.map(g => <option key={g}>{g}</option>)}
                </select>
              </label>
              <label className="block md:col-span-2">
                <span className="text-xs font-semibold block mb-1">Creative direction</span>
                <textarea rows={3} value={editPrompt} onChange={e => setEditPrompt(e.target.value)} className="w-full rounded-lg px-3 py-2 border" style={{ backgroundColor: inputBg, borderColor: "var(--border)" }} />
              </label>
            </div>
            <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>A new genre applies the next time the track is mastered (replace the file to re-run).</p>
            <div className="flex gap-2 mt-4">
              <button onClick={saveProjectDetails} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold" style={{ backgroundColor: accentColor, color: "#000" }}><Check size={15} />Save</button>
              <button onClick={() => setEditing(false)} className="px-4 py-2 rounded-lg text-sm border" style={{ borderColor: "var(--border)" }}>Cancel</button>
            </div>
          </Card>
        )}

        {/* music facts */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-5">
          <Pill label="Tempo" value={project.tempo ? `${Math.round(project.tempo)} BPM` : "—"} color={accentColor} />
          <Pill label="Key" value={project.musical_key ? `${project.musical_key} ${project.scale ?? ""}` : "—"} color={accentColor} />
          <Pill label="Time sig." value={project.time_signature || "—"} />
          <Pill label="Loudness" value={fmt1(project.integrated_lufs, " LUFS")} />
          <Pill label="Sample rate" value={project.sample_rate ? `${project.sample_rate / 1000} kHz` : "—"} />
          <Pill label="Files" value={files.length} />
        </div>

        <div className="grid lg:grid-cols-[1.65fr_1fr] gap-5 items-start">
          {/* ── left column ── */}
          <div className="flex flex-col gap-5 min-w-0">
            <Card title={done ? "Done" : "Processing"} icon={<Sparkles size={18} style={{ color: accentColor }} />}
              right={!done && live && <span className="text-[11px] flex items-center gap-1" style={{ color: "var(--text-muted)" }}><MonitorSmartphone size={12} />On this device</span>}>
              <Pipeline steps={steps} pct={pct} label={pipeLabel} sub={pipeSub} color={done ? MASTER_GOLD : accentColor} error={runError} onRetry={() => { setRunError(null); analysisRunning.current = false; startProcessing(); }} live={!!live} />
            </Card>

            <Card title="Listen: before & after" icon={<Waves size={18} style={{ color: MASTER_GOLD }} />}>
              <ABPlayer defaultId={done ? "master" : "mix"} sources={[
                ...(project.audio_type === "mix" && mixPath ? [{ id: "mix", label: "Original", color: accentColor, available: true, cached: !!cachedMap[mixPath], load: () => loadAudio(mixPath, "waveform_load"), lufs: project.integrated_lufs }] : []),
                { id: "master", label: "AI master", color: MASTER_GOLD, available: !!masterPath, cached: !!(masterPath && cachedMap[masterPath]), load: () => (masterPath ? loadAudio(masterPath, "master_waveform_load") : Promise.resolve(null)), lufs: project.master_lufs },
              ]} />
            </Card>

            <Card title="Frequency balance" icon={<Activity size={18} style={{ color: accentColor }} />}
              right={<div className="hidden sm:flex items-center gap-3 text-[11px]" style={{ color: "var(--text-muted)" }}>
                <span className="flex items-center gap-1.5"><span className="w-4 h-0.5 rounded" style={{ backgroundColor: accentColor }} />Original</span>
                <span className="flex items-center gap-1.5"><span className="w-4 h-0.5 rounded" style={{ backgroundColor: MASTER_GOLD }} />AI master</span>
              </div>}>
              <div className="-mx-1">
    {(() => {
      const bands = [
        { label: "Sub",     freq: "40Hz",   mixKey: "freq_sub",      masterKey: "master_freq_sub"      },
        { label: "Bass",    freq: "130Hz",  mixKey: "freq_bass",     masterKey: "master_freq_bass"     },
        { label: "Low Mid", freq: "350Hz",  mixKey: "freq_low_mid",  masterKey: "master_freq_low_mid"  },
        { label: "Mid",     freq: "1kHz",   mixKey: "freq_mid",      masterKey: "master_freq_mid"      },
        { label: "High Mid",freq: "4kHz",   mixKey: "freq_high_mid", masterKey: "master_freq_high_mid" },
        { label: "Air",     freq: "13kHz",  mixKey: "freq_air",      masterKey: "master_freq_air"      },
      ];

      const W = 600;
      const H = 260;
      const PAD = { top: 16, right: 16, bottom: 32, left: 40 };
      const innerW = W - PAD.left - PAD.right;
      const innerH = H - PAD.top - PAD.bottom;

      const mixVals = bands.map(b => project[b.mixKey] as number | null);
      const masterVals = bands.map(b => project[b.masterKey] as number | null);
      const allVals = [...mixVals, ...masterVals].filter(v => v != null) as number[];

      const hasData = allVals.length > 0;
      const minDb = hasData ? Math.floor(Math.min(...allVals) - 5) : -80;
      const maxDb = hasData ? Math.ceil(Math.max(...allVals) + 5) : 0;
      const dbRange = maxDb - minDb || 1;

      // Map band index to X position (evenly spaced on log-like scale)
      const xPos = (i: number) => PAD.left + (i / (bands.length - 1)) * innerW;
      // Map dB value to Y position
      const yPos = (db: number) => PAD.top + ((maxDb - db) / dbRange) * innerH;

      // Build smooth SVG path using cubic bezier
      const buildPath = (vals: (number | null)[]) => {
        const points = vals
          .map((v, i) => v != null ? { x: xPos(i), y: yPos(v) } : null)
          .filter(Boolean) as { x: number; y: number }[];

        if (points.length < 2) return "";

        let d = `M ${points[0].x} ${points[0].y}`;
        for (let i = 0; i < points.length - 1; i++) {
          const p0 = points[i];
          const p1 = points[i + 1];
          const cpx = (p0.x + p1.x) / 2;
          d += ` C ${cpx} ${p0.y}, ${cpx} ${p1.y}, ${p1.x} ${p1.y}`;
        }
        return d;
      };

      // Build filled area path (close to bottom)
      const buildArea = (vals: (number | null)[]) => {
        const points = vals
          .map((v, i) => v != null ? { x: xPos(i), y: yPos(v) } : null)
          .filter(Boolean) as { x: number; y: number }[];

        if (points.length < 2) return "";

        let d = `M ${points[0].x} ${PAD.top + innerH}`;
        d += ` L ${points[0].x} ${points[0].y}`;
        for (let i = 0; i < points.length - 1; i++) {
          const p0 = points[i];
          const p1 = points[i + 1];
          const cpx = (p0.x + p1.x) / 2;
          d += ` C ${cpx} ${p0.y}, ${cpx} ${p1.y}, ${p1.x} ${p1.y}`;
        }
        d += ` L ${points[points.length - 1].x} ${PAD.top + innerH} Z`;
        return d;
      };

      const mixPath = buildPath(mixVals);
      const masterPath = buildPath(masterVals);
      const mixArea = buildArea(mixVals);
      const masterArea = buildArea(masterVals);

      // dB grid lines
      const dbSteps = [];
      const step = Math.ceil(dbRange / 4);
      for (let db = Math.ceil(minDb / step) * step; db <= maxDb; db += step) {
        dbSteps.push(db);
      }

      return (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full"
          style={{ background: "var(--background)", borderRadius: "12px" }}
        >
          {/* dB grid lines */}
          {dbSteps.map(db => (
            <g key={db}>
              <line
                x1={PAD.left} y1={yPos(db)}
                x2={PAD.left + innerW} y2={yPos(db)}
                stroke="var(--border)" strokeWidth="0.5"
              />
              <text
                x={PAD.left - 4} y={yPos(db) + 3}
                textAnchor="end" fontSize="9" fill="var(--text-muted)"
              >
                {db}
              </text>
            </g>
          ))}

          {/* Frequency labels on X axis */}
          {bands.map((b, i) => (
            <text
              key={b.label}
              x={xPos(i)} y={H - 6}
              textAnchor="middle" fontSize="9" fill="var(--text-muted)"
            >
              {b.freq}
            </text>
          ))}

          {/* Vertical band dividers */}
          {bands.map((_, i) => (
            <line
              key={i}
              x1={xPos(i)} y1={PAD.top}
              x2={xPos(i)} y2={PAD.top + innerH}
              stroke="var(--border)" strokeWidth="0.5"
            />
          ))}

          {/* Mix area fill */}
          {mixArea && (
            <path
              d={mixArea}
              fill={accentColor}
              fillOpacity="0.08"
            />
          )}

          {/* Master area fill */}
          {masterArea && (
            <path
              d={masterArea}
              fill="#F0A500"
              fillOpacity="0.08"
            />
          )}

          {/* Mix curve */}
          {mixPath && (
            <path
              d={mixPath}
              fill="none"
              stroke={accentColor}
              strokeWidth="2"
              strokeLinecap="round"
            />
          )}

          {/* Master curve */}
          {masterPath && (
            <path
              d={masterPath}
              fill="none"
              stroke="#F0A500"
              strokeWidth="2"
              strokeLinecap="round"
            />
          )}

          {/* Data points — mix */}
          {mixVals.map((v, i) => v != null && (
            <circle
              key={i}
              cx={xPos(i)} cy={yPos(v)}
              r="3" fill={accentColor}
            />
          ))}

          {/* Data points — master */}
          {masterVals.map((v, i) => v != null && (
            <circle
              key={i}
              cx={xPos(i)} cy={yPos(v)}
              r="3" fill="#F0A500"
            />
          ))}

          {/* No data placeholder */}
          {!hasData && (
            <text
              x={W / 2} y={H / 2}
              textAnchor="middle" fontSize="12" fill="var(--text-muted)"
            >
              Analysing...
            </text>
          )}
        </svg>
      );
    })()}

              </div>
            </Card>
          </div>

          {/* ── right column ── */}
          <div className="flex flex-col gap-5 min-w-0">
            <Card title="Before → after" icon={<Gauge size={18} style={{ color: MASTER_GOLD }} />}>
              <Compare mixColor={accentColor} rows={[
                { label: "Loudness", mix: project.integrated_lufs, master: project.master_lufs, unit: " LUFS", better: (_m, a) => Math.abs(a - (project.master_target_lufs ?? -14)) <= 0.5 },
                { label: "True peak", mix: project.true_peak, master: project.master_true_peak, unit: " dBTP", better: (_m, a) => a <= -0.9 },
                { label: "Dynamic range", mix: project.dynamic_range, master: project.master_dynamic_range, unit: " dB", better: (m, a) => a >= m - 4 },
                { label: "RMS", mix: project.rms, master: project.master_rms, unit: " dB" },
                { label: "Stereo width", mix: project.stereo_width, master: project.master_stereo_width, unit: "%" },
                { label: "Correlation", mix: project.stereo_correlation, master: project.master_stereo_correlation, unit: "", d: 2, better: (_m, a) => a > 0.2 },
              ]} />
              {done && project.master_target_lufs != null && (
                <p className="text-[11px] mt-3 flex items-start gap-1.5" style={{ color: "var(--text-muted)" }}><Info size={12} className="shrink-0 mt-0.5" />Target {project.master_target_lufs} LUFS — the level streaming services play at, so nothing gets turned down.</p>
              )}
            </Card>

            <Card title="Stereo image" icon={<Music2 size={18} style={{ color: accentColor }} />}>
    {/* Lissajous Goniometer */}
    <div className="relative flex-1 flex flex-col items-center">
      <svg
        viewBox="-1.2 -1.2 2.4 2.4"
        className="w-full"
        style={{ maxHeight: "200px" }}
      >
        {/* Background grid */}
        <circle cx="0" cy="0" r="1" fill="none" stroke="var(--border)" strokeWidth="0.02" />
        <circle cx="0" cy="0" r="0.5" fill="none" stroke="var(--border)" strokeWidth="0.01" strokeDasharray="0.05 0.05" />
        {/* Axis lines */}
        <line x1="-1" y1="0" x2="1" y2="0" stroke="var(--border)" strokeWidth="0.02" />
        <line x1="0" y1="-1" x2="0" y2="1" stroke="var(--border)" strokeWidth="0.02" />
        {/* Diagonal guides */}
        <line x1="-0.7" y1="-0.7" x2="0.7" y2="0.7" stroke="var(--border)" strokeWidth="0.01" strokeDasharray="0.04 0.04" />
        <line x1="-0.7" y1="0.7" x2="0.7" y2="-0.7" stroke="var(--border)" strokeWidth="0.01" strokeDasharray="0.04 0.04" />

        {/* Labels */}
        <text x="0" y="-1.05" textAnchor="middle" fontSize="0.12" fill="var(--text-muted)">L+R</text>
        <text x="0" y="1.18" textAnchor="middle" fontSize="0.12" fill="var(--text-muted)">L+R</text>
        <text x="-1.1" y="0.04" textAnchor="middle" fontSize="0.12" fill="var(--text-muted)">L</text>
        <text x="1.1" y="0.04" textAnchor="middle" fontSize="0.12" fill="var(--text-muted)">R</text>

        {/* Correlation indicator — drawn as a dynamic ellipse */}
        {project.stereo_correlation != null && (() => {
          const mixCorr = Math.max(-1, Math.min(1, project.stereo_correlation));
          const mixWidth = Math.min(100, project.stereo_width ?? 0) / 100;
          const mixRx = Math.max(0.05, mixWidth * 0.8);
          const mixRy = Math.max(0.05, (1 - mixWidth * 0.5) * 0.8);

          const hasMaster = project.master_stereo_correlation != null;
          const masterCorr = hasMaster
            ? Math.max(-1, Math.min(1, project.master_stereo_correlation))
            : null;
          const masterWidth = hasMaster
            ? Math.min(100, project.master_stereo_width ?? 0) / 100
            : null;
          const masterRx = masterWidth != null ? Math.max(0.05, masterWidth * 0.8) : null;
          const masterRy = masterWidth != null ? Math.max(0.05, (1 - masterWidth * 0.5) * 0.8) : null;

          const phaseColor = (corr: number) =>
            corr > 0.3 ? accentColor : corr > 0 ? "#F0A500" : "#EF4444";

          return (
            <>
              {/* Original Mix ellipse — cyan */}
              <ellipse
                cx="0" cy="0"
                rx={mixRx} ry={mixRy}
                transform="rotate(-45)"
                fill={accentColor}
                fillOpacity="0.08"
                stroke={accentColor}
                strokeWidth="0.02"
                strokeOpacity="0.5"
              />

              {/* AI Master ellipse — amber gold */}
              {masterRx != null && masterRy != null && masterCorr != null && (
                <ellipse
                  cx="0" cy="0"
                  rx={masterRx} ry={masterRy}
                  transform="rotate(-45)"
                  fill="#F0A500"
                  fillOpacity="0.1"
                  stroke="#F0A500"
                  strokeWidth="0.025"
                  strokeOpacity="0.7"
                />
              )}

              {/* Center dot — master color if available */}
              <circle
                cx="0" cy="0" r="0.04"
                fill={masterCorr != null ? phaseColor(masterCorr) : phaseColor(mixCorr)}
              />
            </>
          );
        })()}

        {/* No data state */}
        {project.stereo_correlation == null && (
          <text x="0" y="0.05" textAnchor="middle" fontSize="0.15" fill="var(--text-muted)">
            No Data
          </text>
        )}
      </svg>

      {/* Correlation meter below goniometer */}
      <div className="w-full mt-3">
        <div className="flex justify-between text-[9px] mb-1" style={{ color: "var(--text-muted)" }}>
          <span>-1 Phase</span>
          <span>Correlation</span>
          <span>+1 Mono</span>
        </div>
        <div className="relative h-2 rounded-full overflow-hidden" style={{ backgroundColor: "var(--background)" }}>
          <div
            className="absolute h-full rounded-full"
            style={{
              width: "50%",
              left: "50%",
              transform: "translateX(-50%)",
              backgroundColor: "var(--border)",
            }}
          />
          {project.stereo_correlation != null && (() => {
            const corr = Math.max(-1, Math.min(1, project.stereo_correlation));
            const pct = ((corr + 1) / 2) * 100;
            const color = corr > 0.3 ? accentColor : corr > 0 ? "#F0A500" : "#EF4444";
            return (
              <div
                className="absolute top-0 h-full w-1 rounded-full"
                style={{
                  left: `${pct}%`,
                  transform: "translateX(-50%)",
                  backgroundColor: color,
                  boxShadow: `0 0 6px ${color}`,
                }}
              />
            );
          })()}
        </div>
        {(() => {
          const corrVal = project.master_stereo_correlation ?? project.stereo_correlation;
          const corrColor = corrVal != null
            ? corrVal > 0.3 ? accentColor
            : corrVal > 0 ? "#F0A500"
            : "#EF4444"
            : "#6B7280";
          const label = project.master_stereo_correlation != null
            ? "Master" : "Mix";

          return (
            <div className="flex justify-between mt-2">
              <div>
                <p className="text-[9px]" style={{ color: "var(--text-muted)" }}>Correlation ({label})</p>
                <p className="text-xs font-semibold" style={{ color: corrColor }}>
                  {corrVal != null ? corrVal.toFixed(2) : "--"}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[9px]" style={{ color: "var(--text-muted)" }}>Phase</p>
                <p className="text-xs font-semibold" style={{ color: corrColor }}>
                  {corrVal != null
                    ? corrVal > 0.3 ? "Healthy"
                    : corrVal > 0 ? "Caution"
                    : "Phase Issue"
                    : "--"}
                </p>
              </div>
            </div>
          );
        })()}
      </div>
    </div>

            </Card>

            <Card title="Files" icon={<FileAudio size={18} style={{ color: accentColor }} />}
              right={<button onClick={() => fileInputRef.current?.click()} disabled={!!live} className="flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border disabled:opacity-40" style={{ borderColor: "var(--border)" }}>
                <Plus size={13} />{project.audio_type === "mix" ? "Replace mix" : "Add files"}
              </button>}>
              <input ref={fileInputRef} type="file" multiple={project.audio_type !== "mix"} accept="audio/*,.wav,.mp3,.flac,.aiff,.aif,.m4a" className="hidden" onChange={addFilesToProject} />
              <ul className="flex flex-col gap-2 max-h-[320px] overflow-y-auto">
                {files.map(file => (
                  <li key={file.id} className="flex items-center gap-3 rounded-xl px-3 py-2.5" style={{ backgroundColor: "var(--card)" }}>
                    <FileAudio size={16} style={{ color: "var(--text-muted)" }} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{file.file_name}</p>
                      <p className="text-[11px] flex items-center gap-1" style={{ color: cachedMap[file.file_path] ? "#22C55E" : "var(--text-muted)" }}>
                        {cachedMap[file.file_path] ? <><HardDriveDownload size={11} />On this device · plays free</> : file.file_size ? `${(file.file_size / 1048576).toFixed(1)} MB · in the cloud` : "In the cloud"}
                      </p>
                    </div>
                    {!isStems && (
                      <button onClick={() => deleteFile(file.id)} disabled={!!live} aria-label={`Remove ${file.file_name}`} className="w-8 h-8 rounded-lg flex items-center justify-center disabled:opacity-30 hover:opacity-80" style={{ color: "var(--text-muted)" }}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </li>
                ))}
                {files.length === 0 && <li className="text-sm" style={{ color: "var(--text-muted)" }}>No files yet.</li>}
              </ul>
              {project.audio_type === "mix" && <p className="text-[11px] mt-3" style={{ color: "var(--text-muted)" }}>Replacing the mix re-runs analysis and mastering on this device.</p>}
            </Card>

            <Card title="Downloads" icon={<Download size={18} style={{ color: MASTER_GOLD }} />}
              right={<span className="text-[11px] font-semibold px-2 py-1 rounded-md" style={{ backgroundColor: done ? "#22C55E1f" : "var(--card)", color: done ? "#22C55E" : "var(--text-muted)" }}>{done ? "Ready" : "After mastering"}</span>}>
              <div className="flex flex-col gap-2">
                {([
                  { kind: "wav" as const, name: "Master · WAV", hint: "24-bit, full quality — for distribution" },
                  { kind: "mp3" as const, name: "Master · MP3", hint: "320 kbps — for sharing and previews" },
                ]).map(d => (
                  <button key={d.kind} onClick={() => download(d.kind)} disabled={!done || !!downloading}
                    className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-left disabled:opacity-50 transition hover:opacity-90" style={{ backgroundColor: "var(--card)" }}>
                    <span className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: done ? `${MASTER_GOLD}22` : "var(--surface)", color: done ? MASTER_GOLD : "var(--text-muted)" }}>
                      {downloading === d.kind ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                    </span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{d.name}</span><span className="block text-[11px]" style={{ color: "var(--text-muted)" }}>{d.hint}</span></span>
                  </button>
                ))}
              </div>
              {done && masterPath && (
                <p className="text-[11px] mt-3" style={{ color: "var(--text-muted)" }}>
                  {cachedMap[masterPath] ? "The master is saved on this device — downloads don't use your playback budget." : "The first download fetches the master once; after that it's saved on this device."}
                </p>
              )}
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}

/**
 * Vocal Surgeon — save & open projects (Supabase), egress-light.
 *
 * A saved session is a normal `projects` row (workflow "vocal_surgeon", kept
 * until deleted) with:
 *   • project_files — the original audio: reference song, guide vocal, the
 *     separated reference singer (so it's never DeMixed twice) and every take
 *   • projects.daw_state — the session: roles, settings, tempo/key choices and
 *     every manual edit (moved words, shifted/bypassed notes)
 * The corrected takes are NOT stored: they're re-rendered in the browser from
 * the originals + edits when the project is opened (a few seconds), which
 * halves the storage a session uses.
 *
 * Every uploaded file is also written to the browser cache under its storage
 * path, so opening the project on this device downloads nothing. On another
 * device each file is fetched once (logged against the playback budget) and
 * then cached.
 */
import { supabase } from "@/lib/supabase";
import { fetchAndLogAudio, checkEgressBudget, checkUsageSlabsAndNotify, notifyEgressBlocked, notifyStorageBlocked } from "@/lib/usageTracking";
import { getCachedAudio, setCachedAudio } from "@/lib/audioCache";
import type { Role, TimingRefKind, PitchMode } from "./session";
import type { TimingSettings } from "./timing";
import type { TuneSettings, ScaleId } from "./tune";

import type { SectionMove } from "./timing";
export const VOCAL_WORKFLOW = "vocal_surgeon";
const BUCKET = "project-files";

export const WORKFLOW_SQL = `-- allow Vocal Surgeon projects (run once in the Supabase SQL editor)
alter table public.projects drop constraint if exists projects_workflow_check;
alter table public.projects add constraint projects_workflow_check
  check (workflow in ('ai_assisted','ai_assisted_stems','producer_mode','producer_mode_stems','decoder','vocal_surgeon'));`;

export class WorkflowNotAllowedError extends Error {
  constructor() { super("Supabase doesn't accept Vocal Surgeon projects yet — run the one-time SQL shown on the page."); this.name = "WorkflowNotAllowedError"; }
}
export class StorageFullError extends Error {
  constructor() { super("Your plan's storage is full — delete older projects or upgrade to save this session."); this.name = "StorageFullError"; }
}
const isRls = (m?: string) => !!m && /row-level security|policy|quota|exceeded/i.test(m);
const isCheck = (m?: string) => !!m && /projects_workflow_check|violates check constraint/i.test(m);
const safe = (n: string) => n.replace(/[^a-zA-Z0-9._-]/g, "_");

export interface SavedFile { path: string; name: string; size: number; type: string }

export interface SavedTake {
  id: string; name: string; role: Role;
  timingRef: TimingRefKind | null; pitchMode: PitchMode | null;
  tset: TimingSettings; autoSlip: boolean; tune: TuneSettings; pFromTimed: boolean;
  file: SavedFile;
  /** hand-moved words: original onset time → placed time */
  anchorEdits: { src: number; target: number; enabled: boolean }[];
  /** note edits, keyed by the note's start time */
  noteEdits: { time: number; shift: number; amount: number | null; bypass: boolean }[];
  /** sections moved by hand (Timing Surgeon section tool) */
  moves?: SectionMove[];
  fixed: boolean;
}
export interface VocalSessionState {
  kind: "vocal-surgeon";
  version: 1;
  reference: SavedFile | null;
  refHasSinger: boolean;
  refVocal: SavedFile | null;
  guide: SavedFile | null;
  bpmText: string;
  manualKey: { tonic: number; scale: ScaleId } | null;
  refLane: string;
  takes: SavedTake[];
  savedAt: string;
}
export interface VocalProjectSummary { id: string; name: string; createdAt: string; takes: number }

async function uploadOne(userId: string, projectId: string, kind: string, blob: Blob, name: string): Promise<SavedFile> {
  const path = `${userId}/vocal/${projectId}/${kind}-${Date.now()}-${safe(name)}`;
  const type = blob.type || "audio/wav";
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: type });
  if (error) { if (isRls(error.message)) { notifyStorageBlocked(); throw new StorageFullError(); } throw new Error(`Upload failed: ${error.message}`); }
  const { error: rowErr } = await supabase.from("project_files").insert({ project_id: projectId, user_id: userId, file_name: name, file_path: path, file_type: type, file_size: blob.size });
  if (rowErr) {
    await supabase.storage.from(BUCKET).remove([path]);
    if (isRls(rowErr.message)) { notifyStorageBlocked(); throw new StorageFullError(); }
    throw new Error(rowErr.message);
  }
  await setCachedAudio(path, blob); // re-opening on this device costs nothing
  return { path, name, size: blob.size, type };
}

/**
 * Save (create or update). `blobs` maps a local id ("reference", "guide",
 * "refvocal", "take:<id>") to the file to upload; entries already saved
 * (present in `existing`) are skipped. Returns the project id and the files.
 */
export async function saveVocalProject(o: {
  projectId: string | null; name: string;
  state: Omit<VocalSessionState, "kind" | "version" | "savedAt" | "reference" | "guide" | "refVocal" | "takes"> & { takes: Omit<SavedTake, "file">[] };
  blobs: { id: string; blob: Blob; name: string }[];
  existing: Record<string, SavedFile>;
  onProgress?: (label: string, pct: number) => void;
}): Promise<{ projectId: string; files: Record<string, SavedFile> }> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to save projects.");
  let projectId = o.projectId;
  if (!projectId) {
    const { data, error } = await supabase.from("projects").insert({
      user_id: user.id, name: o.name, workflow: VOCAL_WORKFLOW, status: "completed", progress: 100,
      processing_stage: "completed", current_task: "Saved", stem_count: o.state.takes.length, expires_at: null,
    }).select("id").single();
    if (error || !data) {
      if (isCheck(error?.message)) throw new WorkflowNotAllowedError();
      if (isRls(error?.message)) { notifyStorageBlocked(); throw new StorageFullError(); }
      throw new Error(error?.message ?? "Couldn't create the project");
    }
    projectId = data.id as string;
  }
  const files: Record<string, SavedFile> = { ...o.existing };
  const todo = o.blobs.filter(b => !files[b.id]);
  for (let i = 0; i < todo.length; i++) {
    const b = todo[i];
    o.onProgress?.(`Uploading ${b.name}…`, i / Math.max(1, todo.length));
    files[b.id] = await uploadOne(user.id, projectId, b.id.replace(/[:]/g, "-"), b.blob, b.name);
  }
  const state: VocalSessionState = {
    kind: "vocal-surgeon", version: 1, savedAt: new Date().toISOString(),
    reference: files.reference ?? null, guide: files.guide ?? null, refVocal: files.refvocal ?? null,
    refHasSinger: o.state.refHasSinger, bpmText: o.state.bpmText, manualKey: o.state.manualKey, refLane: o.state.refLane,
    takes: o.state.takes.filter(t => files[`take:${t.id}`]).map(t => ({ ...t, file: files[`take:${t.id}`] })),
  };
  o.onProgress?.("Saving the session…", 0.98);
  const { error } = await supabase.from("projects").update({ name: o.name, daw_state: state, stem_count: state.takes.length, current_task: `Saved · ${state.takes.length} take${state.takes.length === 1 ? "" : "s"}` }).eq("id", projectId);
  if (error) throw new Error(error.message);
  return { projectId, files };
}

/** Remove files that are no longer part of the session (deleted takes, replaced reference). */
export async function removeSavedFiles(paths: string[]) {
  if (!paths.length) return;
  await supabase.storage.from(BUCKET).remove(paths);
  await supabase.from("project_files").delete().in("file_path", paths);
}

export async function loadVocalProject(id: string): Promise<{ name: string; state: VocalSessionState } | null> {
  const { data, error } = await supabase.from("projects").select("id,name,workflow,daw_state").eq("id", id).single();
  if (error || !data || data.workflow !== VOCAL_WORKFLOW) return null;
  const st = data.daw_state as VocalSessionState | null;
  if (!st || st.kind !== "vocal-surgeon") return null;
  return { name: data.name as string, state: st };
}

export async function listVocalProjects(): Promise<VocalProjectSummary[]> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data } = await supabase.from("projects").select("id,name,created_at,stem_count").eq("user_id", user.id).eq("workflow", VOCAL_WORKFLOW).order("created_at", { ascending: false }).limit(30);
  return (data ?? []).map(r => ({ id: r.id as string, name: r.name as string, createdAt: r.created_at as string, takes: (r.stem_count as number) ?? 0 }));
}

/** Cache-first: this device → (playback budget) → Supabase once, then cached. */
export async function fetchSavedAudio(path: string, projectId?: string): Promise<Blob | null> {
  const hit = await getCachedAudio(path);
  if (hit) return hit;
  const budget = await checkEgressBudget();
  if (!budget.allowed) { notifyEgressBlocked(); return null; }
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600);
  if (error || !data) return null;
  const blob = await fetchAndLogAudio(data.signedUrl, "preview_play", projectId);
  checkUsageSlabsAndNotify();
  await setCachedAudio(path, blob);
  return blob;
}

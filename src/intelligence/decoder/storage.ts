// src/intelligence/decoder/storage.ts
// Browser-side persistence for the Decoder. A decoded song is a normal
// project (workflow "decoder"):
//   projects       → one row per song (no expiry — kept until the user deletes it)
//   project_files  → the original upload
//   project_stems  → one row per decoded stem
// Because these are the same tables Stems/AI use, storage limits (RLS),
// storage meters and account deletion all cover the Decoder automatically.
//
// Egress rules:
//   • Decoding happens in the browser from the copy the user just picked, so
//     decoding itself never downloads anything from Supabase.
//   • Every file we upload is also written to the browser audio cache under its
//     storage path, so playing or downloading it later on this device costs zero egress.
//   • Saved files are fetched from Supabase only on a cache miss (another device,
//     cleared browser data), only when the user plays or downloads them; that
//     one fetch is logged to usage_events and then cached.

import { supabase } from "@/lib/supabase";
import { fetchAndLogAudio, notifyStorageBlocked } from "@/lib/usageTracking";
import { cacheFirst, setCachedAudio } from "@/lib/audioCache";
import { deleteProjectCompletely } from "@/lib/deleteProject";
import { STEM_META, isStemKey, type DecodeFormat, type StemKey } from "./types";

const BUCKET = "project-files";
export const DECODER_WORKFLOW = "decoder";

export class StorageFullError extends Error {
  constructor() {
    super("Your plan's storage limit was reached. Delete older projects or upgrade your plan to keep decoding.");
    this.name = "StorageFullError";
  }
}

const isRlsError = (msg?: string) => !!msg && /row-level security|policy|quota|exceeded/i.test(msg);

// How a decoded stem maps onto your existing Stems sections/slots.
const STEM_SLOT: Record<StemKey, { section: string; slot: string }> = {
  vocals: { section: "vocals",      slot: "lead_vocal" },
  drums:  { section: "drums",       slot: "percussion" },
  bass:   { section: "instruments", slot: "bass" },
  guitar: { section: "instruments", slot: "guitar" },
  piano:  { section: "instruments", slot: "piano" },
  other:  { section: "other",       slot: "misc" },
};

const safe = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, "_");

// ─────────────────────────────────────────────────────────────────────────────
// Types returned to the page
// ─────────────────────────────────────────────────────────────────────────────
export interface SavedAudio {
  path: string;
  size: number;
  type: string;
}

export interface SavedStem extends SavedAudio {
  rowId: string;
  key: StemKey;
}

export interface DecoderProject {
  id: string;
  name: string;
  createdAt: string;
  stage: string;          // "uploaded" | "analysing" | "completed" | "error"
  currentTask: string | null;
  original: (SavedAudio & { rowId: string; fileName: string }) | null;
  stems: SavedStem[];
  format: DecodeFormat;
}

export interface DecoderProjectSummary {
  id: string;
  name: string;
  createdAt: string;
  stage: string;
  stemCount: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Create: project row + original upload
// ─────────────────────────────────────────────────────────────────────────────
export async function createDecoderProject(userId: string, file: File, name: string): Promise<{ projectId: string; originalPath: string }> {
  const { data: project, error: projErr } = await supabase.from("projects").insert({
    user_id:          userId,
    name,
    workflow:         DECODER_WORKFLOW,
    status:           "processing",
    progress:         10,
    current_task:     "Uploading track...",
    processing_stage: "uploaded",
    stem_count:       0,
    expires_at:       null, // kept until the user deletes it
  }).select("id").single();

  if (projErr || !project) {
    console.error("[Decoder] project insert failed:", projErr);
    if (isRlsError(projErr?.message)) { notifyStorageBlocked(); throw new StorageFullError(); }
    throw new Error(projErr?.message ?? "Could not create the project.");
  }

  const projectId = project.id as string;
  const originalPath = `${userId}/decoder/${projectId}/original-${Date.now()}-${safe(file.name)}`;
  const contentType = file.type || "audio/wav";

  const { error: upErr } = await supabase.storage.from(BUCKET).upload(originalPath, file, { contentType });
  if (upErr) {
    await supabase.from("projects").delete().eq("id", projectId);
    if (isRlsError(upErr.message)) { notifyStorageBlocked(); throw new StorageFullError(); }
    throw new Error(`Upload failed: ${upErr.message}`);
  }

  const { error: rowErr } = await supabase.from("project_files").insert({
    project_id: projectId,
    user_id:    userId,
    file_name:  file.name,
    file_path:  originalPath,
    file_type:  contentType,
    file_size:  file.size,
  });
  if (rowErr) {
    await supabase.storage.from(BUCKET).remove([originalPath]);
    await supabase.from("projects").delete().eq("id", projectId);
    if (isRlsError(rowErr.message)) { notifyStorageBlocked(); throw new StorageFullError(); }
    throw new Error(rowErr.message);
  }

  // We already have the bytes — cache them so playback never costs egress.
  setCachedAudio(originalPath, file);
  return { projectId, originalPath };
}

export async function updateDecoderProject(projectId: string, fields: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.from("projects").update(fields).eq("id", projectId);
  if (error) console.warn("[Decoder] project update failed:", error);
}

// ─────────────────────────────────────────────────────────────────────────────
// Save one decoded stem
// ─────────────────────────────────────────────────────────────────────────────
export async function saveStem(
  userId: string, projectId: string, trackName: string,
  key: StemKey, blob: Blob, format: DecodeFormat, orderIndex: number,
): Promise<SavedStem> {
  const path = `${userId}/decoder/${projectId}/${key}-${Date.now()}.${format}`;
  const contentType = blob.type || (format === "wav" ? "audio/wav" : "audio/mpeg");

  const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType });
  if (upErr) {
    if (isRlsError(upErr.message)) { notifyStorageBlocked(); throw new StorageFullError(); }
    throw new Error(`Could not save ${STEM_META[key].label}: ${upErr.message}`);
  }

  const { section, slot } = STEM_SLOT[key];
  const { data: row, error: rowErr } = await supabase.from("project_stems").insert({
    project_id:            projectId,
    user_id:               userId,
    file_name:             slot,
    original_name:         `${trackName} - ${STEM_META[key].label}.${format}`,
    file_path:             path,
    file_type:             contentType,
    file_size:             blob.size,
    section,
    slot,
    slot_index:            1,
    confidence:            0.95,
    identification_method: "audio",
    needs_review:          false,
    processing_stage:      "uploaded",
    progress:              0,
    current_task:          "Decoded",
    order_index:           orderIndex,
    mix_role:              key === "vocals" ? "main" : "supporting",
  }).select("id").single();

  if (rowErr || !row) {
    await supabase.storage.from(BUCKET).remove([path]);
    if (isRlsError(rowErr?.message)) { notifyStorageBlocked(); throw new StorageFullError(); }
    throw new Error(`Could not save ${STEM_META[key].label}: ${rowErr?.message ?? "unknown error"}`);
  }

  setCachedAudio(path, blob);
  return { rowId: row.id as string, key, path, size: blob.size, type: contentType };
}

// ─────────────────────────────────────────────────────────────────────────────
// Read
// ─────────────────────────────────────────────────────────────────────────────
export async function listDecoderProjects(userId: string): Promise<DecoderProjectSummary[]> {
  const { data, error } = await supabase
    .from("projects")
    .select("id, name, processing_stage, created_at, stem_count")
    .eq("user_id", userId)
    .eq("workflow", DECODER_WORKFLOW)
    .order("created_at", { ascending: false });
  if (error) { console.warn("[Decoder] list failed:", error); return []; }
  return (data ?? []).map(p => ({
    id: p.id, name: p.name, createdAt: p.created_at,
    stage: p.processing_stage ?? "uploaded", stemCount: p.stem_count ?? 0,
  }));
}

/** Rows only — no audio is downloaded here. */
export async function loadDecoderProject(projectId: string): Promise<DecoderProject | null> {
  const { data: project, error } = await supabase
    .from("projects")
    .select("id, name, created_at, processing_stage, current_task, workflow")
    .eq("id", projectId)
    .single();
  if (error || !project || project.workflow !== DECODER_WORKFLOW) return null;

  const [{ data: files }, { data: stemRows }] = await Promise.all([
    supabase.from("project_files")
      .select("id, file_name, file_path, file_size, file_type")
      .eq("project_id", projectId).limit(1),
    supabase.from("project_stems")
      .select("id, slot, section, file_path, file_size, file_type, order_index")
      .eq("project_id", projectId).order("order_index", { ascending: true }),
  ]);

  const slotToKey = (slot: string): StemKey | null => {
    const base = slot.replace(/_\d+$/, "");
    const hit = (Object.keys(STEM_SLOT) as StemKey[]).find(k => STEM_SLOT[k].slot === base);
    return hit ?? (isStemKey(base) ? base : null);
  };

  const stems: SavedStem[] = (stemRows ?? []).flatMap(r => {
    const key = slotToKey(r.slot ?? "");
    return key ? [{ rowId: r.id, key, path: r.file_path, size: r.file_size ?? 0, type: r.file_type ?? "" }] : [];
  });

  const f = files?.[0];
  return {
    id: project.id,
    name: project.name,
    createdAt: project.created_at,
    stage: project.processing_stage ?? "uploaded",
    currentTask: project.current_task ?? null,
    original: f ? { rowId: f.id, fileName: f.file_name, path: f.file_path, size: f.file_size ?? 0, type: f.file_type ?? "" } : null,
    stems,
    format: stems.some(s => s.path.endsWith(".wav")) ? "wav" : "mp3",
  };
}

/**
 * Get a saved file's audio: browser cache first (free), Supabase only on a
 * miss (logged + cached so it's free next time).
 */
export async function loadSavedAudio(path: string, projectId: string): Promise<Blob> {
  const blob = await cacheFirst(path, async () => {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 10);
    if (error || !data?.signedUrl) throw new Error("Could not open this file.");
    return fetchAndLogAudio(data.signedUrl, "preview_play", projectId);
  });
  if (!blob) throw new Error("Could not open this file.");
  return blob;
}

// ─────────────────────────────────────────────────────────────────────────────
// Delete — same full wipe as every other project (storage + rows + browser cache)
// ─────────────────────────────────────────────────────────────────────────────
export async function deleteDecoderProject(project: DecoderProject): Promise<void> {
  await deleteProjectCompletely(project.id);
}

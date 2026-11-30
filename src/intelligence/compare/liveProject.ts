/**
 * Mix Doctor Live — saved projects (Supabase). src/intelligence/compare/liveProject.ts
 *
 * A live session saved as a normal `projects` row (workflow "mix_live"):
 *   • projects.daw_state — the session, re-saved every 10 s while it changes:
 *     DAW / session details, the genre standard (fixed for the project), the
 *     FIRST reading (first full play) and the LATEST reading, score history,
 *     change log, the step-by-step progress and the instrument captures.
 *     Numbers only — a few tens of kB.
 *   • project_files — the whole-song map (per-second numbers, gzip), uploaded
 *     when it changed, at most once a minute (a new file, then the previous
 *     one is removed, so the storage used doesn't grow). Cached in the browser.
 */
import { supabase } from "@/lib/supabase";
import { deleteCachedAudio, getCachedAudio, setCachedAudio } from "@/lib/audioCache";
import { checkEgressBudget, checkUsageSlabsAndNotify, fetchAndLogAudio, notifyEgressBlocked, notifyStorageBlocked } from "@/lib/usageTracking";
import { BANDS, type BandKey } from "./analyze";
import type { CycleReading, LiveChange, LiveScores } from "./live";
import type { SavedSong } from "./songmap";
import { evaluateSteps, type StepId, type Workflow } from "./improve";
import type { InstrumentCapture } from "./instruments";

export const LIVE_WORKFLOW = "mix_live";
const BUCKET = "project-files";

export const LIVE_WORKFLOW_SQL = `-- allow Mix Doctor Live projects (run once in the Supabase SQL editor)
alter table public.projects drop constraint if exists projects_workflow_check;
alter table public.projects add constraint projects_workflow_check
  check (workflow in ('ai_assisted','ai_assisted_stems','producer_mode','producer_mode_stems','decoder','vocal_surgeon','mix_live'));`;

export class LiveWorkflowNotAllowedError extends Error {
  constructor() { super("Supabase doesn't accept Mix Doctor Live projects yet — run the one-time SQL shown on the page."); this.name = "LiveWorkflowNotAllowedError"; }
}
const isRls = (m?: string) => !!m && /row-level security|policy|quota|exceeded/i.test(m);
const isCheck = (m?: string) => !!m && /projects_workflow_check|violates check constraint/i.test(m);

/** One reading boiled down to the numbers the "first play → now" view needs. */
export interface ReadingSummary {
  t: number;
  ind: number; trans: number; match: number | null;
  envs: Record<string, number>;
  bands: Record<BandKey, number>;   // mids-aligned dB
  integrated: number; truePeak: number; width: number; lra: number | null; psr: number | null; correlation: number;
  steps: Record<StepId, number>;
  seconds: number;                  // how much of the song this reading covers
}

export interface LiveProjectMeta { daw: string; session: string; artist: string; tempo: string; key: string; notes: string }
export interface LiveProjectState {
  kind: "mix-live"; version: 1; savedAt: string;
  meta: LiveProjectMeta;
  genre: string;
  first: ReadingSummary | null;
  latest: ReadingSummary | null;
  history: LiveScores[];
  changes: LiveChange[];
  workflow: Workflow | null;
  captures: InstrumentCapture[];
  songMap: { path: string; size: number; seconds: number; savedAt: string } | null;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
export function summarise(c: CycleReading, genre: string, caps: InstrumentCapture[]): ReadingSummary {
  const p = c.profile;
  const steps = {} as Record<StepId, number>;
  for (const s of evaluateSteps(p, genre, caps)) steps[s.def.id] = s.score;
  const bands = {} as Record<BandKey, number>;
  for (const b of BANDS) bands[b.key] = r1(c.bands[b.key]);
  const envs: Record<string, number> = {};
  for (const [k, v] of Object.entries(c.envs)) envs[k] = r1(v);
  return {
    t: c.t, ind: r1(c.ind), trans: r1(c.trans), match: c.match == null ? null : r1(c.match), envs, bands,
    integrated: r1(p.integrated), truePeak: r1(p.truePeak), width: r1(p.width), lra: p.lra == null ? null : r1(p.lra), psr: p.psr == null ? null : r1(p.psr), correlation: Math.round(p.correlation * 100) / 100,
    steps, seconds: Math.round(p.duration),
  };
}

/** Keep the history small: at most ~300 points, evenly thinned. */
function thin<T>(a: T[], n = 300): T[] {
  if (a.length <= n) return a;
  const step = a.length / n;
  return Array.from({ length: n }, (_, i) => a[Math.floor(i * step)]).concat(a[a.length - 1]);
}

export async function createLiveProject(name: string): Promise<string> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to save projects.");
  const { data, error } = await supabase.from("projects").insert({
    user_id: user.id, name, workflow: LIVE_WORKFLOW, status: "completed", progress: 100,
    processing_stage: "completed", current_task: "Mix Doctor Live", stem_count: 0, expires_at: null,
  }).select("id").single();
  if (error || !data) {
    if (isCheck(error?.message)) throw new LiveWorkflowNotAllowedError();
    if (isRls(error?.message)) { notifyStorageBlocked(); throw new Error("Your plan's storage is full — delete older projects to save this one."); }
    throw new Error(error?.message ?? "Couldn't create the project");
  }
  return data.id as string;
}

export async function saveLiveProject(id: string, name: string, s: Omit<LiveProjectState, "kind" | "version" | "savedAt">): Promise<void> {
  const state: LiveProjectState = { kind: "mix-live", version: 1, savedAt: new Date().toISOString(), ...s, history: thin(s.history), changes: s.changes.slice(0, 100) };
  const task = s.first && s.latest ? `Industry ${s.first.ind.toFixed(1)} → ${s.latest.ind.toFixed(1)}` : "Mix Doctor Live";
  const { error } = await supabase.from("projects").update({ name, daw_state: state, current_task: task, genre: s.genre, stem_count: s.captures.length }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function loadLiveProject(id: string): Promise<{ name: string; state: LiveProjectState } | null> {
  const { data, error } = await supabase.from("projects").select("id,name,workflow,daw_state").eq("id", id).single();
  if (error || !data || data.workflow !== LIVE_WORKFLOW) return null;
  const st = data.daw_state as LiveProjectState | null;
  if (!st || st.kind !== "mix-live") return { name: data.name as string, state: emptyState() };
  return { name: data.name as string, state: st };
}
export function emptyState(): LiveProjectState {
  return { kind: "mix-live", version: 1, savedAt: "", meta: { daw: "Pro Tools", session: "", artist: "", tempo: "", key: "", notes: "" }, genre: "other", first: null, latest: null, history: [], changes: [], workflow: null, captures: [], songMap: null };
}

// ── working copy in this browser ────────────────────────────────────────────
// Written on every change (instant, works offline); Supabase is the synced
// backup. On open, whichever copy is newer wins.
const LOCAL = (id: string) => `nokashi-live-project:${id}`;
export interface LocalProject { name: string; state: LiveProjectState; synced: boolean }
export function saveLocalProject(id: string, lp: LocalProject) {
  try { localStorage.setItem(LOCAL(id), JSON.stringify({ ...lp, state: { ...lp.state, history: thin(lp.state.history), changes: lp.state.changes.slice(0, 100) } })); } catch { /* quota — Supabase still has it */ }
}
export function loadLocalProject(id: string): LocalProject | null {
  try { const raw = localStorage.getItem(LOCAL(id)); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
export function markLocalSynced(id: string) {
  const lp = loadLocalProject(id);
  if (lp && !lp.synced) saveLocalProject(id, { ...lp, synced: true });
}

// ── the song map file ───────────────────────────────────────────────────────
// [u32 header length][header JSON][rows Float32][fingerprint Float32], gzipped
async function gzip(buf: ArrayBuffer): Promise<Blob> {
  if (typeof CompressionStream === "undefined") return new Blob([buf], { type: "application/octet-stream" });
  const s = new Blob([buf]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Blob([await new Response(s).arrayBuffer()], { type: "application/gzip" });
}
async function gunzip(b: Blob): Promise<ArrayBuffer> {
  if (b.type !== "application/gzip" || typeof DecompressionStream === "undefined") {
    const raw = await b.arrayBuffer();
    // gzip magic number: try to decompress even if the type got lost
    const u = new Uint8Array(raw, 0, 2);
    if (u[0] !== 0x1f || u[1] !== 0x8b || typeof DecompressionStream === "undefined") return raw;
  }
  const s = b.stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(s).arrayBuffer();
}
export async function encodeSongMap<B>(s: SavedSong<B>): Promise<Blob> {
  const { rows, ref, ...head } = s;
  const hj = new TextEncoder().encode(JSON.stringify(head));
  const pad = (4 - ((4 + hj.length) % 4)) % 4; // keep the float data 4-byte aligned
  const out = new ArrayBuffer(4 + hj.length + pad + rows.byteLength + ref.byteLength);
  new DataView(out).setUint32(0, hj.length + pad, true);
  new Uint8Array(out, 4, hj.length).set(hj);
  new Uint8Array(out, 4 + hj.length, pad).fill(32); // spaces: still valid JSON
  new Float32Array(out, 4 + hj.length + pad, rows.length).set(rows);
  new Float32Array(out, 4 + hj.length + pad + rows.byteLength, ref.length).set(ref);
  return gzip(out);
}
export async function decodeSongMap<B>(b: Blob): Promise<SavedSong<B> | null> {
  try {
    const buf = await gunzip(b);
    const hl = new DataView(buf).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
    const nRows = head.len * head.stride, nRef = buf.byteLength - 4 - hl - nRows * 4;
    const rows = new Float32Array(buf.slice(4 + hl, 4 + hl + nRows * 4));
    const ref = new Float32Array(buf.slice(4 + hl + nRows * 4, 4 + hl + nRows * 4 + nRef));
    return { ...head, rows, ref };
  } catch { return null; }
}

/**
 * Upload the project's song map as a new file, then remove the previous one —
 * the same create-then-delete pattern as every other saved file (storage rules
 * allow creating and deleting your own files, not overwriting them), so the
 * storage used never grows. Returns the new path.
 */
export async function uploadSongMap(projectId: string, blob: Blob, prevPath: string | null): Promise<string> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to save projects.");
  // storage rules may only allow the folders the app already uses: try ours, then the Vocal Surgeon
  // folder (same project-id layout, also swept when the project is deleted); remember what worked
  const DIR_KEY = "nokashi-live-mapdir";
  let pref = "mixlive";
  try { pref = localStorage.getItem(DIR_KEY) || "mixlive"; } catch { /* ignore */ }
  const dirs = pref === "vocal" ? ["vocal", "mixlive"] : ["mixlive", "vocal"];
  let path = "", lastErr = "";
  for (const dir of dirs) {
    const tryPath = `${user.id}/${dir}/${projectId}/songmap-${Date.now()}.bin`;
    const { error } = await supabase.storage.from(BUCKET).upload(tryPath, blob, { contentType: "application/gzip" });
    if (!error) { path = tryPath; try { localStorage.setItem(DIR_KEY, dir); } catch { /* ignore */ } break; }
    lastErr = error.message;
    if (/quota|exceeded/i.test(error.message)) { notifyStorageBlocked(); break; }
    if (!/row-level security|policy|unauthori|not allowed|forbidden/i.test(error.message)) break; // only folder rules are worth a second try
  }
  if (!path) throw new Error(`Song map upload failed: ${lastErr}`);
  const { error: rowErr } = await supabase.from("project_files").insert({ project_id: projectId, user_id: user.id, file_name: "songmap.bin", file_path: path, file_type: "application/gzip", file_size: blob.size });
  if (rowErr) console.warn("[MixLive] project_files row:", rowErr.message);
  await setCachedAudio(path, blob); // re-opening on this device downloads nothing
  if (prevPath && prevPath !== path) {
    await supabase.storage.from(BUCKET).remove([prevPath]);
    await supabase.from("project_files").delete().eq("file_path", prevPath);
    void deleteCachedAudio(prevPath);
  }
  return path;
}

/** Cache-first download of the song map (another device: once, within the playback budget). */
export async function downloadSongMap(path: string, projectId: string): Promise<Blob | null> {
  const hit = await getCachedAudio(path);
  if (hit) return hit;
  const budget = await checkEgressBudget();
  if (!budget.allowed) { notifyEgressBlocked(); return null; }
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600);
  if (error || !data) return null;
  const blob = await fetchAndLogAudio(data.signedUrl, "daw_stem_load", projectId);
  checkUsageSlabsAndNotify();
  await setCachedAudio(path, blob);
  return blob;
}

/**
 * DAW session persistence — src/intelligence/daw/session.ts
 *
 * Saves to projects.daw_state (jsonb). A copy is always kept in the browser
 * (localStorage) so nothing is lost if the network drops or the column has
 * not been added yet. Settings are a few KB — no storage / egress impact.
 */
import { supabase } from "@/lib/supabase";
import {
  defaultFx, defaultMaster, normaliseState,
  type ChannelSettings, type DawState, type FxSettings, type MasterSettings, type MixDecisionSnapshot,
} from "./types";

export const AI_ENGINE_TAG = "aura-mixer-v5 + aura-master-v2.1 (genre)";
const localKey = (projectId: string) => `nokashi-daw-v1:${projectId}`;

export function makeAiSnapshot(channels: Record<string, ChannelSettings>, master: MasterSettings, genre = "other", fx: FxSettings = defaultFx()): MixDecisionSnapshot {
  return { genre, channels: structuredClone(channels), master: structuredClone(master), fx: { ...fx }, createdAt: new Date().toISOString(), engine: AI_ENGINE_TAG };
}

export function freshState(ai: MixDecisionSnapshot): DawState {
  return {
    version: 1, genre: ai.genre, channels: structuredClone(ai.channels), master: structuredClone(ai.master), fx: { ...ai.fx },
    ai, lastExport: null, updatedAt: new Date().toISOString(),
  };
}

/** Master settings from the legacy projects.master_* columns (pre-V2 projects). */
export function masterFromColumns(p: any): MasterSettings {
  const m = defaultMaster();
  const n = (v: any, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    ...m,
    inputGain: n(p?.master_input_gain, m.inputGain),
    lowShelfGain: n(p?.master_low_shelf_gain, m.lowShelfGain), lowShelfFreq: n(p?.master_low_shelf_freq, m.lowShelfFreq),
    highShelfGain: n(p?.master_high_shelf_gain, m.highShelfGain), highShelfFreq: n(p?.master_high_shelf_freq, m.highShelfFreq),
    saturationDrive: n(p?.master_saturation_drive, m.saturationDrive),
    limiterCeiling: n(p?.master_limiter_ceiling, m.limiterCeiling), targetLUFS: n(p?.master_target_lufs, m.targetLUFS),
  };
}

/** Prefer whichever copy (DB or browser) was saved last. */
export function loadState(projectId: string, dbValue: any): DawState | null {
  const db = normaliseState(dbValue);
  let local: DawState | null = null;
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(localKey(projectId)) : null;
    if (raw) local = normaliseState(JSON.parse(raw));
  } catch { /* private mode / bad JSON */ }
  if (db && local) return Date.parse(local.updatedAt) > Date.parse(db.updatedAt) ? local : db;
  return db ?? local;
}

export type SaveResult = { ok: true } | { ok: false; reason: "missing-column" | "network" | "auth"; message: string };

export async function saveState(projectId: string, state: DawState): Promise<SaveResult> {
  const stamped = { ...state, updatedAt: new Date().toISOString() };
  try { window.localStorage.setItem(localKey(projectId), JSON.stringify(stamped)); } catch { /* quota */ }
  const { error } = await supabase.from("projects").update({ daw_state: stamped }).eq("id", projectId);
  if (!error) return { ok: true };
  const msg = error.message ?? String(error);
  if (/daw_state/.test(msg) && /(column|schema)/i.test(msg)) return { ok: false, reason: "missing-column", message: msg };
  if (/JWT|auth|permission|policy/i.test(msg)) return { ok: false, reason: "auth", message: msg };
  return { ok: false, reason: "network", message: msg };
}

export function clearLocal(projectId: string) {
  try { window.localStorage.removeItem(localKey(projectId)); } catch { /* */ }
}

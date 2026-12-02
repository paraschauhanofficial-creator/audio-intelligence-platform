// src/lib/music/client.ts
// Browser helpers for the Grow module: signed-in fetch + a small localStorage cache,
// so moving between pages doesn't re-ask the server (or burn API quota).

import { supabase } from "@/lib/supabase";

export async function authHeader(): Promise<Record<string, string>> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
}

export async function api<T = any>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), ...(await authHeader()) } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? `Request failed (${res.status})`);
  return j as T;
}

const PREFIX = "nk-grow:";

export function readCache<T>(key: string, ttlMs: number): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    return Date.now() - t < ttlMs ? (v as T) : null;
  } catch { return null; }
}

export function writeCache(key: string, v: unknown) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify({ t: Date.now(), v })); }
  catch {
    // Full: drop our oldest entries and try once more
    try {
      const mine = Object.keys(localStorage).filter(k => k.startsWith(PREFIX));
      mine.sort((a, b) => (JSON.parse(localStorage.getItem(a) ?? "{}").t ?? 0) - (JSON.parse(localStorage.getItem(b) ?? "{}").t ?? 0));
      for (const k of mine.slice(0, Math.ceil(mine.length / 2))) localStorage.removeItem(k);
      localStorage.setItem(PREFIX + key, JSON.stringify({ t: Date.now(), v }));
    } catch { /* give up quietly */ }
  }
}

export async function cachedApi<T>(url: string, ttlMs: number, force = false): Promise<T> {
  if (!force) { const hit = readCache<T>(url, ttlMs); if (hit) return hit; }
  const v = await api<T>(url);
  writeCache(url, v);
  return v;
}

export function cacheAge(url: string): number | null {
  try { const raw = localStorage.getItem(PREFIX + url); return raw ? Date.now() - JSON.parse(raw).t : null; } catch { return null; }
}

/** Next time the scheduler should run (set by the Publish page / runner). */
export const NEXT_DUE_KEY = "nk-publish-next";
export function setNextDue(iso: string | null) {
  try { if (iso) localStorage.setItem(NEXT_DUE_KEY, iso); else localStorage.removeItem(NEXT_DUE_KEY); } catch { /* */ }
}

/** Posts you publish yourself: the ticker shows a notification when each is due. */
export const REMINDERS_KEY = "nk-publish-reminders";
export interface Reminder { id: string; at: string; title: string }
export function setReminders(list: Reminder[]) {
  try { localStorage.setItem(REMINDERS_KEY, JSON.stringify(list)); } catch { /* */ }
}

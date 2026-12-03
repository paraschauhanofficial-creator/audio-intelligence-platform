// src/components/admin/watchStore.ts — the admin "studio watch" state, shared by the
// global heartbeat (SessionWatch), the navbar button and the online panel.
"use client";

import { useSyncExternalStore } from "react";

export interface OnlineUser {
  user_id: string; name: string | null; email: string | null; role: string | null;
  path: string | null; module: string | null; project_id: string | null; project_name: string | null;
  status: "active" | "away" | "offline"; device: string | null; started_at: string; last_seen: string;
}
export interface AdminEvent {
  id: number; at: string; kind: string; label: string; severity: "info" | "low" | "medium" | "high";
  user_id: string | null; email: string | null; name: string | null; path: string | null; ip: string | null;
  detail: Record<string, unknown> | null;
}
export interface SelfInfo extends OnlineUser { plan: string | null; ip: string | null }
export interface Toast { id: string; tone: "login" | "low" | "medium" | "high"; title: string; body: string; at: number }

interface State {
  isAdmin: boolean; me: string | null; self: SelfInfo | null;
  online: OnlineUser[]; recent: OnlineUser[]; events: AdminEvent[];
  panelOpen: boolean; tab: "online" | "logins" | "security";
  seenSecurityAt: string;            // alerts after this time are "new"
  toasts: Toast[];
  updatedAt: number;
}

const SEEN_KEY = "nk-watch-seen";
let state: State = {
  isAdmin: false, me: null, self: null, online: [], recent: [], events: [], panelOpen: false, tab: "online",
  seenSecurityAt: (() => { try { return localStorage.getItem(SEEN_KEY) ?? new Date(0).toISOString(); } catch { return new Date(0).toISOString(); } })(),
  toasts: [], updatedAt: 0,
};
const subs = new Set<() => void>();
export function getWatch() { return state; }
export function setWatch(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  subs.forEach(f => f());
}
export function useWatch(): State {
  return useSyncExternalStore(cb => { subs.add(cb); return () => subs.delete(cb); }, getWatch, getWatch);
}
export function markSecuritySeen() {
  const now = new Date().toISOString();
  try { localStorage.setItem(SEEN_KEY, now); } catch { /* */ }
  setWatch({ seenSecurityAt: now });
}
export const unseenAlerts = (s: State) => s.events.filter(e => e.severity !== "info" && e.severity !== "low" && e.at > s.seenSecurityAt).length;

export function pushToast(t: Omit<Toast, "id" | "at">) {
  const toast: Toast = { ...t, id: `${Date.now()}-${Math.random()}`, at: Date.now() };
  setWatch(s => ({ toasts: [...s.toasts.slice(-3), toast] }));
  setTimeout(() => setWatch(s => ({ toasts: s.toasts.filter(x => x.id !== toast.id) })), t.tone === "high" ? 14000 : 7000);
}

export const timeAgo = (iso: string, now = Date.now()) => {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
};
export const duration = (iso: string, now = Date.now()) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

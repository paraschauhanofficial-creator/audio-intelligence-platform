"use client";
// Filters for the admin views: artist, stage, deadline, who it's waiting on, status, search.
import Link from "next/link";
import { Search } from "lucide-react";
import { STAGES, progressOf, waitingOn, type Session } from "@/lib/studioSessions";

const NS = "var(--ns)";

export interface SessionFilter { artist: string; stage: string; deadline: string; waiting: string; status: string; q: string }
export const NO_FILTER: SessionFilter = { artist: "", stage: "", deadline: "", waiting: "", status: "active", q: "" };

export function applyFilter(list: Session[], f: SessionFilter) {
  const q = f.q.trim().toLowerCase();
  return list.filter(s => {
    const p = progressOf(s);
    if (f.artist && s.user_id !== f.artist) return false;
    if (f.stage && String(s.stage) !== f.stage) return false;
    if (f.status && s.status !== f.status) return false;
    if (f.waiting && waitingOn(s) !== f.waiting) return false;
    if (f.deadline === "overdue" && !p.late) return false;
    if (f.deadline === "week" && !(s.status === "active" && p.left >= 0 && p.left <= 7)) return false;
    if (f.deadline === "month" && !(s.status === "active" && p.left >= 0 && p.left <= 31)) return false;
    if (q && !`${s.title} ${s.code} ${s.artist?.name ?? ""} ${s.artist?.email ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => (a.status === "active" ? 0 : 1) - (b.status === "active" ? 0 : 1) || a.due_at.localeCompare(b.due_at));
}

export function Filters({ sessions, f, set }: { sessions: Session[]; f: SessionFilter; set: (f: SessionFilter) => void }) {
  const artists = [...new Map(sessions.map(s => [s.user_id, s.artist?.name ?? "Artist"])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const sel = "h-9 px-2.5 rounded-md border bg-transparent text-[12.5px]";
  const st = { borderColor: "var(--border)", color: "var(--text)", backgroundColor: "var(--surface)" };
  return (
    <div className="flex flex-wrap gap-2">
      <select aria-label="Artist" value={f.artist} onChange={e => set({ ...f, artist: e.target.value })} className={sel} style={st}><option value="">All artists</option>{artists.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
      <select aria-label="Stage" value={f.stage} onChange={e => set({ ...f, stage: e.target.value })} className={sel} style={st}><option value="">Any stage</option>{STAGES.map(x => <option key={x.n} value={x.n}>{x.n} · {x.title}</option>)}</select>
      <select aria-label="Deadline" value={f.deadline} onChange={e => set({ ...f, deadline: e.target.value })} className={sel} style={st}><option value="">Any deadline</option><option value="week">Due within 7 days</option><option value="month">Due within a month</option><option value="overdue">Overdue</option></select>
      <select aria-label="Waiting on" value={f.waiting} onChange={e => set({ ...f, waiting: e.target.value })} className={sel} style={st}><option value="">Waiting on anyone</option><option value="studio">Waiting on studio (you)</option><option value="artist">Waiting on artist</option></select>
      <select aria-label="Status" value={f.status} onChange={e => set({ ...f, status: e.target.value })} className={sel} style={st}><option value="active">Active</option><option value="delivered">Delivered</option><option value="cancelled">Cancelled</option><option value="">All</option></select>
      <label className="flex items-center gap-2 h-9 px-2.5 rounded-md border flex-1 min-w-[180px]" style={{ borderColor: "var(--border)" }}>
        <Search size={14} style={{ color: "var(--text-muted)" }} /><input value={f.q} onChange={e => set({ ...f, q: e.target.value })} placeholder="Search track or artist…" className="bg-transparent outline-none text-[12.5px] flex-1 min-w-0" aria-label="Search" />
      </label>
    </div>
  );
}

/** Studio Session ↔ Studio Session Admin switch (admins only). */
export function SessionsTabs({ on }: { on: "session" | "admin" | "clients" | "archive" }) {
  const tab = (active: boolean) => ({ color: active ? NS : "var(--text-muted)", borderColor: active ? `color-mix(in srgb, ${NS} 45%, transparent)` : "transparent", background: active ? "var(--ns-soft)" : "transparent" });
  return (
    <div role="tablist" aria-label="Studio Session views" className="inline-flex max-w-full overflow-x-auto p-1 gap-1 rounded-xl border" style={{ borderColor: "var(--border)", background: "var(--surface)", scrollbarWidth: "none" }}>
      <Link role="tab" aria-selected={on === "session"} href="/projects/sessions" className="px-3.5 py-1.5 rounded-md text-[12.5px] font-semibold border whitespace-nowrap" style={tab(on === "session")}>Studio Session</Link>
      <Link role="tab" aria-selected={on === "admin"} href="/projects/sessions/admin" className="px-3.5 py-1.5 rounded-md text-[12.5px] font-semibold border whitespace-nowrap" style={tab(on === "admin")}>Studio Session Admin</Link>
      <Link role="tab" aria-selected={on === "clients"} href="/projects/sessions/clients" className="px-3.5 py-1.5 rounded-md text-[12.5px] font-semibold border whitespace-nowrap" style={tab(on === "clients")}>Clients</Link>
      <Link role="tab" aria-selected={on === "archive"} href="/projects/sessions/archive" className="px-3.5 py-1.5 rounded-md text-[12.5px] font-semibold border whitespace-nowrap" style={tab(on === "archive")}>Archive</Link>
    </div>
  );
}

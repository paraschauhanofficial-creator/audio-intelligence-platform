"use client";
// Support conversations: the list on the left, the open conversation on the right (one at a time on phones).
//   user  → their own requests ("My requests" in Help)
//   admin → every request (Admin panel → Support), with status filter and search
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, Search, MessageSquare, Plus, ArrowLeft, ShieldCheck } from "lucide-react";
import { api } from "@/lib/music/client";
import { STATUS, CATEGORY_LABEL, type SupportStatus, type SupportTicket } from "@/lib/support";
import SupportThread from "./SupportThread";

const ACCENT = "#00B7FF";
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "now"; if (m < 60) return `${m}m`; const h = Math.round(m / 60); if (h < 24) return `${h}h`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};

export default function SupportInbox({ admin, initialId }: { admin: boolean; initialId?: string | null }) {
  const [list, setList] = useState<SupportTicket[] | null>(null);
  const [setup, setSetup] = useState(false), [err, setErr] = useState("");
  const [sel, setSel] = useState<string | null>(initialId ?? null);
  const [filter, setFilter] = useState<"active" | SupportStatus | "all">(admin ? "active" : "all"), [q, setQ] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api<{ tickets: SupportTicket[]; setupRequired?: boolean }>(admin ? "/api/support?scope=admin" : "/api/support");
      setList(r.tickets); setSetup(!!r.setupRequired); setErr("");
    } catch (e) { setErr((e as Error).message); setList([]); }
  }, [admin]);
  useEffect(() => { void load(); const iv = setInterval(() => void load(), 20_000); return () => clearInterval(iv); }, [load]);   // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => { if (!sel && list?.length && typeof window !== "undefined" && window.innerWidth >= 1024) setSel(list[0].id); }, [list, sel]);   // eslint-disable-line react-hooks/set-state-in-effect

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (list ?? []).filter(x => (filter === "all" || (filter === "active" ? x.status === "open" || x.status === "in_progress" : x.status === filter))
      && (!t || `${x.subject} ${x.name ?? ""} ${x.email ?? ""} ${x.lastText ?? ""}`.toLowerCase().includes(t)));
  }, [list, filter, q]);
  const counts = useMemo(() => {
    const c = { active: 0, open: 0, in_progress: 0, resolved: 0, closed: 0, all: list?.length ?? 0 } as Record<string, number>;
    for (const x of list ?? []) { c[x.status]++; if (x.status === "open" || x.status === "in_progress") c.active++; }
    return c;
  }, [list]);

  if (setup) return (
    <div className="rounded-2xl border p-6 text-sm" style={{ borderColor: "#F0A50066", background: "#F0A50010", color: "#F0A500" }}>
      Support chats need a one-time database update — run <b>supabase/support-chat.sql</b> in the Supabase SQL editor.
    </div>
  );

  return (
    <div className="rounded-2xl border overflow-hidden grid lg:grid-cols-[340px_minmax(0,1fr)]" style={{ borderColor: "var(--border)", background: "var(--surface)", height: "min(78vh, 760px)" }}>
      {/* list */}
      <div className={`${sel ? "hidden lg:flex" : "flex"} flex-col min-h-0 border-r`} style={{ borderColor: "var(--border)" }}>
        <div className="p-3 border-b flex flex-col gap-2" style={{ borderColor: "var(--border)" }}>
          <div className="flex items-center gap-2 h-9 rounded-lg border px-2.5" style={{ borderColor: "var(--border)", background: "var(--background)" }}>
            <Search size={14} style={{ color: "var(--text-muted)" }} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={admin ? "Search subject, user, message…" : "Search your requests…"} className="flex-1 min-w-0 bg-transparent outline-none text-[13px]" />
          </div>
          {admin ? (
            <div className="flex gap-1 overflow-x-auto">
              {(["active", "open", "in_progress", "resolved", "closed", "all"] as const).map(k => (
                <button key={k} onClick={() => setFilter(k)} className="h-7 px-2 rounded-md text-[11.5px] font-semibold whitespace-nowrap"
                  style={filter === k ? { background: `${ACCENT}22`, color: ACCENT } : { color: "var(--text-muted)" }}>
                  {k === "active" ? "Needs attention" : k === "all" ? "All" : STATUS[k].label} <span className="opacity-70">{counts[k]}</span>
                </button>
              ))}
            </div>
          ) : (
            <Link href="/projects/help/contact" className="h-9 rounded-lg text-[13px] font-bold flex items-center justify-center gap-1.5 text-white" style={{ background: ACCENT }}><Plus size={14} />New request</Link>
          )}
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          {list === null && <p className="p-6 text-sm flex items-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={14} className="animate-spin" />Loading…</p>}
          {err && <p className="p-4 text-sm" style={{ color: "#EF4444" }}>{err}</p>}
          {list && shown.length === 0 && (
            <div className="p-8 text-center text-sm" style={{ color: "var(--text-muted)" }}>
              <MessageSquare size={22} className="mx-auto mb-2 opacity-60" />
              {list.length ? "Nothing here." : admin ? "No support requests yet." : "You haven't raised any requests yet."}
            </div>
          )}
          {shown.map(x => {
            const unread = admin ? x.admin_unread : x.user_unread, st = STATUS[x.status];
            return (
              <button key={x.id} onClick={() => setSel(x.id)} className="w-full text-left px-3 py-3 border-b flex gap-2.5 transition-colors"
                style={{ borderColor: "var(--border)", background: sel === x.id ? `${ACCENT}12` : "transparent" }}>
                <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: unread > 0 ? ACCENT : "transparent" }} aria-label={unread > 0 ? "Unread" : undefined} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={`text-[13.5px] truncate ${unread > 0 ? "font-bold" : "font-semibold"}`}>{admin ? (x.name ?? "User") : x.subject}</span>
                    <span className="ml-auto text-[10.5px] shrink-0" style={{ color: "var(--text-muted)" }}>{ago(x.last_message_at ?? x.created_at)}</span>
                  </span>
                  {admin && <span className="block text-[12px] truncate" style={{ color: "var(--text)" }}>{x.subject}</span>}
                  <span className="block text-[12px] truncate" style={{ color: "var(--text-muted)" }}>
                    {x.lastFromAdmin ? <ShieldCheck size={11} className="inline mr-1 -mt-0.5" style={{ color: ACCENT }} /> : null}{x.lastText ?? ""}
                  </span>
                  <span className="flex items-center gap-1.5 mt-1">
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ color: st.color, background: `${st.color}15` }}>{st.label}</span>
                    <span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>{CATEGORY_LABEL[x.category] ?? x.category}</span>
                    {unread > 0 && <span className="ml-auto text-[10px] font-bold px-1.5 rounded-full text-white" style={{ background: ACCENT }}>{unread}</span>}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {/* conversation */}
      <div className={`${sel ? "flex" : "hidden lg:flex"} flex-col min-h-0`}>
        {sel ? (
          <>
            <button onClick={() => setSel(null)} className="lg:hidden h-10 px-3 flex items-center gap-1.5 text-[13px] font-semibold border-b" style={{ borderColor: "var(--border)", color: ACCENT }}><ArrowLeft size={15} />All requests</button>
            <div className="flex-1 min-h-0"><SupportThread key={sel} id={sel} admin={admin} onChanged={load} /></div>
          </>
        ) : (
          <div className="m-auto text-center text-sm p-8" style={{ color: "var(--text-muted)" }}><MessageSquare size={26} className="mx-auto mb-2 opacity-60" />Pick a conversation.</div>
        )}
      </div>
    </div>
  );
}

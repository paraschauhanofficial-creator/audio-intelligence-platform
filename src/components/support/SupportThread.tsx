"use client";
// One support conversation — used by the user's "My requests" page and the admin Support desk.
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Send, ShieldCheck, User as UserIcon, CheckCircle2, RotateCcw, XCircle } from "lucide-react";
import { api } from "@/lib/music/client";
import { STATUS, CATEGORY_LABEL, type SupportStatus, type SupportTicket } from "@/lib/support";

const ACCENT = "#00B7FF";
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function SupportThread({ id, admin, onChanged }: { id: string; admin: boolean; onChanged?: () => void }) {
  const [t, setT] = useState<SupportTicket | null>(null);
  const [err, setErr] = useState(""), [body, setBody] = useState(""), [busy, setBusy] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const changed = useRef(onChanged);   // a new callback each render must not restart loading
  useEffect(() => { changed.current = onChanged; }, [onChanged]);

  const load = useCallback(async (markRead = false) => {
    try {
      const r = await api<{ ticket: SupportTicket }>(`/api/support?id=${encodeURIComponent(id)}`);
      setT(r.ticket); setErr("");
      const unread = admin ? r.ticket.admin_unread : r.ticket.user_unread;
      if (markRead && unread > 0) { await api("/api/support", { method: "POST", body: JSON.stringify({ action: "read", id }) }); changed.current?.(); }
    } catch (e) { setErr((e as Error).message); }
  }, [id, admin]);

  useEffect(() => {
    setT(null); void load(true);   // eslint-disable-line react-hooks/set-state-in-effect
    const iv = setInterval(() => void load(true), 10_000);   // new replies show up by themselves
    return () => clearInterval(iv);
  }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [t?.messages?.length]);

  const post = async (payload: Record<string, unknown>, label: string) => {
    setBusy(label); setErr("");
    try { await api("/api/support", { method: "POST", body: JSON.stringify({ id, ...payload }) }); await load(); changed.current?.(); return true; }
    catch (e) { setErr((e as Error).message); return false; } finally { setBusy(""); }
  };
  const send = async () => { if (body.trim() && await post({ action: "reply", body }, "send")) setBody(""); };

  if (!t) return <p className="p-8 text-sm flex items-center gap-2" style={{ color: err ? "#EF4444" : "var(--text-muted)" }}>{err || <><Loader2 size={15} className="animate-spin" />Opening the conversation…</>}</p>;
  const st = STATUS[t.status];
  const closed = t.status === "closed";

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* header */}
      <div className="px-4 py-3 border-b flex flex-wrap items-center gap-2" style={{ borderColor: "var(--border)" }}>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-[15px] truncate">{t.subject}</p>
          <p className="text-[11.5px] truncate" style={{ color: "var(--text-muted)" }}>
            {CATEGORY_LABEL[t.category] ?? t.category} · opened {when(t.created_at)}{admin && t.name ? <> · <b style={{ color: "var(--text)" }}>{t.name}</b>{t.email ? ` · ${t.email}` : ""} · plan {t.plan ?? "free"}</> : null}
          </p>
        </div>
        {admin ? (
          <select value={t.status} disabled={!!busy} onChange={e => void post({ action: "status", status: e.target.value as SupportStatus }, "status")}
            className="h-8 px-2 rounded-lg border text-[12px] font-semibold" style={{ borderColor: `${st.color}66`, color: st.color, background: "var(--background)" }} aria-label="Status">
            {(Object.keys(STATUS) as SupportStatus[]).map(s => <option key={s} value={s}>{STATUS[s].label}</option>)}
          </select>
        ) : (
          <>
            <span className="text-[10.5px] font-bold px-2 py-1 rounded-full" style={{ color: st.color, background: `${st.color}15`, border: `1px solid ${st.color}40` }}>{st.label}</span>
            {closed
              ? <button onClick={() => void post({ action: "status", status: "open" }, "status")} disabled={!!busy} className="h-8 px-2.5 rounded-lg border text-[12px] font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)" }}><RotateCcw size={13} />Reopen</button>
              : <button onClick={() => void post({ action: "status", status: "closed" }, "status")} disabled={!!busy} className="h-8 px-2.5 rounded-lg border text-[12px] font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><XCircle size={13} />Close request</button>}
          </>
        )}
      </div>

      {/* messages */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 flex flex-col gap-3" style={{ background: "var(--background)" }}>
        {(t.messages ?? []).map(m => {
          const mine = admin ? m.from_admin : !m.from_admin;
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className="max-w-[85%] sm:max-w-[75%]">
                <p className={`text-[10.5px] mb-1 flex items-center gap-1 ${mine ? "justify-end" : ""}`} style={{ color: "var(--text-muted)" }}>
                  {m.from_admin ? <><ShieldCheck size={11} style={{ color: ACCENT }} />NOKASHI support</> : <><UserIcon size={11} />{admin ? (t.name ?? "User") : "You"}</>} · {when(m.created_at)}
                </p>
                <div className="rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words"
                  style={mine ? { background: `${ACCENT}22`, border: `1px solid ${ACCENT}44`, color: "var(--text)", borderTopRightRadius: 6 }
                              : { background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", borderTopLeftRadius: 6 }}>
                  {m.body}
                </div>
              </div>
            </div>
          );
        })}
        {t.status === "resolved" && !admin && (
          <p className="text-[12px] text-center flex items-center justify-center gap-1.5 mt-1" style={{ color: STATUS.resolved.color }}><CheckCircle2 size={13} />Marked resolved — reply below if anything is still not right.</p>
        )}
        <div ref={end} />
      </div>

      {/* reply */}
      <div className="p-3 border-t" style={{ borderColor: "var(--border)" }}>
        {closed && !admin ? (
          <p className="text-[12.5px] text-center py-2" style={{ color: "var(--text-muted)" }}>This request is closed. Reopen it to write again.</p>
        ) : (
          <div className="flex gap-2 items-end">
            <textarea value={body} onChange={e => setBody(e.target.value)} rows={2} maxLength={5000}
              onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
              placeholder={admin ? "Reply to the user… (Ctrl+Enter to send)" : "Write a reply… (Ctrl+Enter to send)"}
              className="flex-1 min-w-0 rounded-xl border px-3 py-2 text-[13.5px] bg-transparent outline-none resize-y"
              style={{ borderColor: "var(--border)", background: "var(--background)", color: "var(--text)" }} />
            <button onClick={() => void send()} disabled={!!busy || !body.trim()} className="h-10 px-4 rounded-xl text-[13px] font-bold flex items-center gap-1.5 text-white disabled:opacity-50 shrink-0" style={{ background: ACCENT }}>
              {busy === "send" ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}Send
            </button>
          </div>
        )}
        {err && <p className="text-[12px] mt-2" style={{ color: "#EF4444" }}>{err}</p>}
      </div>
    </div>
  );
}

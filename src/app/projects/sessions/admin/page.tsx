"use client";
// Studio Session Admin (admins only) — every booked track with filters, the studio's
// availability (block gig / travel days), files to download, and "mark stage done",
// which notifies the artist.
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Activity, Timer, RefreshCcw, AlertTriangle, PenLine, Loader2, ChevronDown, ChevronUp, CalendarX2, X } from "lucide-react";
import Navbar from "@/components/Navbar";
import { api } from "@/lib/music/client";
import { useSessions } from "@/components/sessions/useSessions";
import { SessionDetail, Bar, StatusPill, PaymentPill, Pill, ArchivedBy, sessionsCss, NS, ARTIST } from "@/components/sessions/SessionView";
import { Filters, applyFilter, NO_FILTER, SessionsTabs, type SessionFilter } from "@/components/sessions/Filters";
import { SESSION_COLOR, SESSION_DAYS, FREE_REVISIONS, STUDIO_CAPACITY, progressOf, stageOf, waitingOn, fmtDay, today } from "@/lib/studioSessions";

export default function StudioSessionAdminPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}

function Inner() {
  const router = useRouter(), params = useSearchParams();
  const { data, err, reload } = useSessions("all");
  const [f, setF] = useState<SessionFilter>(NO_FILTER);
  const [blockDay, setBlockDay] = useState<string | null>(null);
  const [reason, setReason] = useState("Gig");
  const [busy, setBusy] = useState(false);
  const open = params.get("open");

  // admins only: everyone else goes to their own Studio Session (the API refuses them too)
  useEffect(() => { if (data && !data.me.admin) router.replace("/projects/sessions"); }, [data, router]);

  const all = useMemo(() => data?.sessions ?? [], [data]);
  const list = useMemo(() => applyFilter(all, f), [all, f]);
  const active = all.filter(s => s.status === "active");
  const kpis = [
    { label: "Active sessions", v: active.length, Icon: Activity, c: NS },
    { label: "Due this week", v: active.filter(s => { const p = progressOf(s); return p.left >= 0 && p.left <= 7; }).length, Icon: Timer, c: "#F0A500" },
    { label: "Waiting on artists", v: active.filter(s => waitingOn(s) === "artist").length, Icon: RefreshCcw, c: ARTIST },
    { label: "Overdue", v: active.filter(s => progressOf(s).late).length, Icon: AlertTriangle, c: "#EF4444" },
    { label: "Free revisions used", v: `${active.reduce((n, s) => n + (s.revisions_used || 0), 0)} / ${active.length * FREE_REVISIONS}`, Icon: PenLine, c: "#A78BFA" },
  ];
  const toggle = (id: string) => router.replace(open === id ? "/projects/sessions/admin" : `/projects/sessions/admin?open=${id}`, { scroll: false });

  const saveBlock = async (day: string, block: boolean) => {
    setBusy(true);
    try { await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: block ? "block" : "unblock", day, reason }) }); await reload(); setBlockDay(null); }
    catch (e) { alert((e as Error).message); } finally { setBusy(false); }
  };

  if (data && !data.me.admin) return null;
  const t = today();
  const days = data?.availability?.days ?? [];
  const monthName = new Date(t + "T00:00:00Z").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  const firstDow = days.length ? new Date(days[0].day + "T00:00:00Z").getUTCDay() : 0;

  return (
    <div className="ns-root min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <style>{sessionsCss}</style>
      <Navbar accentColor={SESSION_COLOR} />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-24 pb-16">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: NS }}>NOKASHI Sessions · admin</p>
            <h1 className="text-3xl font-extrabold tracking-tight mt-1">Studio Session Admin</h1>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>Every booked track, stage and file — mark a stage done and the artist is notified.</p>
          </div>
          <div className="ml-auto max-w-full min-w-0"><SessionsTabs on="admin" /></div>
        </div>

        {err && <p className="mt-6 text-sm" style={{ color: "#EF4444" }}>{err}</p>}
        {!data && !err && <p className="mt-16 text-center text-sm flex items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Loading sessions…</p>}
        {data?.setupRequired && <div className="mt-6 rounded-xl border p-4 text-sm" style={{ borderColor: "#F0A50066", background: "#F0A50012" }}>Run <b>supabase/studio-sessions.sql</b> once in Supabase → SQL Editor, then reload.</div>}

        {data && !data.setupRequired && <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-6">
            {kpis.map(k => (
              <div key={k.label} className="rounded-2xl border p-4 flex items-center gap-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                <k.Icon size={19} style={{ color: k.c }} className="shrink-0" />
                <div><p className="text-xl font-bold tabular-nums">{k.v}</p><p className="text-[10.5px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>{k.label}</p></div>
              </div>
            ))}
          </div>

          {/* availability */}
          <section className="rounded-2xl border p-4 sm:p-5 mt-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Availability">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <h2 className="font-bold">My availability · {monthName}</h2>
              <span className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>{STUDIO_CAPACITY} tracks at a time · click a day to block or free it</span>
              <div className="flex flex-wrap gap-3 ml-auto text-[11px]" style={{ color: "var(--text-muted)" }}>
                <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: NS }} />Your work</span>
                <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: ARTIST }} />Waiting on artist</span>
                <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: "#7f1d1d" }} />Blocked</span>
              </div>
            </div>
            <div className="mt-3 overflow-x-auto">
              <div className="grid grid-cols-7 gap-1.5 min-w-[520px]">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(d => <p key={d} className="text-[10px] font-bold uppercase tracking-wider text-center" style={{ color: "var(--text-muted)" }}>{d}</p>)}
                {Array.from({ length: firstDow }, (_, i) => <span key={`e${i}`} />)}
                {days.map(d => {
                  const past = d.day < t, isToday = d.day === t, full = d.load >= STUDIO_CAPACITY;
                  const work = Math.max(0, d.load - d.waiting);
                  return (
                    <button key={d.day} onClick={() => !past && setBlockDay(d.day)} disabled={past}
                      className="relative h-14 rounded-md border flex flex-col justify-end gap-0.5 p-1 text-left disabled:opacity-40"
                      title={d.blocked ? `Blocked: ${d.blocked}` : `${d.load} of ${STUDIO_CAPACITY} tracks`}
                      style={{ borderColor: isToday ? NS : full ? "var(--border)" : d.blocked ? "rgba(239,68,68,.4)" : `color-mix(in srgb, ${NS} 25%, var(--border))`, outline: isToday ? `2px solid ${NS}` : undefined,
                        background: d.blocked ? "repeating-linear-gradient(135deg, rgba(127,29,29,.35) 0 5px, transparent 5px 10px)" : "var(--card)" }}>
                      <span className="absolute top-1 left-1.5 text-[10px] font-semibold" style={{ color: "var(--text-muted)" }}>{Number(d.day.slice(8))}</span>
                      {d.blocked ? <span className="text-[9.5px] text-center font-semibold" style={{ color: "#f87171" }}>{d.blocked}</span> : <>
                        {Array.from({ length: work }, (_, i) => <i key={`w${i}`} className="block h-1.5 rounded-sm" style={{ background: NS }} />)}
                        {Array.from({ length: d.waiting }, (_, i) => <i key={`a${i}`} className="block h-1.5 rounded-sm" style={{ background: ARTIST }} />)}
                      </>}
                    </button>
                  );
                })}
              </div>
            </div>
            {data.availability && <p className="text-[12px] mt-3" style={{ color: "var(--text-muted)" }}>Next free start for new bookings: <b style={{ color: NS }}>{fmtDay(data.availability.nextFree)}</b> → final master by {fmtDay(data.availability.nextDue)} · artists see this when they book</p>}
            {(data.blocks?.length ?? 0) > 0 && <p className="text-[11.5px] mt-1" style={{ color: "var(--text-muted)" }}>Blocked ahead: {data.blocks!.slice(0, 8).map(b => `${fmtDay(b.day, { day: "numeric", month: "short" })} (${b.reason ?? "blocked"})`).join(" · ")}</p>}
          </section>

          <div className="mt-5"><Filters sessions={all} f={f} set={setF} /></div>

          {/* sessions */}
          <div className="flex flex-col gap-2 mt-3">
            {list.length === 0 && <p className="text-sm py-8 text-center rounded-2xl border" style={{ color: "var(--text-muted)", borderColor: "var(--border)" }}>No sessions match these filters.</p>}
            {list.map(s => {
              const p = progressOf(s), st = stageOf(s.stage), w = waitingOn(s), isOpen = open === s.id;
              return (
                <div key={s.id} className="rounded-2xl border" style={{ background: "var(--surface)", borderColor: isOpen ? `color-mix(in srgb, ${NS} 45%, transparent)` : "var(--border)" }}>
                  <button onClick={() => toggle(s.id)} aria-expanded={isOpen} className="w-full text-left p-3 sm:p-4 grid gap-x-4 gap-y-2 items-center grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_150px_90px_70px_auto]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-full grid place-items-center text-[11px] font-extrabold shrink-0" style={{ background: "var(--card)", color: NS }}>{(s.artist?.name ?? "A").split(/\s+/).map(x => x[0]).join("").slice(0, 2).toUpperCase()}</span>
                      <div className="min-w-0"><p className="font-semibold truncate">{s.artist?.name}</p><p className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{s.artist?.role === "super_user" ? "Super user" : s.artist?.plan ?? ""}</p></div>
                    </div>
                    <div className="min-w-0 hidden md:block"><p className="font-semibold truncate">{s.title}</p><p className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>{s.code}</p></div>
                    <div className="hidden md:flex flex-wrap gap-1">{s.status === "active" ? <Pill color={w === "artist" ? ARTIST : NS}>{st.n} · {st.title}</Pill> : <StatusPill s={s} />}<PaymentPill s={s} /><ArchivedBy s={s} /></div>
                    <div className="hidden md:block"><Bar pct={s.status === "delivered" ? 100 : p.pct} h={6} /><p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{s.status === "active" ? `Day ${p.day} / ${SESSION_DAYS}${s.paused_days ? ` · +${s.paused_days}d` : ""}` : s.status}</p></div>
                    <div className="hidden md:block"><p className="font-semibold" style={{ color: p.late ? "#EF4444" : s.status === "active" && p.left <= 3 ? "#F0A500" : undefined }}>{fmtDay(s.due_at, { day: "numeric", month: "short" })}</p><p className="text-[11px]" style={{ color: "var(--text-muted)" }}>{s.status === "active" ? (p.late ? `${-p.left}d late` : `${p.left} days`) : ""}</p></div>
                    <p className="hidden md:block text-sm">{s.revisions_used} / {FREE_REVISIONS}</p>
                    <span className="flex items-center gap-2 justify-self-end">
                      <span className="md:hidden flex gap-1">{s.user_closed_at ? <ArchivedBy s={s} /> : s.status === "active" ? <Pill color={w === "artist" ? ARTIST : NS}>{w === "artist" ? "Artist" : "You"}</Pill> : <StatusPill s={s} />}</span>
                      <span className="hidden md:inline">{s.status === "active" && <Pill color={w === "artist" ? ARTIST : NS}>{w === "artist" ? "Artist" : "You"}</Pill>}</span>
                      {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </span>
                    <p className="md:hidden col-span-2 text-[12px]" style={{ color: "var(--text-muted)" }}><b style={{ color: "var(--text)" }}>{s.title}</b> · {st.title} · due {fmtDay(s.due_at, { day: "numeric", month: "short" })} · {s.revisions_used}/{FREE_REVISIONS} revisions</p>
                  </button>
                  {isOpen && <div className="p-3 sm:p-4 pt-0"><SessionDetail s={s} controls viewerId={data.me.id} onChanged={reload} /></div>}
                </div>
              );
            })}
          </div>
        </>}
      </main>

      {blockDay && (() => {
        const d = days.find(x => x.day === blockDay);
        return (
          <div className="fixed inset-0 z-[70] grid place-items-center p-4" style={{ background: "rgba(0,0,0,.55)" }} onClick={() => setBlockDay(null)}>
            <div role="dialog" aria-modal="true" aria-label="Block a day" className="ns-root w-full max-w-sm rounded-2xl border p-5" style={{ background: "var(--surface)", borderColor: "var(--border)" }} onClick={e => e.stopPropagation()}>
              <div className="flex items-center"><h2 className="font-bold flex items-center gap-2"><CalendarX2 size={16} style={{ color: NS }} />{fmtDay(blockDay)}</h2><button onClick={() => setBlockDay(null)} className="ml-auto w-8 h-8 grid place-items-center rounded-md border" style={{ borderColor: "var(--border)" }} aria-label="Close"><X size={14} /></button></div>
              {d?.blocked ? <>
                <p className="text-sm mt-3" style={{ color: "var(--text-muted)" }}>Blocked: <b style={{ color: "var(--text)" }}>{d.blocked}</b>. Free this day again?</p>
                <button onClick={() => saveBlock(blockDay, false)} disabled={busy} className="mt-4 h-9 px-4 rounded-md text-sm font-bold" style={{ background: NS, color: "var(--ns-ink)" }}>Free this day</button>
              </> : <>
                <p className="text-sm mt-3" style={{ color: "var(--text-muted)" }}>{d?.load ?? 0} of {STUDIO_CAPACITY} tracks that day. Block it so new bookings skip it and their deadlines move past it.</p>
                <div className="flex flex-wrap gap-1.5 mt-3">{["Gig", "Travel", "Recording", "Personal"].map(r => <button key={r} onClick={() => setReason(r)} aria-pressed={reason === r} className="h-8 px-3 rounded-md border text-[12px] font-semibold" style={reason === r ? { borderColor: NS, color: NS, background: "var(--ns-soft)" } : { borderColor: "var(--border)", color: "var(--text-muted)" }}>{r}</button>)}</div>
                <button onClick={() => saveBlock(blockDay, true)} disabled={busy} className="mt-4 h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5" style={{ background: NS, color: "var(--ns-ink)" }}>{busy && <Loader2 size={14} className="animate-spin" />}Block {reason}</button>
              </>}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

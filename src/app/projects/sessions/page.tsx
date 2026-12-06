"use client";
// Studio Session (NOKASHI Sessions) — artists and super users see only their own booked
// tracks; the admin sees every artist's sessions here, with filters.
import VersionTag from "@/components/VersionTag";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Headphones, Loader2, Archive as ArchiveIcon } from "lucide-react";
import Navbar from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import { useSessions, type SessionsData } from "@/components/sessions/useSessions";
import { api } from "@/lib/music/client";
import { SessionDetail, BookDialog, Bar, StatusPill, ArchivedBy, sessionsCss, NS } from "@/components/sessions/SessionView";
import { Filters, applyFilter, NO_FILTER, SessionsTabs, type SessionFilter } from "@/components/sessions/Filters";
import { SESSION_COLOR, SESSION_DAYS, FREE_REVISIONS, progressOf, stageOf, fmtDay, type Session } from "@/lib/studioSessions";

export default function StudioSessionPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}


function Inner() {
  const router = useRouter(), params = useSearchParams();
  const { data, err, reload } = useSessions("auto");
  const [booking, setBooking] = useState(false);
  const [f, setF] = useState<SessionFilter>({ ...NO_FILTER, status: "" });
  useEffect(() => { supabase.auth.getUser().then(({ data: { user } }) => { if (!user) router.push("/login"); }); }, [router]);

  const admin = !!data?.me.admin;
  // artists: their own archived projects, in a second tab (admins use the Archive page)
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [mine, setMine] = useState<Session[] | null>(null);
  const loadMine = () => api<SessionsData>("/api/sessions?scope=mine-archived").then(d => setMine(d.sessions ?? [])).catch(() => setMine([]));
  useEffect(() => { if (data && !admin && !data.setupRequired) void loadMine(); }, [data, admin]);   // eslint-disable-line react-hooks/exhaustive-deps
  const list = data ? (admin ? applyFilter(data.sessions, f) : data.sessions) : [];
  const selId = params.get("id");
  const sel = list.find(s => s.id === selId) ?? data?.sessions.find(s => s.id === selId) ?? list[0] ?? null;
  const pick = (id: string) => router.replace(`/projects/sessions?id=${id}`, { scroll: false });

  return (
    <div className="ns-root min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <style>{sessionsCss}</style>
      <Navbar accentColor={SESSION_COLOR} />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-24 pb-16">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: NS }}>NOKASHI Sessions</p>
            <h1 className="text-3xl font-extrabold tracking-tight mt-1">Studio Session <VersionTag id="studio" className="ml-1" /></h1>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
              {admin ? "Every artist's booked tracks — stages, files and revisions. Open Studio Session Admin to mark stages done." : "Your songs, made in the NOKASHI studio — every stage, file and revision in one place."}
            </p>
          </div>
          <div className="ml-auto flex flex-col items-end gap-2 max-w-full min-w-0">
            {admin && <SessionsTabs on="session" />}
            <button onClick={() => setBooking(true)} className="h-10 px-4 rounded-md text-sm font-bold flex items-center gap-2" style={{ background: NS, color: "var(--ns-ink)" }}><Plus size={16} />Book a new session</button>
            {data?.availability && <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>Next free start: <b style={{ color: NS }}>{fmtDay(data.availability.nextFree)}</b> · {SESSION_DAYS}-day delivery</p>}
          </div>
        </div>

        {err && <p className="mt-6 text-sm" style={{ color: "#EF4444" }}>{err}</p>}
        {!data && !err && <p className="mt-16 text-center text-sm flex items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Loading your sessions…</p>}
        {data?.setupRequired && (
          <div className="mt-6 rounded-xl border p-4 text-sm" style={{ borderColor: "#F0A50066", background: "#F0A50012" }}>
            {admin ? <>Studio Session isn&apos;t set up in Supabase yet. Run <b>supabase/studio-sessions.sql</b> once in Supabase → SQL Editor, then reload.</> : "Studio Session is being set up — please check back soon."}
          </div>
        )}

        {!admin && data && !data.setupRequired && (mine?.length ?? 0) > 0 && (
          <div className="mt-6 inline-flex rounded-xl border p-1 gap-1" role="tablist" aria-label="Sessions" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
            {([["active", "My sessions", data.sessions.length], ["archived", "Archived", mine?.length ?? 0]] as const).map(([k, l, n]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="h-8 px-3 rounded-lg text-[12.5px] font-semibold flex items-center gap-1.5"
                style={tab === k ? { background: "var(--ns-soft)", color: NS, border: `1px solid color-mix(in srgb, ${NS} 45%, transparent)` } : { color: "var(--text-muted)", border: "1px solid transparent" }}>
                {k === "archived" && <ArchiveIcon size={13} />}{l}<span className="text-[11px] opacity-70">{n}</span>
              </button>
            ))}
          </div>
        )}
        {!admin && tab === "archived" && mine && <MyArchived list={mine} />}

        {admin && data && !data.setupRequired && <div className="mt-6"><Filters sessions={data.sessions} f={f} set={setF} /></div>}

        {data && !data.setupRequired && (admin || tab === "active") && (data.sessions.length === 0 ? (
          <section className="mt-8 rounded-2xl border p-8 text-center" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
            <Headphones size={34} className="mx-auto" style={{ color: NS }} />
            <h2 className="text-xl font-bold mt-3">Get your song made in the studio</h2>
            <p className="text-sm mt-2 max-w-xl mx-auto" style={{ color: "var(--text-muted)" }}>
              Send a scratch vocal, get a guide track, record your final vocals — our producers program your track and our mixing engineer mixes and masters it in the studio.
              {` ${SESSION_DAYS} days to your final master, ${FREE_REVISIONS} free revisions, and you can follow every stage here.`}
            </p>
            <button onClick={() => setBooking(true)} className="mt-5 h-10 px-5 rounded-md text-sm font-bold inline-flex items-center gap-2" style={{ background: NS, color: "var(--ns-ink)" }}><Plus size={16} />Book your first session</button>
          </section>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[280px_minmax(0,1fr)] gap-4 mt-6 items-start">
            <aside className="rounded-2xl border p-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Sessions">
              <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] px-1 mb-2" style={{ color: "var(--text-muted)" }}>{admin ? "All sessions" : "My sessions"} · {list.length}</p>
              <div className="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-visible pb-1 lg:max-h-[75vh] lg:overflow-y-auto">
                {list.map(s => {
                  const p = progressOf(s), on = sel?.id === s.id;
                  return (
                    <button key={s.id} onClick={() => pick(s.id)} aria-current={on ? "true" : undefined} className="text-left rounded-xl border p-3 min-w-[230px] lg:min-w-0"
                      style={{ background: on ? "color-mix(in srgb, var(--ns) 7%, var(--card))" : "var(--card)", borderColor: on ? `color-mix(in srgb, ${NS} 55%, transparent)` : "var(--border)" }}>
                      <div className="flex items-center gap-2"><b className="truncate flex-1">{s.title}</b><StatusPill s={s} /></div>
                      <p className="text-[11.5px] mt-0.5 mb-2 truncate" style={{ color: "var(--text-muted)" }}>
                        {s.artist ? `${s.artist.name} · ` : ""}{s.status === "delivered" ? `Delivered ${s.delivered_at ? new Date(s.delivered_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : ""}` : `${stageOf(s.stage).title} · due ${fmtDay(s.due_at, { day: "numeric", month: "short" })}`}
                      </p>
                      <Bar pct={s.status === "delivered" ? 100 : p.pct} h={6} />
                      {s.user_closed_at && <div className="mt-2"><ArchivedBy s={s} /></div>}
                    </button>
                  );
                })}
                {list.length === 0 && <p className="text-xs p-2" style={{ color: "var(--text-muted)" }}>No sessions match these filters.</p>}
              </div>
            </aside>
            {sel ? <SessionDetail s={sel} controls={false} canArchive={data.me.admin} viewerId={data.me.id} onChanged={() => { void reload(); if (!admin) void loadMine(); }}
              onGone={() => { router.replace("/projects/sessions", { scroll: false }); void reload(); if (!admin) { void loadMine(); setTab("archived"); } }} /> : null}
          </div>
        ))}
      </main>
      {booking && <BookDialog avail={data?.availability ?? null} onClose={() => setBooking(false)} onBooked={id => { setBooking(false); void reload().then(() => pick(id)); }} />}
    </div>
  );
}

/** Artist: their archived projects — a read-only record (files were saved before archiving). */
function MyArchived({ list }: { list: Session[] }) {
  const d = (x: string | null | undefined) => x ? new Date(x).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
  return (
    <div className="flex flex-col gap-2 mt-4">
      <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>Projects you&apos;ve archived. Their files aren&apos;t kept here — use the copies you downloaded. Need something back? Write to the studio.</p>
      {list.map(s => {
        const byYou = !!s.user_closed_at, byStudio = s.status === "archived";
        const was = (byStudio ? s.archived_status : s.status) ?? "delivered";
        return (
          <div key={s.id} className="rounded-2xl border p-4 flex items-start gap-3 sm:gap-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
            <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0 mt-0.5" style={{ background: "var(--card)", color: "#9ab3ae" }}><ArchiveIcon size={16} /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2"><b className="truncate">{s.title}</b><span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded whitespace-nowrap shrink-0" style={{ background: "var(--card)", color: "var(--text-muted)" }}>{s.code}</span></div>
              <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                {was === "cancelled" ? "Cancelled" : `Delivered ${d(s.delivered_at)}`}{[s.genre, s.bpm ? `${s.bpm} BPM` : null].filter(Boolean).map(x => ` · ${x}`).join("")} · {s.file_count ?? 0} file{s.file_count === 1 ? "" : "s"} · {s.revisions_used} revision{s.revisions_used === 1 ? "" : "s"}
              </p>
              <div className="flex flex-wrap gap-1 mt-1.5">
              {byYou && <span className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full" style={{ color: "#9ab3ae", background: "rgba(154,179,174,.14)" }}>Archived by you · {d(s.user_closed_at)}</span>}
              {byStudio && <span className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full" style={{ color: NS, background: "var(--ns-soft)" }}>{byYou ? "Studio backup kept" : `Archived by the studio · ${d(s.archived_at)}`}</span>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

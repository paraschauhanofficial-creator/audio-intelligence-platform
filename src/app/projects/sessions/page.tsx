"use client";
// Studio Session (NOKASHI Sessions) — artists and super users see only their own booked
// tracks; the admin sees every artist's sessions here, with filters.
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Headphones, Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import { useSessions } from "@/components/sessions/useSessions";
import { SessionDetail, BookDialog, Bar, StatusPill, sessionsCss, NS } from "@/components/sessions/SessionView";
import { Filters, applyFilter, NO_FILTER, SessionsTabs, type SessionFilter } from "@/components/sessions/Filters";
import { SESSION_COLOR, SESSION_DAYS, FREE_REVISIONS, progressOf, stageOf, fmtDay } from "@/lib/studioSessions";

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
            <h1 className="text-3xl font-extrabold tracking-tight mt-1">Studio Session</h1>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
              {admin ? "Every artist's booked tracks — stages, files and revisions. Open Studio Session Admin to mark stages done." : "Your songs, made in the NOKASHI studio — every stage, file and revision in one place."}
            </p>
          </div>
          <div className="ml-auto flex flex-col items-end gap-2">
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

        {admin && data && !data.setupRequired && <div className="mt-6"><Filters sessions={data.sessions} f={f} set={setF} /></div>}

        {data && !data.setupRequired && (data.sessions.length === 0 ? (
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
                    </button>
                  );
                })}
                {list.length === 0 && <p className="text-xs p-2" style={{ color: "var(--text-muted)" }}>No sessions match these filters.</p>}
              </div>
            </aside>
            {sel ? <SessionDetail s={sel} controls={false} canArchive={data.me.admin} viewerId={data.me.id} onChanged={reload} /> : null}
          </div>
        ))}
      </main>
      {booking && <BookDialog avail={data?.availability ?? null} onClose={() => setBooking(false)} onBooked={id => { setBooking(false); void reload().then(() => pick(id)); }} />}
    </div>
  );
}

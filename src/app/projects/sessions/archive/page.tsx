"use client";
// Studio Session · Archive (admins only). Archived sessions: their files were downloaded as a
// ZIP backup and removed from storage. Unarchive = give the ZIP (or single files) back.
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Archive as ArchiveIcon, Loader2, RotateCcw, Search, FileArchive, Link2, MessageSquare, Hourglass } from "lucide-react";
import Navbar from "@/components/Navbar";
import { useSessions } from "@/components/sessions/useSessions";
import { sessionsCss, NS, PaymentPill, Pill, ArchivedBy, ARTIST } from "@/components/sessions/SessionView";
import { SessionsTabs } from "@/components/sessions/Filters";
import { RestoreDialog, ArchiveDialog, backupName, type RestoreResult } from "@/components/sessions/Archive";
import { SESSION_COLOR, fmtDay, fmtSize, type Session } from "@/lib/studioSessions";

export default function StudioSessionArchivePage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}

const STATUS_BEFORE: Record<string, { label: string; color: string }> = {
  delivered: { label: "Was delivered", color: "#22C55E" }, active: { label: "Was in progress", color: "#F0A500" }, cancelled: { label: "Was cancelled", color: "#6B7280" },
};

function Inner() {
  const router = useRouter();
  const { data, err, reload } = useSessions("archived");
  const live = useSessions("all");   // to list what artists archived that the studio hasn't yet
  const [q, setQ] = useState(""), [artist, setArtist] = useState("");
  const [restoring, setRestoring] = useState<Session | null>(null), [archiving, setArchiving] = useState<Session | null>(null);
  const [back, setBack] = useState<RestoreResult | null>(null);   // "NS-001 is back" banner after an unarchive
  const waiting = useMemo(() => (live.data?.me.admin ? live.data.sessions : []).filter(s => s.user_closed_at && s.status !== "archived"), [live.data]);
  const day = (x: string | null | undefined) => x ? new Date(x).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
  useEffect(() => { if (data && !data.me.admin) router.replace("/projects/sessions"); }, [data, router]);

  const all = useMemo(() => data?.sessions ?? [], [data]);
  const artists = [...new Map(all.map(s => [s.user_id, s.artist?.name ?? "Artist"])).entries()];
  const list = all.filter(s => (!artist || s.user_id === artist) && (!q.trim() || `${s.title} ${s.code} ${s.artist?.name ?? ""} ${s.archive_name ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())));
  const totalBytes = all.reduce((n, s) => n + s.files.filter(f => f.archived).reduce((m, f) => m + (f.size ?? 0), 0), 0);

  if (data && !data.me.admin) return null;
  return (
    <div className="ns-root min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <style>{sessionsCss}</style>
      <Navbar accentColor={SESSION_COLOR} />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-24 pb-16">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: NS }}>NOKASHI Sessions · admin</p>
            <h1 className="text-3xl font-extrabold tracking-tight mt-1">Archive</h1>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>Sessions backed up to a ZIP and cleared from storage. Unarchive by giving the ZIP — or single files — back.</p>
          </div>
          <div className="ml-auto max-w-full min-w-0"><SessionsTabs on="archive" /></div>
        </div>

        {err && <p className="mt-6 text-sm" style={{ color: "#EF4444" }}>{err}</p>}
        {!data && !err && <p className="mt-16 text-center text-sm flex items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Loading the archive…</p>}
        {data?.setupRequired && <div className="mt-6 rounded-xl border p-4 text-sm" style={{ borderColor: "#F0A50066", background: "#F0A50012" }}>Run <b>supabase/studio-sessions.sql</b> once in Supabase → SQL Editor, then reload.</div>}

        {data && !data.setupRequired && <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-6">
            {[{ l: "Archived sessions", v: all.length }, { l: "Artist archived · waiting for you", v: waiting.length }, { l: "Files in backups", v: all.reduce((n, s) => n + s.files.filter(f => f.archived).length, 0) }, { l: "Storage freed", v: totalBytes > 0 ? fmtSize(totalBytes) : "0 KB" }].map(k => (
              <div key={k.l} className="rounded-2xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                <p className="text-xl font-bold tabular-nums">{k.v}</p><p className="text-[10.5px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>{k.l}</p>
              </div>
            ))}
          </div>

          {back && (
            <div className="mt-5 rounded-xl border p-3.5 flex flex-wrap items-center gap-3" role="status" style={{ borderColor: `color-mix(in srgb, ${NS} 50%, transparent)`, background: "var(--ns-soft)" }}>
              <span className="w-8 h-8 rounded-full grid place-items-center shrink-0" style={{ background: NS, color: "var(--ns-ink)" }}><RotateCcw size={15} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold" style={{ color: NS }}>{back.session.code} {back.session.title} was unarchived</p>
                <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                  {back.restored.length} file{back.restored.length === 1 ? "" : "s"} uploaded back{back.leftArchived.length ? ` · ${back.leftArchived.length} still archived` : ""} · now {back.status === "delivered" ? "Delivered" : back.status === "cancelled" ? "Cancelled" : "Active"} in Studio Session
                </p>
              </div>
              <a href={`/projects/sessions?id=${back.session.id}`} className="h-8 px-3 rounded-md text-[12.5px] font-bold flex items-center" style={{ background: NS, color: "var(--ns-ink)" }}>Open session</a>
              <button onClick={() => setBack(null)} aria-label="Dismiss" className="h-8 w-8 rounded-md border grid place-items-center text-sm" style={{ borderColor: "var(--border)" }}>✕</button>
            </div>
          )}

          {waiting.length > 0 && (
            <section className="mt-5 rounded-2xl border p-3 sm:p-4" style={{ borderColor: "color-mix(in srgb, #00B7FF 40%, transparent)", background: "color-mix(in srgb, #00B7FF 6%, var(--surface))" }}>
              <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] flex items-center gap-1.5" style={{ color: ARTIST }}><Hourglass size={13} />Archived by the artist · waiting for you</p>
              <p className="text-[12px] mt-1" style={{ color: "var(--text-muted)" }}>These are gone from the artist&apos;s list but still in your Studio Session, with their files in storage. Archive them to download the backup and free the space.</p>
              <div className="flex flex-col gap-2 mt-3">
                {waiting.map(s => (
                  <div key={s.id} className="rounded-xl border p-3 flex flex-wrap items-center gap-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2"><b className="truncate">{s.title}</b><span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded" style={{ background: "var(--card)", color: "var(--text-muted)" }}>{s.code}</span></div>
                      <p className="text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{s.artist?.name} · {s.files.filter(f => f.path && !f.archived).length} files · {fmtSize(s.files.filter(f => f.path && !f.archived).reduce((n, f) => n + (f.size ?? 0), 0)) || "0 KB"} in storage</p>
                      <div className="flex flex-wrap gap-1 mt-1.5"><ArchivedBy s={s} /><PaymentPill s={s} /></div>
                    </div>
                    <button onClick={() => setArchiving(s)} className="h-9 px-3 rounded-md text-[12.5px] font-bold flex items-center gap-1.5" style={{ background: NS, color: "var(--ns-ink)" }}><ArchiveIcon size={14} />Archive &amp; back up</button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="flex flex-wrap gap-2 mt-5">
            <select aria-label="Artist" value={artist} onChange={e => setArtist(e.target.value)} className="h-9 px-2.5 rounded-md border text-[12.5px]" style={{ borderColor: "var(--border)", color: "var(--text)", backgroundColor: "var(--surface)" }}>
              <option value="">All artists</option>{artists.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>
            <label className="flex items-center gap-2 h-9 px-2.5 rounded-md border flex-1 min-w-[200px]" style={{ borderColor: "var(--border)" }}>
              <Search size={14} style={{ color: "var(--text-muted)" }} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search track, artist or backup name…" className="bg-transparent outline-none text-[12.5px] flex-1 min-w-0" aria-label="Search" />
            </label>
          </div>

          <div className="flex flex-col gap-2 mt-3">
            {list.length === 0 && (
              <div className="rounded-2xl border p-10 text-center" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
                <ArchiveIcon size={30} className="mx-auto" style={{ color: NS }} />
                <p className="font-bold mt-3">{all.length ? "Nothing matches" : "Nothing archived yet"}</p>
                <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>Use “Archive” on a session in Studio Session Admin — it downloads a ZIP backup, then clears the files from storage.</p>
              </div>
            )}
            {list.map(s => {
              const arch = s.files.filter(f => f.archived), links = s.files.filter(f => f.url), size = arch.reduce((n, f) => n + (f.size ?? 0), 0);
              const before = STATUS_BEFORE[s.archived_status ?? "delivered"] ?? STATUS_BEFORE.delivered;
              return (
                <div key={s.id} className="rounded-2xl border p-4 grid gap-3 items-center grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2"><b className="truncate">{s.title}</b><span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded" style={{ background: "var(--card)", color: "var(--text-muted)" }}>{s.code}</span></div>
                    <p className="text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{s.artist?.name}{s.artist?.email ? ` · ${s.artist.email}` : ""}</p>
                    <div className="flex flex-wrap gap-1 mt-1.5"><Pill color={before.color}>{before.label}</Pill><PaymentPill s={s} /><ArchivedBy s={s} /></div>
                  </div>
                  <div className="min-w-0 hidden md:block text-[12px]">
                    <p className="flex items-center gap-1.5 truncate"><FileArchive size={13} style={{ color: NS }} className="shrink-0" /><span className="truncate" title={s.archive_name ?? ""}>{s.archive_name ?? backupName(s)}</span></p>
                    <p className="mt-0.5" style={{ color: "var(--text-muted)" }}>{arch.length} file{arch.length === 1 ? "" : "s"} · {fmtSize(size) || "0 KB"}{links.length ? <> · <Link2 size={11} className="inline -mt-0.5" /> {links.length} link{links.length === 1 ? "" : "s"}</> : null}{s.notes.length ? <> · <MessageSquare size={11} className="inline -mt-0.5" /> {s.notes.length}</> : null}</p>
                  </div>
                  <div className="hidden md:block text-[12px]">
                    <p>Admin archived {day(s.archived_at)}</p>
                    <p style={{ color: s.user_closed_at ? ARTIST : "var(--text-muted)" }}>{s.user_closed_at ? `Artist archived ${day(s.user_closed_at)}` : "Artist hasn't archived it"}</p>
                    <p style={{ color: "var(--text-muted)" }}>{fmtDay(s.start_at, { day: "numeric", month: "short" })} → {s.delivered_at ? new Date(s.delivered_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : fmtDay(s.due_at, { day: "numeric", month: "short" })} · {s.revisions_used} revision{s.revisions_used === 1 ? "" : "s"}</p>
                  </div>
                  <button onClick={() => setRestoring(s)} className="justify-self-end h-9 px-3 rounded-md text-[12.5px] font-bold flex items-center gap-1.5" style={{ background: NS, color: "var(--ns-ink)" }}><RotateCcw size={14} />Unarchive</button>
                  <p className="md:hidden col-span-2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>{arch.length} files · {fmtSize(size) || "0 KB"} · archived {s.archived_at ? new Date(s.archived_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : ""}</p>
                </div>
              );
            })}
          </div>
        </>}
      </main>
      {archiving && <ArchiveDialog s={archiving} onClose={() => setArchiving(null)} onArchived={() => { setArchiving(null); void reload(); void live.reload(); }} />}
      {restoring && <RestoreDialog s={restoring} onClose={() => setRestoring(null)} onRestored={r => { setRestoring(null); setBack(r); void reload(); void live.reload(); }} />}
    </div>
  );
}

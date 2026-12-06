"use client";
// src/components/sessions/Journey.tsx
// Profile page → "Studio journey" tab: the artist ↔ studio relationship from the day they joined until today.
//   left  — counters + a timeline of milestones (joined, first project, first booking, each delivered track, now)
//   right — "Your tracks": every Studio Session with its status and its documents (contract, bill)
// Reads only the artist's own Studio Sessions (active + archived summaries) through /api/sessions.
// Documents: the slots are here now; the editable contract and bill formats plug into DOCS below.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/music/client";
import { STAGES, SESSION_COLOR, type Session } from "@/lib/studioSessions";
import { KIND_LABEL, STATUS_LABEL, inr, type StudioDoc } from "@/lib/studioDocs";
import { Headphones, Sparkles, Disc3, Clock3, Flag, Music2, CheckCircle2, CalendarHeart, ArrowRight, FileSignature, ReceiptText, Download, Archive as ArchiveIcon, Ban } from "lucide-react";

type Props = {
  memberSince: string; firstProjectAt?: string | null; platformProjects: number; dark: boolean;
  /** admin → Clients: the client's sessions are passed in (no fetch), with their first name for the header */
  sessions?: Session[]; clientName?: string;
  /** admin → Clients: the client's documents (drafts included); artists: fetched (issued ones only) */
  docs?: StudioDoc[];
};
type Milestone = { at: string; title: string; sub?: string; kind: "join" | "project" | "booked" | "delivered" | "now" };

/** The documents every track can have: its contract and its bill (invoice), made in Clients → generator. */
type Doc = { key: "contract" | "invoice"; label: string; Icon: typeof FileSignature };
const DOCS: Doc[] = [
  { key: "contract", label: "Contract", Icon: FileSignature },
  { key: "invoice", label: "Bill", Icon: ReceiptText },
];

const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
function since(iso: string) {
  const a = new Date(iso), b = new Date();
  let m = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) m--;
  const days = Math.max(0, Math.floor((b.getTime() - a.getTime()) / 86400000));
  if (m <= 0) return `${days} day${days === 1 ? "" : "s"}`;
  const y = Math.floor(m / 12), mm = m % 12;
  return [y ? `${y} year${y === 1 ? "" : "s"}` : "", mm ? `${mm} month${mm === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
}
const wasDelivered = (s: Session) => !!s.delivered_at && (s.status === "delivered" || (s.status === "archived" && s.archived_status !== "cancelled"));
const wasCancelled = (s: Session) => s.status === "cancelled" || (s.status === "archived" && s.archived_status === "cancelled");

export default function Journey({ memberSince, firstProjectAt, platformProjects, dark, sessions: given, clientName, docs: givenDocs }: Props) {
  const router = useRouter();
  const [fetched, setFetched] = useState<Session[] | null>(null);
  const [myDocs, setMyDocs] = useState<StudioDoc[]>([]);
  const docs = givenDocs ?? myDocs;
  useEffect(() => {
    if (givenDocs) return;
    api<{ docs?: StudioDoc[] }>("/api/docs").then(r => setMyDocs(r.docs ?? [])).catch(() => setMyDocs([]));
  }, [givenDocs]);
  /** the newest document of a kind that covers this track (void ones don't count) */
  const docFor = (s: Session, kind: "contract" | "invoice") =>
    docs.filter(d => d.kind === kind && d.status !== "void" && d.data.sessionIds.includes(s.id)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const sessions = given ?? fetched;
  const admin = !!given;
  const [all, setAll] = useState(false);
  const NS = dark ? SESSION_COLOR : "#4d7c0f";   // lime; darker green in the light theme
  const card = { backgroundColor: dark ? "rgba(14,39,43,0.8)" : "rgba(248,251,252,0.85)", borderColor: "var(--border)" };

  useEffect(() => {
    if (given) return;
    let on = true;
    Promise.all([
      api<{ sessions?: Session[] }>("/api/sessions").catch(() => ({ sessions: [] })),
      api<{ sessions?: Session[] }>("/api/sessions?scope=mine-archived").catch(() => ({ sessions: [] })),
    ]).then(([a, b]) => {
      if (!on) return;
      const seen = new Map<string, Session>();
      for (const s of [...(a.sessions ?? []), ...(b.sessions ?? [])]) if (!seen.has(s.id)) seen.set(s.id, s);
      setFetched([...seen.values()]);
    });
    return () => { on = false; };
  }, [given]);

  const j = useMemo(() => {
    const list = sessions ?? [];
    const done = list.filter(wasDelivered).sort((x, y) => (x.delivered_at! < y.delivered_at! ? -1 : 1));
    const live = list.filter(s => s.status === "active");
    const revisions = list.reduce((n, s) => n + (s.revisions_used ?? 0), 0);
    const firstSession = [...list].sort((x, y) => (x.created_at < y.created_at ? -1 : 1))[0];
    const ms: Milestone[] = [{ at: memberSince, title: "Joined NOKASHI Studios", sub: "Where it started", kind: "join" }];
    if (firstProjectAt) ms.push({ at: firstProjectAt, title: "First project on the platform", sub: `${platformProjects} project${platformProjects === 1 ? "" : "s"} since`, kind: "project" });
    if (firstSession) ms.push({ at: firstSession.created_at, title: "First studio session booked", sub: `${firstSession.code} · ${firstSession.title}`, kind: "booked" });
    done.forEach((s, i) => ms.push({ at: s.delivered_at!, title: `Track ${i + 1} delivered`, sub: `${s.code} · ${s.title}${s.revisions_used ? ` · ${s.revisions_used} revision${s.revisions_used === 1 ? "" : "s"}` : ""}`, kind: "delivered" }));
    for (const s of live) ms.push({ at: new Date().toISOString(), title: `${s.title} in the studio`, sub: `${s.code} · stage ${s.stage} of 9 · ${STAGES.find(x => x.n === s.stage)?.title ?? ""}`, kind: "now" });
    ms.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
    // tracks list: in the studio first, then newest delivered, then the rest
    const order = (s: Session) => (s.status === "active" ? 0 : wasDelivered(s) ? 1 : 2);
    const tracks = [...list].sort((x, y) => order(x) - order(y) || ((y.delivered_at ?? y.created_at) < (x.delivered_at ?? x.created_at) ? -1 : 1));
    return { done, live, revisions, ms, tracks };
  }, [sessions, memberSince, firstProjectAt, platformProjects]);

  const shown = all || j.ms.length <= 6 ? j.ms : [j.ms[0], ...j.ms.slice(-5)];
  const hidden = j.ms.length - shown.length;
  const icon = (k: Milestone["kind"]) => k === "join" ? CalendarHeart : k === "project" ? Music2 : k === "booked" ? Headphones : k === "delivered" ? CheckCircle2 : Disc3;
  const tint = (k: Milestone["kind"]) => k === "join" ? "#00B7FF" : k === "project" ? "#A78BFA" : k === "now" ? "#F0A500" : NS;
  const ink = dark ? "#0b1a06" : "#fff";

  const tiles = [
    { label: "Tracks made together", value: sessions ? j.done.length : "–", Icon: Disc3, color: NS },
    { label: "In the studio now", value: sessions ? j.live.length : "–", Icon: Clock3, color: "#F0A500" },
    { label: "Revisions shaped", value: sessions ? j.revisions : "–", Icon: Sparkles, color: "#A78BFA" },
    { label: "Platform projects", value: platformProjects, Icon: Music2, color: "#00B7FF" },
  ];

  return (
    <div className="flex flex-col gap-6 mb-6" aria-label="Your journey with NOKASHI Studios">
      {/* header + counters */}
      <section className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border" style={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.18em]" style={{ color: NS }}>{admin ? "Client journey" : "Your journey"}</p>
            <h3 className="text-lg font-semibold mt-0.5" style={{ color: "var(--text)" }}>{admin ? `${clientName ?? "Client"} & NOKASHI Studios` : <>You &amp; NOKASHI Studios</>}</h3>
            <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Together since <b style={{ color: "var(--text)" }}>{fmt(memberSince)}</b> · {since(memberSince)}</p>
          </div>
          {!admin && (
            <button onClick={() => router.push("/projects/sessions")} className="h-9 px-3.5 rounded-lg text-[12.5px] font-bold flex items-center gap-1.5" style={{ background: NS, color: ink }}>
              <Headphones size={14} />{j.live.length ? "Open Studio Session" : "Start a track with us"}<ArrowRight size={13} />
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
          {tiles.map(t => (
            <div key={t.label} className="rounded-xl p-3.5 flex items-center gap-3" style={{ backgroundColor: "var(--background)" }}>
              <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: `${t.color}1f`, color: t.color }}><t.Icon size={17} /></span>
              <div className="min-w-0">
                <p className="text-xl font-bold leading-none" style={{ color: "var(--text)" }}>{t.value}</p>
                <p className="text-[11px] mt-1 leading-tight" style={{ color: "var(--text-muted)" }}>{t.label}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* side by side: timeline | tracks & documents */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-6">
        <section className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border" style={card} aria-label="Timeline">
          <h3 className="text-[15px] font-semibold" style={{ color: "var(--text)" }}>Timeline</h3>
          <ol className="relative mt-4 ml-1">
            <span aria-hidden className="absolute left-[15px] top-2 bottom-2 w-px" style={{ background: `linear-gradient(${NS}, color-mix(in srgb, ${NS} 15%, transparent))` }} />
            {shown.map((m, i) => {
              const Icon = icon(m.kind), c = tint(m.kind);
              return (
                <li key={`${m.kind}-${m.at}-${i}`} className="relative flex gap-3 pb-3.5">
                  <span className="relative z-[1] w-8 h-8 rounded-full grid place-items-center shrink-0 border" style={{ background: "var(--background)", borderColor: `color-mix(in srgb, ${c} 55%, transparent)`, color: c }}><Icon size={15} /></span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <p className="text-[13.5px] font-semibold" style={{ color: "var(--text)" }}>{m.title}</p>
                      <p className="text-[11px]" style={{ color: m.kind === "now" ? c : "var(--text-muted)" }}>{m.kind === "now" ? "now" : fmt(m.at)}</p>
                    </div>
                    {m.sub && <p className="text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{m.sub}</p>}
                    {i === 0 && hidden > 0 && !all && (
                      <button onClick={() => setAll(true)} className="text-[11px] font-semibold mt-1.5 hover:underline" style={{ color: NS }}>+ {hidden} more milestone{hidden === 1 ? "" : "s"}</button>
                    )}
                  </div>
                </li>
              );
            })}
            <li className="relative flex gap-3">
              <span className="relative z-[1] w-8 h-8 rounded-full grid place-items-center shrink-0" style={{ background: NS, color: ink }}><Flag size={14} /></span>
              <div className="pt-0.5">
                <p className="text-[13.5px] font-semibold" style={{ color: "var(--text)" }}>Today</p>
                <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                  {sessions === null ? "Loading your studio story…"
                    : j.done.length ? `${j.done.length} track${j.done.length === 1 ? "" : "s"} finished together${j.live.length ? `, ${j.live.length} on the way` : ""} — here's to the next one.`
                    : j.live.length ? (admin ? "Their first studio track is on the way." : "Your first studio track is on the way.") : admin ? "No studio tracks yet." : "Your first studio track starts here — book a Studio Session when you're ready."}
                </p>
              </div>
            </li>
          </ol>
        </section>

        <section className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border" style={card} aria-label="Your tracks and documents">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-[15px] font-semibold" style={{ color: "var(--text)" }}>{admin ? "Tracks" : "Your tracks"}</h3>
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>{sessions ? `${j.tracks.length} with the studio` : ""}</p>
          </div>
          <p className="text-[11.5px] mt-0.5" style={{ color: "var(--text-muted)" }}>{admin ? "Every track with this client, archived ones included. Contract and bill per track — the artist downloads them from their profile." : "Each track's contract and bill appear here once the studio issues them."}</p>

          <div className="flex flex-col gap-2 mt-4">
            {sessions === null && [0, 1].map(k => <div key={k} className="h-[92px] rounded-xl animate-pulse" style={{ backgroundColor: "var(--background)" }} />)}
            {sessions && j.tracks.length === 0 && (
              <div className="rounded-xl p-5 text-center" style={{ backgroundColor: "var(--background)" }}>
                <p className="text-sm font-semibold" style={{ color: "var(--text)" }}>No studio tracks yet</p>
                <p className="text-[12px] mt-1" style={{ color: "var(--text-muted)" }}>{admin ? "This client hasn't booked a Studio Session yet." : "When you book a Studio Session, it shows up here with its contract and bill."}</p>
              </div>
            )}
            {docs.length > 0 && (
              <details className="rounded-xl p-3" style={{ backgroundColor: "var(--background)" }} open={admin}>
                <summary className="text-[12.5px] font-semibold cursor-pointer" style={{ color: "var(--text)" }}>All documents ({docs.length})</summary>
                <div className="flex flex-col gap-1 mt-2">
                  {docs.map(d => (
                    <a key={d.id} href={`/projects/docs/${d.id}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] hover:bg-[color:var(--surface)]">
                      {d.kind === "contract" ? <FileSignature size={14} style={{ color: NS }} /> : <ReceiptText size={14} style={{ color: NS }} />}
                      <span className="font-semibold truncate">{d.number ?? `${KIND_LABEL[d.kind]} (draft)`}</span>
                      <span className="truncate" style={{ color: "var(--text-muted)" }}>{d.data.pkg?.name}</span>
                      <span className="ml-auto whitespace-nowrap" style={{ color: d.status === "paid" ? "#16a34a" : "var(--text-muted)" }}>{inr(Number(d.total))} · {STATUS_LABEL[d.status]}</span>
                    </a>
                  ))}
                </div>
              </details>
            )}
            {j.tracks.map(s => {
              const delivered = wasDelivered(s), cancelled = wasCancelled(s), live = s.status === "active";
              const archived = s.status === "archived" || !!s.user_closed_at;
              const status = live ? { t: `In the studio · stage ${s.stage} of 9`, c: "#F0A500", I: Clock3 }
                : delivered ? { t: `Delivered ${fmt(s.delivered_at!)}`, c: NS, I: CheckCircle2 }
                : cancelled ? { t: "Cancelled", c: "#9ab3ae", I: Ban } : { t: "Closed", c: "#9ab3ae", I: ArchiveIcon };
              return (
                <article key={s.id} className="rounded-xl p-3 sm:p-3.5" style={{ backgroundColor: "var(--background)" }}>
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: `${status.c}1f`, color: status.c }}><Disc3 size={17} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <b className="text-[13.5px] truncate" style={{ color: "var(--text)" }}>{s.title}</b>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded whitespace-nowrap shrink-0" style={{ background: "var(--surface)", color: "var(--text-muted)" }}>{s.code}</span>
                      </div>
                      <p className="text-[11.5px] mt-0.5 flex flex-wrap items-center gap-x-1.5" style={{ color: "var(--text-muted)" }}>
                        <span className="inline-flex items-center gap-1 font-semibold" style={{ color: status.c }}><status.I size={12} />{status.t}</span>
                        {s.genre && <span>· {s.genre}</span>}
                        {s.revisions_used > 0 && <span>· {s.revisions_used} revision{s.revisions_used === 1 ? "" : "s"}</span>}
                        {archived && !live && <span>· archived</span>}
                      </p>
                    </div>
                    {(live || (admin && s.status !== "archived")) && (
                      <button onClick={() => router.push(`/projects/sessions?id=${s.id}`)} className="h-8 px-2.5 rounded-md border text-[11.5px] font-semibold shrink-0" style={{ borderColor: "var(--border)", color: "var(--text)" }}>Open</button>
                    )}
                  </div>
                  {/* documents */}
                  <div className="grid grid-cols-2 gap-2 mt-3">
                    {DOCS.map(d => {
                      const doc = docFor(s, d.key);
                      const url = doc ? `/projects/docs/${doc.id}` : null;
                      return url && doc ? (
                        <a key={d.key} href={url}
                          className="h-10 px-2.5 sm:px-3 rounded-lg border flex items-center gap-1.5 sm:gap-2 text-[12px] font-semibold min-w-0"
                          style={{ borderColor: `color-mix(in srgb, ${doc.status === "draft" ? "#9ab3ae" : NS} 45%, transparent)`, color: "var(--text)" }}
                          title={`${KIND_LABEL[doc.kind]} ${doc.number ?? "(draft)"} · ${STATUS_LABEL[doc.status]}`}>
                          <d.Icon size={15} className="shrink-0" style={{ color: NS }} /><span className="truncate">{d.label}</span>
                          <span className="ml-auto text-[10.5px] whitespace-nowrap" style={{ color: doc.status === "paid" ? "#16a34a" : "var(--text-muted)" }}>{doc.status === "draft" ? "Draft" : doc.status === "paid" ? "Paid" : <Download size={14} style={{ color: NS }} />}</span>
                        </a>
                      ) : (
                        <div key={d.key} className="h-10 px-2.5 sm:px-3 rounded-lg border border-dashed flex items-center gap-1.5 sm:gap-2 text-[12px] min-w-0" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
                          title={`${d.label} not issued yet`}>
                          <d.Icon size={15} className="shrink-0" /><span className="font-semibold truncate">{d.label}</span><span className="ml-auto text-[10.5px] whitespace-nowrap"><span className="sm:hidden">Pending</span><span className="hidden sm:inline">Not issued yet</span></span>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

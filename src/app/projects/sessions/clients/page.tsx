"use client";
// Studio Session · Clients (admins only).
// First level: every client (account), with their relationship with the studio in numbers.
// Open a client: their details, the full journey (timeline) and every track with its contract and bill —
// the same track list the artist sees on their own profile (Profile → Studio journey).
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Loader2, Search, Users, Disc3, Clock3, Wallet, Mail, CalendarDays, Activity, Music2, ChevronRight, Monitor } from "lucide-react";
import Navbar from "@/components/Navbar";
import Journey from "@/components/sessions/Journey";
import { sessionsCss, NS, Pill } from "@/components/sessions/SessionView";
import { SessionsTabs } from "@/components/sessions/Filters";
import { api } from "@/lib/music/client";
import { SESSION_COLOR, type Session } from "@/lib/studioSessions";

type Client = {
  id: string; name: string; email: string | null; role: string | null; plan: string | null; joined: string | null;
  lastSeen: string | null; projects: number; tracksDone: number; inStudio: number; sessions: number; paymentPending: number; lastTrackAt: string | null;
};
type ClientDetail = {
  profile: { id: string; name: string; email: string | null; role: string | null; plan: string | null; joined: string | null; lastSeen: string | null; device: string | null };
  platformProjects: number; firstProjectAt: string | null; sessions: Session[];
};

const day = (x: string | null | undefined) => x ? new Date(x).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
function ago(x: string | null) {
  if (!x) return "never";
  const m = Math.round((Date.now() - Date.parse(x)) / 60000);
  if (m < 3) return "online now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join("") || "?";
const ROLE: Record<string, { label: string; color: string }> = { admin: { label: "Admin", color: "#FF6B4A" }, super_user: { label: "Studio", color: "#F0A500" } };

export default function StudioClientsPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}

function useDark() {
  const [dark, setDark] = useState(true);
  useEffect(() => {
    const read = () => setDark(!document.documentElement.classList.contains("theme-light"));
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

function Inner() {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get("user");
  const dark = useDark();
  const [clients, setClients] = useState<Client[] | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState(""), [show, setShow] = useState<"all" | "studio" | "active" | "none">("studio");

  useEffect(() => {
    api<{ me: { admin: boolean }; clients: Client[] }>("/api/sessions?scope=clients")
      .then(d => { if (!d.me?.admin) router.replace("/projects/sessions"); else setClients(d.clients); })
      .catch(e => { if (/admins only/i.test((e as Error).message)) router.replace("/projects/sessions"); else setErr((e as Error).message); });
  }, [router]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (clients ?? [])
      .filter(c => show === "all" || (show === "studio" ? c.sessions > 0 : show === "active" ? c.inStudio > 0 : c.sessions === 0))
      .filter(c => !t || `${c.name} ${c.email ?? ""}`.toLowerCase().includes(t))
      .sort((a, b) => b.inStudio - a.inStudio || b.tracksDone - a.tracksDone || (b.lastTrackAt ?? b.lastSeen ?? "").localeCompare(a.lastTrackAt ?? a.lastSeen ?? ""));
  }, [clients, q, show]);

  const open = (id: string | null) => router.push(id ? `/projects/sessions/clients?user=${id}` : "/projects/sessions/clients", { scroll: true });
  const totals = useMemo(() => {
    const c = clients ?? [];
    return { withStudio: c.filter(x => x.sessions > 0).length, tracks: c.reduce((n, x) => n + x.tracksDone, 0), live: c.reduce((n, x) => n + x.inStudio, 0), unpaid: c.reduce((n, x) => n + x.paymentPending, 0) };
  }, [clients]);

  return (
    <div className="ns-root min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <style>{sessionsCss}</style>
      <Navbar accentColor={SESSION_COLOR} />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-24 pb-16">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: NS }}>NOKASHI Sessions · admin</p>
            <h1 className="text-3xl font-extrabold tracking-tight mt-1">Clients</h1>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>Every client and their journey with the studio — open one to see their tracks, contracts and bills.</p>
          </div>
          <div className="ml-auto max-w-full"><SessionsTabs on="clients" /></div>
        </div>

        {err && <p className="mt-6 text-sm" style={{ color: "#EF4444" }}>{err}</p>}
        {!clients && !err && <p className="mt-16 text-center text-sm flex items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Loading clients…</p>}

        {clients && (openId ? <ClientView id={openId} dark={dark} onBack={() => open(null)} /> : <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-6">
            {[{ l: "Clients with the studio", v: totals.withStudio, I: Users }, { l: "Tracks delivered", v: totals.tracks, I: Disc3 }, { l: "In the studio now", v: totals.live, I: Clock3 }, { l: "Payments pending", v: totals.unpaid, I: Wallet }].map(k => (
              <div key={k.l} className="rounded-2xl border p-4 flex items-center gap-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: "var(--ns-soft)", color: NS }}><k.I size={17} /></span>
                <div><p className="text-2xl font-extrabold leading-none">{k.v}</p><p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{k.l}</p></div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 mt-5">
            <div className="flex-1 min-w-[200px] h-10 rounded-lg border flex items-center gap-2 px-3" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
              <Search size={15} style={{ color: "var(--text-muted)" }} />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name or email…" className="flex-1 bg-transparent outline-none text-sm min-w-0" />
            </div>
            <div className="inline-flex rounded-lg border p-1 gap-1 overflow-x-auto max-w-full" style={{ borderColor: "var(--border)", background: "var(--surface)", scrollbarWidth: "none" }}>
              {([["studio", "With the studio"], ["active", "In the studio now"], ["all", "Everyone"], ["none", "No tracks yet"]] as const).map(([k, l]) => (
                <button key={k} onClick={() => setShow(k)} className="h-8 px-3 rounded-md text-[12px] font-semibold whitespace-nowrap"
                  style={show === k ? { background: "var(--ns-soft)", color: NS } : { color: "var(--text-muted)" }}>{l}</button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2 mt-4">
            {list.length === 0 && <p className="rounded-2xl border p-8 text-center text-sm" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>No clients match.</p>}
            {list.map(c => {
              const role = c.role ? ROLE[c.role] : undefined;
              return (
                <button key={c.id} onClick={() => open(c.id)} className="text-left rounded-2xl border p-3.5 sm:p-4 flex items-center gap-3 sm:gap-4 transition-colors hover:border-[color:var(--ns)]"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                  <span className="w-11 h-11 rounded-full grid place-items-center shrink-0 text-sm font-bold" style={{ background: "var(--ns-soft)", color: NS }}>{initials(c.name)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <b className="truncate">{c.name}</b>
                      {role && <Pill color={role.color}>{role.label}</Pill>}
                      {c.inStudio > 0 && <Pill color="#F0A500">{c.inStudio} in studio</Pill>}
                    </div>
                    <p className="text-[12px] truncate" style={{ color: "var(--text-muted)" }}>{c.email ?? "no email"} · joined {day(c.joined)} · seen {ago(c.lastSeen)}</p>
                  </div>
                  <div className="hidden sm:flex items-center gap-5 text-center shrink-0">
                    {[{ v: c.tracksDone, l: "delivered" }, { v: c.sessions, l: "sessions" }, { v: c.projects, l: "projects" }].map(x => (
                      <div key={x.l}><p className="text-lg font-bold leading-none">{x.v}</p><p className="text-[10.5px] mt-1" style={{ color: "var(--text-muted)" }}>{x.l}</p></div>
                    ))}
                  </div>
                  <span className="sm:hidden text-[12px] font-semibold shrink-0" style={{ color: NS }}>{c.tracksDone} done</span>
                  <ChevronRight size={17} className="shrink-0" style={{ color: "var(--text-muted)" }} />
                </button>
              );
            })}
          </div>
        </>)}
      </main>
    </div>
  );
}

function ClientView({ id, dark, onBack }: { id: string; dark: boolean; onBack: () => void }) {
  const [d, setD] = useState<ClientDetail | null>(null), [err, setErr] = useState("");
  useEffect(() => {
    setD(null); setErr("");
    api<ClientDetail>(`/api/sessions?scope=client&userId=${encodeURIComponent(id)}`).then(setD).catch(e => setErr((e as Error).message));
  }, [id]);
  if (err) return <div className="mt-6"><BackBtn onBack={onBack} /><p className="mt-4 text-sm" style={{ color: "#EF4444" }}>{err}</p></div>;
  if (!d) return <p className="mt-16 text-center text-sm flex items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Opening client…</p>;
  const p = d.profile, role = p.role ? ROLE[p.role] : undefined;
  const unpaid = d.sessions.filter(s => s.payment === "pending" && s.status !== "cancelled").length;
  const facts = [
    { I: Mail, t: p.email ?? "no email" },
    { I: CalendarDays, t: `Joined ${day(p.joined)}` },
    { I: Activity, t: `Last seen ${ago(p.lastSeen)}` },
    ...(p.device ? [{ I: Monitor, t: p.device }] : []),
    { I: Music2, t: `${d.platformProjects} platform project${d.platformProjects === 1 ? "" : "s"} · plan ${p.plan ?? "free"}` },
    { I: Wallet, t: unpaid ? `${unpaid} payment${unpaid === 1 ? "" : "s"} pending` : "No payments pending" },
  ];
  return (
    <div className="mt-6">
      <BackBtn onBack={onBack} />
      <section className="rounded-2xl border p-4 sm:p-6 mt-3 mb-6 flex flex-col sm:flex-row gap-4 sm:items-center" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
        <span className="w-16 h-16 rounded-full grid place-items-center shrink-0 text-xl font-bold" style={{ background: "var(--ns-soft)", color: NS }}>{initials(p.name)}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap"><h2 className="text-xl sm:text-2xl font-bold">{p.name}</h2>{role && <Pill color={role.color}>{role.label}</Pill>}</div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-1.5 mt-2">
            {facts.map(f => <p key={f.t} className="text-[12.5px] flex items-center gap-1.5 min-w-0" style={{ color: "var(--text-muted)" }}><f.I size={13} className="shrink-0" /><span className="truncate">{f.t}</span></p>)}
          </div>
        </div>
      </section>
      <Journey memberSince={p.joined ?? new Date().toISOString()} firstProjectAt={d.firstProjectAt} platformProjects={d.platformProjects} dark={dark}
        sessions={d.sessions} clientName={p.name.split(/\s+/)[0]} />
    </div>
  );
}

function BackBtn({ onBack }: { onBack: () => void }) {
  return (
    <button onClick={onBack} className="h-9 px-3 rounded-lg border text-[12.5px] font-semibold inline-flex items-center gap-1.5" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
      <ArrowLeft size={14} />All clients
    </button>
  );
}

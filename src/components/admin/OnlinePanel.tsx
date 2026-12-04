"use client";
// src/components/admin/OnlinePanel.tsx — admin "Studio watch" panel in the free space
// on the right: who is online and what they're working on, today's logins, and the
// security warnings. Data comes from the heartbeat (SessionWatch); nothing is fetched here.

import { useEffect, useState } from "react";
import { X, Users, LogIn, ShieldAlert, Monitor, FolderOpen, Circle, Globe, Clock, History } from "lucide-react";
import { useWatch, setWatch, markSecuritySeen, unseenAlerts, timeAgo, duration, type OnlineUser, type AdminEvent, type SelfInfo } from "./watchStore";

const SEV: Record<string, { c: string; label: string }> = {
  high: { c: "#EF4444", label: "High" }, medium: { c: "#F59E0B", label: "Medium" }, low: { c: "#8fb0aa", label: "Low" }, info: { c: "#2DD4BF", label: "Info" },
};
const ROLE: Record<string, string> = { admin: "#2DD4BF", super_user: "#A78BFA" };
const hue = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const initials = (n: string) => n.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join("") || "?";

function Avatar({ name }: { name: string }) {
  const h = hue(name);
  return <span className="w-9 h-9 rounded-lg grid place-items-center text-[12px] font-bold shrink-0" style={{ background: `hsl(${h} 55% 45% / 0.18)`, color: `hsl(${h} 70% 62%)`, border: `1px solid hsl(${h} 55% 50% / 0.35)` }}>{initials(name)}</span>;
}

function UserRow({ u, now, me, left }: { u: OnlineUser; now: number; me: string | null; left?: boolean }) {
  const name = u.name || u.email || "Someone";
  const away = u.status === "away";
  const dot = left ? "#6B7280" : away ? "#F59E0B" : "#22C55E";
  return (
    <div className="rounded-xl border p-3 flex gap-3" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
      <div className="relative">
        <Avatar name={name} />
        <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2" style={{ background: dot, borderColor: "var(--card)" }} title={left ? "Left — no longer online" : away ? "Away (tab in the background)" : "Active"} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="text-[13px] font-semibold truncate">{name}{u.user_id === me && <span className="font-normal" style={{ color: "var(--text-muted)" }}> (you)</span>}</p>
          {u.role && u.role !== "user" && <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded" style={{ color: ROLE[u.role] ?? "var(--text-muted)", background: `${ROLE[u.role] ?? "#888"}1f` }}>{u.role.replace("_", " ")}</span>}
        </div>
        {u.email && u.name && <p className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{u.email}</p>}
        <p className="text-[12px] mt-1 flex items-center gap-1.5 min-w-0">
          <FolderOpen size={12} className="shrink-0" style={{ color: "#2DD4BF" }} />
          <span className="font-medium shrink-0">{u.module ?? "Browsing"}</span>
          {u.project_name && <span className="truncate" style={{ color: "var(--text-muted)" }}>· {u.project_name}</span>}
        </p>
        <p className="text-[10px] font-mono truncate mt-0.5" style={{ color: "var(--text-muted)" }} title={u.path ?? ""}>{u.path}</p>
        <p className="text-[10px] mt-1 flex items-center gap-2 flex-wrap" style={{ color: "var(--text-muted)" }}>
          <span>{left ? <>Last seen {timeAgo(u.last_seen, now)}{u.status === "offline" ? " · closed the app" : " · phone locked or tab in the background"}</> : <>{away ? "Away" : "Active"} · online {duration(u.started_at, now)}</>}</span>
          {u.device && <span className="flex items-center gap-1"><Monitor size={10} />{u.device}</span>}
        </p>
      </div>
    </div>
  );
}

function Item({ Icon, children, title }: { Icon: typeof Clock; children: React.ReactNode; title?: string }) {
  return <span className="flex items-center gap-1.5 min-w-0" title={title}><Icon size={11} className="shrink-0 opacity-70" /><span className="truncate">{children}</span></span>;
}

// the admin's own card, pinned at the top of the panel
function SelfCard({ me, now, logins, lastVisit }: { me: SelfInfo; now: number; logins: number; lastVisit: string | null }) {
  const name = me.name || me.email || "You";
  const away = me.status === "away";
  return (
    <div className="rounded-xl border p-3" style={{ borderColor: "color-mix(in srgb, #2DD4BF 45%, var(--border))", background: "color-mix(in srgb, #2DD4BF 6%, var(--card))" }}>
      <div className="flex gap-3 items-center">
        <div className="relative">
          <Avatar name={name} />
          <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2" style={{ background: away ? "#F59E0B" : "#22C55E", borderColor: "var(--card)" }} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-wider" style={{ color: "#2DD4BF" }}>You</span>
            <p className="text-[13px] font-semibold truncate">{name}</p>
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            {me.role && <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded" style={{ color: ROLE[me.role] ?? "var(--text-muted)", background: `${ROLE[me.role] ?? "#888"}1f` }}>{me.role.replace("_", " ")}</span>}
            {me.plan && <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded" style={{ color: "#F0A500", background: "#F0A5001f" }}>{me.plan}</span>}
            {me.email && me.name && <span className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{me.email}</span>}
          </div>
        </div>
      </div>
      <p className="text-[12px] mt-2.5 flex items-center gap-1.5 min-w-0">
        <FolderOpen size={12} className="shrink-0" style={{ color: "#2DD4BF" }} />
        <span className="font-medium shrink-0">{me.module ?? "Browsing"}</span>
        {me.project_name && <span className="truncate" style={{ color: "var(--text-muted)" }}>· {me.project_name}</span>}
      </p>
      <p className="text-[10px] font-mono truncate mt-0.5" style={{ color: "var(--text-muted)" }} title={me.path ?? ""}>{me.path}</p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 mt-2 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
        <Item Icon={Clock}>{away ? "Away" : "Active"} · online {duration(me.started_at, now)}</Item>
        {me.device && <Item Icon={Monitor}>{me.device}</Item>}
        {me.ip && <Item Icon={Globe} title="Your IP as the server sees it">{me.ip}</Item>}
        <Item Icon={LogIn}>{logins} login{logins === 1 ? "" : "s"} in 24 h</Item>
        {lastVisit && <Item Icon={History} title={new Date(lastVisit).toLocaleString()}>Previous visit {timeAgo(lastVisit, now)}</Item>}
      </div>
    </div>
  );
}

function EventRow({ e, now, fresh }: { e: AdminEvent; now: number; fresh: boolean }) {
  const s = SEV[e.severity] ?? SEV.low;
  const who = e.name || e.email || (e.ip ? `IP ${e.ip}` : "Unknown visitor");
  return (
    <div className="rounded-xl border p-3" style={{ borderColor: fresh ? `${s.c}88` : "var(--border)", background: "var(--card)" }}>
      <div className="flex items-center gap-2">
        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded" style={{ color: s.c, background: `${s.c}1f` }}>{s.label}</span>
        <p className="text-[12.5px] font-semibold truncate flex-1">{e.label}</p>
        <span className="text-[10px] shrink-0" style={{ color: "var(--text-muted)" }}>{timeAgo(e.at, now)}</span>
      </div>
      <p className="text-[11px] mt-1 truncate">{who}{e.email && e.name ? <span style={{ color: "var(--text-muted)" }}> · {e.email}</span> : null}</p>
      <p className="text-[10px] font-mono truncate mt-0.5" style={{ color: "var(--text-muted)" }}>
        {e.path ?? ""}{e.ip ? ` · ${e.ip}` : ""}{e.detail?.project ? ` · project ${String(e.detail.project).slice(0, 8)}…` : ""}
      </p>
      {e.kind === "page_error" && e.detail?.message ? (
        <p className="text-[10.5px] font-mono mt-1 break-words" style={{ color: "#F59E0B" }} title={String(e.detail.stack ?? "")}>
          {String(e.detail.message).slice(0, 240)}{e.detail.browser ? <span style={{ color: "var(--text-muted)" }}> · {String(e.detail.browser)}</span> : null}
        </p>
      ) : null}
    </div>
  );
}

export default function OnlinePanel() {
  const w = useWatch();
  const [now, setNow] = useState(() => Date.now());
  const [seenAtOpen] = useState(() => w.seenSecurityAt); // highlight what was new when the panel opened
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") setWatch({ panelOpen: false }); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  // opening the security tab marks the warnings as seen
  useEffect(() => { if (w.tab === "security") markSecuritySeen(); }, [w.tab]);

  const dayAgo = new Date(now - 24 * 3600_000).toISOString();
  const logins = w.events.filter(e => e.kind === "login" && e.at > dayAgo);
  const alerts = w.events.filter(e => e.kind !== "login");
  const newAlerts = unseenAlerts(w);
  const active = w.online.filter(u => u.status === "active").length;
  const others = w.online.filter(u => u.user_id !== w.me);
  const recentOthers = (w.recent ?? []).filter(u => u.user_id !== w.me);
  const myLogins = logins.filter(e => e.user_id === w.me);
  const lastVisit = w.events.filter(e => e.kind === "login" && e.user_id === w.me).map(e => e.at).sort().reverse()[1] ?? null;

  const tabs = [
    { id: "online" as const, label: "Online", n: others.length, Icon: Users },
    { id: "logins" as const, label: "Logins", n: logins.length, Icon: LogIn },
    { id: "security" as const, label: "Security", n: newAlerts || alerts.length, Icon: ShieldAlert },
  ];

  return (
    <aside className="fixed right-0 bottom-0 z-[60] w-[min(400px,100vw)] border-l flex flex-col"
      style={{ top: "var(--nav-h, 56px)", background: "var(--surface)", borderColor: "var(--border)", boxShadow: "-18px 0 40px -24px rgba(0,0,0,0.6)" }}
      aria-label="Studio watch">
      <div className="px-4 pt-4 pb-3 border-b" style={{ borderColor: "var(--border)" }}>
        <div className="flex items-center gap-2">
          <Circle size={9} fill="#22C55E" stroke="none" />
          <h2 className="text-[14px] font-bold tracking-wide">Studio watch</h2>
          <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>{w.online.length} online · {active} active</span>
          <button onClick={() => setWatch({ panelOpen: false })} className="ml-auto w-7 h-7 rounded-md border grid place-items-center" style={{ borderColor: "var(--border)" }} aria-label="Close"><X size={14} /></button>
        </div>
        {w.self && <div className="mt-3"><SelfCard me={w.self} now={now} logins={myLogins.length} lastVisit={lastVisit} /></div>}
        <div role="tablist" className="flex mt-3 rounded-lg" style={{ background: "var(--card)" }}>
          {tabs.map(t => (
            <button key={t.id} role="tab" aria-selected={w.tab === t.id} onClick={() => setWatch({ tab: t.id })}
              className="flex-1 h-8 text-[11px] font-bold flex items-center justify-center gap-1.5"
              style={w.tab === t.id ? { color: t.id === "security" ? "#F59E0B" : "#2DD4BF", background: `${t.id === "security" ? "#F59E0B" : "#2DD4BF"}1a` } : { color: "var(--text-muted)" }}>
              <t.Icon size={12} />{t.label}
              <span className="font-mono text-[10px] px-1 rounded" style={t.id === "security" && newAlerts ? { background: "#EF4444", color: "#fff" } : { opacity: 0.8 }}>{t.n}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
        {w.tab === "online" && (others.length === 0
          ? <p className={`text-[12px] text-center ${recentOthers.length ? "py-4" : "py-10"}`} style={{ color: "var(--text-muted)" }}>Nobody else is online right now.</p>
          : others.map(u => <UserRow key={u.user_id} u={u} now={now} me={w.me} />))}
        {w.tab === "online" && recentOthers.length > 0 && (
          <>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] px-1 pt-2" style={{ color: "var(--text-muted)" }}>Last seen · past 7 days</p>
            {recentOthers.map(u => <UserRow key={u.user_id} u={u} now={now} me={w.me} left />)}
          </>
        )}

        {w.tab === "logins" && (logins.length === 0
          ? <p className="text-[12px] text-center py-10" style={{ color: "var(--text-muted)" }}>No logins in the last 24 hours.</p>
          : logins.map(e => (
            <div key={e.id} className="rounded-xl border p-3 flex gap-3 items-center" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
              <Avatar name={e.name || e.email || "?"} />
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold truncate flex items-center gap-1.5">
                  {e.detail?.newAccount ? <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0" style={{ color: "#2DD4BF", background: "#2DD4BF1f" }}>New</span> : null}
                  <span className="truncate">{e.name || e.email}</span>
                </p>
                <p className="text-[10.5px] truncate" style={{ color: "var(--text-muted)" }}>{[e.email, (e.detail?.module as string) ?? null, e.ip].filter(Boolean).join(" · ")}</p>
              </div>
              <span className="text-[10px] shrink-0" style={{ color: "var(--text-muted)" }}>{timeAgo(e.at, now)}</span>
            </div>
          )))}

        {w.tab === "security" && (
          <>
            <p className="text-[11px] px-1 pb-1" style={{ color: "var(--text-muted)" }}>
              Checked on the server, where it can&rsquo;t be faked: non-admins opening Admin or calling admin functions, opening or deleting someone else&rsquo;s project,
              reaching someone else&rsquo;s files, forged sign-in links or session tokens, request floods and scheduler-secret guesses. Developer-tools use is a browser hint (low).
            </p>
            {alerts.length === 0
              ? <p className="text-[12px] text-center py-10" style={{ color: "var(--text-muted)" }}>Nothing suspicious so far. 👍</p>
              : alerts.map(e => <EventRow key={e.id} e={e} now={now} fresh={e.at > seenAtOpen} />)}
          </>
        )}
      </div>
    </aside>
  );
}

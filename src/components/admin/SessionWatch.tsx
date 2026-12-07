"use client";
// src/components/admin/SessionWatch.tsx — mounted once in the root layout.
//
// For every signed-in user: a tiny heartbeat to /api/presence (on each page change,
// when the tab is hidden / shown, and every 60 s while it is open), so admins can see
// who is online and where. Egress-light: ~300 bytes a minute, nothing while hidden.
//
// For admins only (the server decides, and only admins get data back): the heartbeat
// runs every 20 s and returns the online list + new events, which drive the navbar
// button, the right-hand panel and the bottom-right pop-ups ("Riya logged in",
// security warnings).

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { LogIn, ShieldAlert, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { getWatch, setWatch, pushToast, useWatch, type AdminEvent } from "./watchStore";
import OnlinePanel from "./OnlinePanel";

const USER_MS = 60_000, ADMIN_MS = 20_000;

export default function SessionWatch() {
  const pathname = usePathname();
  const w = useWatch();
  const lastSent = useRef(0);
  const lastStatus = useRef<string>(""), lastPath = useRef<string>("");
  const since = useRef<string | null>(null);
  const signals = useRef<string[]>([]);
  const devtoolsSent = useRef(false);
  const busy = useRef(false);

  const send = useRef<(status?: "active" | "away" | "offline", keepalive?: boolean) => Promise<void>>(async () => {});
  // (re)defined after each render, before the effects below use it
  useLayoutEffect(() => {
    send.current = async (status = document.visibilityState === "hidden" ? "away" : "active", keepalive = false) => {
      if (busy.current && !keepalive) return;
      // the page-change beat and the sign-in beat both fire on load — one is enough
      if (!keepalive && status === lastStatus.current && Date.now() - lastSent.current < 4000 && lastPath.current === window.location.pathname) return;
      lastStatus.current = status; lastPath.current = window.location.pathname;
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) { if (getWatch().isAdmin) setWatch({ isAdmin: false, online: [], recent: [], events: [] }); return; }
      busy.current = true; lastSent.current = Date.now();
      const sig = signals.current; signals.current = [];
      try {
        const r = await fetch("/api/presence", {
          method: "POST", keepalive,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ path: location.pathname + location.search, status, signals: sig, since: since.current }),
        });
        if (keepalive || !r.ok) return;
        const j = await r.json();
        if (!j.admin) return;
        const me = data.session?.user.id ?? null;
        const incoming: AdminEvent[] = j.events ?? [];
        if (j.first) {
          setWatch(s => ({ isAdmin: true, me, self: j.self ?? s.self, online: j.online ?? [], recent: j.recent ?? [], events: incoming, updatedAt: Date.now() }));
        } else {
          const known = new Set(getWatch().events.map(e => e.id));
          const fresh = incoming.filter(e => !known.has(e.id));
          setWatch(s => ({ isAdmin: true, me, self: j.self ?? s.self, online: j.online ?? [], recent: j.recent ?? [], events: [...fresh, ...s.events].slice(0, 300), updatedAt: Date.now() }));
          const oldestFirst = [...fresh].reverse();
          // warnings first (grouped when several arrive together), logins last so they stay on screen
          const warn = oldestFirst.filter(e => e.kind !== "login" && (e.severity === "high" || e.severity === "medium"));
          if (warn.length > 2) {
            const high = warn.filter(e => e.severity === "high").length;
            const who = [...new Set(warn.map(e => e.name || e.email || e.ip || "Unknown"))].slice(0, 3).join(", ");
            pushToast({ tone: high ? "high" : "medium", title: `${warn.length} security warnings${high ? ` · ${high} high` : ""}`, body: `${who} · open Security to see them` });
          } else {
            for (const e of warn) pushToast({ tone: e.severity as "high" | "medium", title: e.label, body: `${e.name || e.email || e.ip || "Unknown"}${e.path ? ` · ${e.path}` : ""}` });
          }
          for (const e of oldestFirst.filter(x => x.kind === "login" && x.user_id !== me)) {
            const mod = (e.detail?.module as string | undefined) ?? null;
            pushToast({ tone: "login", title: e.detail?.newAccount ? `New account · ${e.name || e.email || "someone"} joined` : `${e.name || e.email || "Someone"} logged in`, body: [e.email, mod ? `opened ${mod}` : null].filter(Boolean).join(" · ") });
          }
        }
        since.current = j.now;
      } catch { /* offline: try again next beat */ }
      finally { busy.current = false; }
    };
  });

  // every page change
  useEffect(() => { void send.current(); }, [pathname]);

  // the beat, visibility, sign-in / out, leaving
  useEffect(() => {
    const tick = setInterval(() => {
      // a tab in the background still says "I'm here, away" once a minute (browsers allow that),
      // so people with the app open in another tab stay listed as Away instead of vanishing
      const hidden = document.visibilityState !== "visible";
      const every = hidden ? USER_MS : getWatch().isAdmin ? ADMIN_MS : USER_MS;
      if (Date.now() - lastSent.current >= every - 500) void send.current(hidden ? "away" : "active");
    }, 5_000);
    const onVis = () => void send.current(document.visibilityState === "hidden" ? "away" : "active");
    const onHide = () => void send.current("offline", true);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onHide);
    const { data: sub } = supabase.auth.onAuthStateChange(ev => {
      if (ev === "SIGNED_IN") { since.current = null; void send.current(); }
      if (ev === "SIGNED_OUT") { since.current = null; setWatch({ isAdmin: false, online: [], recent: [], events: [], panelOpen: false }); }
    });
    return () => { clearInterval(tick); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pagehide", onHide); sub.subscription.unsubscribe(); };
  }, []);

  // a browser hint for the security watch: developer-tools shortcuts (sent once per session)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (devtoolsSent.current || getWatch().isAdmin) return;
      const key = typeof e.key === "string" ? e.key : "";   // autofill / IME keydown events can come without a key
      const k = key.toLowerCase();
      const tools = key === "F12" || ((e.ctrlKey || e.metaKey) && (e.shiftKey || e.altKey) && ["i", "j", "c"].includes(k)) || ((e.ctrlKey || e.metaKey) && k === "u");
      if (tools) { devtoolsSent.current = true; signals.current.push("devtools"); void send.current(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  if (!w.isAdmin) return null;
  return (
    <>
      {w.panelOpen && <OnlinePanel />}
      {/* pop-ups, bottom right */}
      <div className="fixed bottom-4 z-[90] flex flex-col gap-2 w-[min(340px,calc(100vw-2rem))] pointer-events-none transition-[right] duration-200" aria-live="polite"
        style={{ right: w.panelOpen ? "max(1rem, min(416px, calc(100vw - 356px)))" : "1rem" }}>
        {w.toasts.map(t => {
          const c = t.tone === "login" ? "#2DD4BF" : t.tone === "high" ? "#EF4444" : "#F59E0B";
          return (
            <div key={t.id} className="pointer-events-auto rounded-xl border p-3 flex gap-2.5 items-start shadow-2xl cursor-pointer"
              style={{ background: "var(--surface)", borderColor: `${c}66`, boxShadow: `0 0 0 1px ${c}22, 0 18px 40px -16px rgba(0,0,0,0.55)` }}
              onClick={() => setWatch({ panelOpen: true, tab: t.tone === "login" ? "online" : "security" })}>
              <span className="w-8 h-8 rounded-lg grid place-items-center shrink-0" style={{ background: `${c}1f`, color: c }}>
                {t.tone === "login" ? <LogIn size={15} /> : <ShieldAlert size={15} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold truncate">{t.title}</p>
                <p className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{t.body}</p>
              </div>
              <button onClick={e => { e.stopPropagation(); setWatch(s => ({ toasts: s.toasts.filter(x => x.id !== t.id) })); }} aria-label="Dismiss" className="opacity-60 hover:opacity-100"><X size={13} /></button>
            </div>
          );
        })}
      </div>
    </>
  );
}

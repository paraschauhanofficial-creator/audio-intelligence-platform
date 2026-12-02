"use client";
// Runs scheduled Instagram posts while the app is open in any tab.
// It costs nothing until a post is due: it only looks at a time saved in
// localStorage (set by the Publish page and by the runner itself), and calls the
// server only when that time has passed.

import { useEffect, useState } from "react";
import { api, NEXT_DUE_KEY, setNextDue, REMINDERS_KEY, type Reminder } from "@/lib/music/client";

let running = false;

export default function PublishTicker() {
  const [toast, setToast] = useState<Reminder[]>([]);
  useEffect(() => {
    const remind = () => {
      try {
        const list: Reminder[] = JSON.parse(localStorage.getItem(REMINDERS_KEY) ?? "[]");
        const shown: string[] = JSON.parse(localStorage.getItem("nk-publish-reminded") ?? "[]");
        const due = list.filter(r => Date.parse(r.at) <= Date.now() && !shown.includes(r.id));
        if (!due.length) return;
        for (const r of due) {
          if ("Notification" in window && Notification.permission === "granted") {
            const n = new Notification("Time to post", { body: `${r.title} — open Publish for the caption and links`, tag: `nk-${r.id}` });
            n.onclick = () => { window.focus(); window.location.href = "/projects/publish"; };
          }
        }
        localStorage.setItem("nk-publish-reminded", JSON.stringify([...shown, ...due.map(r => r.id)].slice(-100)));
        setToast(t => [...t, ...due]);
        window.dispatchEvent(new CustomEvent("nk-publish-remind", { detail: due }));
      } catch { /* */ }
    };
    const tick = async () => {
      remind();
      if (running) return;
      let due: string | null = null;
      try { due = localStorage.getItem(NEXT_DUE_KEY); } catch { return; }
      if (!due || Date.parse(due) > Date.now()) return;
      // Only one tab does the work
      try {
        const lock = Number(localStorage.getItem("nk-publish-lock") ?? 0);
        if (Date.now() - lock < 90_000) return;
        localStorage.setItem("nk-publish-lock", String(Date.now()));
      } catch { /* */ }
      running = true;
      try {
        const r = await api<{ nextDue: string | null; posts: { id: string; status: string }[] }>("/api/social/run", { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } });
        setNextDue(r.nextDue);
        if (r.posts.length) window.dispatchEvent(new CustomEvent("nk-publish-ran", { detail: r.posts }));
      } catch (e) {
        // Not signed in / table missing: back off for 10 minutes
        setNextDue(/sign|session/i.test((e as Error).message) ? null : new Date(Date.now() + 10 * 60_000).toISOString());
      } finally {
        running = false;
        try { localStorage.removeItem("nk-publish-lock"); } catch { /* */ }
      }
    };
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, []);
  if (!toast.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[60] rounded-xl border p-3 shadow-lg max-w-xs text-sm"
      style={{ backgroundColor: "var(--surface)", borderColor: "#A78BFA88", color: "var(--text)" }}>
      <div className="font-semibold">Time to post</div>
      {toast.slice(-3).map(r => <div key={r.id} className="truncate" style={{ color: "var(--text-muted)" }}>{r.title}</div>)}
      <div className="flex gap-2 mt-2">
        <a href="/projects/publish" className="text-xs px-3 py-1.5 rounded-lg font-semibold" style={{ backgroundColor: "#A78BFA", color: "#0b0b0b" }}>Open Publish</a>
        <button onClick={() => setToast([])} className="text-xs px-3 py-1.5" style={{ color: "var(--text-muted)" }}>Later</button>
      </div>
    </div>
  );
}

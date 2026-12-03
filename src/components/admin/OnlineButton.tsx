"use client";
// src/components/admin/OnlineButton.tsx — navbar button (admins only): how many people
// are online, with a red dot when there are new security warnings. Opens the panel.

import { Users } from "lucide-react";
import { useWatch, setWatch, unseenAlerts } from "./watchStore";

export default function OnlineButton() {
  const w = useWatch();
  if (!w.isAdmin) return null; // the server hasn't confirmed admin yet
  const alerts = unseenAlerts(w);
  const n = w.online.length;
  return (
    <button onClick={() => setWatch(s => ({ panelOpen: !s.panelOpen, tab: alerts ? "security" : s.tab }))}
      aria-pressed={w.panelOpen} aria-label={`${n} online${alerts ? `, ${alerts} new security warnings` : ""}`}
      title={alerts ? `${alerts} new security warning${alerts === 1 ? "" : "s"}` : "Who's online"}
      className="relative h-8 md:h-9 px-2.5 rounded-lg border flex items-center gap-1.5 text-[11px] font-bold transition-colors"
      style={{ borderColor: "var(--border)", color: "var(--text)" }}>
      <span className="w-2 h-2 rounded-full" style={{ background: "#22C55E", boxShadow: "0 0 6px #22C55E" }} />
      <Users size={14} className="opacity-70" />
      <span className="font-mono">{n}</span>
      <span className="hidden lg:inline font-medium" style={{ color: "var(--text-muted)" }}>online</span>
      {alerts > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold text-white flex items-center justify-center" style={{ background: "#EF4444" }}>
          {alerts > 9 ? "9+" : alerts}
        </span>
      )}
    </button>
  );
}

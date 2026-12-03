"use client";
// Loads NOKASHI Sessions data. Artists get their own sessions; admins can ask for every
// artist's (scope "all"). Re-loads when the tab comes back into view — no polling.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/music/client";
import type { Availability, Session } from "@/lib/studioSessions";

export interface SessionsData {
  me: { id: string; role: string | null; admin: boolean };
  sessions: Session[];
  availability: Availability | null;
  blocks?: { day: string; reason: string | null }[];
  setupRequired?: boolean;
}

export function useSessions(scope: "mine" | "all" | "auto" | "archived") {
  const [data, setData] = useState<SessionsData | null>(null);
  const [err, setErr] = useState("");
  const scopeRef = useRef(scope);
  const load = useCallback(async () => {
    try {
      let d = await api<SessionsData>("/api/sessions");
      // the admin's Studio Session shows every artist's sessions
      if ((scopeRef.current === "all" || scopeRef.current === "auto") && d.me.admin) d = await api<SessionsData>("/api/sessions?scope=all");
      else if (scopeRef.current === "archived" && d.me.admin) d = await api<SessionsData>("/api/sessions?scope=archived");
      setData(d); setErr("");
    } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => {
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- async fetch, state set after await
    const v = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", v);
    return () => document.removeEventListener("visibilitychange", v);
  }, [load]);
  return { data, err, reload: load };
}

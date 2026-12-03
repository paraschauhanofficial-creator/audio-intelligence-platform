"use client";
// Error boundary for every page under /projects. Instead of the bare "This page couldn't
// load", it explains, offers Reload/Back, and reports the real error to Admin → Studio
// watch → Security. If the app was just updated (old page files gone), it reloads once.
import { useEffect, useState } from "react";
import { reportCrash, isStaleBuild } from "@/lib/reportCrash";

export default function ProjectsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [details, setDetails] = useState(false);
  const stale = isStaleBuild(error);

  useEffect(() => {
    let reloaded = false;
    try {
      if (stale && Date.now() - Number(sessionStorage.getItem("nk-stale-reload") || 0) > 60_000) {
        sessionStorage.setItem("nk-stale-reload", String(Date.now()));
        reloaded = true;
      }
    } catch { /* private mode */ }
    void reportCrash(error, { reloaded }).finally(() => { if (reloaded) location.reload(); });
  }, [error, stale]);

  return (
    <div className="min-h-[70vh] grid place-items-center px-6">
      <div className="max-w-md w-full rounded-2xl border p-6 text-center" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
        <p className="text-[11px] font-bold uppercase tracking-[0.2em]" style={{ color: "#F59E0B" }}>{stale ? "Updating" : "Something went wrong"}</p>
        <h1 className="text-xl font-bold mt-2">{stale ? "NOKASHI was just updated" : "This page hit a problem"}</h1>
        <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>
          {stale ? "Loading the new version…" : "We've been told about it automatically. Try again, or go back to your projects."}
        </p>
        <div className="flex justify-center gap-2 mt-5">
          <button onClick={() => (stale ? location.reload() : reset())} className="px-4 py-2 rounded-lg text-sm font-semibold" style={{ background: "#2DD4BF", color: "#062925" }}>Try again</button>
          <button onClick={() => { location.href = "/projects"; }} className="px-4 py-2 rounded-lg text-sm font-semibold border" style={{ borderColor: "var(--border)" }}>My projects</button>
        </div>
        {!stale && (
          <button onClick={() => setDetails(d => !d)} className="text-[11px] underline mt-4" style={{ color: "var(--text-muted)" }}>{details ? "Hide" : "Show"} details</button>
        )}
        {details && <p className="text-[11px] font-mono mt-2 break-words text-left" style={{ color: "var(--text-muted)" }}>{error?.message}{error?.digest ? ` (ref ${error.digest})` : ""}</p>}
      </div>
    </div>
  );
}

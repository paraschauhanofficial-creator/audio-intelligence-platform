"use client";
// Last-resort boundary (errors in the root layout itself). Reports the error and offers
// a reload; reloads once by itself when the app was updated while the page was open.
import { useEffect } from "react";
import { reportCrash, isStaleBuild } from "@/lib/reportCrash";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    let reloaded = false;
    try {
      if (isStaleBuild(error) && Date.now() - Number(sessionStorage.getItem("nk-stale-reload") || 0) > 60_000) { sessionStorage.setItem("nk-stale-reload", String(Date.now())); reloaded = true; }
    } catch { /* private mode */ }
    void reportCrash(error, { reloaded }).finally(() => { if (reloaded) location.reload(); });
  }, [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#0b1d1f", color: "#e6f1ef", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ textAlign: "center", padding: 24, maxWidth: 420 }}>
          <h1 style={{ fontSize: 20, margin: 0 }}>NOKASHI hit a problem</h1>
          <p style={{ fontSize: 14, opacity: 0.7 }}>We&apos;ve been told about it. Reload to try again.</p>
          <button onClick={() => location.reload()} style={{ marginTop: 12, padding: "8px 16px", borderRadius: 8, border: 0, background: "#2DD4BF", color: "#062925", fontWeight: 600 }}>Reload</button>
        </div>
      </body>
    </html>
  );
}

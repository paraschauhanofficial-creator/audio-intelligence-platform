"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Sparkles, Wrench, Zap, Loader2, ShieldCheck } from "lucide-react";
import { api } from "@/lib/music/client";
import type { Release, UpdateKind } from "@/lib/updates";
import { UPDATES_SEEN_KEY, UPDATES_EVENT } from "@/lib/updatesSeen";

const ACCENT = "#00B7FF";
type Kind = UpdateKind;

const KIND: Record<Kind, { label: string; color: string; Icon: React.ElementType }> = {
  new: { label: "New", color: "#22C55E", Icon: Sparkles },
  improved: { label: "Improved", color: ACCENT, Icon: Zap },
  fixed: { label: "Fixed", color: "#F59E0B", Icon: Wrench },
};

// The releases come from src/lib/updates.ts through /api/updates — admin-only entries never reach a user's browser.

export default function WhatsNewPage() {
  const router = useRouter();
  const [RELEASES, setReleases] = useState<Release[] | null>(null);
  useEffect(() => {
    api<{ releases: Release[]; latest: string | null }>("/api/updates")
      .then(r => { setReleases(r.releases); try { if (r.latest) localStorage.setItem(UPDATES_SEEN_KEY, r.latest); window.dispatchEvent(new Event(UPDATES_EVENT)); } catch { /* */ } })
      .catch(() => setReleases([]));
  }, []);
  if (!RELEASES) return <p className="text-sm flex items-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Loading what&rsquo;s new…</p>;
  return (
    <div className="max-w-3xl">
      <p className="text-sm leading-relaxed mb-8" style={{ color: "var(--text-muted)" }}>
        What we&rsquo;ve shipped lately. Have an idea or found something odd?{" "}
        <button onClick={() => router.push("/projects/help/contact")} className="font-medium" style={{ color: ACCENT }}>Tell us</button>.
      </p>
      <ol className="relative space-y-10">
        {RELEASES.map((r, ri) => (
          <li key={r.id} className="relative pl-6" style={{ borderLeft: "1px solid var(--border)" }}>
            <span className="absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full" style={{ backgroundColor: ri === 0 ? ACCENT : "var(--border)" }} />
            <p className="text-xs font-semibold uppercase tracking-[0.16em]" style={{ color: ri === 0 ? ACCENT : "var(--text-muted)" }}>{r.date}{ri === 0 ? " · latest" : ""}</p>
            <h2 className="text-lg font-semibold mt-1 mb-4" style={{ color: "var(--text)", fontFamily: "var(--font-heading)" }}>{r.title}</h2>
            <div className="space-y-3">
              {r.entries.map(e => {
                const k = KIND[e.kind];
                return (
                  <article key={e.title} className="rounded-xl p-4 md:p-5" style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}>
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full" style={{ color: k.color, backgroundColor: `${k.color}18`, border: `1px solid ${k.color}40` }}>
                        <k.Icon size={10} />{k.label}
                      </span>
                      <h3 className="text-sm font-semibold" style={{ color: "var(--text)" }}>{e.title}</h3>
                      {e.audience === "admin" && <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full" style={{ color: "#F0A500", backgroundColor: "#F0A50018", border: "1px solid #F0A50040" }}><ShieldCheck size={10} />Admin only</span>}
                    </div>
                    <ul className="space-y-1.5">
                      {e.points.map(p => (
                        <li key={p} className="flex gap-2.5 text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
                          <span className="w-1 h-1 rounded-full mt-2 flex-shrink-0" style={{ backgroundColor: k.color }} />{p}
                        </li>
                      ))}
                    </ul>
                    {e.link && (
                      <button onClick={() => router.push(e.link!.href)} className="inline-flex items-center gap-1.5 text-sm font-medium mt-3" style={{ color: ACCENT }}>
                        {e.link.label}<ArrowRight size={14} />
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

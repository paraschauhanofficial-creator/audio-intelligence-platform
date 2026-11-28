"use client";

// src/app/projects/daw/page.tsx
// Navbar "DAW" entry point: opens your most recent DAW project.
// No DAW project yet → offers to create one. Not on Pro/Studio → Upgrade.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, SlidersHorizontal, Plus } from "lucide-react";
import Navbar from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import { DAW_WORKFLOWS } from "@/components/DawProjectSwitcher";

const ACCENT = "#14D8C4";

export default function DawEntryPage() {
  const router = useRouter();
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace("/login"); return; }

      const { data: profile } = await supabase.from("profiles").select("plan, role").eq("id", user.id).single();
      const unrestricted = profile?.role === "admin" || profile?.role === "super_user";
      if (!unrestricted && (profile?.plan ?? "free") === "free") { router.replace("/projects/upgrade"); return; }

      const { data } = await supabase
        .from("projects")
        .select("id")
        .eq("user_id", user.id)
        .in("workflow", DAW_WORKFLOWS)
        .order("created_at", { ascending: false })
        .limit(1);

      const latest = data?.[0]?.id;
      if (latest) window.location.replace(`/projects/${latest}/daw`); // full load: fresh audio engine
      else setEmpty(true);
    })();
  }, [router]);

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <div className="relative z-20"><Navbar accentColor={ACCENT} /></div>
      <main className="max-w-xl mx-auto px-4 sm:px-8 py-16 text-center">
        {!empty ? (
          <div className="flex flex-col items-center gap-3" style={{ color: "var(--text-muted)" }}>
            <Loader2 className="animate-spin" size={22} style={{ color: ACCENT }} />
            <p className="text-sm">Opening your latest DAW project...</p>
          </div>
        ) : (
          <div className="rounded-2xl px-6 py-10" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
            <SlidersHorizontal size={28} className="mx-auto mb-4" style={{ color: ACCENT }} />
            <h1 className="text-xl font-bold mb-2">No DAW projects yet</h1>
            <p className="text-sm mb-6" style={{ color: "var(--text-muted)" }}>
              Start a Take Control project to mix your track or stems yourself in the DAW.
            </p>
            <button
              onClick={() => router.push("/projects/create/producer")}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold"
              style={{ backgroundColor: ACCENT, color: "#0A0A0A" }}
            >
              <Plus size={15} /> Create a DAW project
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

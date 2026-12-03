"use client";

// src/components/DawProjectSwitcher.tsx
// Project picker inside the DAW: jump between your DAW projects without
// leaving the workspace. DAW projects = "Take Control" projects
// (workflow producer_mode / producer_mode_stems).

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Check, Plus, FolderOpen } from "lucide-react";
import { supabase } from "@/lib/supabase";

export const DAW_WORKFLOWS = ["producer_mode", "producer_mode_stems"];

interface DawProject { id: string; name: string; workflow: string; created_at: string }

interface Props {
  currentId: string;
  currentName: string;
  accent: string;
}

export default function DawProjectSwitcher({ currentId, currentName, accent }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<DawProject[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Load the list the first time the menu opens.
  useEffect(() => {
    if (!open || projects) return;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setProjects([]); return; }
      const { data } = await supabase
        .from("projects")
        .select("id, name, workflow, created_at")
        .eq("user_id", user.id)
        .in("workflow", DAW_WORKFLOWS)
        .order("created_at", { ascending: false });
      setProjects((data ?? []) as DawProject[]);
    })();
  }, [open, projects]);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const switchTo = (id: string) => {
    setOpen(false);
    if (id === currentId) return;
    // DAW changes autosave (to the project and to this browser), so switching
    // is safe. The DAW page listens for this event to flush any pending save.
    window.dispatchEvent(new CustomEvent("nokashi:daw-flush"));
    // Full load so the audio engine starts fresh for the new project.
    window.location.assign(`/projects/${id}/daw`);
  };

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-2 max-w-full min-w-0 px-3 py-1.5 rounded-lg border text-sm font-semibold transition"
        style={{ borderColor: open ? accent : "var(--border)", color: "var(--text)", backgroundColor: "var(--surface)" }}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Switch project"
      >
        <FolderOpen size={14} style={{ color: accent }} className="flex-shrink-0" />
        <span className="truncate max-w-[40vw] md:max-w-[260px]">{currentName}</span>
        <ChevronDown size={14} className="flex-shrink-0" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s", color: "var(--text-muted)" }} />
      </button>

      {open && (
        <div
          className="fixed left-3 right-3 top-16 sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-2 sm:w-80 rounded-xl overflow-hidden z-50"
          style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)", boxShadow: "0 8px 24px var(--shadow)" }}
          role="listbox"
        >
          <p className="px-3 pt-3 pb-2 text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
            Your DAW projects
          </p>
          <div className="max-h-72 overflow-y-auto">
            {projects === null ? (
              <p className="px-3 py-3 text-xs" style={{ color: "var(--text-muted)" }}>Loading...</p>
            ) : projects.length === 0 ? (
              <p className="px-3 py-3 text-xs" style={{ color: "var(--text-muted)" }}>No other DAW projects yet.</p>
            ) : projects.map(p => {
              const current = p.id === currentId;
              const stems = p.workflow === "producer_mode_stems";
              return (
                <button
                  key={p.id}
                  onClick={() => switchTo(p.id)}
                  role="option"
                  aria-selected={current}
                  className="w-full flex items-center gap-2 px-3 py-2.5 text-left transition"
                  style={{ backgroundColor: current ? accent + "14" : "transparent" }}
                  onMouseEnter={e => { if (!current) e.currentTarget.style.backgroundColor = "var(--card)"; }}
                  onMouseLeave={e => { if (!current) e.currentTarget.style.backgroundColor = "transparent"; }}
                >
                  <span className="w-4 flex-shrink-0">{current && <Check size={14} style={{ color: accent }} />}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm truncate" style={{ color: "var(--text)" }}>{p.name}</span>
                    <span className="block text-[11px]" style={{ color: "var(--text-muted)" }}>
                      {new Date(p.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                    </span>
                  </span>
                  <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded flex-shrink-0"
                    style={{ color: stems ? "#A78BFA" : "#71717A", backgroundColor: (stems ? "#A78BFA" : "#71717A") + "20" }}>
                    {stems ? "Stems" : "Mix"}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new CustomEvent("nokashi:daw-flush")); router.push("/projects/create/producer");
            }}
            className="w-full flex items-center gap-2 px-3 py-2.5 text-sm font-semibold border-t transition"
            style={{ borderColor: "var(--border)", color: accent }}
          >
            <Plus size={14} /> New DAW project
          </button>
        </div>
      )}
    </div>
  );
}

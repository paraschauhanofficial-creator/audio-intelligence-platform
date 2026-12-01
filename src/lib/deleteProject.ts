// src/lib/deleteProject.ts
// Browser helper: permanently delete a project — its files in Supabase
// storage, its database rows, and this browser's cached copies.
// The actual deletion runs on the server (src/app/api/projects/[id]/route.ts).

import { supabase } from "@/lib/supabase";
import { deleteCachedAudio } from "@/lib/audioCache";

export async function deleteProjectCompletely(projectId: string): Promise<{ removedFiles: number }> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("You're signed out — please log in again.");

  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? `Delete failed (${res.status})`);

  // Free this browser's cached copies of the deleted files (audio, notes, key/tempo).
  const paths: string[] = Array.isArray(data.paths) ? data.paths : [];
  await Promise.all(paths.map(p => deleteCachedAudio(p)));
  if (typeof caches !== "undefined") {
    try {
      const midi = await caches.open("nokashi-midi-v1");
      await Promise.all(paths.flatMap(p => [
        midi.delete(`/__nokashi-midi/${encodeURIComponent(p)}`),
        midi.delete(`/__nokashi-analysis/${encodeURIComponent(p)}`),
      ]));
    } catch { /* nothing cached */ }
  }
  // DAW session backup kept in this browser
  try { window.localStorage.removeItem(`nokashi-daw-v1:${projectId}`); } catch { /* */ }
  // Vocal Surgeon "where you left off" (corrected takes kept in this browser)
  try { const { forgetWork } = await import("@/intelligence/vocal/workcache"); await forgetWork(projectId); } catch { /* */ }

  return { removedFiles: data.removedFiles ?? paths.length };
}

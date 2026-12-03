// src/app/api/projects/[id]/route.ts
// DELETE — permanently delete ONE project and everything stored for it.
// Only the project's owner can delete it (the id comes from the verified token).
//
// Removes, from both storage buckets:
//   • uploaded mixes            (project_files.file_path)
//   • stems                     (project_stems.file_path)
//   • master + reference mix    (projects.master_file_path / reference_mix_path)
//   • anything left in the project's folders, incl. older masters
//     ({user}/stems/{id}/, {user}/decoder/{id}/, {user}/vocal/{id}/, {user}/mixlive/{id}/, {user}/masters/{id}-*)
// Then deletes the rows in project_stems, project_files and projects.
// usage_events rows are KEPT but unlinked (project_id → null): they are this
// month's egress history, so deleting a project can't reset the usage meter.

import { NextResponse } from "next/server";
import { adminClient, ownsPath } from "@/lib/delete-user";
import { logEvent } from "@/lib/security-log";

const BUCKETS = ["project-files", "audio-files"];

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const admin = adminClient();
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData.user) return NextResponse.json({ error: "Invalid session" }, { status: 401 });
  const userId = userData.user.id;

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const { data: project, error: projErr } = await admin
    .from("projects")
    .select("id, user_id, master_file_path, reference_mix_path")
    .eq("id", id)
    .single();

  if (projErr || !project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (project.user_id !== userId) {
    void logEvent(req, { kind: "foreign_project", severity: "high", userId, email: userData.user.email, path: `/api/projects/${id}`, detail: { project: id, action: "delete" } });
    return NextResponse.json({ error: "You can only delete your own projects" }, { status: 403 });
  }

  // 1. Every file path recorded for this project
  const [{ data: files }, { data: stems }] = await Promise.all([
    admin.from("project_files").select("file_path").eq("project_id", id),
    admin.from("project_stems").select("file_path").eq("project_id", id),
  ]);

  const paths = new Set<string>();
  for (const r of [...(files ?? []), ...(stems ?? [])]) if (r.file_path) paths.add(r.file_path);
  if (project.master_file_path) paths.add(project.master_file_path);
  if (project.reference_mix_path) paths.add(project.reference_mix_path);

  // 2. Sweep the project's folders for anything not recorded in a table
  for (const bucket of BUCKETS) {
    for (const folder of [`${userId}/stems/${id}`, `${userId}/decoder/${id}`, `${userId}/vocal/${id}`, `${userId}/mixlive/${id}`]) {
      const { data: listed } = await admin.storage.from(bucket).list(folder, { limit: 1000 });
      for (const f of listed ?? []) if (f.name) paths.add(`${folder}/${f.name}`);
    }
    const { data: masters } = await admin.storage.from(bucket).list(`${userId}/masters`, { limit: 1000, search: id });
    for (const f of masters ?? []) if (f.name?.startsWith(`${id}-`)) paths.add(`${userId}/masters/${f.name}`);
  }

  // 3. Remove the files (a path that isn't in a bucket is simply ignored).
  //    Only paths inside this user's own folder: rows are written by the browser,
  //    so a row pointing at someone else's file must never get it deleted.
  const allPaths = [...paths].filter(p => ownsPath(userId, p));
  for (const bucket of BUCKETS) {
    for (let i = 0; i < allPaths.length; i += 500) {
      const { error } = await admin.storage.from(bucket).remove(allPaths.slice(i, i + 500));
      if (error) console.error(`[DeleteProject] storage remove failed (${bucket}):`, error);
    }
  }

  // 4. Remove the rows
  await admin.from("usage_events").update({ project_id: null }).eq("project_id", id);

  const { error: stemsErr } = await admin.from("project_stems").delete().eq("project_id", id);
  if (stemsErr) return NextResponse.json({ error: `Could not delete stems: ${stemsErr.message}` }, { status: 500 });

  const { error: filesErr } = await admin.from("project_files").delete().eq("project_id", id);
  if (filesErr) return NextResponse.json({ error: `Could not delete files: ${filesErr.message}` }, { status: 500 });

  const { error: delErr } = await admin.from("projects").delete().eq("id", id);
  if (delErr) return NextResponse.json({ error: `Could not delete project: ${delErr.message}` }, { status: 500 });

  // The browser uses these to clear its cached copies too.
  return NextResponse.json({ success: true, removedFiles: allPaths.length, paths: allPaths });
}

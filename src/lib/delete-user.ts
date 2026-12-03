// src/lib/delete-user.ts
// Server-only helper: completely removes a user — storage files,
// then the auth account (DB rows vanish via CASCADE, see Step 3 SQL).
// NEVER import this in a client component.

import { createClient } from "@supabase/supabase-js";

const BUCKETS = ["project-files", "audio-files"];

/**
 * True only for a storage path inside this user's own folder ("{userId}/…").
 * Paths come from rows the browser can write, so the server never trusts them:
 * without this, a user could list someone else's file in their own row and get
 * it signed or deleted with the service key.
 */
export function ownsPath(userId: string, path: unknown): path is string {
  return typeof path === "string" && path.startsWith(`${userId}/`) && !path.includes("..") && !path.includes("//") && path.length < 1024;
}

export function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export async function deleteUserCompletely(userId: string) {
  const admin = adminClient();

  // 1. Collect every file path this user owns, straight from the DB
  const [{ data: files }, { data: stems }] = await Promise.all([
    admin.from("project_files").select("file_path").eq("user_id", userId),
    admin.from("project_stems").select("file_path").eq("user_id", userId),
  ]);

  const paths = [...(files ?? []), ...(stems ?? [])]
    .map(r => r.file_path)
    .filter((p): p is string => ownsPath(userId, p)); // never another user's file

  // 2. Remove those paths from both buckets.
  //    (Removing a path that doesn't exist in a bucket is harmless,
  //    so we don't need to know which table maps to which bucket.)
  if (paths.length > 0) {
    for (const bucket of BUCKETS) {
      // remove() accepts max ~1000 paths per call — chunk to be safe
      for (let i = 0; i < paths.length; i += 500) {
        await admin.storage.from(bucket).remove(paths.slice(i, i + 500));
      }
    }
  }

  // 2b. Then everything else left under the user's own folder ("{userId}/…"): Decoder,
  //     Vocal Surgeon, Mix Doctor Live, Publish uploads and older masters are not all in
  //     those two tables, and a deleted account must not leave files behind.
  for (const bucket of BUCKETS) {
    const leftovers = await listFolder(admin, bucket, userId);
    for (let i = 0; i < leftovers.length; i += 500) {
      await admin.storage.from(bucket).remove(leftovers.slice(i, i + 500));
    }
  }

  // 3. Delete the auth user. ON DELETE CASCADE wipes their rows in
  //    profiles, projects, project_files, project_stems, notifications,
  //    usage_events, admin_audit_log.
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) throw new Error(error.message);
}

/** Every file path under a folder, walking sub-folders (storage list() is one level deep). */
async function listFolder(admin: ReturnType<typeof adminClient>, bucket: string, folder: string, depth = 0): Promise<string[]> {
  if (depth > 6) return [];
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 1000, offset });
    if (error || !data?.length) break;
    for (const item of data) {
      const path = `${folder}/${item.name}`;
      if (item.id) out.push(path);                                     // a file
      else out.push(...await listFolder(admin, bucket, path, depth + 1)); // a folder
    }
    if (data.length < 1000) break;
  }
  return out;
}

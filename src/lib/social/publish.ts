/* eslint-disable @typescript-eslint/no-explicit-any -- parsing third-party API JSON */
// src/lib/social/publish.ts
// SERVER ONLY. Publishes due Instagram posts from `scheduled_posts`.
//
// YouTube is NOT handled here: the browser uploads the video straight to YouTube when
// the post is created, with YouTube's own scheduler (status.publishAt). That keeps
// the video out of Supabase entirely.
//
// Instagram needs the media at a public URL, so the browser puts it in
// project-files/{uid}/publish/…; at publish time we hand Instagram a 1-hour signed
// URL (Instagram downloads it once = the only egress) and delete the file once it's live.

import { adminClient, ownsPath } from "@/lib/delete-user";
import { logEvent } from "@/lib/security-log";
import { igToken, igPost, igFetch } from "./server";
import type { ScheduledPost, TargetResult, PostStatus } from "@/lib/music/types";

const BUCKET = "project-files";
const COLS = "id,user_id,created_at,scheduled_at,status,targets,caption,ig_kind,yt,media_path,media_type,media_name,media_size,results";

export interface RunResult { ran: number; posts: { id: string; status: PostStatus; error?: string }[]; nextDue: string | null }

export async function runDuePosts(userId: string | null, onlyId?: string): Promise<RunResult> {
  const db = adminClient();
  const now = new Date().toISOString();
  let q = db.from("scheduled_posts").select(COLS)
    .in("status", ["scheduled", "processing", "publishing"]).lte("scheduled_at", now)
    .order("scheduled_at", { ascending: true }).limit(5);
  if (userId) q = q.eq("user_id", userId);
  if (onlyId) q = q.eq("id", onlyId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);

  const out: RunResult = { ran: 0, posts: [], nextDue: null };
  for (const post of (data ?? []) as ScheduledPost[]) {
    // A post left in "publishing" by a crashed run is retried after 10 minutes
    const results = { ...(post.results ?? {}) };
    const ig = results.instagram;
    if (post.status === "publishing" && ig?.at && Date.now() - Date.parse(ig.at) < 10 * 60_000) continue;
    // Claim it so two open tabs can't both publish it
    const { data: claimed } = await db.from("scheduled_posts").update({ status: "publishing" })
      .eq("id", post.id).eq("status", post.status).select("id");
    if (!claimed?.length) continue;
    out.ran++;
    let status: PostStatus;
    try {
      if (post.targets.includes("instagram") && ig?.status !== "done" && ig?.status !== "failed" && ig?.status !== "manual") {
        results.instagram = await publishInstagram(post, ig);
      }
      status = overall(post, results);
    } catch (e) {
      results.instagram = { ...(results.instagram ?? { status: "failed" }), status: "failed", error: (e as Error).message, at: new Date().toISOString() };
      status = overall(post, results);
    }
    // Instagram has it (or gave up for good): remove our copy of the media
    const igDone = results.instagram?.status === "done" || results.instagram?.status === "failed";
    let media_path = post.media_path;
    if (igDone && media_path && results.instagram?.status === "done" && ownsPath(post.user_id, media_path)) {
      await db.storage.from(BUCKET).remove([media_path]).catch(() => null);
      media_path = null;
    }
    await db.from("scheduled_posts").update({ status, results, media_path }).eq("id", post.id);
    out.posts.push({ id: post.id, status, error: results.instagram?.error });
  }

  // Tell the browser when to wake up next (so it doesn't poll Supabase for nothing)
  let nq = db.from("scheduled_posts").select("scheduled_at,status").in("status", ["scheduled", "processing", "publishing"])
    .order("scheduled_at", { ascending: true }).limit(1);
  if (userId) nq = nq.eq("user_id", userId);
  const { data: next } = await nq;
  const n = next?.[0];
  out.nextDue = n ? (n.status === "scheduled" ? n.scheduled_at : new Date(Date.now() + 45_000).toISOString()) : null;
  return out;
}

function overall(post: ScheduledPost, r: ScheduledPost["results"]): PostStatus {
  const st = post.targets.map(t => r[t]?.status ?? "pending");
  if (st.some(s => s === "processing" || s === "uploading" || s === "pending")) return st.some(s => s === "processing") ? "processing" : "scheduled";
  if (st.some(s => s === "manual")) return "reminder";
  if (st.every(s => s === "done" || s === "skipped")) return "published";
  if (st.some(s => s === "done")) return "partial";
  return "failed";
}

async function publishInstagram(post: ScheduledPost, prev?: TargetResult): Promise<TargetResult> {
  const at = new Date().toISOString();
  const { token, igUserId } = await igToken(post.user_id);
  let container = prev?.container;

  if (!container) {
    if (!post.media_path) throw new Error("The media file is missing — create the post again");
    // The row is written by the browser: only ever share a file from this user's own publish folder
    if (!ownsPath(post.user_id, post.media_path) || !post.media_path.startsWith(`${post.user_id}/publish/`)) {
      void logEvent(null, { kind: "foreign_file", severity: "high", userId: post.user_id, path: "/api/social/run", detail: { post: post.id, file: String(post.media_path).slice(0, 200) } });
      throw new Error("This post's media file isn't in your upload folder — create the post again");
    }
    const { data: signed, error } = await adminClient().storage.from(BUCKET).createSignedUrl(post.media_path, 3600);
    if (error || !signed?.signedUrl) throw new Error(`Couldn't share the file with Instagram: ${error?.message ?? "no URL"}`);
    const url = signed.signedUrl;
    const kind = post.ig_kind ?? "reel";
    const isVideo = post.media_type === "video";
    const p: Record<string, string> = {};
    if (kind === "story") { p.media_type = "STORIES"; p[isVideo ? "video_url" : "image_url"] = url; }
    else if (isVideo) { p.media_type = "REELS"; p.video_url = url; p.share_to_feed = "true"; p.caption = post.caption ?? ""; }
    else { p.image_url = url; p.caption = post.caption ?? ""; }
    const c = await igPost<{ id: string }>(`/${igUserId}/media`, token, p);
    container = c.id;
  }

  // Videos take a while to process. Wait up to ~40 s here; otherwise the next run continues.
  const deadline = Date.now() + 40_000;
  for (;;) {
    const s = await igFetch<{ status_code?: string; status?: string }>(`/${container}?fields=status_code,status`, token);
    if (s.status_code === "FINISHED" || (!s.status_code && post.media_type === "image")) break;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`Instagram couldn't process the file (${s.status ?? s.status_code}). Reels need MP4/MOV, H.264 + AAC, 3 s–15 min, ideally 9:16.`);
    if (Date.now() > deadline) return { status: "processing", container, at };
    await new Promise(r => setTimeout(r, 4000));
  }

  const pub = await igPost<{ id: string }>(`/${igUserId}/media_publish`, token, { creation_id: container });
  let url: string | undefined;
  try { url = (await igFetch<{ permalink?: string }>(`/${pub.id}?fields=permalink`, token)).permalink; } catch { /* stories have none */ }
  return { status: "done", id: pub.id, url, at };
}

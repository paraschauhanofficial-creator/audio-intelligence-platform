/* eslint-disable @typescript-eslint/no-explicit-any -- parsing third-party API JSON */
// src/lib/social/server.ts
// SERVER ONLY. Auth + token storage for the Grow module (YouTube / Instagram).
//
// Tokens live in the `social_accounts` table, which has RLS ON and NO policies:
// only the service-role key (server) can read or write it. The browser only ever
// sees a short-lived YouTube access token for its own upload, never a refresh token.
//
// Env:
//   GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET   (YouTube upload)
//   INSTAGRAM_ACCESS_TOKEN   (optional — long-lived token from the Meta dashboard)
//   SOCIAL_STATE_SECRET      (optional — signs the OAuth state; falls back to the service key)

import crypto from "crypto";
import { adminClient } from "@/lib/delete-user";
import { logEvent } from "@/lib/security-log";
import type { InstagramStats } from "@/lib/music/types";

export const IG = "https://graph.instagram.com/v23.0";

// Simple per-user limit for these routes (each one fetches outside sites or Supabase):
// 120 requests a minute per user is far above normal use, and stops scripted abuse.
const hits = new Map<string, { n: number; t: number }>();
function limited(key: string, max = 120, windowMs = 60_000) {
  const now = Date.now(), h = hits.get(key);
  if (!h || now - h.t > windowMs) { hits.set(key, { n: 1, t: now }); if (hits.size > 5000) hits.clear(); return false; }
  return ++h.n > max;
}

export async function requireUser(req: Request): Promise<{ id: string; email?: string; createdAt?: string } | Response> {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token || token.length > 4096) return Response.json({ error: "Not signed in" }, { status: 401 });
  const { data, error } = await adminClient().auth.getUser(token);
  if (error || !data.user) {
    // an expired session is normal; a malformed one is someone hand-crafting tokens
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) void logEvent(req, { kind: "invalid_session", severity: "medium", path: new URL(req.url).pathname, throttleMs: 10 * 60_000 });
    return Response.json({ error: "Session expired — sign in again" }, { status: 401 });
  }
  if (limited(data.user.id)) {
    void logEvent(req, { kind: "rate_limited", severity: "medium", userId: data.user.id, email: data.user.email, path: new URL(req.url).pathname, throttleMs: 5 * 60_000 });
    return Response.json({ error: "Too many requests — wait a minute and try again" }, { status: 429 });
  }
  return { id: data.user.id, email: data.user.email, createdAt: data.user.created_at };
}

/** Only admins may use the owner's INSTAGRAM_ACCESS_TOKEN from .env.local.
 *  Everyone else (super users included) links their own account, so nobody else can post to the owner's Instagram. */
export async function isAdmin(userId: string) {
  const { data } = await adminClient().from("profiles").select("role").eq("id", userId).maybeSingle();
  return data?.role === "admin";
}

export type Provider = "youtube" | "instagram";

export interface SocialAccount {
  user_id: string;
  provider: Provider;
  account_id: string | null;
  account_name: string | null;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: string | null;
  meta: Record<string, unknown> | null;
  updated_at?: string;
}

export async function getAccount(userId: string, provider: Provider): Promise<SocialAccount | null> {
  const { data } = await adminClient().from("social_accounts")
    .select("user_id,provider,account_id,account_name,access_token,refresh_token,expires_at,meta,updated_at")
    .eq("user_id", userId).eq("provider", provider).maybeSingle();
  return (data as SocialAccount) ?? null;
}

export async function saveAccount(a: SocialAccount) {
  const { error } = await adminClient().from("social_accounts")
    .upsert({ ...a, updated_at: new Date().toISOString() }, { onConflict: "user_id,provider" });
  if (error) throw new Error(`Could not save the ${a.provider} connection: ${error.message}. Did you run grow-module.sql?`);
}

export async function removeAccount(userId: string, provider: Provider) {
  await adminClient().from("social_accounts").delete().eq("user_id", userId).eq("provider", provider);
}

// ── OAuth state (signed, 10 min) ───────────────────────────────────────────

const secret = () => {
  const s = process.env.SOCIAL_STATE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!s) throw new Error("Server is missing SUPABASE_SERVICE_ROLE_KEY"); // never sign with a guessable key
  return s;
};

export function signState(payload: Record<string, unknown>) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 10 * 60_000, n: crypto.randomBytes(6).toString("hex") })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyState<T = Record<string, unknown>>(state: string): T | null {
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const want = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return typeof p.exp === "number" && p.exp > Date.now() ? (p as T) : null;
  } catch { return null; }
}

/** True when a sign-in state was signed by someone else (forged or edited), not merely expired. */
export function isForgedState(state: string): boolean {
  if (!state) return false;
  const [body, sig] = state.split(".");
  if (!body || !sig) return true;
  const want = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}

// ── Google / YouTube ───────────────────────────────────────────────────────

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
];

export function googleConfigured() {
  return !!(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
}

export function googleRedirect(origin: string) {
  return `${origin}/api/social/google/callback`;
}

/** A fresh access token for the user's YouTube account (refreshes when < 2 min left). */
export async function googleAccessToken(userId: string): Promise<string> {
  const acc = await getAccount(userId, "youtube");
  if (!acc?.refresh_token) throw new Error("YouTube is not connected");
  if (acc.access_token && acc.expires_at && Date.parse(acc.expires_at) - Date.now() > 120_000) return acc.access_token;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
      refresh_token: acc.refresh_token, grant_type: "refresh_token",
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error === "invalid_grant" ? "YouTube access was revoked or expired — reconnect YouTube" : `Google token: ${j.error_description ?? j.error}`);
  await saveAccount({ ...acc, access_token: j.access_token, expires_at: new Date(Date.now() + j.expires_in * 1000).toISOString() });
  return j.access_token;
}

// ── Instagram (Instagram API with Instagram Login) ─────────────────────────

/** The stored long-lived token, refreshed when it is older than a day and has < 20 days left. */
export async function igToken(userId: string): Promise<{ token: string; igUserId: string }> {
  const acc = await getAccount(userId, "instagram");
  if (!acc?.access_token || !acc.account_id) throw new Error("Instagram is not connected");
  const exp = acc.expires_at ? Date.parse(acc.expires_at) : 0;
  const age = acc.updated_at ? Date.now() - Date.parse(acc.updated_at) : Infinity;
  if (exp && exp - Date.now() < 20 * 86400_000 && age > 86400_000) {
    try {
      const r = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${acc.access_token}`, { cache: "no-store" });
      const j = await r.json();
      if (r.ok && j.access_token) {
        await saveAccount({ ...acc, access_token: j.access_token, expires_at: new Date(Date.now() + (j.expires_in ?? 5184000) * 1000).toISOString() });
        return { token: j.access_token, igUserId: acc.account_id };
      }
    } catch { /* keep the old one */ }
  }
  if (exp && exp < Date.now()) throw new Error("The Instagram token expired — generate a new one in the Meta dashboard and reconnect");
  return { token: acc.access_token, igUserId: acc.account_id };
}

export async function igFetch<T = any>(path: string, token: string, init?: RequestInit): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  const r = await fetch(`${IG}${path}${init?.method === "POST" ? "" : `${sep}access_token=${token}`}`, { cache: "no-store", ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.error_user_msg || j.error?.message || `Instagram ${r.status}`);
  return j as T;
}

export async function igPost<T = any>(path: string, token: string, params: Record<string, string>): Promise<T> {
  return igFetch<T>(path, token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, access_token: token }),
  });
}

export async function igProfile(token: string) {
  return igFetch<{ user_id?: string; id: string; username: string; followers_count?: number; follows_count?: number; media_count?: number; profile_picture_url?: string; account_type?: string }>(
    "/me?fields=user_id,username,account_type,followers_count,follows_count,media_count,profile_picture_url", token);
}

export async function igStats(token: string): Promise<InstagramStats> {
  const [p, media] = await Promise.all([
    igProfile(token),
    igFetch<any>("/me/media?fields=id,media_type,media_product_type,caption,like_count,comments_count,timestamp,permalink,thumbnail_url,media_url&limit=12", token).catch(() => ({ data: [] })),
  ]);
  const recent = (media.data ?? []).map((m: any) => ({
    id: m.id, type: m.media_product_type === "REELS" ? "REEL" : m.media_type, caption: m.caption,
    likes: m.like_count ?? 0, comments: m.comments_count ?? 0, timestamp: m.timestamp, permalink: m.permalink,
    thumb: m.thumbnail_url ?? (m.media_type === "IMAGE" ? m.media_url : undefined),
  }));
  const followers = p.followers_count ?? 0;
  const engagementRate = followers > 0 && recent.length
    ? Math.round((recent.reduce((s: number, m: any) => s + m.likes + m.comments, 0) / recent.length / followers) * 10000) / 100
    : null;
  return { username: p.username, followers, follows: p.follows_count ?? 0, posts: p.media_count ?? 0, picture: p.profile_picture_url, recent, engagementRate };
}

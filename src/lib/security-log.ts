// src/lib/security-log.ts — SERVER ONLY.
// The admin event feed: security warnings (and logins) written with the service
// role into public.admin_events (RLS on, no policies → nobody else can read it).
// Fire-and-forget: a logging failure never breaks the request that triggered it.

import { adminClient } from "@/lib/delete-user";

export type Severity = "info" | "low" | "medium" | "high";
export type EventKind =
  | "login"            // someone signed in / came back
  | "admin_probe"      // a non-admin opened Admin or called an admin function
  | "foreign_project"  // opened or tried to change someone else's project
  | "foreign_file"     // a request pointed at another user's file
  | "bad_oauth_state"  // a tampered or forged sign-in link
  | "rate_limited"     // a flood of requests
  | "invalid_session"  // calls with an invalid / forged session token
  | "devtools"         // a non-admin opened the browser's developer tools
  | "cron_guess"       // a wrong scheduler secret
  | "page_error";      // a page crashed in someone's browser (the error is attached)

export const KIND_LABEL: Record<EventKind, string> = {
  login: "Signed in",
  admin_probe: "Tried to open Admin",
  foreign_project: "Opened someone else's project",
  foreign_file: "Tried to reach someone else's file",
  bad_oauth_state: "Tampered sign-in link",
  rate_limited: "Flood of requests",
  invalid_session: "Forged or expired session token",
  devtools: "Opened developer tools",
  cron_guess: "Wrong scheduler secret",
  page_error: "Page crashed for a user",
};

export function clientIp(req: Request | null): string | null {
  if (!req) return null;
  const f = req.headers.get("x-forwarded-for");
  return (f ? f.split(",")[0].trim() : req.headers.get("x-real-ip")) || null;
}

/** Who sent this request (from its bearer token), or null. One auth call. */
export async function whoIs(req: Request): Promise<{ id: string; email?: string } | null> {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token || token.length > 4096) return null;
  try {
    const { data } = await adminClient().auth.getUser(token);
    return data.user ? { id: data.user.id, email: data.user.email } : null;
  } catch { return null; }
}

// one entry per kind + person (or IP) per minute, so a flood can't flood the log
const recent = new Map<string, number>();
function throttled(key: string, ms = 60_000) {
  const now = Date.now(), last = recent.get(key) ?? 0;
  if (now - last < ms) return true;
  recent.set(key, now);
  if (recent.size > 5000) recent.clear();
  return false;
}

export async function logEvent(req: Request | null, ev: {
  kind: EventKind; severity: Severity; userId?: string | null; email?: string | null; name?: string | null;
  path?: string | null; detail?: Record<string, unknown>; resolveUser?: boolean; throttleMs?: number;
}): Promise<void> {
  try {
    const ip = clientIp(req);
    let { userId, email } = ev;
    if (!userId && ev.resolveUser && req) { const u = await whoIs(req); userId = u?.id ?? null; email = email ?? u?.email ?? null; }
    if (throttled(`${ev.kind}:${userId ?? ip ?? "?"}:${ev.path ?? ""}`, ev.throttleMs)) return;
    let detail: Record<string, unknown> | null = ev.detail ?? null;
    if (detail) { const txt = JSON.stringify(detail); if (txt.length > 2000) detail = { truncated: true, text: txt.slice(0, 1500) }; }
    await adminClient().from("admin_events").insert({
      kind: ev.kind, severity: ev.severity, user_id: userId ?? null, email: email ?? null, name: ev.name ?? null,
      path: ev.path ? String(ev.path).slice(0, 300) : null, ip, detail,
    });
  } catch { /* the table may not exist yet, or the detail didn't parse: never break the request */ }
}

/** For admin routes: someone without the admin role called an admin function. */
export function logAdminProbe(req: Request, route: string) {
  return logEvent(req, { kind: "admin_probe", severity: "high", path: route, resolveUser: true, detail: { route, method: req.method } });
}

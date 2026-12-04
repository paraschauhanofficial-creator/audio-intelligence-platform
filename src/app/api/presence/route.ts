// src/app/api/presence/route.ts
// Heartbeat from every signed-in browser (on each page change, and every 60 s while
// the tab is open; 20 s for admins). Stores who is online and where in
// public.user_presence, and checks what the page is:
//   • a non-admin on /admin                         → "admin_probe"      (high)
//   • a project id that isn't theirs                → "foreign_project"  (high)
//   • developer tools opened (browser hint)         → "devtools"         (low)
// A return after 5+ minutes away counts as a login ("login", info) — a page refresh or a quick app switch does not.
//
// Admins get the online list and every new event since their last heartbeat in the
// response, so their navbar and pop-ups stay current without any extra requests.
// Nobody else ever receives presence data.

import { NextResponse } from "next/server";
import { adminClient } from "@/lib/delete-user";
import { requireUser } from "@/lib/social/server";
import { logEvent, clientIp, KIND_LABEL, type EventKind } from "@/lib/security-log";

const ONLINE_MS = 150_000;           // seen in the last 2.5 min
const RECENT_MS = 7 * 24 * 3600_000; // "last seen": everyone seen in the past 7 days who isn't online now
const RETURN_MS = 5 * 60_000;        // away longer than this → a new session ("logged in")
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const MODULES: [RegExp, string][] = [
  [/^\/admin/, "Admin"],
  [/^\/projects\/[0-9a-f-]{36}\/daw/i, "DAW"],
  [/^\/projects\/[0-9a-f-]{36}\/stems/i, "Stems"],
  [/^\/projects\/[0-9a-f-]{36}/i, "Project"],
  [/^\/projects\/daw/, "DAW"],
  [/^\/projects\/compare.*(live=|link=)/, "Mix Doctor Live"],
  [/^\/projects\/compare/, "Mix Doctor"],
  [/^\/projects\/decoder/, "DeMixer"],
  [/^\/projects\/vocal-surgeon/, "Vocal Surgeon"],
  [/^\/projects\/generate/, "Generate instruments"],
  [/^\/projects\/(grow|artists|trending|publish)/, "Artist Home"],
  [/^\/projects\/create\/stems/, "New project · stems"],
  [/^\/projects\/create\/ai/, "New project · AI mix"],
  [/^\/projects\/create/, "New project"],
  [/^\/projects\/list/, "My projects"],
  [/^\/projects\/profile/, "Profile"],
  [/^\/projects\/upgrade/, "Upgrade"],
  [/^\/projects\/notifications/, "Notifications"],
  [/^\/projects\/help/, "Help"],
  [/^\/projects\/?$/, "Home"],
];
const moduleOf = (path: string) => MODULES.find(([re]) => re.test(path))?.[1] ?? "Browsing";

function deviceOf(ua: string | null) {
  if (!ua) return null;
  const b = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const o = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return `${b}${o ? ` · ${o}` : ""}`;
}

// profile (name, role) per user, cached for 5 minutes per server instance
const profiles = new Map<string, { at: number; name: string | null; role: string | null; email: string | null; plan: string | null }>();
async function profileOf(id: string) {
  const c = profiles.get(id);
  if (c && Date.now() - c.at < 300_000) return c;
  const { data } = await adminClient().from("profiles").select("full_name, role, email, plan").eq("id", id).maybeSingle();
  const p = { at: Date.now(), name: data?.full_name ?? null, role: data?.role ?? null, email: data?.email ?? null, plan: data?.plan ?? null };
  profiles.set(id, p);
  if (profiles.size > 2000) profiles.clear();
  return p;
}

export async function POST(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const body = await req.json().catch(() => ({}));
  const rawPath = typeof body.path === "string" ? body.path.slice(0, 300) : "/";
  const path = rawPath.startsWith("/") ? rawPath : "/";
  const status = body.status === "away" || body.status === "offline" ? body.status : "active";
  const signals: string[] = Array.isArray(body.signals) ? body.signals.filter((s: unknown) => typeof s === "string").slice(0, 5) : [];
  const since = typeof body.since === "string" && !Number.isNaN(Date.parse(body.since)) ? body.since : null;

  const admin = adminClient();
  const prof = await profileOf(u.id);
  const isAdmin = prof.role === "admin";
  const name = prof.name || u.email?.split("@")[0] || "Someone";
  const email = u.email ?? prof.email;
  const projectId = path.match(UUID)?.[0] ?? null;
  const now = new Date();

  // ── presence ──
  const { data: prev } = await admin.from("user_presence").select("last_seen, status, started_at").eq("user_id", u.id).maybeSingle();
  // a refresh / quick app switch sends "offline" then comes straight back — that is not a new login
  const returning = !prev || now.getTime() - Date.parse(prev.last_seen) > RETURN_MS;
  const mine = {
    user_id: u.id, name, email, role: prof.role, path, module: moduleOf(path), project_id: projectId, status,
    device: deviceOf(req.headers.get("user-agent")), ip: clientIp(req),
    started_at: returning ? now.toISOString() : prev!.started_at, last_seen: now.toISOString(),
  };
  await admin.from("user_presence").upsert(mine);
  if (returning && status !== "offline") {
    // first ever heartbeat from an account made in the last 24 h = a new user joined
    const created = Date.parse(u.createdAt ?? "");
    const newAccount = !prev && Number.isFinite(created) && now.getTime() - created < 24 * 3600_000;
    void logEvent(req, { kind: "login", severity: "info", userId: u.id, email, name, path, detail: { module: moduleOf(path), ...(newAccount ? { newAccount: true } : {}) }, throttleMs: 1000 });
  }

  // ── what the page is ──
  if (!isAdmin) {
    if (path.startsWith("/admin")) void logEvent(req, { kind: "admin_probe", severity: "high", userId: u.id, email, name, path, detail: { via: "page" } });
    if (projectId) {
      const { data: proj } = await admin.from("projects").select("user_id").eq("id", projectId).maybeSingle();
      if (proj && proj.user_id !== u.id) void logEvent(req, { kind: "foreign_project", severity: "high", userId: u.id, email, name, path, detail: { project: projectId, via: "page" } });
    }
    if (signals.includes("devtools")) void logEvent(req, { kind: "devtools", severity: "low", userId: u.id, email, name, path, throttleMs: 30 * 60_000 });
  }

  if (!isAdmin) return NextResponse.json({ ok: true });

  // ── admins: who is online + new events ──
  // everyone seen in the past 7 days: "online" (seen in 2.5 min) + "recent" (left, phone locked, tab closed)
  const cutoff = now.getTime() - ONLINE_MS, hourAgo = new Date(now.getTime() - RECENT_MS).toISOString();
  const [{ data: seen }, { data: events }] = await Promise.all([
    admin.from("user_presence").select("user_id, name, email, role, path, module, project_id, status, device, started_at, last_seen")
      .gt("last_seen", hourAgo).order("last_seen", { ascending: false }).limit(300),
    since
      ? admin.from("admin_events").select("id, at, kind, severity, user_id, email, name, path, ip, detail").gt("at", since).order("at", { ascending: false }).limit(100)
      : admin.from("admin_events").select("id, at, kind, severity, user_id, email, name, path, ip, detail").order("at", { ascending: false }).limit(150),
  ]);
  const isOn = (o: { last_seen: string; status: string }) => o.status !== "offline" && Date.parse(o.last_seen) > cutoff;
  const online = (seen ?? []).filter(isOn), recent = (seen ?? []).filter(o => !isOn(o));
  // project names for "what they're working on"
  const ids = [...new Set([...(seen ?? []).map(o => o.project_id), projectId].filter(Boolean))] as string[];
  const names: Record<string, string> = {};
  if (ids.length) {
    const { data: ps } = await admin.from("projects").select("id, name").in("id", ids);
    for (const p of ps ?? []) names[p.id] = p.name;
  }
  return NextResponse.json({
    ok: true, admin: true, now: now.toISOString(), first: !since,
    online: online.map(o => ({ ...o, project_name: o.project_id ? names[o.project_id] ?? null : null })),
    recent: recent.map(o => ({ ...o, project_name: o.project_id ? names[o.project_id] ?? null : null })),
    // the admin's own card ("You") — built from this request, so it is always there and current
    self: { ...mine, plan: prof.plan, project_name: projectId ? names[projectId] ?? null : null },
    events: (events ?? []).map(e => ({ ...e, label: KIND_LABEL[e.kind as EventKind] ?? e.kind })),
  });
}

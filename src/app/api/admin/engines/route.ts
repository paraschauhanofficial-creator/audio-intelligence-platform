/**
 * Admin · Engines — /api/admin/engines
 *  GET   → live load, health and usage per engine (last 24 h of engine_runs)
 *  PATCH → { engine, capacity } sets how many concurrent runs count as 100 %
 * Admin only (service role on the server). Runs older than 30 days are pruned.
 */
import { createClient } from "@supabase/supabase-js";
import { ENGINES, ENGINE_IDS, type EngineId } from "@/lib/engines";
import { logAdminProbe } from "@/lib/security-log";

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// verified admin tokens, remembered for 60 s so each 5 s poll skips two round trips
const verified = new Map<string, number>();
async function verifyAdmin(req: Request) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return null;
  const until = verified.get(token);
  if (until && until > Date.now()) return { id: "cached" };
  const user = await checkAdmin(token);
  if (user) { verified.set(token, Date.now() + 60_000); if (verified.size > 50) verified.clear(); }
  return user;
}
async function checkAdmin(token: string) {
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) return null;
  const { data: profile } = await supabaseAdmin.from("profiles").select("role").eq("id", user.id).single();
  return profile?.role === "admin" ? user : null;
}

// names for the "Recent runs" list, remembered 5 min so the 5 s poll stays one query
const names = new Map<string, { at: number; name: string; role: string | null }>();
async function namesOf(ids: string[]) {
  const now = Date.now(), need = ids.filter(id => (names.get(id)?.at ?? 0) < now - 300_000);
  if (need.length) {
    const { data } = await supabaseAdmin.from("profiles").select("id, full_name, email, role").in("id", need);
    for (const p of data ?? []) names.set(p.id, { at: now, name: p.full_name || (p.email ? String(p.email).split("@")[0] : "User"), role: p.role ?? null });
    if (names.size > 2000) names.clear();
  }
  return (id: string | null) => (id ? names.get(id) ?? null : null);
}

interface Run {
  id?: string; engine: string; status: string; user_id: string | null; started_at: string; heartbeat_at: string; ended_at: string | null;
  wall_ms: number | null; busy_ms: number | null; audio_sec: number | null; cores: number | null; threads: number | null; error: string | null;
}

const LIVE_MS = 45_000; // a run with no heartbeat for 45 s is treated as closed

export async function GET(req: Request) {
  if (!(await verifyAdmin(req))) { void logAdminProbe(req, "/api/admin/engines"); return Response.json({ error: "Unauthorized" }, { status: 403 }); }
  const now = Date.now(), since = new Date(now - 24 * 3600_000).toISOString();

  // both queries at once — the dashboard polls every 5 s
  const [runsQ, settingsQ] = await Promise.all([
    supabaseAdmin.from("engine_runs")
      .select("id,engine,status,user_id,started_at,heartbeat_at,ended_at,wall_ms,busy_ms,audio_sec,cores,threads,error")
      .gte("started_at", since).order("started_at", { ascending: false }).limit(20000),
    supabaseAdmin.from("engine_settings").select("engine,capacity"),
  ]);
  if (runsQ.error) {
    const missing = /relation|does not exist|schema cache/i.test(runsQ.error.message);
    return Response.json({ setupRequired: missing, error: runsQ.error.message }, { status: missing ? 200 : 500 });
  }
  const capacity: Record<string, number> = {};
  for (const e of ENGINES) capacity[e.id] = e.defaultCapacity;
  for (const r of settingsQ.data ?? []) if (r.capacity > 0) capacity[r.engine] = r.capacity;

  // prune old rows now and then (cheap, keeps the table small)
  if (Math.random() < 0.1) await supabaseAdmin.from("engine_runs").delete().lt("started_at", new Date(now - 30 * 86400_000).toISOString());

  const runs = (runsQ.data ?? []) as Run[];
  const isLive = (r: Run) => r.status === "running" && now - Date.parse(r.heartbeat_at) < LIVE_MS;
  const byEngine = new Map<string, Run[]>();
  for (const r of runs) { const l = byEngine.get(r.engine) ?? []; l.push(r); byEngine.set(r.engine, l); }

  const stats = ENGINES.map(def => {
    const ids: string[] = def.parents ? [...def.parents] : [def.id];
    const own = ids.flatMap(id => byEngine.get(id) ?? []);
    const live = own.filter(isLive);
    const finished = own.filter(r => r.status === "ok" || r.status === "error");
    const errors = own.filter(r => r.status === "error");
    const abandoned = own.filter(r => r.status === "cancelled" || (r.status === "running" && !isLive(r)));
    const walls = finished.filter(r => r.status === "ok" && r.wall_ms != null).map(r => r.wall_ms!).sort((a, b) => a - b);
    const loads = finished.filter(r => r.wall_ms && r.busy_ms != null).map(r => {
      const main = (r.busy_ms! / r.wall_ms!) * 100, worker = r.threads && r.cores && r.threads > 1 ? (r.threads / r.cores) * 100 : 0;
      return Math.min(100, Math.max(main, worker));
    });
    const speeds = finished.filter(r => r.status === "ok" && r.audio_sec && r.wall_ms).map(r => r.audio_sec! / (r.wall_ms! / 1000));
    const hourly = new Array(24).fill(0);
    for (const r of own) { const h = Math.floor((now - Date.parse(r.started_at)) / 3600_000); if (h >= 0 && h < 24) hourly[23 - h]++; }
    const cap = capacity[def.id];
    const errorRate = finished.length ? errors.length / finished.length : 0;
    const p95 = walls.length ? walls[Math.min(walls.length - 1, Math.floor(walls.length * 0.95))] : null;
    const lastErr = errors[0];
    const health =
      def.instant ? "instant"
      : !own.length ? "idle"
      : finished.length >= 3 && errorRate >= 0.5 ? "down"
      : errorRate >= 0.1 && errors.length >= 2 ? "degraded"
      : "healthy";
    return {
      id: def.id,
      capacity: cap,
      active: live.length,
      activeUsers: new Set(live.map(r => r.user_id)).size,
      load: Math.min(100, Math.round((live.length / cap) * 100)),
      runs24h: own.length,
      ok24h: finished.length - errors.length,
      errors24h: errors.length,
      abandoned24h: abandoned.length,
      users24h: new Set(own.map(r => r.user_id)).size,
      errorRate,
      medianMs: walls.length ? walls[walls.length >> 1] : null,
      p95Ms: p95,
      deviceLoad: loads.length ? Math.round(loads.reduce((s, v) => s + v, 0) / loads.length) : null,
      speedX: speeds.length ? Math.round((speeds.reduce((s, v) => s + v, 0) / speeds.length) * 10) / 10 : null,
      lastRunAt: own[0]?.started_at ?? null,
      lastError: lastErr ? { at: lastErr.started_at, message: lastErr.error } : null,
      hourly,
      health,
    };
  });
  // "Recent runs": the last 30 runs with who ran them and a tiny report
  const last = runs.slice(0, 30);
  const who = await namesOf([...new Set(last.map(r => r.user_id).filter((x): x is string => !!x))]);
  const recent = last.map(r => {
    const live = isLive(r), stuck = r.status === "running" && !live;
    const wall = r.wall_ms ?? (live ? now - Date.parse(r.started_at) : null);
    const main = r.wall_ms && r.busy_ms != null ? (r.busy_ms / r.wall_ms) * 100 : null;
    const worker = r.threads && r.cores && r.threads > 1 ? (r.threads / r.cores) * 100 : null;
    const u = who(r.user_id);
    return {
      id: r.id ?? `${r.engine}-${r.started_at}`, engine: r.engine, userId: r.user_id, user: u?.name ?? "Unknown user", role: u?.role ?? null,
      status: live ? "running" : stuck ? "stopped" : r.status,   // stopped = tab closed / no heartbeat
      startedAt: r.started_at, wallMs: wall,
      speedX: r.status === "ok" && r.audio_sec && r.wall_ms ? Math.round((r.audio_sec / (r.wall_ms / 1000)) * 10) / 10 : null,
      deviceLoad: main == null && worker == null ? null : Math.round(Math.min(100, Math.max(main ?? 0, worker ?? 0))),
      audioSec: r.audio_sec, threads: r.threads, cores: r.cores, error: r.error,
    };
  });

  return Response.json({ engines: stats, recent, generatedAt: new Date(now).toISOString(), totals: {
    active: runs.filter(isLive).length, runs24h: runs.length, errors24h: runs.filter(r => r.status === "error").length,
    users24h: new Set(runs.map(r => r.user_id)).size,
  } });
}

export async function PATCH(req: Request) {
  if (!(await verifyAdmin(req))) { void logAdminProbe(req, "/api/admin/engines"); return Response.json({ error: "Unauthorized" }, { status: 403 }); }
  const { engine, capacity } = await req.json().catch(() => ({}));
  if (!ENGINE_IDS.includes(engine as EngineId) || !Number.isInteger(capacity) || capacity < 1 || capacity > 100000)
    return Response.json({ error: "engine and a whole-number capacity (1–100000) are required" }, { status: 400 });
  const { error } = await supabaseAdmin.from("engine_settings").upsert({ engine, capacity, updated_at: new Date().toISOString() });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true });
}

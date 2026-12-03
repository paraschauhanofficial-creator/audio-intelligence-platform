"use client";
/**
 * Admin · Engines tab — live load (runs in progress ÷ capacity = 0–100),
 * health (failures/speed over 24 h + in-browser self-test), device load and
 * usage for every NOKASHI engine. Data: /api/admin/engines (engine_runs).
 */
import { useEffect, useRef, useState } from "react";
import { Activity, Cpu, Gauge, Loader2, Play, RefreshCw, AlertTriangle, CheckCircle2, XCircle, Copy, Check, Pencil, Users, Timer, Zap, Clock } from "lucide-react";
import { ENGINES, PLANNED_ENGINES, type EngineId } from "@/lib/engines";
import type { SelfTestResult } from "@/intelligence/selftest";
import { supabase } from "@/lib/supabase";

const RUN_STATUS: Record<RecentRun["status"], { label: string; color: string }> = {
  running: { label: "Running", color: "#00B7FF" }, ok: { label: "Finished", color: "#22C55E" }, error: { label: "Failed", color: "#EF4444" },
  cancelled: { label: "Cancelled", color: "#6B7280" }, stopped: { label: "Stopped", color: "#F59E0B" },
};

/** "Recent runs" — the last engine runs by anyone (you included), each with a tiny report. */
function RecentRuns({ runs, me }: { runs: RecentRun[]; me: string | null }) {
  const [who, setWho] = useState<"all" | "me" | "others">("all");
  const [more, setMore] = useState(false);
  const list = runs.filter(r => who === "all" || (who === "me" ? r.userId === me : r.userId !== me));
  const shown = more ? list : list.slice(0, 8);
  return (
    <section className="rounded-2xl p-4" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }} aria-label="Recent engine runs">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h3 className="text-sm font-bold flex items-center gap-2 mr-auto"><Clock size={15} style={{ color: "#00B7FF" }} />Recent runs</h3>
        <div role="radiogroup" aria-label="Whose runs" className="flex gap-1">
          {(["all", "me", "others"] as const).map(k => (
            <button key={k} role="radio" aria-checked={who === k} onClick={() => setWho(k)} className="px-2.5 py-1 rounded-md text-[11px] font-semibold border"
              style={who === k ? { borderColor: "#00B7FF", color: "#00B7FF", backgroundColor: "#00B7FF14" } : { borderColor: "var(--border)", color: "var(--text-muted)" }}>
              {k === "all" ? "Everyone" : k === "me" ? "Me" : "Other users"}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? <p className="text-xs py-4 text-center" style={{ color: "var(--text-muted)" }}>No engine runs in the last 24 hours{who !== "all" ? " for this filter" : ""}.</p> : (
        <div className="flex flex-col gap-1.5">
          {shown.map(r => {
            const def = ENGINES.find(e => e.id === r.engine), st = RUN_STATUS[r.status] ?? RUN_STATUS.stopped, mine = r.userId === me;
            return (
              <div key={r.id} className="rounded-xl px-3 py-2.5 grid gap-x-3 gap-y-1 items-center grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto_auto_auto_auto]" style={{ backgroundColor: "var(--card)", borderLeft: `3px solid ${def?.color ?? MUTED}` }}>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold truncate">{def?.name ?? r.engine}</p>
                  <p className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{ago(r.startedAt)} · {new Date(r.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>
                </div>
                <span className="hidden md:flex items-center gap-1.5 min-w-0 text-[12px]">
                  <span className="truncate">{r.user}</span>
                  {mine && <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0" style={{ color: "#2DD4BF", backgroundColor: "#2DD4BF1f" }}>You</span>}
                  {!mine && r.role && r.role !== "user" && <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0" style={{ color: "var(--text-muted)", backgroundColor: "var(--surface)" }}>{r.role.replace("_", " ")}</span>}
                </span>
                <span className="justify-self-end md:justify-self-start text-[11px] font-semibold px-2 py-0.5 rounded-full flex items-center gap-1.5" style={{ color: st.color, backgroundColor: `${st.color}1f` }}>
                  {r.status === "running" && <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ backgroundColor: st.color }} />}{st.label}
                </span>
                <span className="text-[11px] font-mono md:text-right" style={{ color: "var(--text-muted)" }} title="How long it ran">{fmtMs(r.wallMs)}</span>
                <span className="text-[11px] font-mono md:text-right" style={{ color: "var(--text-muted)" }} title="Seconds of audio per second of work">{r.speedX != null ? `${r.speedX}× speed` : "—"}</span>
                <span className="flex items-center gap-1.5 text-[11px] md:w-28" title="How hard it worked the user's device">
                  <Cpu size={11} style={{ color: "var(--text-muted)" }} className="shrink-0" />
                  <span className="h-1.5 flex-1 rounded-full overflow-hidden min-w-[2.5rem]" style={{ backgroundColor: "var(--surface)" }}><span className="block h-full rounded-full" style={{ width: `${r.deviceLoad ?? 0}%`, backgroundColor: loadCol(r.deviceLoad ?? 0) }} /></span>
                  <span className="font-mono w-8 text-right" style={{ color: r.deviceLoad != null ? loadCol(r.deviceLoad) : "var(--text-muted)" }}>{r.deviceLoad != null ? `${r.deviceLoad}%` : "—"}</span>
                </span>
                <p className="md:hidden col-span-2 text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{r.user}{mine ? " (you)" : ""}</p>
                {r.status === "error" && r.error && <p className="col-span-2 md:col-span-6 text-[11px] font-mono truncate" style={{ color: "#EF4444" }} title={r.error}>{r.error}</p>}
              </div>
            );
          })}
        </div>
      )}
      {list.length > 8 && <button onClick={() => setMore(m => !m)} className="text-[11px] underline mt-2" style={{ color: "var(--text-muted)" }}>{more ? "Show fewer" : `Show all ${list.length}`}</button>}
    </section>
  );
}

interface EngineStat {
  id: EngineId; capacity: number; active: number; activeUsers: number; load: number;
  runs24h: number; ok24h: number; errors24h: number; abandoned24h: number; users24h: number; errorRate: number;
  medianMs: number | null; p95Ms: number | null; deviceLoad: number | null; speedX: number | null;
  lastRunAt: string | null; lastError: { at: string; message: string | null } | null; hourly: number[];
  health: "healthy" | "degraded" | "down" | "idle" | "instant";
}
interface RecentRun {
  id: string; engine: string; userId: string | null; user: string; role: string | null;
  status: "running" | "ok" | "error" | "cancelled" | "stopped"; startedAt: string; wallMs: number | null;
  speedX: number | null; deviceLoad: number | null; audioSec: number | null; threads: number | null; cores: number | null; error: string | null;
}
interface Payload { recent?: RecentRun[]; engines: EngineStat[]; totals: { active: number; runs24h: number; errors24h: number; users24h: number }; generatedAt: string; setupRequired?: boolean; error?: string }

const GOOD = "#22C55E", WARN = "#F59E0B", BAD = "#EF4444", MUTED = "#6B7280";
const TEST_STORE = "nokashi-admin-selftest-v1";
const loadCol = (v: number) => (v >= 85 ? BAD : v >= 60 ? WARN : GOOD);
const fmtMs = (ms: number | null) => (ms == null ? "—" : ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60000).toFixed(1)} min`);
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`;
};

export const ENGINE_SQL = `-- NOKASHI engine telemetry (run once in the Supabase SQL editor)
create table if not exists public.engine_runs (
  id uuid primary key,
  user_id uuid references auth.users(id) on delete set null,
  engine text not null,
  status text not null default 'running' check (status in ('running','ok','error','cancelled')),
  started_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now(),
  ended_at timestamptz,
  wall_ms integer,
  busy_ms integer,
  audio_sec real,
  cores smallint,
  threads smallint,
  error text
);
create index if not exists engine_runs_engine_started on public.engine_runs (engine, started_at desc);
create index if not exists engine_runs_live on public.engine_runs (status, heartbeat_at);
alter table public.engine_runs enable row level security;
drop policy if exists "engine_runs insert own" on public.engine_runs;
create policy "engine_runs insert own" on public.engine_runs for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "engine_runs update own" on public.engine_runs;
create policy "engine_runs update own" on public.engine_runs for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.engine_settings (
  engine text primary key,
  capacity integer not null check (capacity > 0),
  updated_at timestamptz not null default now()
);
alter table public.engine_settings enable row level security; -- admin API only (service role)`;

/** Semicircle 0–100 gauge. */
function LoadGauge({ value, color, label }: { value: number; color: string; label: string }) {
  const r = 46, c = Math.PI * r, v = Math.max(0, Math.min(100, value));
  return (
    <svg viewBox="0 0 120 70" className="w-32 h-[76px] shrink-0" role="img" aria-label={`${label}: ${v} out of 100`}>
      <path d="M14 62 A46 46 0 0 1 106 62" fill="none" stroke="var(--border)" strokeWidth="10" strokeLinecap="round" />
      {v > 0 && <path d="M14 62 A46 46 0 0 1 106 62" fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} />}
      <text x="60" y="56" textAnchor="middle" fontSize="22" fontWeight="700" fill="var(--text)">{v}</text>
      <text x="60" y="68" textAnchor="middle" fontSize="8.5" fill="var(--text-muted)">of 100</text>
    </svg>
  );
}

function Spark({ data, color }: { data: number[]; color: string }) {
  const max = Math.max(1, ...data), W = 120, H = 26;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-6" role="img" aria-label={`Runs per hour, last 24 hours: ${data.reduce((a, b) => a + b, 0)} total`}>
      {data.map((v, i) => <rect key={i} x={(i / data.length) * W + 0.5} y={H - (v / max) * (H - 2) - 1} width={W / data.length - 1} height={(v / max) * (H - 2) + 1} rx="1" fill={v ? color : "var(--border)"} opacity={v ? 0.85 : 0.6} />)}
    </svg>
  );
}

export default function EnginesPanel({ getAuthHeader }: { getAuthHeader: () => Promise<Record<string, string>> }) {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState("");
  const [auto, setAuto] = useState(true);
  const [loading, setLoading] = useState(false);
  const [tests, setTests] = useState<Record<string, SelfTestResult>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [editCap, setEditCap] = useState<{ id: EngineId; value: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [me, setMe] = useState<string | null>(null);
  const authRef = useRef(getAuthHeader);
  useEffect(() => { supabase.auth.getSession().then(({ data }) => setMe(data.session?.user.id ?? null)).catch(() => {}); }, []);
  useEffect(() => { authRef.current = getAuthHeader; });

  const refresh = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/engines", { headers: await authRef.current() });
      const j = (await res.json()) as Payload;
      if (!res.ok && !j.setupRequired) throw new Error(j.error ?? `HTTP ${res.status}`);
      setData(j); setErr("");
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setLoading(false); }
  };
  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; });

  useEffect(() => {
    refreshRef.current();
    try { const t = JSON.parse(localStorage.getItem(TEST_STORE) ?? "null"); if (t) setTests(t); } catch { /* */ } // eslint-disable-line react-hooks/set-state-in-effect
  }, []);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => { if (document.visibilityState === "visible") refreshRef.current(); }, 5000);
    return () => clearInterval(id);
  }, [auto]);

  const runTests = async (ids: EngineId[]) => {
    const { runSelfTest } = await import("@/intelligence/selftest");
    let next = { ...tests };
    for (const id of ids) {
      setTesting(id);
      const r = await runSelfTest(id);
      next = { ...next, [id]: r };
      setTests(next);
    }
    setTesting(null);
    try { localStorage.setItem(TEST_STORE, JSON.stringify(next)); } catch { /* */ }
  };

  const saveCap = async () => {
    if (!editCap) return;
    const capacity = Math.round(Number(editCap.value));
    if (!(capacity >= 1)) { setEditCap(null); return; }
    const res = await fetch("/api/admin/engines", { method: "PATCH", headers: { ...(await authRef.current()), "Content-Type": "application/json" }, body: JSON.stringify({ engine: editCap.id, capacity }) });
    if (!res.ok) setErr((await res.json().catch(() => ({}))).error ?? "Couldn't save the capacity");
    setEditCap(null); refresh();
  };

  const statOf = (id: EngineId) => data?.engines?.find(e => e.id === id) ?? null;
  const healthOf = (id: EngineId) => {
    const t = tests[id], s = statOf(id);
    if (t && !t.ok) return { label: "Self-test failed", color: BAD, Icon: XCircle };
    if (s?.health === "down") return { label: "Down", color: BAD, Icon: XCircle };
    if (s?.health === "degraded") return { label: "Degraded", color: WARN, Icon: AlertTriangle };
    if (s?.health === "healthy" || t?.ok) return { label: "Healthy", color: GOOD, Icon: CheckCircle2 };
    return { label: "No data yet", color: MUTED, Icon: Clock };
  };
  const healthyCount = ENGINES.filter(e => healthOf(e.id).color === GOOD).length;
  const card = { backgroundColor: "var(--surface)", border: "1px solid var(--border)" };

  if (data?.setupRequired) {
    return (
      <div className="rounded-2xl p-5 sm:p-6" style={card}>
        <h3 className="text-lg font-bold mb-1 flex items-center gap-2"><AlertTriangle size={18} style={{ color: WARN }} />One-time setup: engine telemetry table</h3>
        <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>
          Run this once in Supabase → SQL Editor. It creates <code>engine_runs</code> (one tiny row per engine run) and <code>engine_settings</code> (capacities).
          Users can only write their own rows; only this admin page can read them. Then press Refresh.
        </p>
        <pre className="text-[11px] leading-relaxed p-4 rounded-xl overflow-x-auto mb-3" style={{ backgroundColor: "var(--background)", border: "1px solid var(--border)" }}>{ENGINE_SQL}</pre>
        <div className="flex gap-2">
          <button onClick={() => { navigator.clipboard.writeText(ENGINE_SQL); setCopied(true); setTimeout(() => setCopied(false), 1500); }} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold" style={{ backgroundColor: "#00B7FF", color: "#000" }}>
            {copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "Copied" : "Copy SQL"}
          </button>
          <button onClick={refresh} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm border" style={{ borderColor: "var(--border)" }}><RefreshCw size={14} />Refresh</button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* summary */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: "Running now", value: data?.totals.active ?? "—", Icon: Activity, color: "#00B7FF" },
          { label: "Runs · 24 h", value: data?.totals.runs24h ?? "—", Icon: Zap, color: "#A78BFA" },
          { label: "Errors · 24 h", value: data?.totals.errors24h ?? "—", Icon: AlertTriangle, color: (data?.totals.errors24h ?? 0) > 0 ? BAD : GOOD },
          { label: "Users · 24 h", value: data?.totals.users24h ?? "—", Icon: Users, color: "#14D8C4" },
          { label: "Engines healthy", value: `${healthyCount}/${ENGINES.length}`, Icon: CheckCircle2, color: healthyCount === ENGINES.length ? GOOD : WARN },
        ].map(s => (
          <div key={s.label} className="rounded-2xl p-4 flex items-center gap-3" style={card}>
            <s.Icon size={20} style={{ color: s.color }} className="shrink-0" />
            <div className="min-w-0"><p className="text-xl font-bold tabular-nums">{s.value}</p><p className="text-[11px] uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>{s.label}</p></div>
          </div>
        ))}
      </div>

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => runTests(ENGINES.map(e => e.id))} disabled={!!testing} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-60" style={{ backgroundColor: "#00B7FF", color: "#000" }}>
          {testing ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}{testing ? `Testing ${ENGINES.find(e => e.id === testing)?.name}…` : "Run self-test on all engines"}
        </button>
        <button onClick={refresh} className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm border" style={{ borderColor: "var(--border)" }} aria-label="Refresh now">
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />Refresh
        </button>
        <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: "var(--text-muted)" }}>
          <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} style={{ accentColor: "#00B7FF" }} />Live (every 5 s)
        </label>
        <span className="text-[11px] ml-auto" style={{ color: "var(--text-muted)" }}>
          {data?.generatedAt ? `Updated ${new Date(data.generatedAt).toLocaleTimeString()}` : ""}{err && <span style={{ color: BAD }}> · {err}</span>}
        </span>
      </div>
      <p className="text-xs -mt-2" style={{ color: "var(--text-muted)" }}>
        <b>Live load</b> = runs in progress across all users ÷ the engine’s capacity (100 = full; click the capacity to change it).
        <b> Device load</b> = how hard recent runs worked the user’s computer. <b>Health</b> = failures in the last 24 h plus the self-test, which runs each engine on test audio in this browser.
      </p>

      {/* the last runs by anyone, with a tiny report each */}
      {data?.recent && <RecentRuns runs={data.recent} me={me} />}

      {/* engines */}
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {ENGINES.map(def => {
          const s = statOf(def.id), h = healthOf(def.id), t = tests[def.id], load = s?.load ?? 0;
          return (
            <section key={def.id} className="rounded-2xl p-4 flex flex-col gap-3" style={{ ...card, borderTop: `3px solid ${def.color}` }}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h3 className="font-bold text-base leading-tight">{def.name}</h3>
                  <p className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{def.area}</p>
                </div>
                <span className="flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-full shrink-0" style={{ backgroundColor: `${h.color}1f`, color: h.color }}><h.Icon size={12} />{h.label}</span>
              </div>
              <div className="flex items-center gap-3">
                <LoadGauge value={def.instant ? 0 : load} color={loadCol(load)} label={`${def.name} live load`} />
                <div className="min-w-0 flex-1 text-xs flex flex-col gap-1.5">
                  <p className="font-semibold flex items-center gap-1.5"><Gauge size={13} style={{ color: "var(--text-muted)" }} />Live load</p>
                  {def.instant ? <p style={{ color: "var(--text-muted)" }}>Finishes instantly — not metered.</p> : (
                    <p>
                      <span className="font-mono">{s?.active ?? 0}</span> running{s?.activeUsers ? ` · ${s.activeUsers} user${s.activeUsers > 1 ? "s" : ""}` : ""} of{" "}
                      {editCap?.id === def.id ? (
                        <input autoFocus inputMode="numeric" value={editCap.value} onChange={e => setEditCap({ id: def.id, value: e.target.value.replace(/\D/g, "") })}
                          onBlur={saveCap} onKeyDown={e => { if (e.key === "Enter") saveCap(); if (e.key === "Escape") setEditCap(null); }}
                          className="w-14 px-1 py-0.5 rounded border font-mono bg-transparent" style={{ borderColor: "#00B7FF" }} aria-label={`Capacity of ${def.name}`} />
                      ) : (
                        <button onClick={() => setEditCap({ id: def.id, value: String(s?.capacity ?? def.defaultCapacity) })} className="font-mono underline decoration-dotted inline-flex items-center gap-0.5" title="Change capacity (runs at once = 100)">
                          {s?.capacity ?? def.defaultCapacity}<Pencil size={10} />
                        </button>
                      )}
                    </p>
                  )}
                  {def.parents && <p style={{ color: "var(--text-muted)" }}>Runs inside {def.parents.map(p => ENGINES.find(e => e.id === p)?.name.replace(" engine", "")).join(", ")}</p>}
                  <div>
                    <p className="flex items-center gap-1.5 mb-0.5"><Cpu size={12} style={{ color: "var(--text-muted)" }} />Device load {s?.deviceLoad != null ? <span className="font-mono" style={{ color: loadCol(s.deviceLoad) }}>{s.deviceLoad}%</span> : <span style={{ color: "var(--text-muted)" }}>—</span>}</p>
                    <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: "var(--card)" }}><div className="h-full rounded-full" style={{ width: `${s?.deviceLoad ?? 0}%`, backgroundColor: loadCol(s?.deviceLoad ?? 0) }} /></div>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-4 gap-1 text-center">
                {[
                  { k: "Runs 24 h", v: s?.runs24h ?? 0 },
                  { k: "Errors", v: s?.errors24h ?? 0, c: (s?.errors24h ?? 0) > 0 ? BAD : undefined },
                  { k: "Typical", v: fmtMs(s?.medianMs ?? null) },
                  { k: "Speed", v: s?.speedX != null ? `${s.speedX}×` : "—" },
                ].map(x => (
                  <div key={x.k} className="rounded-lg py-1.5" style={{ backgroundColor: "var(--card)" }}>
                    <p className="text-sm font-bold font-mono" style={{ color: x.c }}>{x.v}</p>
                    <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>{x.k}</p>
                  </div>
                ))}
              </div>
              {!def.instant && <div><Spark data={s?.hourly ?? new Array(24).fill(0)} color={def.color} /><p className="text-[10px] flex justify-between" style={{ color: "var(--text-muted)" }}><span>24 h ago</span><span>last run {ago(s?.lastRunAt ?? null)}</span><span>now</span></p></div>}
              <div className="rounded-lg p-2 text-[11px] flex items-start gap-2" style={{ backgroundColor: "var(--card)" }}>
                <Timer size={13} className="shrink-0 mt-0.5" style={{ color: t ? (t.ok ? GOOD : BAD) : "var(--text-muted)" }} />
                <span className="flex-1 min-w-0" style={{ color: t ? undefined : "var(--text-muted)" }}>
                  {t ? <><b style={{ color: t.ok ? GOOD : BAD }}>{t.ok ? "Self-test passed" : "Self-test failed"}</b> · {fmtMs(t.ms)} · {ago(t.at)}<br /><span style={{ color: "var(--text-muted)" }}>{t.detail}</span></> : "Not self-tested in this browser yet."}
                </span>
                <button onClick={() => runTests([def.id])} disabled={!!testing} className="px-2 py-1 rounded-md border text-[11px] shrink-0 disabled:opacity-50" style={{ borderColor: "var(--border)" }}>
                  {testing === def.id ? <Loader2 size={12} className="animate-spin" /> : "Test"}
                </button>
              </div>
              {s?.lastError && (
                <p className="text-[11px] rounded-lg p-2" style={{ backgroundColor: `${BAD}12`, color: BAD }} title={s.lastError.message ?? ""}>
                  Last error {ago(s.lastError.at)}: {(s.lastError.message ?? "unknown").slice(0, 140)}
                </p>
              )}
            </section>
          );
        })}
      </div>

      <section className="rounded-2xl p-4" style={card}>
        <h3 className="text-sm font-bold mb-2">Planned engines (not built yet)</h3>
        <div className="flex flex-wrap gap-2">
          {PLANNED_ENGINES.map(p => <span key={p.name} className="text-xs px-2.5 py-1.5 rounded-lg" style={{ backgroundColor: "var(--card)", color: "var(--text-muted)" }} title={p.description}>{p.name}</span>)}
        </div>
      </section>
    </div>
  );
}

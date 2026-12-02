"use client";
/**
 * Mix Doctor Live — save the live session as a project (Supabase), auto-saved
 * every 10 s, and the "first play → now" view. src/components/compare/LiveProject.tsx
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Save, CheckCircle2, Loader2, AlertTriangle, Copy, FolderOpen, X, TrendingUp } from "lucide-react";
import type { LiveAnalyser } from "@/intelligence/compare/live";
import { LIVE_WORKFLOW_SQL, LiveWorkflowNotAllowedError, createLiveProject, decodeSongMap, downloadSongMap, encodeSongMap, loadLiveProject, saveLiveProject, summarise, uploadSongMap, loadLocalProject, saveLocalProject, markLocalSynced, type LiveProjectMeta, type LiveProjectState, type ReadingSummary } from "@/intelligence/compare/liveProject";
import { loadSongMap } from "@/intelligence/compare/songmap";
import { STEPS, loadWorkflow, saveWorkflow } from "@/intelligence/compare/improve";
import { loadCaptures, saveCaptures } from "@/intelligence/compare/instruments";
import { ENVIRONMENTS } from "@/intelligence/compare/environments";
import { STANDARD_GENRES, standardsFor } from "@/intelligence/compare/industry";
import { BANDS } from "@/intelligence/compare/analyze";
import { scoreColor } from "./Charts";

const LIVE = "#2DD4BF";
const card = { backgroundColor: "var(--surface)", borderWidth: 1, borderStyle: "solid", borderColor: "var(--border)" } as const;  // longhands: panels override borderColor
const at = (t: number | string) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const sgn = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "±");
const f1 = (v: number) => `${sgn(v)}${Math.abs(v).toFixed(1)}`;
const SAVE_EVERY = 10_000, MAP_EVERY = 60_000;

export interface LiveProjectApi {
  id: string | null; session: string; name: string; setName: (n: string) => void;
  status: "idle" | "loading" | "saving" | "saved" | "local" | "error"; error: string | null; needSql: boolean; savedAt: string | null;
  first: ReadingSummary | null; latest: ReadingSummary | null; genre: string;
  create: () => Promise<void>; close: () => void;
}

/** Owns the open project: load from ?live=<id>, create, auto-save every 10 s. */
export function useLiveProject(o: {
  an: LiveAnalyser | null; meta: LiveProjectMeta; onMeta: (m: LiveProjectMeta) => void;
  genre: string; onGenre: (g: string) => void; baseSession: string;
}): LiveProjectApi {
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<LiveProjectApi["status"]>("idle");
  const [error, setError] = useState<string | null>(null);
  const [needSql, setNeedSql] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [first, setFirst] = useState<ReadingSummary | null>(null);
  const [latest, setLatest] = useState<ReadingSummary | null>(null);
  const [genre, setGenre] = useState("other");
  const live = useRef({ lastJson: "", mapV: -2, mapAt: 0, mapPath: null as string | null, mapSavedAt: "", busy: false, flush: null as null | ((force: boolean) => Promise<void>) });
  const cur = useRef(o);
  useEffect(() => { cur.current = o; });
  // steps and captures are kept per project (or per DAW session when no project is open)
  const session = id ? `project:${id}` : o.baseSession;

  // open ?live=<id>
  useEffect(() => {
    const pid = new URLSearchParams(window.location.search).get("live");
    if (!pid || !o.an) return;
    let off = false;
    (async () => {
      setStatus("loading");
      const key = `project:${pid}`;
      // this browser's working copy first (instant), then Supabase; the newer one wins
      const local = loadLocalProject(pid);
      const server = await loadLiveProject(pid).catch(() => null);
      if (off) return;
      if (!server && !local) { setStatus("error"); setError("Couldn't open that project — it may have been deleted."); return; }
      const t = (x: { state: LiveProjectState } | null) => (x?.state.savedAt ? Date.parse(x.state.savedAt) : 0);
      const useLocal = !!local && (!server || t(local) > t(server));
      const p = useLocal ? local! : server!;
      const s = p.state;
      live.current.mapPath = server?.state.songMap?.path ?? s.songMap?.path ?? null;
      live.current.mapSavedAt = server?.state.songMap?.savedAt ?? "";
      if (useLocal && !local!.synced) live.current.lastJson = "__push__"; // newer here than in Supabase: sync it
      if (s.workflow) saveWorkflow(key, s.workflow);
      saveCaptures(key, s.captures ?? []);
      setId(pid); setName(p.name); setFirst(s.first); setLatest(s.latest); setSavedAt(s.savedAt || null); setGenre(s.genre);
      o.onMeta({ ...cur.current.meta, ...s.meta });
      o.onGenre(s.genre);
      o.an!.restoreLog(s.history ?? [], s.changes ?? []);
      // song map: this browser's copy if it's at least as new as Supabase's (no download), otherwise download once
      let saved = null, mapDirty = false;
      const here = await loadSongMap(key);
      const there = server?.state.songMap;
      const thereAt = there?.savedAt ? Date.parse(there.savedAt) : 0;
      if (here && (here.savedAt >= thereAt - 1000 || !there)) { saved = here; mapDirty = here.savedAt > thereAt + 1000; }
      else if (there) { const b = await downloadSongMap(there.path, pid); if (b) saved = await decodeSongMap(b); if (!saved && here) saved = here; }
      await o.an!.openProjectSong(key, saved as never);
      live.current.mapV = mapDirty ? -1 : o.an!.songVersion; live.current.mapAt = mapDirty ? 0 : Date.now();
      setStatus(prev => (prev === "loading" ? (useLocal && !local!.synced ? "local" : "saved") : prev)); // a sync may already have run
    })();
    return () => { off = true; };
  }, [o.an]); // eslint-disable-line react-hooks/exhaustive-deps

  // auto-save every 10 s
  useEffect(() => {
    if (!id || !o.an) return;
    const an = o.an;
    const tick = async (force = false) => {
      const L = live.current;
      if (L.busy) return;
      const c = cur.current, st = an.state, key = `project:${id}`;
      const caps = loadCaptures(key);
      const now = st.song.now ? summarise(st.song.now, genre, caps) : null;
      const base = st.song.base ? summarise(st.song.base, genre, caps) : null;
      const f = first ?? base ?? now;
      const payload = { meta: c.meta, genre, first: f, latest: now ?? latest, history: st.history, changes: st.changes, workflow: loadWorkflow(key), captures: caps, songMap: L.mapPath ? { path: L.mapPath, size: 0, seconds: Math.round(st.song.seconds), savedAt: L.mapSavedAt || new Date().toISOString() } : null };
      const json = JSON.stringify({ ...payload, songMap: L.mapPath, latestT: now?.t, h: st.history.length, ch: st.changes.length });
      const mapDue = an.songVersion !== L.mapV && (force || Date.now() - L.mapAt >= MAP_EVERY || !L.mapPath);
      if (json === L.lastJson && !mapDue) return;
      // 1) the working copy in this browser — always, instantly
      const savedAtNow = new Date().toISOString();
      if (json !== L.lastJson) saveLocalProject(id, { name: name || "Untitled mix", synced: false, state: { kind: "mix-live", version: 1, savedAt: savedAtNow, ...payload } });
      void an.saveSong();
      // 2) Supabase — when online
      if (typeof navigator !== "undefined" && navigator.onLine === false) { L.lastJson = json; setStatus("local"); setSavedAt(savedAtNow); return; }
      L.busy = true; setStatus("saving");
      try {
        let mapErr: string | null = null;
        if (mapDue) {
          const saved = an.exportSong();
          if (saved) {
            const v = an.songVersion;
            try {
              L.mapPath = await uploadSongMap(id, await encodeSongMap(saved), L.mapPath);
              L.mapV = v; L.mapAt = Date.now(); L.mapSavedAt = new Date(saved.savedAt).toISOString();
              payload.songMap = { path: L.mapPath, size: 0, seconds: Math.round(st.song.seconds), savedAt: L.mapSavedAt };
            } catch (e) {
              // the scores and progress still save; the map is retried in a minute
              mapErr = e instanceof Error ? e.message : String(e);
              L.mapAt = Date.now();
            }
          }
        }
        await saveLiveProject(id, name || "Untitled mix", payload);
        markLocalSynced(id);
        L.lastJson = json;
        if (!first && f) setFirst(f);
        if (payload.latest) setLatest(payload.latest);
        setSavedAt(new Date().toISOString()); setStatus("saved");
        setError(mapErr ? `Scores saved, but the song map couldn't upload (retrying every minute): ${mapErr}` : null);
      } catch (e) {
        // kept in this browser; Supabase is retried on the next tick
        setStatus("local"); setError(`Saved in this browser — couldn't sync to your account yet: ${e instanceof Error ? e.message : String(e)}`);
      } finally { L.busy = false; }
    };
    live.current.flush = tick;
    // Driven by the audio ticks: browsers slow timers in background tabs (your DAW in front)
    // to once a minute, but the audio messages keep coming every 100 ms.
    let last = Date.now();
    const off = an.subscribe(() => { if (Date.now() - last >= SAVE_EVERY) { last = Date.now(); void tick(); } });
    const t = setInterval(() => { if (Date.now() - last >= SAVE_EVERY) { last = Date.now(); void tick(); } }, SAVE_EVERY); // no audio running
    void tick();
    return () => { off(); clearInterval(t); };
  }, [id, o.an, genre, name, first, latest]);

  // leaving the page / switching tabs / back online: save straight away (song map too)
  useEffect(() => {
    if (!id) return;
    const flush = () => { void live.current.flush?.(true); };
    const vis = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", vis);
    return () => { window.removeEventListener("pagehide", flush); window.removeEventListener("online", flush); document.removeEventListener("visibilitychange", vis); };
  }, [id]);

  const create = async () => {
    setError(null); setNeedSql(false); setStatus("saving");
    try {
      const pid = await createLiveProject(name || o.meta.session || "Untitled mix");
      const url = new URL(window.location.href); url.searchParams.set("live", pid); window.history.replaceState(null, "", url.toString());
      // carry the current session over under the project's key
      const key = `project:${pid}`;
      saveWorkflow(key, loadWorkflow(session));
      saveCaptures(key, loadCaptures(session));
      setGenre(o.genre);
      live.current = { lastJson: "", mapV: -2, mapAt: 0, mapPath: null, mapSavedAt: "", busy: false, flush: null };
      await o.an?.openProjectSong(key, o.an.exportSong());
      setId(pid); if (!name) setName(o.meta.session || "Untitled mix");
    } catch (e) {
      setStatus("error");
      if (e instanceof LiveWorkflowNotAllowedError) setNeedSql(true);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const close = () => {
    const url = new URL(window.location.href); url.searchParams.delete("live"); window.history.replaceState(null, "", url.toString());
    setId(null); setFirst(null); setLatest(null); setSavedAt(null); setStatus("idle");
  };
  return { id, session, name, setName, status, error, needSql, savedAt, first, latest, genre, create, close };
}

// ── the bar under the header ────────────────────────────────────────────────
export function ProjectBar({ p, session }: { p: LiveProjectApi; session: string }) {
  const [copied, setCopied] = useState(false);
  if (p.status === "loading") return <section className="rounded-xl px-4 py-3 text-sm flex items-center gap-2" style={card}><Loader2 size={15} className="animate-spin" style={{ color: LIVE }} />Opening the project…</section>;
  return (
    <section className="rounded-xl px-4 py-3" style={{ ...card, borderColor: p.id ? `${LIVE}66` : "var(--border)" }}>
      {p.id ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
          <span className="flex items-center gap-1.5 font-bold"><FolderOpen size={15} style={{ color: LIVE }} />Project</span>
          <input value={p.name} onChange={e => p.setName(e.target.value)} className="px-2 py-1 rounded-lg border text-sm font-semibold min-w-0 w-48" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" }} aria-label="Project name" />
          <span className="text-xs flex items-center gap-1" style={{ color: p.status === "error" ? "#F87171" : "var(--text-muted)" }}>
            {p.status === "saving" ? <><Loader2 size={12} className="animate-spin" />Syncing…</>
              : p.status === "error" ? <><AlertTriangle size={12} />Not saved</>
              : p.status === "local" ? <><CheckCircle2 size={12} style={{ color: "#F59E0B" }} />Saved in this browser {p.savedAt ? at(p.savedAt) : ""} · syncs to your account when it can</>
              : <><CheckCircle2 size={12} style={{ color: "#22C55E" }} />Saved {p.savedAt ? at(p.savedAt) : ""} · in this browser + your account</>}
            <span>· every 10 s · standard: {STANDARD_GENRES.find(g => g.id === p.genre)?.label ?? p.genre} (fixed)</span>
          </span>
          <Link href="/projects/list" className="text-xs underline ml-auto" style={{ color: "var(--text-muted)" }}>All projects</Link>
          <button onClick={p.close} className="h-7 w-7 rounded-lg border grid place-items-center" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }} title="Close the project (keeps working unsaved)" aria-label="Close project"><X size={13} /></button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="flex items-center gap-1.5 font-bold"><Save size={15} style={{ color: LIVE }} />Save as a project</span>
          <span className="text-xs" style={{ color: "var(--text-muted)" }}>Keeps the first-play reading and your progress in your account, saved every 10 s.</span>
          <input value={p.name} onChange={e => p.setName(e.target.value)} placeholder={session !== "default" ? session : "Project name"} className="px-2.5 py-1.5 rounded-lg border text-sm min-w-0 w-52 ml-auto" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" }} aria-label="Project name" />
          <button onClick={() => void p.create()} disabled={p.status === "saving"} className="h-9 px-3.5 rounded-lg text-sm font-bold flex items-center gap-1.5 disabled:opacity-50" style={{ background: LIVE, color: "#032024" }}>{p.status === "saving" ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}Save project</button>
        </div>
      )}
      {p.error && <p className="text-xs mt-2 flex items-center gap-1.5" style={{ color: /^(Scores saved|Saved in this browser)/.test(p.error) ? "#F59E0B" : "#F87171" }}><AlertTriangle size={13} />{p.error}</p>}
      {p.needSql && (
        <div className="mt-2 rounded-lg p-3 text-xs" style={{ background: "var(--card)" }}>
          <p className="mb-1.5">Run this once in Supabase → SQL Editor, then press Save project again:</p>
          <pre className="whitespace-pre-wrap font-mono text-[11px] p-2 rounded" style={{ background: "var(--background)" }}>{LIVE_WORKFLOW_SQL}</pre>
          <button onClick={() => { void navigator.clipboard.writeText(LIVE_WORKFLOW_SQL); setCopied(true); }} className="mt-1.5 h-7 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5" style={{ borderColor: "var(--border)" }}><Copy size={12} />{copied ? "Copied" : "Copy SQL"}</button>
        </div>
      )}
    </section>
  );
}

// ── first play → now ───────────────────────────────────────────────────────
const MIDS = ["lowmid", "mud", "mid", "uppermid", "presence"] as const;
const RANGE: Record<string, string> = {
  sub: "20–40 Hz", low: "40–80 Hz", bass: "80–160 Hz", lowmid: "160–320 Hz", mud: "320–640 Hz",
  mid: "640 Hz–1.25 kHz", uppermid: "1.25–2.5 kHz", presence: "2.5–5 kHz", brilliance: "5–10 kHz", air: "10–20 kHz",
};

/** The genre's band targets on the same scale as the saved readings (each aligned on its own mids). */
function requiredBands(genre: string) {
  const S = standardsFor(genre);
  const mids = MIDS.map(k => S.bands[k].target).sort((x, y) => x - y)[2];
  return Object.fromEntries(BANDS.map(b => [b.key, { lo: S.bands[b.key].target - mids - S.bands[b.key].tol, hi: S.bands[b.key].target - mids + S.bands[b.key].tol }])) as Record<string, { lo: number; hi: number }>;
}
const outside = (v: number, r: { lo: number; hi: number }) => (v < r.lo ? v - r.lo : v > r.hi ? v - r.hi : 0);

/** 0–10 track: where it was at the first play, where it is now. */
function Track({ label, color, a, b }: { label: string; color?: string; a: number | null | undefined; b: number | null | undefined }) {
  if (b == null) return null;
  const x = a ?? b, d = b - x, gap = 10 - x;
  const closed = gap > 0.05 ? Math.round((d / gap) * 100) : null;
  const lo = Math.min(x, b), hi = Math.max(x, b);
  const good = d >= 0;
  return (
    <div className="py-1">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="truncate font-semibold" style={{ color: color ?? "var(--text)" }}>{label}</span>
        <span className="ml-auto font-mono whitespace-nowrap"><span style={{ color: "var(--text-muted)" }}>{x.toFixed(1)} → </span><b style={{ color: scoreColor(b) }}>{b.toFixed(1)}</b>
          {Math.abs(d) >= 0.05 && <span className="ml-1" style={{ color: good ? "#22C55E" : "#F87171" }}>{f1(d)}</span>}</span>
      </div>
      <div className="relative h-3 mt-1 rounded-full" style={{ background: "var(--card)" }} role="img" aria-label={`${label}: ${x.toFixed(1)} at the first play, ${b.toFixed(1)} now, out of 10`}>
        <span className="absolute top-0 bottom-0 left-0 rounded-full" style={{ width: `${lo * 10}%`, background: "var(--border)" }} />
        {Math.abs(d) >= 0.05 && <span className="absolute top-0 bottom-0 rounded-full" style={{ left: `${lo * 10}%`, width: `${(hi - lo) * 10}%`, background: good ? "#22C55E" : "#F87171" }} />}
        <span className="absolute top-1/2 w-2.5 h-2.5 -translate-y-1/2 -translate-x-1/2 rounded-full border-2" style={{ left: `${x * 10}%`, borderColor: "var(--text-muted)", background: "var(--surface)" }} title={`First play ${x.toFixed(1)}`} />
        <span className="absolute top-1/2 w-3 h-3 -translate-y-1/2 -translate-x-1/2 rounded-full" style={{ left: `${b * 10}%`, background: scoreColor(b), boxShadow: "0 0 0 2px var(--surface)" }} title={`Now ${b.toFixed(1)}`} />
      </div>
      <p className="text-[10px] mt-0.5" style={{ color: "var(--text-muted)" }}>
        {closed == null ? "at 10" : d >= 0.05 ? `closed ${closed}% of the gap to 10 · ${(10 - b).toFixed(1)} to go` : d <= -0.05 ? `moved ${Math.abs(d).toFixed(1)} away from 10 · ${(10 - b).toFixed(1)} to go` : `unchanged · ${(10 - b).toFixed(1)} to go`}
      </p>
    </div>
  );
}

/** How much of the total gap to 10 has been closed since the first play, across every score. */
function journeyGap(a: ReadingSummary, b: ReadingSummary) {
  const pairs: [number, number][] = [[a.ind, b.ind] as [number, number], [a.trans, b.trans] as [number, number], ...ENVIRONMENTS.map(e => [a.envs[e.id] ?? b.envs[e.id], b.envs[e.id]] as [number, number]), ...STEPS.map(s => [a.steps[s.id] ?? b.steps[s.id], b.steps[s.id]] as [number, number])].filter(([, y]) => y != null);
  const gapA = pairs.reduce((s2, [x]) => s2 + (10 - x), 0), gapB = pairs.reduce((s2, [, y]) => s2 + (10 - y), 0);
  return { pairs, gapA, gapB, overall: gapA > 0.05 ? Math.round(((gapA - gapB) / gapA) * 100) : 0 };
}
/** The progress % for the tab badge (null until there's a first play and a latest reading). */
export function journeyOverall(p: LiveProjectApi): number | null {
  return p.first && p.latest ? journeyGap(p.first, p.latest).overall : null;
}

export function JourneyCard({ p }: { p: LiveProjectApi }) {
  const a = p.first, b = p.latest;
  if (!p.id) return null;
  if (!a || !b) return (
    <section className="rounded-2xl p-4 text-sm" style={card}>
      <p className="font-bold flex items-center gap-2"><TrendingUp size={15} style={{ color: LIVE }} />First play → now</p>
      <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Play the song once from the top — that becomes the project&rsquo;s starting point. Every 10 s after that, the latest whole-song reading is saved and compared with it.</p>
    </section>
  );
  const req = requiredBands(p.genre);
  const gname = STANDARD_GENRES.find(g => g.id === p.genre)?.label ?? p.genre;
  const tile = (label: string, x: number | null, y: number | null) => {
    if (y == null) return null;
    const d = x != null ? y - x : null;
    return (
      <div key={label} className="rounded-lg px-2.5 py-2" style={{ background: "var(--card)" }}>
        <p className="text-[10px] truncate" style={{ color: "var(--text-muted)" }}>{label}</p>
        <p className="font-mono text-sm"><span style={{ color: "var(--text-muted)" }}>{x != null ? x.toFixed(1) : "—"} → </span><b>{y.toFixed(1)}</b>{d != null && <span className="text-[11px] ml-1" style={{ color: "var(--text-muted)" }}>{f1(d)}</span>}</p>
      </div>
    );
  };
  const { pairs, gapA, gapB, overall } = journeyGap(a, b);

  return (
    <section className="rounded-2xl p-4 sm:p-5" style={{ ...card, borderColor: `${LIVE}66` }}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className="text-base font-bold flex items-center gap-2 mr-auto"><TrendingUp size={16} style={{ color: LIVE }} />First play → now</h2>
        <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>first play {new Date(a.t).toLocaleDateString()} {at(a.t)} · latest {at(b.t)} · updates every 10 s</span>
      </div>
      <div className="grid lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-5">
        {/* left: levels and the tone, band by band, against the required range */}
        <div className="min-w-0">
          <div className="grid grid-cols-3 gap-2 mb-4">
            {tile("Loudness (LUFS)", a.integrated, b.integrated)}
            {tile("True peak (dBTP)", a.truePeak, b.truePeak)}
            {tile("Width (dB)", a.width, b.width)}
          </div>
          <p className="text-xs font-semibold mb-1">Tone, band by band <span className="font-normal" style={{ color: "var(--text-muted)" }}>· dB vs the mids · required range for {gname}</span></p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs" style={{ minWidth: 520 }}>
              <thead>
                <tr style={{ color: "var(--text-muted)" }} className="text-[10px] text-left">
                  <th className="font-normal py-1 pr-2">Band</th>
                  <th className="font-normal py-1 pr-2 text-right">First</th>
                  <th className="font-normal py-1 pr-2 text-right">Now</th>
                  <th className="font-normal py-1 pr-2 text-right">Change</th>
                  <th className="font-normal py-1 pr-2 text-right">Required</th>
                  <th className="font-normal py-1 pl-2 w-[34%]">Position <span className="opacity-70">(○ first · ● now · green = required)</span></th>
                </tr>
              </thead>
              <tbody>
                {BANDS.map(bd => {
                  const x = a.bands[bd.key], y = b.bands[bd.key], r = req[bd.key];
                  if (x == null || y == null) return null;
                  const d = y - x, oa = outside(x, r), ob = outside(y, r);
                  const better = Math.abs(ob) < Math.abs(oa) - 0.05, worse = Math.abs(ob) > Math.abs(oa) + 0.05;
                  // scale: ±(range + 8 dB) around the required window
                  const mid = (r.lo + r.hi) / 2, span = (r.hi - r.lo) / 2 + 8;
                  const pos = (v: number) => `${Math.max(0, Math.min(100, 50 + ((v - mid) / span) * 50))}%`;
                  return (
                    <tr key={bd.key} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-1.5 pr-2"><span className="font-semibold">{bd.label}</span> <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{RANGE[bd.key]}</span></td>
                      <td className="py-1.5 pr-2 text-right font-mono" style={{ color: "var(--text-muted)" }}>{x.toFixed(1)}</td>
                      <td className="py-1.5 pr-2 text-right font-mono font-bold" style={{ color: ob === 0 ? "#22C55E" : "var(--text)" }}>{y.toFixed(1)}</td>
                      <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap" style={{ color: Math.abs(d) < 0.1 ? "var(--text-muted)" : better ? "#22C55E" : worse ? "#F87171" : "var(--text)" }}>{Math.abs(d) < 0.1 ? "±0.0" : `${d > 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(1)}`}</td>
                      <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap" style={{ color: "var(--text-muted)" }}>{r.lo.toFixed(1)} … {r.hi.toFixed(1)}</td>
                      <td className="py-1.5 pl-2">
                        <div className="relative h-3 rounded-full" style={{ background: "var(--card)" }} title={ob === 0 ? "Inside the required range" : `${f1(ob)} dB ${ob > 0 ? "over" : "under"} the required range`}>
                          <span className="absolute top-0 bottom-0 rounded-full" style={{ left: pos(r.lo), width: `calc(${pos(r.hi)} - ${pos(r.lo)})`, background: "#22C55E33", border: "1px solid #22C55E66" }} />
                          <span className="absolute top-1/2 w-2.5 h-2.5 -translate-y-1/2 -translate-x-1/2 rounded-full border-2" style={{ left: pos(x), borderColor: "var(--text-muted)", background: "var(--surface)" }} />
                          <span className="absolute top-1/2 w-3 h-3 -translate-y-1/2 -translate-x-1/2 rounded-full" style={{ left: pos(y), background: ob === 0 ? "#22C55E" : Math.abs(ob) < 2 ? "#F59E0B" : "#EF4444", boxShadow: "0 0 0 2px var(--surface)" }} />
                        </div>
                        <p className="text-[10px] mt-0.5" style={{ color: ob === 0 ? "#22C55E" : "var(--text-muted)" }}>{ob === 0 ? "in range" : `${Math.abs(ob).toFixed(1)} dB ${ob > 0 ? "too much" : "too little"}${better ? " · getting closer" : worse ? " · moving away" : ""}`}</p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* right: points travelled towards 10 */}
        <div className="min-w-0">
          <div className="rounded-xl p-3 mb-2" style={{ background: "var(--card)" }}>
            <p className="text-xs font-semibold">Towards 10</p>
            <p className="text-2xl font-bold font-mono" style={{ color: overall > 0 ? "#22C55E" : overall < 0 ? "#F87171" : "var(--text)" }}>{overall > 0 ? "+" : ""}{overall}%</p>
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>of the total gap to 10 closed since the first play, across all {pairs.length} scores ({(gapA - gapB).toFixed(1)} of {gapA.toFixed(1)} points)</p>
          </div>
          <Track label="Industry" a={a.ind} b={b.ind} />
          <Track label="Translation" a={a.trans} b={b.trans} />
          {b.match != null && <Track label="Reference match" a={a.match} b={b.match} />}
          <p className="text-[11px] font-semibold mt-2" style={{ color: "var(--text-muted)" }}>Playback systems</p>
          {ENVIRONMENTS.map(e => <Track key={e.id} label={e.short} color={e.color} a={a.envs[e.id]} b={b.envs[e.id]} />)}
          <p className="text-[11px] font-semibold mt-2" style={{ color: "var(--text-muted)" }}>Step by step</p>
          {STEPS.map(s => <Track key={s.id} label={s.label} a={a.steps[s.id]} b={b.steps[s.id]} />)}
        </div>
      </div>
    </section>
  );
}

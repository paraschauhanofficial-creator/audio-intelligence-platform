"use client";
/**
 * Mix Doctor LIVE — src/components/compare/LivePanel.tsx
 *
 * Connect the producer's own DAW (Pro Tools, Logic, Ableton…) through an audio
 * input and watch the mix live: loudness meters, industry-standard score for
 * the chosen genre, reference match, playback check on six systems, the heat
 * map, and a change log of what each move did to the scores. Everything is
 * measured in the browser; the session is cached locally.
 */
import { useEffect, useMemo, useState } from "react";
import { Radio, Plug, Unplug, Pause, Play, RotateCcw, Camera, Mic, Settings2, CheckCircle2, AlertTriangle, ChevronDown, Loader2, History, Trash2, Info, Plus } from "lucide-react";
import { LiveAnalyser, listInputs, requestInputPermission, loadLiveCache, saveLiveCache, clearLiveCache, WINDOW_LABEL, type LiveState, type LiveSnapshot, type LiveWindow } from "@/intelligence/compare/live";
import { INDUSTRY_LABEL, STANDARD_GENRES, type IndustryCategory } from "@/intelligence/compare/industry";
import type { TrackProfile } from "@/intelligence/compare/analyze";
import { Ring, StandardsChart, LoudnessScale, Gauge, scoreColor, REF } from "./Charts";
import EnvironmentPanel from "./EnvironmentPanel";
import TimelinePanel from "./TimelinePanel";

export const LIVE = "#2DD4BF";
/** Dark petrol teal — applied to the whole page while live mode is on. */
export const LIVE_THEME: React.CSSProperties = {
  ["--background" as string]: "#03171A", ["--surface" as string]: "#072529", ["--card" as string]: "#0B3036",
  ["--border" as string]: "#15474D", ["--text" as string]: "#E3FBF7", ["--text-muted" as string]: "#86B5AF",
};

const DAWS = ["Pro Tools", "Logic Pro", "Ableton Live", "FL Studio", "Cubase / Nuendo", "Studio One", "Reaper", "Bitwig Studio", "Other"] as const;
type Daw = (typeof DAWS)[number];
interface Meta { daw: Daw; session: string; artist: string; tempo: string; key: string; notes: string; deviceId: string; deviceLabel: string }
const META_STORE = "nokashi-live-meta";
const blankMeta: Meta = { daw: "Pro Tools", session: "", artist: "", tempo: "", key: "", notes: "", deviceId: "", deviceLabel: "" };

const card = { backgroundColor: "var(--surface)", border: "1px solid var(--border)" };
const lufs = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "—");
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const at = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export default function LivePanel({ genre, onGenre, reference, onAddVersion }: {
  genre: string; onGenre: (g: string) => void; reference: TrackProfile | null; onAddVersion: (p: TrackProfile) => void;
}) {
  const [an, setAn] = useState<LiveAnalyser | null>(null);
  const [st, setSt] = useState<LiveState | null>(null);
  const [meta, setMeta] = useState<Meta>(blankMeta);
  const [snaps, setSnaps] = useState<LiveSnapshot[]>([]);
  const [paused, setPaused] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [now, setNow] = useState(0);

  // create the analyser on the client, restore the cached session + details
  useEffect(() => {
    const cache = loadLiveCache();
    const a = new LiveAnalyser(cache);
    setAn(a); setSnaps(cache?.snapshots ?? []); // eslint-disable-line react-hooks/set-state-in-effect
    try { const m = localStorage.getItem(META_STORE); if (m) setMeta({ ...blankMeta, ...JSON.parse(m) }); } catch { /* ignore */ }
    const off = a.subscribe(setSt);
    return () => { off(); void a.disconnect(false); };
  }, []);
  useEffect(() => { an?.setGenre(genre); }, [an, genre]);
  useEffect(() => { an?.setReference(reference); }, [an, reference]);
  // cache the session every 5 s (numbers only)
  useEffect(() => {
    if (!an) return;
    const id = setInterval(() => { const s = an.state; saveLiveCache({ history: s.history, changes: s.changes, snapshots: snaps, profile: s.profile, savedAt: Date.now() }); setNow(Date.now()); }, 5000);
    return () => clearInterval(id);
  }, [an, snaps]);
  const live = st?.status === "listening" || st?.status === "silent";
  useEffect(() => { if (!live) return; const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, [live]);

  const saveMeta = (m: Meta) => { setMeta(m); try { localStorage.setItem(META_STORE, JSON.stringify(m)); } catch { /* quota */ } };
  const connect = async (deviceId: string, label: string) => {
    if (!an) return;
    setConnecting(true);
    saveMeta({ ...meta, deviceId, deviceLabel: label });
    await an.connect(deviceId, label);
    setConnecting(false); setPaused(false);
  };
  const snapshot = () => {
    if (!st?.profile || !st.ind || !st.trans) return;
    const s: LiveSnapshot = { t: Date.now(), label: `Snapshot ${snaps.length + 1}`, profile: st.profile, ind: st.ind.rating, trans: st.trans.overall };
    const next = [s, ...snaps].slice(0, 12);
    setSnaps(next);
    saveLiveCache({ history: st.history, changes: st.changes, snapshots: next, profile: st.profile, savedAt: Date.now() });
  };

  if (!an || !st) return <div className="flex items-center gap-2 text-sm py-10" style={{ color: "var(--text-muted)" }}><Loader2 size={16} className="animate-spin" />Starting live mode…</div>;

  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <LiveHeader meta={meta} st={st} genre={genre} onGenre={onGenre} elapsed={live ? now - st.startedAt : 0} />
      {!live ? (
        <Setup meta={meta} onMeta={saveMeta} onConnect={connect} connecting={connecting} error={st.status === "error" ? st.error : undefined} cachedHistory={st.history.length > 0} />
      ) : (
        <>
          <Controls st={st} paused={paused}
            onPause={() => { an.setPaused(!paused); setPaused(!paused); }}
            onNewPass={() => an.newPass()} onSnapshot={snapshot} onDisconnect={() => an.disconnect()}
            onWindow={(w: LiveWindow) => an.setWindow(w)} canSnap={!!st.profile} />
          <Meters st={st} />
          {!st.profile || !st.ind ? (
            <section className="rounded-2xl p-6 text-sm flex items-center gap-3" style={card}>
              <Loader2 size={16} className="animate-spin" style={{ color: LIVE }} />
              {st.status === "silent" ? "Connected — press play in your DAW. Analysis starts as soon as audio arrives." : "Listening… the first scores appear after a couple of seconds of audio."}
            </section>
          ) : <LiveAnalysis st={st} genre={genre} reference={reference} />}
          <ChangesAndSnapshots st={st} snaps={snaps} reference={reference}
            onDeleteSnap={t => setSnaps(s => s.filter(x => x.t !== t))} onAddVersion={onAddVersion}
            onClear={() => { an.clearLog(); clearLiveCache(); setSnaps([]); }} />
          {st.profile && (
            <>
              <EnvironmentPanel key="live-env" mine={st.profile} reference={reference} genre={genre} version={0} mineColor={LIVE} refColor={REF} />
              <TimelinePanel key="live-tl" mine={st.profile} reference={null} genre={genre} version={0} mineColor={LIVE} refColor={REF} />
            </>
          )}
        </>
      )}
    </div>
  );
}

// ── header: DAW + project ───────────────────────────────────────────────────
function LiveHeader({ meta, st, genre, onGenre, elapsed }: { meta: Meta; st: LiveState; genre: string; onGenre: (g: string) => void; elapsed: number }) {
  const live = st.status === "listening" || st.status === "silent";
  return (
    <section className="rounded-2xl p-4 sm:p-5 relative overflow-hidden" style={{ ...card, background: "linear-gradient(120deg, #0A3a3f 0%, var(--surface) 55%)" }}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full" style={{ background: live ? "#ef444422" : "var(--card)", color: live ? "#F87171" : "var(--text-muted)", border: `1px solid ${live ? "#ef444466" : "var(--border)"}` }}>
          <span className={`w-2 h-2 rounded-full ${st.status === "listening" ? "animate-pulse" : ""}`} style={{ background: live ? "#EF4444" : "#64748B" }} />
          {st.status === "listening" ? "LIVE" : st.status === "silent" ? "CONNECTED · NO AUDIO" : "NOT CONNECTED"}
        </span>
        <span className="flex items-center gap-2 text-sm font-bold"><Radio size={16} style={{ color: LIVE }} />{meta.daw}</span>
        {live && <span className="text-xs font-mono ml-auto" style={{ color: "var(--text-muted)" }}>{clock(elapsed)}</span>}
      </div>
      <div className="mt-3 grid sm:grid-cols-[1fr_auto] gap-3 items-end">
        <div className="min-w-0">
          <p className="text-xl sm:text-2xl font-bold truncate">{meta.session || "Untitled session"}</p>
          <p className="text-sm truncate" style={{ color: "var(--text-muted)" }}>
            {[meta.artist, meta.tempo && `${meta.tempo} BPM`, meta.key, live && st.device && `${st.device} · ${(st.sampleRate / 1000).toFixed(1)} kHz · ${st.channels >= 2 ? "stereo" : "mono"}`].filter(Boolean).join(" · ") || "Add the session details below"}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>Compare with
          <select value={genre} onChange={e => onGenre(e.target.value)} className="px-2.5 py-2 rounded-lg text-xs border font-semibold" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" }}>
            {STANDARD_GENRES.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
        </label>
      </div>
    </section>
  );
}

// ── setup: details, routing guide, input ───────────────────────────────────
function Setup({ meta, onMeta, onConnect, connecting, error, cachedHistory }: {
  meta: Meta; onMeta: (m: Meta) => void; onConnect: (id: string, label: string) => void; connecting: boolean; error?: string; cachedHistory: boolean;
}) {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [allowed, setAllowed] = useState(false);
  const [os, setOs] = useState<"win" | "mac">("win");
  const [dev, setDev] = useState(meta.deviceId);
  useEffect(() => {
    setOs(/Mac/i.test(navigator.userAgent) ? "mac" : "win"); // eslint-disable-line react-hooks/set-state-in-effect
    listInputs().then(l => { setInputs(l); setAllowed(l.some(d => d.label)); }).catch(() => {});
  }, []);
  const allow = async () => {
    try { await requestInputPermission(); const l = await listInputs(); setInputs(l); setAllowed(true); } catch { setAllowed(false); }
  };
  const guess = inputs.find(d => /loop|blackhole|voicemeeter|cable|virtual|stereo mix|soundflower|aggregate/i.test(d.label));
  const chosen = dev || guess?.deviceId || inputs[0]?.deviceId || "";
  const field = "w-full px-3 py-2 rounded-lg border text-sm";
  const fs = { borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" };
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <section className="rounded-2xl p-4 sm:p-5" style={card}>
        <h2 className="text-base font-bold flex items-center gap-2 mb-3"><Settings2 size={16} style={{ color: LIVE }} />Your DAW &amp; session</h2>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="col-span-2 text-xs" style={{ color: "var(--text-muted)" }}>DAW
            <select value={meta.daw} onChange={e => onMeta({ ...meta, daw: e.target.value as Daw })} className={`${field} mt-1`} style={fs}>{DAWS.map(d => <option key={d}>{d}</option>)}</select>
          </label>
          <label className="col-span-2 text-xs" style={{ color: "var(--text-muted)" }}>Session / song name
            <input value={meta.session} onChange={e => onMeta({ ...meta, session: e.target.value })} placeholder="e.g. Kaisa Hun Mein — mix v3" className={`${field} mt-1`} style={fs} />
          </label>
          <label className="text-xs" style={{ color: "var(--text-muted)" }}>Artist
            <input value={meta.artist} onChange={e => onMeta({ ...meta, artist: e.target.value })} className={`${field} mt-1`} style={fs} />
          </label>
          <label className="text-xs" style={{ color: "var(--text-muted)" }}>Tempo (BPM)
            <input value={meta.tempo} onChange={e => onMeta({ ...meta, tempo: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" className={`${field} mt-1`} style={fs} />
          </label>
          <label className="text-xs" style={{ color: "var(--text-muted)" }}>Key
            <input value={meta.key} onChange={e => onMeta({ ...meta, key: e.target.value })} placeholder="A minor" className={`${field} mt-1`} style={fs} />
          </label>
          <label className="text-xs" style={{ color: "var(--text-muted)" }}>Notes
            <input value={meta.notes} onChange={e => onMeta({ ...meta, notes: e.target.value })} placeholder="what you're working on" className={`${field} mt-1`} style={fs} />
          </label>
        </div>
        <div className="mt-4 rounded-xl p-3" style={{ border: `1px solid ${LIVE}55`, background: `${LIVE}0d` }}>
          <p className="text-sm font-bold flex items-center gap-2 mb-2"><Mic size={15} style={{ color: LIVE }} />Input carrying your DAW</p>
          {!allowed ? (
            <button onClick={allow} className="h-9 px-3 rounded-lg text-sm font-semibold" style={{ background: LIVE, color: "#032024" }}>Allow audio input</button>
          ) : (
            <select value={chosen} onChange={e => setDev(e.target.value)} className={field} style={fs} aria-label="Input device">
              {inputs.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || "Audio input"}</option>)}
            </select>
          )}
          <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>The browser asks for microphone permission because that&rsquo;s how it reads any audio input. The audio stays on your computer — only measurements are kept.</p>
          <button disabled={!allowed || !chosen || connecting} onClick={() => onConnect(chosen, inputs.find(d => d.deviceId === chosen)?.label || "Audio input")}
            className="mt-3 w-full h-11 rounded-xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50" style={{ background: LIVE, color: "#032024" }}>
            {connecting ? <Loader2 size={16} className="animate-spin" /> : <Plug size={16} />}Connect {meta.daw}
          </button>
          {error && <p className="text-xs mt-2 flex items-center gap-1.5" style={{ color: "#F87171" }}><AlertTriangle size={13} />Couldn&rsquo;t open that input: {error}</p>}
          {cachedHistory && <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>Your last live session&rsquo;s score history and change log are kept — connecting carries on from there.</p>}
        </div>
      </section>
      <RoutingGuide daw={meta.daw} os={os} onOs={setOs} />
    </div>
  );
}

function RoutingGuide({ daw, os, onOs }: { daw: Daw; os: "win" | "mac"; onOs: (o: "win" | "mac") => void }) {
  const pt = daw === "Pro Tools";
  const out = pt ? "Setup → Playback Engine" : "the audio device settings";
  const steps = os === "win" ? [
    { t: "Easiest: your interface's loopback", d: `Many interfaces have a loopback input that carries whatever the computer plays — Focusrite Scarlett / Clarett ("Loopback 1-2"), Audient iD ("Loop-back"), RME (TotalMix "Loopback"), Universal Audio Apollo ("Virtual"), MOTU, Steinberg UR-C. Turn it on in the interface's control app, keep ${daw} on its normal output, then pick that loopback input here.` },
    { t: "No loopback? Use a virtual cable", d: `Install VB-Audio Voicemeeter (free). In ${daw}${pt ? "'s" : ""} ${out}, choose the Voicemeeter ASIO driver, send Voicemeeter's A1 output to your interface (so you still hear it) and its B1 bus to this page. Then pick "Voicemeeter Out B1" here.` },
    { t: "Measure the master", d: `Route ${pt ? "your Master Fader / print bus (after the limiter)" : "the master bus (after the limiter)"} — that's what gets exported. Leave the loopback level at 100% in Windows Sound settings and turn off any "enhancements".` },
  ] : [
    { t: "Install BlackHole 2ch (free)", d: "It's a virtual cable from Existential Audio. After installing, it appears as an audio device." },
    { t: "Send to your speakers and to BlackHole", d: `Open Audio MIDI Setup → + → Create Multi-Output Device. Tick your interface first (clock source) and BlackHole 2ch, with Drift Correction on for BlackHole. In ${daw}${pt ? "'s" : ""} ${out}, choose that Multi-Output Device.` },
    { t: "Pick BlackHole here", d: `Select "BlackHole 2ch" as the input on this page and press Connect. Interfaces with a loopback (Apollo, RME, MOTU, Scarlett 4th gen) work too — pick the loopback input instead.` },
  ];
  return (
    <section className="rounded-2xl p-4 sm:p-5" style={card}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className="text-base font-bold flex items-center gap-2 mr-auto"><Plug size={16} style={{ color: LIVE }} />Route {daw} to this page</h2>
        <div role="radiogroup" className="flex rounded-lg overflow-hidden border text-xs font-semibold" style={{ borderColor: "var(--border)" }}>
          {(["win", "mac"] as const).map(o => (
            <button key={o} role="radio" aria-checked={os === o} onClick={() => onOs(o)} className="px-3 py-1.5" style={os === o ? { background: `${LIVE}26`, color: LIVE } : { color: "var(--text-muted)" }}>{o === "win" ? "Windows" : "Mac"}</button>
          ))}
        </div>
      </div>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s.t} className="flex gap-3">
            <span className="w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0" style={{ background: `${LIVE}26`, color: LIVE }}>{i + 1}</span>
            <div><p className="text-sm font-semibold">{s.t}</p><p className="text-xs mt-0.5 leading-relaxed" style={{ color: "var(--text-muted)" }}>{s.d}</p></div>
          </li>
        ))}
      </ol>
      <div className="mt-4 rounded-xl p-3 text-xs leading-relaxed flex gap-2" style={{ background: "var(--card)", color: "var(--text-muted)" }}>
        <Info size={14} className="shrink-0 mt-0.5" style={{ color: LIVE }} />
        <span>Play a section on loop while you mix: every move you make in {daw} shows up here within a second — scores, the speaker check and the heat map. Keep this page on a second screen for the best view.</span>
      </div>
    </section>
  );
}

// ── controls + meters ───────────────────────────────────────────────────────
function Controls({ st, paused, onPause, onNewPass, onSnapshot, onDisconnect, onWindow, canSnap }: {
  st: LiveState; paused: boolean; onPause: () => void; onNewPass: () => void; onSnapshot: () => void; onDisconnect: () => void; onWindow: (w: LiveWindow) => void; canSnap: boolean;
}) {
  const btn = "h-9 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label="Analyse" className="flex rounded-lg overflow-hidden border text-xs font-semibold" style={{ borderColor: "var(--border)" }}>
        {(["now", "pass"] as LiveWindow[]).map(w => (
          <button key={w} role="radio" aria-checked={st.window === w} onClick={() => onWindow(w)} className="h-9 px-3"
            style={st.window === w ? { background: `${LIVE}26`, color: LIVE } : { color: "var(--text-muted)" }}
            title={w === "now" ? "Reacts within a second — best while you tweak" : "Everything since you pressed New pass — best for a full playthrough"}>{WINDOW_LABEL[w]}</button>
        ))}
      </div>
      <button onClick={onPause} className={btn} style={{ borderColor: "var(--border)" }}>{paused ? <Play size={13} /> : <Pause size={13} />}{paused ? "Resume" : "Pause"}</button>
      <button onClick={onNewPass} className={btn} style={{ borderColor: "var(--border)" }} title="Start measuring a fresh playthrough"><RotateCcw size={13} />New pass</button>
      <button onClick={onSnapshot} disabled={!canSnap} className={`${btn} disabled:opacity-40`} style={{ borderColor: LIVE, color: LIVE }}><Camera size={13} />Snapshot</button>
      <button onClick={onDisconnect} className={`${btn} ml-auto`} style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><Unplug size={13} />Disconnect</button>
    </div>
  );
}

function Meters({ st }: { st: LiveState }) {
  const bar = (db: number) => `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100))}%`;
  const warn = st.channels < 2 ? "The input is mono — stereo width and the mono checks won't be meaningful. Use a stereo loopback." : st.truePeak > 0 ? "The input is clipping above 0 dBTP — check the loopback level isn't boosted." : null;
  const items: [string, string, string?][] = [
    ["Momentary", `${lufs(st.momentary)} LUFS`], ["Short-term", `${lufs(st.shortTerm)} LUFS`], ["Integrated (pass)", `${lufs(st.integrated)} LUFS`],
    ["Range (LRA)", st.lra != null ? `${st.lra.toFixed(1)} LU` : "—"], ["True peak (pass)", `${lufs(st.truePeak)} dBTP`, st.truePeak > -1 ? "#F87171" : undefined],
    ["Correlation", st.correlation.toFixed(2), st.correlation < 0 ? "#F87171" : st.correlation < 0.3 ? "#F59E0B" : undefined],
  ];
  return (
    <section className="rounded-2xl p-4 sm:p-5" style={card}>
      <div className="grid grid-cols-[1fr_auto] gap-4 items-stretch">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {items.map(([k, v, c]) => (
            <div key={k} className="rounded-xl px-3 py-2.5" style={{ background: "var(--card)" }}>
              <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>{k}</p>
              <p className="text-lg sm:text-xl font-bold font-mono" style={{ color: c ?? "var(--text)" }}>{v}</p>
            </div>
          ))}
        </div>
        <div className="flex gap-1.5 items-end h-full" aria-label="Input level, left and right">
          {st.levels.map((l, i) => (
            <div key={i} className="w-3 sm:w-4 h-full min-h-[7rem] rounded relative overflow-hidden" style={{ background: "var(--card)" }}>
              <div className="absolute bottom-0 left-0 right-0 transition-[height] duration-100" style={{ height: bar(l), background: `linear-gradient(to top, ${LIVE}, #A3E635 75%, #EF4444)` }} />
              <span className="absolute top-0.5 left-0 right-0 text-center text-[8px] font-bold" style={{ color: "var(--text-muted)" }}>{i ? "R" : "L"}</span>
            </div>
          ))}
        </div>
      </div>
      {warn && <p className="text-xs mt-3 flex items-center gap-1.5" style={{ color: "#F59E0B" }}><AlertTriangle size={13} />{warn}</p>}
    </section>
  );
}

// ── live scores: industry ring + history + standards ───────────────────────
function LiveAnalysis({ st, genre, reference }: { st: LiveState; genre: string; reference: TrackProfile | null }) {
  const ind = st.ind!, p = st.profile!;
  const gLabel = STANDARD_GENRES.find(g => g.id === genre)?.label ?? "General";
  const lastT = st.history[st.history.length - 1]?.t ?? 0;
  const ago = st.history.find(h => h.t >= lastT - 10_000);
  const d = ago ? ind.rating - ago.ind : 0;
  return (
    <>
      <section className="rounded-2xl p-4 sm:p-6" style={card}>
        <div className="grid lg:grid-cols-[auto_1fr] gap-5 items-center">
          <div className="flex items-center gap-4">
            <Ring value={ind.rating} />
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color: LIVE }}>Industry standard · live · {WINDOW_LABEL[st.window].toLowerCase()}</p>
              <p className="text-base sm:text-lg font-semibold">{ind.verdict}</p>
              <p className="text-xs mt-1" style={{ color: d > 0.05 ? "#22C55E" : d < -0.05 ? "#F87171" : "var(--text-muted)" }}>
                {Math.abs(d) < 0.05 ? "Steady over the last 10 s" : `${d > 0 ? "▲ +" : "▼ −"}${Math.abs(d).toFixed(1)} in the last 10 s`}
              </p>
              <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Against {genre === "other" ? "commercial release norms" : `${gLabel} release norms`}{st.cmp ? <> · reference match <span className="font-mono font-semibold" style={{ color: REF }}>{st.cmp.rating.toFixed(1)}</span></> : null}{st.trans ? <> · translation <span className="font-mono font-semibold" style={{ color: scoreColor(st.trans.overall) }}>{st.trans.overall.toFixed(1)}</span></> : null}</p>
            </div>
          </div>
          <div className="grid gap-2.5">
            {(Object.keys(INDUSTRY_LABEL) as IndustryCategory[]).map(c => (
              <div key={c} className="grid grid-cols-[8.5rem_1fr_2.5rem] sm:grid-cols-[10rem_1fr_3rem] items-center gap-3">
                <span className="text-xs sm:text-sm" style={{ color: "var(--text-muted)" }}>{INDUSTRY_LABEL[c]}</span>
                <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: "var(--card)" }}>
                  <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${ind.scores[c] * 10}%`, backgroundColor: scoreColor(ind.scores[c]) }} />
                </div>
                <span className="text-sm font-mono text-right" style={{ color: scoreColor(ind.scores[c]) }}>{ind.scores[c].toFixed(1)}</span>
              </div>
            ))}
          </div>
        </div>
        <ScoreHistory st={st} />
      </section>

      <section className="rounded-2xl p-4 sm:p-6" style={card}>
        <h2 className="text-lg font-bold mb-1">Standard vs your {st.window === "now" ? "mix right now" : "mix this pass"}</h2>
        <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Green boxes = where {genre === "other" ? "commercial" : gLabel} releases sit per band; the dot is your DAW&rsquo;s output, moving as you mix. Numbers = the EQ that lands each band in the standard.</p>
        <LoudnessScale mine={p.integrated} refV={reference?.integrated} lo={ind.standards.lufs.lo} hi={ind.standards.lufs.hi} target={ind.standards.lufs.target} need={ind.lufsNeed} genre={genre === "other" ? "Commercial" : gLabel} />
        <div className="mt-4 overflow-x-auto"><div className="min-w-[520px]"><StandardsChart gaps={ind.bandGaps} /></div></div>
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2.5 mt-4">
          {ind.checks.map(c => <Gauge key={c.label} c={c} />)}
        </div>
      </section>
    </>
  );
}

function ScoreHistory({ st }: { st: LiveState }) {
  const h = st.history;
  const W = 700, H = 120, pad = 22;
  const series = useMemo(() => {
    if (h.length < 2) return null;
    const t0 = h[0].t, t1 = h[h.length - 1].t, span = Math.max(1, t1 - t0);
    const x = (t: number) => pad + ((t - t0) / span) * (W - pad - 4), y = (v: number) => 6 + (1 - v / 10) * (H - 24);
    const path = (f: (p: (typeof h)[number]) => number | null) => h.map(p => [p.t, f(p)] as const).filter(([, v]) => v != null).map(([t, v], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(v!).toFixed(1)}`).join(" ");
    return { ind: path(p => p.ind), trans: path(p => p.trans), match: path(p => p.match), y, span, x, t0 };
  }, [h]);
  if (!series) return null;
  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center gap-3 mb-1 text-xs">
        <span className="font-semibold flex items-center gap-1.5"><History size={13} style={{ color: LIVE }} />Score history</span>
        <span className="flex items-center gap-1" style={{ color: "var(--text-muted)" }}><span className="w-3 h-0.5" style={{ background: "#F0A500" }} />Industry</span>
        <span className="flex items-center gap-1" style={{ color: "var(--text-muted)" }}><span className="w-3 h-0.5" style={{ background: LIVE }} />Translation (6 systems)</span>
        {st.cmp && <span className="flex items-center gap-1" style={{ color: "var(--text-muted)" }}><span className="w-3 h-0.5" style={{ background: REF }} />Reference match</span>}
        <span className="ml-auto font-mono" style={{ color: "var(--text-muted)" }}>last {clock(series.span)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-28" preserveAspectRatio="none" role="img" aria-label="Scores over time">
        {[0, 5, 8, 10].map(v => <g key={v}><line x1={pad} x2={W} y1={series.y(v)} y2={series.y(v)} stroke="var(--border)" strokeDasharray={v === 8 ? "3 3" : undefined} /><text x={2} y={series.y(v) + 3} fontSize="9" fill="var(--text-muted)">{v}</text></g>)}
        {st.changes.filter(c => c.t >= series.t0).map(c => <line key={c.t} x1={series.x(c.t)} x2={series.x(c.t)} y1={4} y2={H - 18} stroke={LIVE} strokeOpacity="0.35" />)}
        <path d={series.trans} fill="none" stroke={LIVE} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <path d={series.ind} fill="none" stroke="#F0A500" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {series.match && <path d={series.match} fill="none" stroke={REF} strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
      </svg>
      <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>Vertical marks = moments the change log caught a move in your mix.</p>
    </div>
  );
}

// ── change log + snapshots ──────────────────────────────────────────────────
function ChangesAndSnapshots({ st, snaps, reference, onDeleteSnap, onAddVersion, onClear }: {
  st: LiveState; snaps: LiveSnapshot[]; reference: TrackProfile | null; onDeleteSnap: (t: number) => void; onAddVersion: (p: TrackProfile) => void; onClear: () => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="grid lg:grid-cols-[1.4fr_1fr] gap-4">
      <section className="rounded-2xl p-4 sm:p-5" style={card}>
        <button onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-2 text-left">
          <h2 className="text-base font-bold mr-auto">What your changes did <span className="text-xs font-normal" style={{ color: "var(--text-muted)" }}>· {st.changes.length}</span></h2>
          <ChevronDown size={16} style={{ transform: open ? "rotate(180deg)" : undefined, color: "var(--text-muted)" }} />
        </button>
        {open && (st.changes.length ? (
          <ol className="mt-3 space-y-2 max-h-80 overflow-y-auto pr-1">
            {st.changes.map(c => (
              <li key={c.t} className="rounded-xl p-2.5" style={{ background: "var(--card)", borderLeft: `3px solid ${c.ind + c.trans >= 0 ? "#22C55E" : "#F87171"}` }}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="font-mono" style={{ color: "var(--text-muted)" }}>{at(c.t)}</span>
                  <span className="font-semibold flex-1 min-w-[10rem]">{c.items.join(" · ")}</span>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-1.5 text-[10px] font-mono">
                  {([["Industry", c.ind], ["Translation", c.trans]] as const).map(([k, v]) => (
                    <span key={k} className="px-1.5 py-0.5 rounded" style={{ background: "var(--surface)", color: v > 0 ? "#22C55E" : v < 0 ? "#F87171" : "var(--text-muted)" }}>{k} {v > 0 ? "+" : v < 0 ? "−" : "±"}{Math.abs(v).toFixed(1)}</span>
                  ))}
                  {c.envs.map(e => <span key={e.id} className="px-1.5 py-0.5 rounded" style={{ background: "var(--surface)", color: e.d > 0 ? "#22C55E" : "#F87171" }}>{e.label} {e.d > 0 ? "+" : "−"}{Math.abs(e.d).toFixed(1)}</span>)}
                </div>
              </li>
            ))}
          </ol>
        ) : <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>Make a move in your DAW — an EQ, a fader, the limiter — and it shows up here with what it did to every score.</p>)}
        {(st.changes.length > 0 || snaps.length > 0) && <button onClick={onClear} className="mt-3 text-[11px] flex items-center gap-1" style={{ color: "var(--text-muted)" }}><Trash2 size={11} />Clear history, log and snapshots</button>}
      </section>
      <section className="rounded-2xl p-4 sm:p-5" style={card}>
        <h2 className="text-base font-bold mb-1">Snapshots</h2>
        <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Freeze the current state to compare versions of your mix. Saved in this browser.</p>
        {snaps.length ? (
          <ul className="space-y-1.5">
            {snaps.map(s => (
              <li key={s.t} className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs" style={{ background: "var(--card)" }}>
                <CheckCircle2 size={13} style={{ color: LIVE }} />
                <span className="font-semibold">{s.label}</span>
                <span className="font-mono" style={{ color: "var(--text-muted)" }}>{at(s.t)}</span>
                <span className="ml-auto font-mono" style={{ color: scoreColor(s.ind) }}>{s.ind.toFixed(1)}</span>
                <span className="font-mono" style={{ color: scoreColor(s.trans) }}>{s.trans.toFixed(1)}</span>
                {reference && <button onClick={() => onAddVersion(s.profile)} title="Add to Mix Doctor versions (compared with your reference)" className="w-6 h-6 rounded flex items-center justify-center" style={{ color: LIVE }}><Plus size={13} /></button>}
                <button onClick={() => onDeleteSnap(s.t)} aria-label="Delete snapshot" className="w-6 h-6 rounded flex items-center justify-center" style={{ color: "var(--text-muted)" }}><Trash2 size={12} /></button>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>No snapshots yet — press Snapshot when a version sounds right.</p>}
        <p className="text-[10px] mt-2" style={{ color: "var(--text-muted)" }}>Columns: industry · translation{reference ? " · + adds it to your versions" : ""}.</p>
      </section>
    </div>
  );
}

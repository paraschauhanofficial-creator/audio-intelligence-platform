"use client";
/**
 * Mix Doctor LIVE — src/components/compare/LivePanel.tsx
 *
 * Connect the producer's own DAW (Pro Tools, Logic, Ableton…) through an audio
 * input and watch the mix live: loudness meters, industry-standard score for
 * the chosen genre, reference match, playback check on nine systems, the heat
 * map, and a change log of what each move did to the scores. Everything is
 * measured in the browser; the session is cached locally.
 */
import { useEffect, useMemo, useState } from "react";
import { Radio, Plug, Unplug, Pause, Play, RotateCcw, Camera, Mic, Settings2, CheckCircle2, AlertTriangle, ChevronDown, Loader2, History, Trash2, Info, Plus } from "lucide-react";
import { LiveAnalyser, listInputs, requestInputPermission, loadLiveCache, saveLiveCache, clearLiveCache, WINDOW_LABEL, type LiveState, type LiveSnapshot, type LiveWindow, type CycleReading } from "@/intelligence/compare/live";
import { BANDS } from "@/intelligence/compare/analyze";
import { inPlugin, probeLink, LINK_USED_KEY } from "@/intelligence/compare/link";
import { ENVIRONMENTS } from "@/intelligence/compare/environments";
import { Repeat, Pin, PinOff, Eye, Disc3, Square, Link2, Gauge as GaugeIcon, ListChecks, Mic2, TrendingUp, BarChart3, Headphones, Activity, Orbit } from "lucide-react";
import { INDUSTRY_LABEL, STANDARD_GENRES, type IndustryCategory } from "@/intelligence/compare/industry";
import type { TrackProfile } from "@/intelligence/compare/analyze";
import { Ring, StandardsChart, LoudnessScale, Gauge, scoreColor, REF } from "./Charts";
import EnvironmentPanel from "./EnvironmentPanel";
import { StepByStep, InstrumentCheck, useCaptures } from "./ImprovePanels";
import { useLiveProject, ProjectBar, JourneyCard, journeyOverall } from "./LiveProject";
import TimelinePanel from "./TimelinePanel";
import SpacePanel from "./SpacePanel";

export const LIVE = "#2DD4BF";
/** Live mode's own petrol palette lives in console.css (class "live-theme"):
 *  dark petrol in the dark theme, a cool teal-white in the light theme. */

const DAWS = ["Pro Tools", "Logic Pro", "Ableton Live", "FL Studio", "Cubase / Nuendo", "Studio One", "Reaper", "Bitwig Studio", "Other"] as const;
type Daw = (typeof DAWS)[number];
interface Meta { daw: Daw; session: string; artist: string; tempo: string; key: string; notes: string; deviceId: string; deviceLabel: string }
const META_STORE = "nokashi-live-meta";
const blankMeta: Meta = { daw: "Pro Tools", session: "", artist: "", tempo: "", key: "", notes: "", deviceId: "", deviceLabel: "" };

const card = { backgroundColor: "var(--surface)", borderWidth: 1, borderStyle: "solid", borderColor: "var(--border)" } as const;  // longhands: panels override borderColor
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
  const [view, setView] = useState<LiveView>(() => { try { const v = localStorage.getItem(TAB_KEY) as LiveView | null; return v && TABS.some(t => t.id === v) ? v : "live"; } catch { return "live"; } });
  const pickView = (v: LiveView) => { setView(v); try { localStorage.setItem(TAB_KEY, v); } catch { /* ignore */ } };
  const project = useLiveProject({ an, meta, onMeta: m => saveMeta({ ...blankMeta, ...meta, ...m } as Meta), genre, onGenre, baseSession: (st?.host?.session || meta.session || "default").trim() });
  const session = project.session;
  const [captures, setCaptures] = useCaptures(session);

  // create the analyser on the client, restore the cached session + details
  useEffect(() => {
    const cache = loadLiveCache();
    const a = new LiveAnalyser(cache);
    setAn(a); setSnaps(cache?.snapshots ?? []); // eslint-disable-line react-hooks/set-state-in-effect
    try { const m = localStorage.getItem(META_STORE); if (m) setMeta({ ...blankMeta, ...JSON.parse(m) }); } catch { /* ignore */ }
    const off = a.subscribe(setSt);
    void a.loadSong();
    if (inPlugin()) void a.connectLink(); // inside the NOKASHI Link plugin window: connect straight away
    else {
      // a browser tab: if NOKASHI Link has been used here before (or the page was opened with ?link=1)
      // and the plugin is running in the DAW now, connect by itself — quietly skip if it isn't
      let used = false; try { used = localStorage.getItem(LINK_USED_KEY) === "1"; } catch { /* */ }
      if (used || new URLSearchParams(window.location.search).has("link"))
        void probeLink().then(ok => { if (ok && a.state.source !== "link" && a.state.status !== "listening") void a.connectLink(); });
    }
    return () => { off(); void a.saveSong(); void a.disconnect(false); };
  }, []);
  useEffect(() => { an?.setGenre(genre); }, [an, genre]);
  useEffect(() => { an?.setReference(reference); }, [an, reference]);
  // cache the session every 5 s (numbers only)
  useEffect(() => {
    if (!an) return;
    const id = setInterval(() => { const s = an.state; saveLiveCache({ history: s.history, changes: s.changes, snapshots: snaps, profile: s.profile, savedAt: Date.now() }); void an.saveSong(); setNow(Date.now()); }, 5000);
    return () => clearInterval(id);
  }, [an, snaps]);
  const live = st?.status === "listening" || st?.status === "silent";
  // remember that NOKASHI Link works in this browser, so next time Live connects by itself
  useEffect(() => { if (st?.source === "link" && st.status === "listening") { try { localStorage.setItem(LINK_USED_KEY, "1"); } catch { /* */ } } }, [st?.source, st?.status]);
  useEffect(() => { if (!live) return; const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, [live]);

  const saveMeta = (m: Meta) => { setMeta(m); try { localStorage.setItem(META_STORE, JSON.stringify(m)); } catch { /* quota */ } };
  const connect = async (deviceId: string, label: string) => {
    if (!an) return;
    setConnecting(true);
    saveMeta({ ...meta, deviceId, deviceLabel: label });
    await an.connect(deviceId, label);
    setConnecting(false); setPaused(false);
  };
  const connectLink = async () => {
    if (!an) return;
    setConnecting(true);
    await an.connectLink();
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
    <div className="flex flex-col gap-4 md:gap-5" onPointerDown={() => an.resume()}>
      <LiveHeader meta={meta} st={st} genre={genre} onGenre={onGenre} genreLocked={!!project.id} elapsed={live ? now - st.startedAt : 0} />
      <ProjectBar p={project} session={session} />
      {!live ? (
        <>
          <JourneyCard p={project} />
          <Setup meta={meta} onMeta={saveMeta} onConnect={connect} onLink={connectLink} source={st.source} connecting={connecting} error={st.status === "error" ? st.error : undefined} cachedHistory={st.history.length > 0} />
        </>
      ) : (
        <>
          <Controls st={st} paused={paused}
            onPause={() => { an.setPaused(!paused); setPaused(!paused); }}
            onNewPass={() => an.newPass()} onSnapshot={snapshot} onDisconnect={() => an.disconnect()}
            onWindow={(w: LiveWindow) => an.setWindow(w)} canSnap={!!st.profile} />
          {st.error && <p className="text-xs flex items-center gap-1.5" style={{ color: "#F59E0B" }}><AlertTriangle size={13} />{st.error}</p>}
          <WhatYouSee st={st} />
          <LiveTabs st={st} view={view} onView={pickView} progress={journeyOverall(project)} hasProject={!!project.id} captures={captures.length} />
          {(!st.profile || !st.ind) && view !== "instruments" && view !== "progress" && (
            <section className="rounded-2xl p-6 text-sm flex items-center gap-3" style={card}>
              <Loader2 size={16} className="animate-spin" style={{ color: LIVE }} />
              {st.status === "silent" ? "Connected — press play in your DAW. Analysis starts as soon as audio arrives." : "Listening… the first scores appear after a couple of seconds of audio."}
            </section>
          )}
          {view === "live" && <>
            {st.window === "song" && <SongPanel st={st} onAppend={() => an.appendToSong()} onBase={c => an.setSongBase(c)} onReset={() => an.resetSong()} onFinish={() => an.finishSong()} />}
            {st.window === "loop" && <LoopFocus st={st} onPin={c => an.pinCycle(c)} />}
            <Meters st={st} />
            {st.profile && st.ind && <LiveScore st={st} genre={genre} />}
          </>}
          {view === "progress" && (project.id ? <JourneyCard p={project} /> : (
            <section className="rounded-2xl p-5 text-sm" style={card}>
              <p className="font-bold mb-1">Save this session as a project to track progress</p>
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>Use &ldquo;Save project&rdquo; above. The first full play becomes the starting point, and this tab shows how far every score and band has moved since — saved every 10 s.</p>
            </section>
          ))}
          {view === "standard" && st.profile && st.ind && <LiveStandard st={st} genre={genre} reference={reference} />}
          {view === "playback" && st.profile && <EnvironmentPanel key="live-env" mine={st.profile} reference={reference} genre={genre} version={0} mineColor={LIVE} refColor={REF} />}
          {view === "space" && <SpacePanel an={an} st={st} />}
          {view === "timeline" && st.profile && <TimelinePanel key="live-tl" mine={st.profile} reference={null} genre={genre} version={0} mineColor={LIVE} refColor={REF} />}
          {view === "changes" && <ChangesAndSnapshots st={st} snaps={snaps} reference={reference}
            onDeleteSnap={t => setSnaps(s => s.filter(x => x.t !== t))} onAddVersion={onAddVersion}
            onClear={() => { an.clearLog(); clearLiveCache(); setSnaps([]); }} />}
          {view === "steps" && <><Meters st={st} /><StepByStep key={session} st={st} genre={genre} session={session} captures={captures} /></>}
          {view === "instruments" && <><Meters st={st} /><InstrumentCheck an={an} st={st} genre={genre} session={session} captures={captures} onCaptures={setCaptures} /></>}
        </>
      )}
    </div>
  );
}

// ── header: DAW + project ───────────────────────────────────────────────────
function LiveHeader({ meta, st, genre, onGenre, genreLocked, elapsed }: { meta: Meta; st: LiveState; genre: string; onGenre: (g: string) => void; genreLocked: boolean; elapsed: number }) {
  const live = st.status === "listening" || st.status === "silent";
  return (
    <section className="rounded-2xl p-4 sm:p-5 relative overflow-hidden" style={{ ...card, background: `linear-gradient(120deg, color-mix(in srgb, ${LIVE} 14%, var(--surface)) 0%, var(--surface) 55%)` }}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full" style={{ background: live ? "#ef444422" : "var(--card)", color: live ? "#F87171" : "var(--text-muted)", border: `1px solid ${live ? "#ef444466" : "var(--border)"}` }}>
          <span className={`w-2 h-2 rounded-full ${st.status === "listening" ? "animate-pulse" : ""}`} style={{ background: live ? "#EF4444" : "#64748B" }} />
          {st.status === "listening" ? "LIVE" : st.status === "silent" ? "CONNECTED · NO AUDIO" : "NOT CONNECTED"}
        </span>
        <span className="flex items-center gap-2 text-sm font-bold"><Radio size={16} style={{ color: LIVE }} />{st.host?.host ?? meta.daw}{st.host?.version && <span className="font-normal text-xs" style={{ color: "var(--text-muted)" }}>{st.host.version}</span>}</span>
        {st.source === "link" && live && <span className="flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full" style={{ background: `${LIVE}1f`, color: LIVE }}><Link2 size={12} />NOKASHI Link · master only</span>}
        {live && <span className="text-xs ml-auto" style={{ color: "var(--text-muted)" }} title="How long Mix Doctor has been connected to your DAW">Connected {elapsed < 60_000 ? "just now" : elapsed < 3_600_000 ? `${Math.floor(elapsed / 60_000)} min` : `${Math.floor(elapsed / 3_600_000)} h ${Math.floor((elapsed % 3_600_000) / 60_000)} min`}</span>}
      </div>
      <div className="mt-3 grid sm:grid-cols-[1fr_auto] gap-3 items-end">
        <div className="min-w-0">
          <p className="text-xl sm:text-2xl font-bold truncate">{st.host?.session || meta.session || "Untitled session"}</p>
          <p className="text-sm truncate" style={{ color: "var(--text-muted)" }}>
            {[meta.artist, st.host?.bpm ? `${st.host.bpm} BPM` : meta.tempo && `${meta.tempo} BPM`, st.host?.sig, meta.key, live && st.device && `${st.device} · ${(st.sampleRate / 1000).toFixed(1)} kHz · ${st.channels >= 2 ? "stereo" : "mono"}`].filter(Boolean).join(" · ") || "Add the session details below"}
          </p>
          {st.host && live && (
            <p className="text-xs font-mono mt-1 flex flex-wrap gap-x-3" style={{ color: "var(--text-muted)" }}>
              <span style={{ color: st.host.playing ? LIVE : undefined }}>{st.host.playing ? "▶ playing" : "■ stopped"}</span>
              {st.host.time != null && <span>playhead {clock(st.host.time * 1000)}</span>}
              {st.host.loop && <span>loop {clock(st.host.loop[0] * 1000)}–{clock(st.host.loop[1] * 1000)}</span>}
              {st.host.track && <span>on “{st.host.track}”</span>}
            </p>
          )}
        </div>
        <label className="flex items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>Compare with
          <select value={genre} onChange={e => onGenre(e.target.value)} disabled={genreLocked} title={genreLocked ? "Fixed for this project, so the first play and now are judged by the same standard" : undefined} className="px-2.5 py-2 rounded-lg text-xs border font-semibold" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" }}>
            {STANDARD_GENRES.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
        </label>
      </div>
    </section>
  );
}

// ── setup: details, routing guide, input ───────────────────────────────────
function Setup({ meta, onMeta, onConnect, onLink, source, connecting, error, cachedHistory }: {
  meta: Meta; onMeta: (m: Meta) => void; onConnect: (id: string, label: string) => void; onLink: () => void; source: "input" | "link"; connecting: boolean; error?: string; cachedHistory: boolean;
}) {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [allowed, setAllowed] = useState(false);
  const [os, setOs] = useState<"win" | "mac">("win");
  const [dev, setDev] = useState(meta.deviceId);
  useEffect(() => {
    setOs(/Mac/i.test(navigator.userAgent) ? "mac" : "win"); // eslint-disable-line react-hooks/set-state-in-effect
    const refresh = () => listInputs().then(l => { setInputs(l); setAllowed(l.some(d => d.label)); }).catch(() => {});
    refresh();
    // plugging / unplugging an interface updates the list straight away
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
  }, []);
  const allow = async () => {
    try { await requestInputPermission(); const l = await listInputs(); setInputs(l); setAllowed(true); } catch { setAllowed(false); }
  };
  const guess = inputs.find(d => /loop|blackhole|voicemeeter|cable|virtual|stereo mix|soundflower|aggregate/i.test(d.label));
  // the saved input only counts if it's still plugged in (an unplugged interface keeps its id in our settings)
  const devOk = !!dev && inputs.some(d => d.deviceId === dev);
  const chosen = (devOk ? dev : "") || guess?.deviceId || inputs[0]?.deviceId || "";
  const lostSaved = allowed && !!meta.deviceId && !inputs.some(d => d.deviceId === meta.deviceId);
  const field = "w-full px-3 py-2 rounded-lg border text-sm";
  const fs = { borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" };
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <section className="lg:col-span-2 rounded-2xl p-4 sm:p-5" style={{ ...card, borderColor: `${LIVE}88` }}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold flex items-center gap-2"><Link2 size={16} style={{ color: LIVE }} />NOKASHI Link <span className="text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ background: `${LIVE}22`, color: LIVE }}>BEST</span></h2>
            <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
              Put the NOKASHI Link plugin last on your master. Only the master is measured — nothing else playing on your computer gets in — and the session title, tempo, time signature, playhead and loop come straight from your DAW.
            </p>
          </div>
          <button onClick={onLink} disabled={connecting} className="h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-2 disabled:opacity-50" style={{ background: LIVE, color: "#032024" }}>
            {connecting && source === "link" ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />}Connect NOKASHI Link
          </button>
        </div>
        {error && source === "link" && <p className="text-xs mt-2 flex items-center gap-1.5" style={{ color: "#F87171" }}><AlertTriangle size={13} />{error}</p>}
      </section>
      <section className="rounded-2xl p-4 sm:p-5" style={card}>
        <h2 className="text-base font-bold flex items-center gap-2 mb-3"><Settings2 size={16} style={{ color: LIVE }} />Or use an audio input — your DAW &amp; session</h2>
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
          {lostSaved && <p className="text-[11px] mt-2 flex items-center gap-1.5" style={{ color: "#F59E0B" }}><AlertTriangle size={12} />{meta.deviceLabel || "Your last input"} isn&rsquo;t connected now — {inputs.length ? "pick the input that carries your DAW above." : "plug it in, or set up a loopback input (see the routing guide)."}</p>}
          {allowed && inputs.length === 0 && <p className="text-[11px] mt-2" style={{ color: "#F59E0B" }}>No audio inputs found. Plug in your interface, or install a loopback driver (VB-Cable / BlackHole) — see the routing guide.</p>}
          <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>The browser asks for microphone permission because that&rsquo;s how it reads any audio input. The audio stays on your computer — only measurements are kept.</p>
          <button disabled={!allowed || !chosen || connecting} onClick={() => onConnect(chosen, inputs.find(d => d.deviceId === chosen)?.label || "Audio input")}
            className="mt-3 w-full h-11 rounded-xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50" style={{ background: LIVE, color: "#032024" }}>
            {connecting ? <Loader2 size={16} className="animate-spin" /> : <Plug size={16} />}Connect {meta.daw}
          </button>
          {error && source === "input" && <p className="text-xs mt-2 flex items-center gap-1.5" style={{ color: "#F87171" }}><AlertTriangle size={13} />Couldn&rsquo;t open that input: {error}</p>}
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

// ── exactly what the scores were measured on ────────────────────────────────
function WhatYouSee({ st }: { st: LiveState }) {
  const c = st.coverage;
  const held = st.status === "silent";
  let text: string;
  const sg = st.song;
  if (st.window === "song" && sg.status !== "ready") text = sg.status === "recording" ? `Recording the song map: ${clock(sg.seconds * 1000)} so far. Play the song through once — the scores cover everything recorded.` : "No song map yet — play your song once from the top to record it.";
  else if (!c) text = "Waiting for audio — nothing measured yet.";
  else if (c.kind === "song") { const upd = sg.fresh.filter(x => x > 0).length; text = `The whole song (${clock(c.seconds * 1000)}), stitched from the latest reading of every second${upd ? ` — ${clock(upd * 1000)} re-measured since you recorded it` : ""}. Play any part and only that part is replaced.`; }
  else if (c.kind === "loop") text = `Pass ${c.pass} of your ${c.seconds.toFixed(1)} s loop — the whole section, measured end to end. Updates at the end of every pass.`;
  else if (c.kind === "pass") text = `The whole playthrough since New pass: ${clock(c.seconds * 1000)} of audio (silence skipped).`;
  else text = `The last ${c.seconds.toFixed(0)} s of audio${st.window === "loop" ? " — no loop detected yet" : ""}.`;
  return (
    <div className="rounded-xl px-3 py-2 text-xs flex flex-wrap items-center gap-x-2 gap-y-1" style={{ border: `1px solid ${held ? "#F59E0B66" : `${LIVE}55`}`, background: held ? "#F59E0B10" : `${LIVE}0d` }}>
      <Eye size={13} style={{ color: held ? "#F59E0B" : LIVE }} />
      <span className="font-semibold">Showing:</span>
      <span>{text}</span>
      {c && c.kind !== "song" && <span className="font-mono" style={{ color: "var(--text-muted)" }}>{at(c.from)} → {at(c.to)}</span>}
      {held && c && <span className="font-semibold" style={{ color: "#F59E0B" }}>· held since you stopped — press play to update</span>}
    </div>
  );
}

// ── loop focus: same section, before vs after your fix ──────────────────────
function LoopFocus({ st, onPin }: { st: LiveState; onPin: (c: CycleReading | null) => void }) {
  const loop = st.loop, after = st.cycle, before = st.pinned ?? st.prevCycle;
  if (!loop) {
    return (
      <section className="rounded-2xl p-4 sm:p-5" style={card}>
        <h2 className="text-base font-bold flex items-center gap-2"><Repeat size={16} style={{ color: LIVE }} />Loop focus</h2>
        <p className="text-sm mt-1.5" style={{ color: "var(--text-muted)" }}>
          Loop the section you&rsquo;re fixing in your DAW and press play — in Pro Tools: Options → Loop Playback (Ctrl+Shift+L, or ⌘+Shift+L on a Mac).
          The page recognises the loop after two passes, then measures every pass of it and shows what each change did. Until then you see the last 10 s.
        </p>
      </section>
    );
  }
  return (
    <section className="rounded-2xl p-4 sm:p-5" style={{ ...card, borderColor: `${LIVE}66` }}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className="text-base font-bold flex items-center gap-2 mr-auto"><Repeat size={16} style={{ color: LIVE }} />Loop focus <span className="text-xs font-normal" style={{ color: "var(--text-muted)" }}>· {loop.seconds.toFixed(1)} s loop · pass {loop.cycles}</span></h2>
        {st.pinned
          ? <button onClick={() => onPin(null)} className="h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5" style={{ borderColor: LIVE, color: LIVE }}><PinOff size={13} />Unpin pass {st.pinned.n}</button>
          : <button onClick={() => after && onPin(after)} disabled={!after} className="h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40" style={{ borderColor: "var(--border)" }} title="Keep this pass as the 'before' while you try fixes"><Pin size={13} />Pin this pass as before</button>}
      </div>
      <div className="h-1.5 rounded-full overflow-hidden mb-3" style={{ background: "var(--card)" }} aria-label="Progress through the current pass">
        <div className="h-full rounded-full" style={{ width: `${loop.progress * 100}%`, background: LIVE }} />
      </div>
      {!after ? <p className="text-xs" style={{ color: "var(--text-muted)" }}>Measuring the first pass…</p> : (
        <>
          <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>
            {before ? <>Pass {before.n}{st.pinned ? " (pinned)" : ""} → pass {after.n}. It&rsquo;s the same music, so every difference here comes from what you changed.</> : <>Pass {after.n}. Make a change in your DAW — the next pass shows what it did.</>}
          </p>
          <BeforeAfter before={before} after={after} />
        </>
      )}
    </section>
  );
}

/** Before → after for one reading pair: scores, levels, the nine systems, per-band change. */
function BeforeAfter({ before, after }: { before: CycleReading | null; after: CycleReading }) {
  const sd = (a: number, b: number) => { const d = a - b; return { d, col: d > 0.05 ? "#22C55E" : d < -0.05 ? "#F87171" : "var(--text-muted)", txt: `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d).toFixed(1)}` }; };
  /** score rows are coloured good/bad; raw measurements (LUFS, dBTP, width) stay neutral */
  const row = (label: string, b: number | null | undefined, a: number | null | undefined, score = true) => {
    if (a == null) return null;
    const x0 = b != null ? sd(a, b) : null, x = x0 && !score ? { ...x0, col: "var(--text-muted)" } : x0;
    return (
      <div key={label} className="rounded-lg px-2.5 py-2" style={{ background: "var(--card)" }}>
        <p className="text-[10px] truncate" style={{ color: "var(--text-muted)" }}>{label}</p>
        <p className="font-mono text-sm"><span style={{ color: "var(--text-muted)" }}>{b != null ? b.toFixed(1) : "—"} → </span><span className="font-bold" style={{ color: score ? scoreColor(a) : "var(--text)" }}>{a.toFixed(1)}</span>{x && <span className="text-[11px] ml-1" style={{ color: x.col }}>{x.txt}</span>}</p>
      </div>
    );
  };
  const lv = (k: "integrated" | "truePeak" | "width", p: CycleReading) => p.profile[k];
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-3">
        {row("Industry", before?.ind, after.ind)}
        {row("Translation", before?.trans, after.trans)}
        {after.match != null && row("Reference match", before?.match, after.match)}
        {row("Loudness (LUFS)", before ? lv("integrated", before) : null, lv("integrated", after), false)}
        {row("True peak (dBTP)", before ? lv("truePeak", before) : null, lv("truePeak", after), false)}
        {row("Width (dB)", before ? lv("width", before) : null, lv("width", after), false)}
      </div>
      <div className="grid grid-cols-3 gap-1.5 mb-3">
        {ENVIRONMENTS.filter(e => after.envs[e.id] != null).map(e => { const a = after.envs[e.id], b = before?.envs[e.id]; const x = b != null ? sd(a, b) : null; return (
          <div key={e.id} className="rounded-lg px-2 py-1.5 text-center" style={{ background: `${e.color}14` }}>
            <p className="text-[10px] truncate" style={{ color: e.color }}>{e.short}</p>
            <p className="font-mono text-sm font-bold" style={{ color: scoreColor(a) }}>{a.toFixed(1)}{x && <span className="text-[10px] font-normal ml-1" style={{ color: x.col }}>{x.txt}</span>}</p>
          </div>); })}
      </div>
      {before && (
        <div>
          <p className="text-xs font-semibold mb-1">What changed per band <span className="font-normal" style={{ color: "var(--text-muted)" }}>· dB, level-matched on the mids</span></p>
          <div className="grid grid-cols-10 gap-1 items-center h-20" role="img" aria-label="Band changes between the two passes">
            {BANDS.map(b => { const d = after.bands[b.key] - before.bands[b.key], h = Math.min(48, Math.abs(d) * 10); return (
              <div key={b.key} className="relative h-full" title={`${b.label}: ${d > 0 ? "+" : ""}${d.toFixed(1)} dB`}>
                <span className="absolute left-0 right-0 top-1/2 h-px" style={{ background: "var(--border)" }} />
                <span className="absolute left-[18%] right-[18%] rounded-sm" style={{ background: Math.abs(d) < 0.3 ? "var(--border)" : d > 0 ? "#F59E0B" : "#38BDF8", ...(d >= 0 ? { bottom: "50%", height: `${Math.max(2, h)}%` } : { top: "50%", height: `${Math.max(2, h)}%` }) }} />
              </div>); })}
          </div>
          <div className="grid grid-cols-10 gap-1 text-[9px] text-center" style={{ color: "var(--text-muted)" }}>
            {["Sub", "Low", "Bass", "Lo-mid", "Body", "Mid", "Up-mid", "Pres", "Brill", "Air"].map(l => <span key={l} className="truncate">{l}</span>)}
          </div>
        </div>
      )}
    </>
  );
}

// ── whole song: stitched from the latest reading of every second ────────────
function SongPanel({ st, onAppend, onBase, onReset, onFinish }: { st: LiveState; onAppend: () => void; onBase: (c: CycleReading | null) => void; onReset: () => void; onFinish: () => void }) {
  const sg = st.song, now = sg.now, base = sg.base;
  const btn = "h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5";
  const len = Math.max(1, sg.fresh.length);
  const latest = Math.max(0, ...sg.fresh);
  const where = sg.status !== "ready" ? null
    : sg.held ? <span style={{ color: "#F59E0B" }}>Not updating the song map — what&rsquo;s playing doesn&rsquo;t sound like the song here (a solo or a big mute?). It carries on by itself when the full mix plays again.</span>
    : sg.position != null ? <>You&rsquo;re at <b className="font-mono">{clock((sg.start + sg.position) * 1000)}</b>{sg.host && <span style={{ color: "var(--text-muted)" }}> · position from your DAW</span>}{sg.ambiguous && <span style={{ color: "var(--text-muted)" }}> · this part repeats in the song — matched by where you were</span>}</>
    : sg.locating ? <>Finding where you are in the song…</>
    : sg.outside ? <span style={{ color: "#F59E0B" }}>This audio isn&rsquo;t in the song map — a different song, a new part, or a big change.{" "}
        <button onClick={onAppend} className="underline font-semibold" style={{ color: LIVE }}>It&rsquo;s the rest of the song — add it to the end</button>, or Re-record if the arrangement changed.</span>
    : <>Stopped. Play any part — only that part is re-measured.</>;
  return (
    <section className="rounded-2xl p-4 sm:p-5" style={{ ...card, borderColor: `${LIVE}66` }}>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <h2 className="text-base font-bold flex items-center gap-2 mr-auto"><Disc3 size={16} style={{ color: LIVE }} />Whole song
          <span className="text-xs font-normal" style={{ color: "var(--text-muted)" }}>· {sg.status === "ready" ? `${clock(sg.seconds * 1000)} mapped` : sg.status === "recording" ? `recording ${clock(sg.seconds * 1000)}` : "not recorded yet"}</span></h2>
        {sg.status === "recording" && <button onClick={onFinish} className={btn} style={{ borderColor: LIVE, color: LIVE }} title="End the first recording here (stopping playback for 2 s does the same)"><Square size={12} />Finish map</button>}
        {sg.status === "ready" && now && (base
          ? <button onClick={() => onBase(now)} className={btn} style={{ borderColor: "var(--border)" }} title="Make the current whole-song reading the new 'before'"><Pin size={13} />Set now as before</button>
          : <button onClick={() => onBase(now)} className={btn} style={{ borderColor: "var(--border)" }}><Pin size={13} />Keep this as before</button>)}
        {sg.status !== "empty" && <button onClick={() => { if (confirm("Forget the song map? The next playthrough records a new one.")) onReset(); }} className={btn} style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><RotateCcw size={13} />Re-record</button>}
      </div>
      {sg.status === "empty" ? (
        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
          Play your song once from the top to the end. That records the song map (numbers only, kept in this browser). After that, make a change in your DAW and play just the part you changed — the page recognises where you are,
          swaps the new reading in for those seconds and recalculates the whole-song score. No export, no full playthrough.
        </p>
      ) : (
        <>
          <p className="text-xs mb-2">{sg.status === "recording" ? "Recording the first playthrough — let it play to the end. Stopping for 2 s ends the recording." : where}</p>
          <div className="relative h-7 rounded-md overflow-hidden flex" style={{ background: "var(--card)" }} role="img" aria-label="Song map: which seconds were re-measured">
            {sg.fresh.map((t, i) => (
              <span key={i} className="h-full flex-1" style={{ background: t < 0 ? "transparent" : t === 0 ? "var(--border)" : t >= latest - 15_000 ? LIVE : `${LIVE}70`, marginRight: len < 200 ? 1 : 0 }} title={`${clock((sg.start + i) * 1000)} — ${t < 0 ? "not played yet" : t === 0 ? "as recorded" : `re-measured ${at(t)}`}`} />
            ))}
            {sg.position != null && <span className="absolute top-0 bottom-0 w-0.5" style={{ left: `${Math.min(100, (sg.position / len) * 100)}%`, background: "#fff" }} />}
          </div>
          <div className="flex justify-between text-[10px] mt-1 mb-3" style={{ color: "var(--text-muted)" }}>
            <span>{clock(sg.start * 1000)}</span>
            <span className="flex items-center gap-3">
              <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: "var(--border)" }} />as recorded</span>
              <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: `${LIVE}70` }} />re-measured</span>
              <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: LIVE }} />just now</span>
            </span>
            <span>{clock((sg.start + len) * 1000)}</span>
          </div>
          {now && (
            <>
              <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>
                {base ? <>Before ({base === now ? "this reading" : `kept ${at(base.t)}`}) → now. The parts you haven&rsquo;t replayed keep their last reading.</> : <>The whole-song reading. It becomes the &ldquo;before&rdquo; {sg.host ? "when you stop playback" : "once the map is recorded"}.</>}
              </p>
              <BeforeAfter before={base && base !== now ? base : null} after={now} />
            </>
          )}
        </>
      )}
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
        {(["song", "loop", "now", "pass"] as LiveWindow[]).map(w => (
          <button key={w} role="radio" aria-checked={st.window === w} onClick={() => onWindow(w)} className="h-9 px-3"
            style={st.window === w ? { background: `${LIVE}26`, color: LIVE } : { color: "var(--text-muted)" }}
            title={w === "song" ? "Play the song once to map it; after that, play any part and only that part is re-measured and swapped into the whole-song score" : w === "loop" ? "Loop a section in your DAW: every pass of the loop is one reading, compared with the pass before" : w === "now" ? "The last 10 seconds of audio" : "Everything since you pressed New pass — best for a full playthrough"}>{WINDOW_LABEL[w]}</button>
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
// ── tabs ────────────────────────────────────────────────────────────────────
type LiveView = "live" | "progress" | "standard" | "playback" | "space" | "timeline" | "changes" | "steps" | "instruments";
const TAB_KEY = "nokashi-live-tab";
const TABS: { id: LiveView; label: string; icon: typeof GaugeIcon; hint: string }[] = [
  { id: "live", label: "Live", icon: GaugeIcon, hint: "Song map / loop, meters, industry score and its history" },
  { id: "progress", label: "Progress", icon: TrendingUp, hint: "First play → now: every band and score" },
  { id: "standard", label: "Standard", icon: BarChart3, hint: "Your mix against the genre standard, band by band, loudness and peaks" },
  { id: "playback", label: "Playback check", icon: Headphones, hint: "How it sounds on nine real listening systems" },
  { id: "space", label: "3D Space", icon: Orbit, hint: "Where each part of the mix is heard around the listener, in 3D" },
  { id: "timeline", label: "Timeline", icon: Activity, hint: "The whole song, moment by moment: mud, harsh, boomy, dull" },
  { id: "changes", label: "Changes", icon: History, hint: "Every move the page caught, and your snapshots" },
  { id: "steps", label: "Step by step", icon: ListChecks, hint: "Fix the mix from the bottom up, region by region" },
  { id: "instruments", label: "Instruments", icon: Mic2, hint: "Solo a part: is it a good sound for the job?" },
];

/** The tab row: sticks under the navbar; each tab carries its key number. */
function LiveTabs({ st, view, onView, progress, hasProject, captures }: { st: LiveState; view: LiveView; onView: (v: LiveView) => void; progress: number | null; hasProject: boolean; captures: number }) {
  const off = st.ind ? st.ind.bandGaps.filter(g => Math.abs(g.mine - g.target) > g.tol).length : null;
  const badge: Partial<Record<LiveView, { text: string; color?: string }>> = {
    live: st.ind ? { text: st.ind.rating.toFixed(1), color: scoreColor(st.ind.rating) } : undefined,
    progress: hasProject && progress != null ? { text: `${progress > 0 ? "+" : ""}${progress}%`, color: progress > 0 ? "#22C55E" : progress < 0 ? "#F87171" : undefined } : undefined,
    standard: off != null ? { text: off ? `${off} off` : "✓", color: off ? "#F59E0B" : "#22C55E" } : undefined,
    playback: st.trans ? { text: st.trans.overall.toFixed(1), color: scoreColor(st.trans.overall) } : undefined,
    changes: st.changes.length ? { text: String(st.changes.length) } : undefined,
    instruments: captures ? { text: String(captures) } : undefined,
  };
  return (
    <div className="sticky z-30 -mx-1 px-1 py-1.5" style={{ top: "var(--nav-h, 0px)", background: "var(--background)" }}>
      <div role="tablist" aria-label="Mix Doctor Live" className="flex gap-1 overflow-x-auto rounded-xl border p-1" style={{ borderColor: "var(--border)", background: "var(--surface)", scrollbarWidth: "none" }}>
        {TABS.map(({ id, label, icon: Icon, hint }) => {
          const on = view === id, b = badge[id];
          return (
            <button key={id} role="tab" aria-selected={on} title={hint} onClick={() => onView(id)}
              className="h-9 px-3 rounded-lg flex items-center gap-1.5 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
              style={on ? { background: `${LIVE}26`, color: LIVE } : { color: "var(--text-muted)" }}>
              <Icon size={14} />{label}
              {b && <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md" style={{ background: "var(--card)", color: b.color ?? "var(--text)" }}>{b.text}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LiveScore({ st, genre }: { st: LiveState; genre: string }) {
  const ind = st.ind!;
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
    </>
  );
}

function LiveStandard({ st, genre, reference }: { st: LiveState; genre: string; reference: TrackProfile | null }) {
  const ind = st.ind!, p = st.profile!;
  const gLabel = STANDARD_GENRES.find(g => g.id === genre)?.label ?? "General";
  return (
    <>
      <section className="rounded-2xl p-4 sm:p-6" style={card}>
        <h2 className="text-lg font-bold mb-1">Standard vs your {st.window === "song" ? "whole song" : st.window === "loop" ? "loop (latest pass)" : st.window === "now" ? "mix — last 10 s" : "mix this pass"}</h2>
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
        <span className="flex items-center gap-1" style={{ color: "var(--text-muted)" }}><span className="w-3 h-0.5" style={{ background: LIVE }} />Translation (9 systems)</span>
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

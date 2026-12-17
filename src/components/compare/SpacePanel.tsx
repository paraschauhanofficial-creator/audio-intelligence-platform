"use client";
/**
 * Mix Doctor LIVE — 3D Space tab (src/components/compare/SpacePanel.tsx)
 * Where each part of the mix is heard around the listener: X left/right, Y front/back, Z height,
 * around a dummy head that can turn. Live audio comes from Mix Doctor Live (visual only — the DAW
 * plays it); a song from this computer can be played here with rooms and binaural headphone sound.
 * The 3D engine (three.js) loads only when this tab opens. Nothing is uploaded.
 */
import { useEffect, useRef, useState } from "react";
import { Play, Pause, Upload, Orbit, Headphones, Info, Loader2, Radio } from "lucide-react";
import type { LiveAnalyser, LiveState } from "@/intelligence/compare/live";
import { SPACE_BANDS, SPACE_MODES, SPACE_ROOMS, type SpaceMode, type SpaceRoom } from "@/intelligence/space3d/engine";
import type { SpaceScene, SpaceReadout } from "@/intelligence/space3d/scene";
import { LIVE } from "./LivePanel";

const card = { backgroundColor: "var(--surface)", borderWidth: 1, borderStyle: "solid", borderColor: "var(--border)" } as const;
const PREF = "nokashi-space3d";
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

export default function SpacePanel({ an, st }: { an: LiveAnalyser | null; st: LiveState | null }) {
  const host = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SpaceScene | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState("");
  const [read, setRead] = useState<SpaceReadout | null>(null);
  const pref = (): { mode?: string; room?: string } => { try { return JSON.parse(localStorage.getItem(PREF) || "{}"); } catch { return {}; } };
  const [mode, setMode] = useState<SpaceMode>(() => { const m = pref().mode; return m && m in SPACE_MODES ? (m as SpaceMode) : "stereo"; });
  const [room, setRoom] = useState<SpaceRoom>(() => { const r = pref().room; return r && r in SPACE_ROOMS ? (r as SpaceRoom) : "studio"; });
  const [yaw, setYaw] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [follow, setFollow] = useState(false);
  const [loading, setLoading] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);

  // remembered choices for this browser
  useEffect(() => { try { localStorage.setItem(PREF, JSON.stringify({ mode, room })); } catch { /* ignore */ } }, [mode, room]);

  // load the 3D engine only when this tab is open
  useEffect(() => {
    let alive = true;
    import("@/intelligence/space3d/scene").then(({ SpaceScene }) => {
      if (!alive || !host.current) return;
      try { sceneRef.current = new SpaceScene(host.current, r => setRead(r)); setReady(true); }
      catch (e) { setFailed((e as Error).message || "3D isn't available in this browser."); }
    }).catch(() => setFailed("The 3D view couldn't load. Check your connection and reopen the tab."));
    return () => { alive = false; sceneRef.current?.dispose(); sceneRef.current = null; };
  }, []);

  // pass settings to the scene
  useEffect(() => { sceneRef.current?.setMode(mode); }, [mode, ready]);
  useEffect(() => { sceneRef.current?.setRoom(room); }, [room, ready]);
  useEffect(() => { const s = sceneRef.current; if (s) { s.yaw = yaw; s.pitch = pitch; } }, [yaw, pitch, ready]);
  useEffect(() => { const s = sceneRef.current; if (s) s.follow = follow; }, [follow, ready]);
  useEffect(() => { if (follow && read) setYaw(sceneRef.current?.yaw ?? 0); }, [follow, read]);

  // follow Mix Doctor Live's signal (device or NOKASHI Link)
  const liveOn = !!st && (st.status === "listening" || st.status === "silent");
  useEffect(() => {
    const s = sceneRef.current; if (!s) return;
    const src = liveOn ? an?.spatialSource() : null;
    if (src) s.attachLive(src.ctx, src.node); else s.detachLive();
  }, [an, liveOn, st?.sampleRate, st?.source, ready]);

  const pickFile = async (f: File | undefined) => {
    if (!f || !sceneRef.current) return;
    setLoading(true);
    try { await sceneRef.current.loadFile(f); } catch { setFailed("That file couldn't be played. Try a WAV or MP3."); } finally { setLoading(false); }
  };

  const src = read?.source ?? "none";
  const chip = src === "file" ? { t: `Playing here · ${read?.fileName}`, c: "#A78BFA" } : src === "live" ? { t: st?.source === "link" ? "Live · NOKASHI Link" : "Live · audio input", c: LIVE } : { t: "Waiting for sound", c: "var(--text-muted)" };

  return (
    <section className="rounded-2xl p-4 sm:p-5" style={card}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h3 className="text-lg font-bold flex items-center gap-2"><Orbit size={18} style={{ color: LIVE }} />3D Space</h3>
          <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>Where each part of your mix is heard around the listener — X left/right, Y front/back, Z height. Turn the head to hear it from any angle.</p>
        </div>
        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full border flex items-center gap-1.5" style={{ borderColor: "var(--border)", color: chip.c }}><Radio size={12} />{chip.t}</span>
      </div>

      <div className="grid gap-3 xl:grid-cols-[200px_1fr_250px]">
        {/* format + environment */}
        <div className="flex flex-col gap-3 order-2 xl:order-1">
          <Group title="Format">
            {(Object.keys(SPACE_MODES) as SpaceMode[]).map(m => <Pill key={m} on={mode === m} onClick={() => setMode(m)}>{m === "binaural" && <Headphones size={13} />}{SPACE_MODES[m].name}</Pill>)}
            <p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>
              {mode === "binaural" ? "Headphones: each part is placed around your head, so you hear where it sits (songs played here)." : mode === "stereo" ? "Two speakers in front, as the mix was made." : "Speaker layout for reference — a stereo mix is placed between them."}
            </p>
          </Group>
          <Group title="Environment">
            {(Object.keys(SPACE_ROOMS) as SpaceRoom[]).map(r => <Pill key={r} on={room === r} onClick={() => setRoom(r)}>{SPACE_ROOMS[r].name}</Pill>)}
          </Group>
        </div>

        {/* the 3D view */}
        <div className="order-1 xl:order-2 rounded-xl overflow-hidden relative" style={{ background: "radial-gradient(ellipse at 50% 40%, #0a2b2d 0%, #041416 60%, #020a0b 100%)", minHeight: 420 }}>
          <div ref={host} className="absolute inset-0" style={{ cursor: "grab" }} />
          {!ready && !failed && <div className="absolute inset-0 grid place-items-center text-sm" style={{ color: "#7fbfb8" }}><span className="flex items-center gap-2"><Loader2 size={16} className="animate-spin" />Loading the 3D view…</span></div>}
          {failed && <div className="absolute inset-0 grid place-items-center text-sm p-6 text-center" style={{ color: "#F87171" }}>{failed}</div>}
          <p className="absolute left-3 bottom-2 text-[10.5px] pointer-events-none" style={{ color: "#7fbfb8" }}>Drag to orbit · scroll to zoom · click a light to select it</p>
        </div>

        {/* readout */}
        <div className="flex flex-col gap-3 order-3">
          <Group title="Sound source">
            <div className="flex items-center gap-2 rounded-lg border px-3 py-2 font-semibold text-sm" style={{ borderColor: read?.color ?? "var(--border)" }}>
              <span className="w-3 h-3 rounded-full" style={{ background: read?.color ?? "var(--text-muted)" }} />{read?.name ?? "—"}
            </div>
            <Row k="Heard from" v={read?.heard ?? "—"} />
            {read && read.spots.length > 1 && (
              <div className="flex flex-col gap-1 py-1.5 border-b" style={{ borderColor: "var(--border)" }}>
                <span className="text-xs" style={{ color: "var(--text-muted)" }}>Spread across {read.spots.length} places</span>
                {read.spots.map((x, j) => (
                  <div key={j} className="flex items-center gap-2 text-[11px]">
                    <span className="w-20 font-semibold">{x.heard}</span>
                    <span className="flex-1 h-1 rounded-full overflow-hidden" style={{ background: "var(--border)" }}><span className="block h-full" style={{ width: `${Math.round(x.share * 100)}%`, background: read.color }} /></span>
                    <span className="w-14 text-right" style={{ color: "var(--text-muted)" }}>{x.kind === "wide" ? "wide" : x.kind === "behind" ? "phase" : `${Math.round(x.share * 100)}%`}</span>
                  </div>
                ))}
              </div>
            )}
            <Row k="Azimuth (X)" v={read ? `${read.az > 0 ? "+" : ""}${read.az}°` : "—"} />
            <Row k="Elevation (Z)" v={read ? `${read.el > 0 ? "+" : ""}${read.el}°` : "—"} />
            <Row k="Distance (Y)" v={read ? `${read.dist.toFixed(2)} m` : "—"} />
            <Row k="Width" v={read ? `${Math.round(read.width * 100)}%` : "—"} />
            <Row k="L/R correlation" v={read ? read.corr.toFixed(2) : "—"} />
            <Row k="Level" v={read ? `${Math.round(read.level * 100)}%` : "—"} />
            <div className="grid grid-cols-3 gap-1.5 mt-2 text-[11px] font-mono">
              {(["x", "y", "z"] as const).map(a => <span key={a} className="rounded-md border px-2 py-1" style={{ borderColor: "var(--border)" }}><b style={{ color: "var(--text-muted)" }}>{a.toUpperCase()} </b>{read ? read[a].toFixed(2) : "0.00"}</span>)}
            </div>
          </Group>
          <Group title="Bands">
            <div className="grid grid-cols-2 xl:grid-cols-1 gap-0.5">
              {SPACE_BANDS.map((b, i) => (
                <button key={b.key} onClick={() => { if (sceneRef.current) sceneRef.current.sel = i; }} className="flex items-center gap-2 rounded-md px-2 py-1 text-xs text-left border"
                  style={{ borderColor: read?.band === i ? "var(--border)" : "transparent", background: read?.band === i ? `${LIVE}14` : "transparent" }}>
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: hex(b.color) }} />{b.name}
                  <span className="ml-auto text-[10px]" style={{ color: "var(--text-muted)" }}>{b.lo >= 1000 ? `${b.lo / 1000}k` : b.lo}–{b.hi >= 1000 ? `${b.hi / 1000}k` : b.hi}</span>
                </button>
              ))}
            </div>
          </Group>
        </div>
      </div>

      {/* transport + head */}
      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5" style={{ borderColor: "var(--border)" }}>
        <button onClick={() => sceneRef.current?.hasFile ? sceneRef.current.toggle() : fileIn.current?.click()} className="w-9 h-9 rounded-full grid place-items-center border" style={{ borderColor: LIVE, color: LIVE }} title={read?.playing ? "Pause" : "Play"}>
          {read?.playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <div className="text-xs min-w-0 max-w-[180px] truncate">{read?.fileName || "No song loaded"}</div>
        <div className="flex-1 min-w-[80px] h-1 rounded-full overflow-hidden" style={{ background: "var(--border)" }}><div className="h-full" style={{ width: `${read?.duration ? (read.time / read.duration) * 100 : 0}%`, background: LIVE }} /></div>
        <span className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>{clock(read?.time ?? 0)} / {clock(read?.duration ?? 0)}</span>
        <button onClick={() => fileIn.current?.click()} className="h-8 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5" style={{ borderColor: "var(--border)", color: LIVE }}>
          {loading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}Load a song
        </button>
        <input ref={fileIn} type="file" accept="audio/*" className="hidden" onChange={e => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} />
        <label className="flex items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>Head
          <input type="range" min={-180} max={180} value={yaw} disabled={follow} onChange={e => setYaw(+e.target.value)} style={{ accentColor: LIVE, width: 90 }} /><span className="w-9 font-mono">{yaw}°</span>
        </label>
        <label className="flex items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>Tilt
          <input type="range" min={-40} max={40} value={pitch} onChange={e => setPitch(+e.target.value)} style={{ accentColor: LIVE, width: 80 }} /><span className="w-8 font-mono">{pitch}°</span>
        </label>
        <button onClick={() => setFollow(f => !f)} className="h-8 px-3 rounded-full border text-xs font-semibold" style={follow ? { borderColor: LIVE, background: `${LIVE}26`, color: LIVE } : { borderColor: "var(--border)" }}>Head tracking</button>
      </div>

      <p className="text-[11px] mt-2 flex items-start gap-1.5" style={{ color: "var(--text-muted)" }}>
        <Info size={12} className="mt-0.5 shrink-0" />
        Placed live from your mix, slice by slice across the spectrum, so parts in the same band that are panned apart get their own lights: left/right from the level difference, wide sound to both sides and out-of-phase sound behind, depth from punch vs wash, height from pitch and width. A stereo mix has no real height or rear channels, so those are how it&rsquo;s perceived. Live sound is only shown here — your DAW plays it. A loaded song plays here and never leaves this computer.
      </p>
    </section>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}><p className="text-[11px] font-bold tracking-wider uppercase mb-2" style={{ color: "var(--text-muted)" }}>{title}</p><div className="flex flex-col gap-1">{children}</div></div>;
}
function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className="h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 text-left border transition-colors" style={on ? { borderColor: LIVE, background: `${LIVE}1f`, color: LIVE } : { borderColor: "transparent", color: "var(--text)" }}>{children}</button>;
}
function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between text-xs py-1 border-b" style={{ borderColor: "var(--border)" }}><span style={{ color: "var(--text-muted)" }}>{k}</span><span className="font-semibold">{v}</span></div>;
}

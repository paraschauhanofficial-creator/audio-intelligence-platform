"use client";
/**
 * Mix Doctor Live — step-by-step improvement + instrument check.
 * src/components/compare/ImprovePanels.tsx
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, AlertTriangle, ChevronRight, Play, Square, Trash2, RotateCcw, Layers, ListChecks, Mic2, Info, Swords, Wand2, Loader2 } from "lucide-react";
import type { LiveAnalyser, LiveState } from "@/intelligence/compare/live";
import { STEPS, evaluateSteps, loadWorkflow, saveWorkflow, type StepId, type StepResult, type Workflow } from "@/intelligence/compare/improve";
import { INSTRUMENTS, analyseInstrument, soloCheck, detectInstrument, instrumentById, loadCaptures, maskingPairs, saveCaptures, type InstrumentCapture, type InstrumentId } from "@/intelligence/compare/instruments";
import { Ring, scoreColor } from "./Charts";
import { PICK, type PickProgress } from "@/intelligence/compare/pickOut";
import type { BandKey } from "@/intelligence/compare/analyze";

const LIVE = "#2DD4BF";
const card = { backgroundColor: "var(--surface)", border: "1px solid var(--border)" };
const sgn = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "±");
const f1 = (v: number) => `${sgn(v)}${Math.abs(v).toFixed(1)}`;
const STATUS: Record<StepResult["status"], { label: string; color: string }> = {
  good: { label: "Good", color: "#22C55E" }, lacking: { label: "Lacking", color: "#38BDF8" }, over: { label: "Overpowering", color: "#F59E0B" }, mixed: { label: "Uneven", color: "#F59E0B" },
};

// ── shared: a band's distance from its target, as a centred bar ──────────────
function DevBar({ diff, tol }: { diff: number; tol: number }) {
  const max = 12, w = (v: number) => `${Math.min(50, (Math.abs(v) / max) * 50)}%`;
  const col = Math.abs(diff) <= tol ? "#22C55E" : diff > 0 ? "#F59E0B" : "#38BDF8";
  return (
    <div className="relative h-3 rounded-full" style={{ background: "var(--card)" }}>
      <span className="absolute top-0 bottom-0 rounded-full" style={{ left: `calc(50% - ${w(tol)})`, width: `calc(2 * ${w(tol)})`, background: "#22C55E22" }} />
      <span className="absolute top-[-2px] bottom-[-2px] w-px" style={{ left: "50%", background: "var(--text-muted)" }} />
      <span className="absolute top-0.5 bottom-0.5 rounded-full" style={diff >= 0 ? { left: "50%", width: w(diff), background: col } : { right: "50%", width: w(diff), background: col }} />
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Step by step
// ═════════════════════════════════════════════════════════════════════════════
export function StepByStep({ st, genre, session, captures }: { st: LiveState; genre: string; session: string; captures: InstrumentCapture[] }) {
  const [wf, setWf] = useState<Workflow>(() => loadWorkflow(session));
  const save = (w: Workflow) => { setWf(w); saveWorkflow(session, w); };
  const songReady = st.song.status === "ready" && st.song.now;
  const profile = songReady ? st.song.now!.profile : st.profile;
  const source = songReady ? `whole song map (${Math.round(st.song.seconds)} s, latest reading of every second)` : st.profile ? "the current view (record the song map in Whole song for a whole-song reading)" : null;
  const results = useMemo(() => (profile ? evaluateSteps(profile, genre, captures) : null), [profile, genre, captures]);
  if (!results) return <section className="rounded-2xl p-5 text-sm" style={card}>Play your song once (Whole song) — the steps need a reading to work from.</section>;

  const idx = STEPS.findIndex(s => s.id === wf.current);
  const r = results[idx];
  const prog = wf.steps[wf.current] ?? {};
  const start = () => save({ ...wf, steps: { ...wf.steps, [wf.current]: { ...prog, started: r.reading, done: undefined } } });
  const done = () => {
    const next = STEPS[Math.min(STEPS.length - 1, idx + 1)].id;
    save({ current: next, steps: { ...wf.steps, [wf.current]: { ...prog, started: prog.started ?? r.reading, done: r.reading } } });
  };
  const go = (id: StepId) => save({ ...wf, current: id });
  const allDone = STEPS.every(s => wf.steps[s.id]?.done);

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl p-4 sm:p-5" style={{ ...card, borderColor: `${LIVE}66` }}>
        <div className="flex flex-wrap items-center gap-2 mb-1">
          <h2 className="text-base font-bold flex items-center gap-2 mr-auto"><ListChecks size={16} style={{ color: LIVE }} />Step-by-step improvement</h2>
          <button onClick={() => { if (confirm("Start the steps again from Bass?")) save({ current: "bass", steps: {} }); }} className="h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><RotateCcw size={12} />Restart</button>
        </div>
        <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>Fix the mix from the bottom up, one region at a time. Reading: {source}.</p>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5" role="tablist" aria-label="Steps">
          {results.map((x, i) => {
            const p = wf.steps[x.def.id], on = x.def.id === wf.current;
            return (
              <button key={x.def.id} role="tab" aria-selected={on} onClick={() => go(x.def.id)} className="rounded-xl px-2 py-2 text-left border"
                style={{ borderColor: on ? LIVE : "var(--border)", background: on ? `${LIVE}18` : "var(--card)" }}>
                <p className="text-[10px] flex items-center gap-1" style={{ color: "var(--text-muted)" }}>{i + 1}{p?.done && <CheckCircle2 size={11} style={{ color: "#22C55E" }} />}</p>
                <p className="text-xs font-bold truncate">{x.def.label}</p>
                <p className="font-mono text-sm font-bold" style={{ color: scoreColor(x.score) }}>{x.score.toFixed(1)}</p>
              </button>
            );
          })}
        </div>
      </section>

      <section className="rounded-2xl p-4 sm:p-5" style={card}>
        <div className="flex flex-wrap items-start gap-4">
          <Ring value={r.score} small />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold" style={{ color: "var(--text-muted)" }}>Step {idx + 1} of 6 · {r.def.range}</p>
            <h3 className="text-xl font-bold flex flex-wrap items-center gap-2">{r.def.label}
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ background: `${STATUS[r.status].color}22`, color: STATUS[r.status].color }}>{STATUS[r.status].label}{r.status !== "good" ? ` ${f1(r.deviation)} dB` : ""}</span>
            </h3>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>{r.def.does}</p>
          </div>
        </div>

        <div className="mt-4 grid gap-2">
          {r.bands.map(b => (
            <div key={b.key} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-3 text-xs">
              <span className="truncate">{b.label}</span>
              <DevBar diff={b.diff} tol={b.tol} />
              <span className="font-mono w-24 text-right" style={{ color: Math.abs(b.diff) <= b.tol ? "#22C55E" : b.diff > 0 ? "#F59E0B" : "#38BDF8" }}>{f1(b.diff)} dB {Math.abs(b.diff) <= b.tol ? "✓" : b.diff > 0 ? "over" : "under"}</span>
            </div>
          ))}
          <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>Against the {genre === "other" ? "commercial" : "genre"} curve (green zone = inside the standard). Level-matched on the mids.</p>
        </div>

        {prog.started && (
          <div className="mt-4 rounded-xl p-3" style={{ background: "var(--card)" }}>
            <p className="text-xs font-semibold mb-1">Since you started this step</p>
            <p className="font-mono text-sm">
              <span style={{ color: "var(--text-muted)" }}>{prog.started.score.toFixed(1)} → </span>
              <b style={{ color: scoreColor(r.score) }}>{r.score.toFixed(1)}</b>
              <span className="ml-2 text-xs" style={{ color: r.score - prog.started.score > 0.05 ? "#22C55E" : r.score - prog.started.score < -0.05 ? "#F87171" : "var(--text-muted)" }}>{f1(r.score - prog.started.score)}</span>
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-xs">
              {r.bands.map(b => { const d = b.mine - (prog.started!.bands[b.key] ?? b.mine); return <span key={b.key}>{b.label} <span className="font-mono" style={{ color: Math.abs(d) < 0.3 ? "var(--text-muted)" : "var(--text)" }}>{f1(d)} dB</span></span>; })}
            </div>
          </div>
        )}

        <div className="mt-4 grid md:grid-cols-2 gap-4">
          <div>
            <p className="text-sm font-bold mb-2">What to do</p>
            {r.fixes.length ? (
              <ol className="flex flex-col gap-2">
                {r.fixes.map((f, i) => (
                  <li key={i} className="text-sm flex gap-2"><span className="font-mono text-xs mt-0.5 w-5 h-5 shrink-0 rounded-full grid place-items-center" style={{ background: `${LIVE}22`, color: LIVE }}>{i + 1}</span><span>{f}</span></li>
                ))}
              </ol>
            ) : <p className="text-sm" style={{ color: "#22C55E" }}>Nothing to fix here — move on to the next step.</p>}
            {r.checks.length > 0 && (
              <ul className="mt-3 flex flex-col gap-1">
                {r.checks.map((c, i) => <li key={i} className="text-xs flex items-start gap-1.5">{c.ok ? <CheckCircle2 size={13} className="mt-0.5 shrink-0" style={{ color: "#22C55E" }} /> : <AlertTriangle size={13} className="mt-0.5 shrink-0" style={{ color: "#F59E0B" }} />}{c.text}</li>)}
              </ul>
            )}
          </div>
          <div className="flex flex-col gap-3">
            <div>
              <p className="text-sm font-bold mb-2 flex items-center gap-1.5"><Layers size={14} style={{ color: LIVE }} />Who lives here</p>
              {r.who.length ? r.who.map(w => (
                <div key={w.name} className="flex items-center gap-2 text-xs mb-1">
                  <span className="w-28 truncate">{w.name}</span>
                  <span className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: "var(--card)" }}><span className="block h-full" style={{ width: `${w.share}%`, background: w.home ? LIVE : "#F59E0B" }} /></span>
                  <span className="font-mono w-10 text-right">{w.share}%</span>
                </div>
              )) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>Capture your instruments in the Instruments tab to see which ones fill this region.</p>}
              {r.who.some(w => !w.home) && <p className="text-[10px] mt-1" style={{ color: "#F59E0B" }}>Orange = doesn&rsquo;t need this region.</p>}
            </div>
            {r.systems.length > 0 && (
              <div>
                <p className="text-sm font-bold mb-1">On playback systems</p>
                {r.systems.map(s => <p key={s.id} className="text-xs mb-1"><b style={{ color: s.color }}>{s.label}:</b> {s.note}</p>)}
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {!prog.started
            ? <button onClick={start} className="h-10 px-4 rounded-xl text-sm font-bold flex items-center gap-2" style={{ background: LIVE, color: "#032024" }}><Play size={14} />Start this step (keep the &ldquo;before&rdquo;)</button>
            : <button onClick={start} className="h-10 px-3 rounded-xl text-sm font-semibold border flex items-center gap-2" style={{ borderColor: "var(--border)" }}><RotateCcw size={13} />Reset before</button>}
          <button onClick={done} className="h-10 px-4 rounded-xl text-sm font-bold flex items-center gap-2 border" style={{ borderColor: LIVE, color: LIVE }}><CheckCircle2 size={14} />{idx < STEPS.length - 1 ? `Done — next: ${STEPS[idx + 1].label}` : "Done — finish"}<ChevronRight size={14} /></button>
        </div>
        <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>After each change, play the part you changed — the whole-song reading updates those seconds and this step re-scores.</p>
      </section>

      {allDone && (
        <section className="rounded-2xl p-4 sm:p-5" style={card}>
          <p className="text-sm font-bold mb-2 flex items-center gap-2"><CheckCircle2 size={15} style={{ color: "#22C55E" }} />All six steps done</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {STEPS.map((s, i) => { const p = wf.steps[s.id]!; return (
              <div key={s.id} className="rounded-lg px-2.5 py-2" style={{ background: "var(--card)" }}>
                <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>{s.label}</p>
                <p className="font-mono text-sm"><span style={{ color: "var(--text-muted)" }}>{p.started?.score.toFixed(1) ?? "—"} → </span><b style={{ color: scoreColor(results[i].score) }}>{results[i].score.toFixed(1)}</b></p>
              </div>); })}
          </div>
        </section>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Instrument check
// ═════════════════════════════════════════════════════════════════════════════
export function InstrumentCheck({ an, st, genre, session, captures, onCaptures }: {
  an: LiveAnalyser; st: LiveState; genre: string; session: string; captures: InstrumentCapture[]; onCaptures: (c: InstrumentCapture[]) => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<InstrumentId | "auto">("auto");
  const [redo, setRedo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // solo = the part is soloed in the DAW; mix = play the full mix and pick the part out in the browser
  const [mode, setModeS] = useState<"solo" | "mix">(() => { try { return localStorage.getItem(MODE_KEY) === "mix" ? "mix" : "solo"; } catch { return "solo"; } });
  const setMode = (m: "solo" | "mix") => { setModeS(m); try { localStorage.setItem(MODE_KEY, m); } catch { /* */ } };
  const [work, setWork] = useState<PickProgress | null>(null);
  const finishing = useRef(false);
  const cap = st.capture;
  const songV = st.song.now?.t ?? 0;
  const mix = useMemo(() => an.mixBands(), [an, songV]); // eslint-disable-line react-hooks/exhaustive-deps

  // soloing parts must not be written into the song map while this view is open
  useEffect(() => { an.setSongHold(true); return () => an.setSongHold(false); }, [an]);

  const begin = (again?: InstrumentCapture) => {
    setErr(null);
    const m = again ? (again.from === "mix" ? "mix" : "solo") : mode;
    if (again) { setRedo(again.id); setName(again.name); setType(again.type); setMode(m); } else setRedo(null);
    if (m === "mix" && !again && type === "auto") { setErr("Pick the instrument first — the page needs to know what to pull out of the mix."); return; }
    finishing.current = false;
    an.startCapture(m === "mix");
  };
  const finish = async () => {
    if (finishing.current) return;
    finishing.current = true;
    const picking = mode === "mix";
    const raw = an.stopCapture();
    const rec = picking ? await an.takeRecording() : null;
    let res = raw;
    let picked: string | undefined, unsure: BandKey[] | undefined;
    if (picking) {
      if (!raw || !rec) { setErr("Too little audio — play at least 8 seconds of the song where the instrument plays."); return; }
      const t = type as InstrumentId;
      try {
        setWork({ stage: "separate", pct: 0, text: "Starting…" });
        const { pickOut } = await import("@/intelligence/compare/pickOut");
        const out = await pickOut(t, rec.left, rec.right, rec.sr, setWork);
        res = await an.measureAudio(out.left, out.right, out.sr);
        picked = out.label + (out.hits ? ` (${out.hits} hits)` : ""); unsure = out.unsure;
        if (!res) throw new Error("Too little of it in what you played — play a part where it's clearly there.");
      } catch (e) { setWork(null); setErr(e instanceof Error ? e.message : String(e)); return; }
      setWork(null);
    }
    if (!res) { setErr("Too little audio — solo the instrument in your DAW, press play, and capture at least 3 seconds."); return; }
    const p = res.profile;
    const base = { share: p.bands, crest: Math.round(p.crest * 10) / 10, width: Math.round(Math.max(-60, p.width) * 10) / 10 };
    const det = type === "auto" ? detectInstrument(name, base) : null;
    const prev = redo ? captures.find(c => c.id === redo) : undefined;
    const c: InstrumentCapture = {
      id: prev?.id ?? `${Date.now()}`, name: name.trim(), type: det ? det.type : (type as InstrumentId), detected: det ? det.by : "manual",
      t: Date.now(), seconds: res.seconds, bands: res.bands, ...base, lowMonoOk: p.lowMonoOk, loudness: Math.round(res.loudness * 10) / 10, truePeak: Math.round(p.truePeak * 10) / 10,
      notSolo: picking ? undefined : soloCheck({ bands: res.bands, loudness: res.loudness }, mix)?.notSolo || undefined,
      from: picking ? "mix" : "solo", ...(picked ? { picked } : {}), ...(unsure?.length ? { unsure } : {}),
      ...(prev ? { before: (({ before: _b, id: _i, ...rest }) => { void _b; void _i; return rest; })(prev) } : {}),
    };
    onCaptures(prev ? captures.map(x => (x.id === prev.id ? c : x)) : [...captures, c]);
    setRedo(null); setName("");
    if (c.notSolo) setErr("That sounded like your whole mix, not one instrument — solo just that track in your DAW and capture again.");
  };
  // stop on its own after 20 s of audio
  useEffect(() => { if (cap?.active && cap.seconds >= 20) void finish(); }); // eslint-disable-line react-hooks/set-state-in-effect

  const pairs = useMemo(() => maskingPairs(captures), [captures]);
  const field = "w-full px-3 py-2 rounded-lg border text-sm";
  const fs = { borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" };

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl p-4 sm:p-5" style={{ ...card, borderColor: `${LIVE}66` }}>
        <h2 className="text-base font-bold flex items-center gap-2"><Mic2 size={16} style={{ color: LIVE }} />Instrument check</h2>
        <p className="text-xs mt-1 mb-3" style={{ color: "var(--text-muted)" }}>
          Measure one instrument: whether it&rsquo;s a good sound for the job, what it&rsquo;s lacking or overpowering, and how it sits in the full mix.
        </p>
        <div className="grid sm:grid-cols-2 gap-2 mb-3" role="radiogroup" aria-label="How to capture">
          {([["solo", Mic2, "Solo it in your DAW", "Exact. Solo the track (S in Pro Tools), press Capture, play 5–15 s."],
             ["mix", Wand2, "Pick it out of the full mix", "No soloing. Choose the instrument, play 10–20 s of the full song — the stem engine pulls it out on this computer. Close, not exact."]] as const).map(([m, Icon, t, d]) => (
            <button key={m} role="radio" aria-checked={mode === m} disabled={!!cap || !!work || (m === "mix" && !an.canRecord && st.status !== "idle")} onClick={() => setMode(m)}
              className="text-left rounded-xl px-3 py-2 border disabled:opacity-50" style={{ borderColor: mode === m ? LIVE : "var(--border)", background: mode === m ? `${LIVE}14` : "var(--card)" }}>
              <span className="text-sm font-semibold flex items-center gap-1.5" style={{ color: mode === m ? LIVE : "var(--text)" }}><Icon size={14} />{t}</span>
              <span className="block text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>{d}</span>
            </button>
          ))}
        </div>
        <p className="text-[11px] mb-3 flex items-start gap-1.5 rounded-lg px-2.5 py-1.5" style={{ background: "#F59E0B14", color: "#F59E0B" }}><Info size={12} className="mt-0.5 shrink-0" />While this tab is open the whole-song map is paused, so soloed parts don&rsquo;t overwrite it. Un-solo before you go back.</p>
        <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
          <label className="text-xs" style={{ color: "var(--text-muted)" }}>Track name in your DAW (optional — helps detection)
            <input value={name} onChange={e => setName(e.target.value)} disabled={!!cap} placeholder="e.g. Kick, 808, Lead Vox" className={`${field} mt-1`} style={fs} />
          </label>
          <label className="text-xs" style={{ color: "var(--text-muted)" }}>Instrument
            <select value={type} onChange={e => setType(e.target.value as InstrumentId | "auto")} disabled={!!cap} className={`${field} mt-1`} style={fs}>
              {mode === "solo" && <option value="auto">Detect automatically</option>}
              {mode === "mix" && type === "auto" && <option value="auto" disabled>Choose the instrument…</option>}
              {INSTRUMENTS.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}
            </select>
          </label>
          {!cap
            ? <button onClick={() => begin()} disabled={(st.status !== "listening" && st.status !== "silent") || !!work || (mode === "mix" && type === "auto")} className="h-10 px-4 rounded-xl text-sm font-bold flex items-center gap-2 disabled:opacity-40" style={{ background: LIVE, color: "#032024" }}><Play size={14} />Capture</button>
            : <button onClick={() => void finish()} disabled={cap.seconds < (mode === "mix" ? 8 : 3)} className="h-10 px-4 rounded-xl text-sm font-bold flex items-center gap-2 disabled:opacity-50" style={{ background: "#EF4444", color: "#fff" }}><Square size={13} />Stop &amp; analyse · {cap.seconds.toFixed(1)} s</button>}
        </div>
        {cap && <p className="text-xs mt-2" style={{ color: LIVE }}>Capturing{redo ? " again (after your fix)" : ""} — {mode === "mix" ? `play the full song where the ${instrumentById(type === "auto" ? "kick" : type).label.toLowerCase()} plays` : "play the soloed part"}. {cap.seconds < (mode === "mix" ? 8 : 3) ? `Need at least ${mode === "mix" ? 8 : 3} s of audio.` : "Stop any time; it stops itself at 20 s."}</p>}
        {work && (
          <div className="mt-2">
            <p className="text-xs flex items-center gap-1.5" style={{ color: LIVE }}><Loader2 size={13} className="animate-spin" />{work.text}{work.pct > 0 && work.pct < 100 ? ` ${work.pct}%` : ""}</p>
            <div className="h-1.5 rounded-full mt-1 overflow-hidden" style={{ background: "var(--border)" }}><div className="h-full rounded-full transition-all" style={{ width: `${work.stage === "measure" ? 100 : work.pct}%`, background: LIVE }} /></div>
          </div>
        )}
        {mode === "mix" && type !== "auto" && !cap && !work && <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>Will use the {PICK[type as InstrumentId].label}{PICK[type as InstrumentId].exact ? "" : " — a close reading, not as exact as soloing"}. Nothing is uploaded.</p>}
        {err && <p className="text-xs mt-2 flex items-center gap-1.5" style={{ color: "#F87171" }}><AlertTriangle size={13} />{err}</p>}
        {!mix && <p className="text-[11px] mt-2" style={{ color: "var(--text-muted)" }}>Record the song map (Whole song) first to also see how each instrument sits in the full mix.</p>}
      </section>

      {captures.map(c => <InstrumentCard key={c.id} c={c} genre={genre} mix={mix} busy={!!cap} onAgain={() => begin(c)} onDelete={() => onCaptures(captures.filter(x => x.id !== c.id))}
        onType={t => onCaptures(captures.map(x => (x.id === c.id ? { ...x, type: t, detected: "manual" } : x)))} />)}

      {captures.length >= 2 && (
        <section className="rounded-2xl p-4 sm:p-5" style={card}>
          <h3 className="text-base font-bold flex items-center gap-2 mb-2"><Swords size={16} style={{ color: "#F59E0B" }} />Who fights whom</h3>
          {pairs.length ? (
            <ul className="flex flex-col gap-2">
              {pairs.map((p, i) => (
                <li key={i} className="text-sm rounded-lg px-3 py-2" style={{ background: "var(--card)" }}>
                  <b>{p.a}</b> and <b>{p.b}</b> both fill <b>{p.label.toLowerCase()}</b> <span style={{ color: "var(--text-muted)" }}>({p.range})</span>
                  <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>{p.fix}</p>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm" style={{ color: "#22C55E" }}>No clashes between the captured instruments — each one has its own space.</p>}
        </section>
      )}
      <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>Captures are kept in this browser for session &ldquo;{session || "default"}&rdquo; — numbers only, no audio.</p>
    </div>
  );
}

function InstrumentCard({ c, genre, mix, busy, onAgain, onDelete, onType }: {
  c: InstrumentCapture; genre: string; mix: ReturnType<LiveAnalyser["mixBands"]>; busy: boolean; onAgain: () => void; onDelete: () => void; onType: (t: InstrumentId) => void;
}) {
  const r = analyseInstrument(c, genre, mix);
  const before = c.before ? analyseInstrument({ ...c.before, id: c.id }, genre, mix) : null;
  const sev = { high: "#EF4444", medium: "#F59E0B", low: "#38BDF8" };
  return (
    <section className="rounded-2xl p-4 sm:p-5" style={card}>
      <div className="flex flex-wrap items-start gap-4">
        {r.solo?.notSolo
          ? <div className="w-20 h-20 shrink-0 rounded-full grid place-items-center text-2xl font-bold" style={{ border: "10px solid #F59E0B55", color: "#F59E0B" }} aria-label="Can't rate">?</div>
          : <Ring value={r.score} small />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold truncate">{c.name || r.def.label}</h3>
            <select value={c.type} onChange={e => onType(e.target.value as InstrumentId)} className="px-2 py-1 rounded-lg border text-xs" style={{ borderColor: "var(--border)", backgroundColor: "var(--card)", color: "var(--text)" }} aria-label="Instrument type">
              {INSTRUMENTS.map(i => <option key={i.id} value={i.id}>{i.label}</option>)}
            </select>
            <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{c.detected === "name" ? "detected from the track name" : c.detected === "sound" ? "detected from the sound" : "set by you"} · {c.seconds.toFixed(0)} s captured{c.from === "mix" ? ` · picked out of the full mix (${c.picked ?? "stem"})` : ""}</span>
          </div>
          <p className="text-sm font-semibold mt-0.5" style={{ color: scoreColor(r.score) }}>{r.verdict}</p>
          {before && !r.solo?.notSolo && !before.solo?.notSolo && <p className="text-xs font-mono mt-0.5"><span style={{ color: "var(--text-muted)" }}>before your fix {before.score.toFixed(1)} → </span><b style={{ color: scoreColor(r.score) }}>{r.score.toFixed(1)}</b> <span style={{ color: r.score >= before.score ? "#22C55E" : "#F87171" }}>{f1(r.score - before.score)}</span></p>}
          <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
            Attack {c.crest.toFixed(1)} dB · {c.width <= -40 ? "mono" : `width ${c.width.toFixed(1)} dB`}{r.levelVsMix != null ? ` · ${r.levelVsMix > 0 ? "+" : ""}${r.levelVsMix} dB vs the mix (usual ≈ ${r.levelTarget} dB)` : ""}
          </p>
        </div>
        <div className="flex gap-1.5">
          <button onClick={onAgain} disabled={busy} className="h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40" style={{ borderColor: LIVE, color: LIVE }} title="After you change something, capture it again to compare"><RotateCcw size={12} />Capture again</button>
          <button onClick={onDelete} className="h-8 w-8 rounded-lg border grid place-items-center" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }} aria-label="Remove"><Trash2 size={13} /></button>
        </div>
      </div>

      {r.solo?.notSolo && (
        <p className="mt-3 text-xs flex items-start gap-1.5 rounded-lg px-3 py-2" style={{ background: "#F59E0B14", color: "#F59E0B" }}>
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />The tone chart and fixes are hidden: they would describe your whole mix, not this {r.def.label.toLowerCase()}.
        </p>
      )}
      {r.tone.length > 0 && !r.solo?.notSolo && (
        <div className="mt-4">
          <p className="text-xs font-semibold mb-1">Tone vs a typical {r.def.label.toLowerCase()} <span className="font-normal" style={{ color: "var(--text-muted)" }}>· ▲ over · ▼ lacking · teal = where it should speak{r.tone.some(t => t.status === "unsure") ? " · striped = not judged (other drums leak in)" : ""}</span></p>
          <div className="grid grid-cols-10 gap-1 items-center h-20" role="img" aria-label="Tone per band against a typical sound for this instrument">
            {r.tone.map(t => { const h = Math.min(48, Math.abs(t.diff) * 5); const col = t.status === "over" ? "#F59E0B" : t.status === "lacking" ? "#38BDF8" : "var(--border)"; if (t.status === "unsure") return (
              <div key={t.key} className="relative h-full rounded-sm" title={`${t.label} (${t.range}): not judged — other drums playing at the same moment leak in here`} style={{ background: "repeating-linear-gradient(135deg, var(--border) 0 3px, transparent 3px 7px)", opacity: 0.6 }} />
            ); return (
              <div key={t.key} className="relative h-full" title={`${t.label} (${t.range}): ${f1(t.diff)} dB — ${t.status}`}>
                <span className="absolute left-0 right-0 top-1/2 h-px" style={{ background: "var(--border)" }} />
                <span className="absolute left-[18%] right-[18%] rounded-sm" style={{ background: col, ...(t.diff >= 0 ? { bottom: "50%", height: `${Math.max(2, h)}%` } : { top: "50%", height: `${Math.max(2, h)}%` }) }} />
              </div>); })}
          </div>
          <div className="grid grid-cols-10 gap-1 text-[9px] text-center">
            {r.tone.map(t => <span key={t.key} className="truncate" style={{ color: t.home ? LIVE : "var(--text-muted)", fontWeight: t.home ? 700 : 400 }}>{["Sub", "Low", "Bass", "Lo-mid", "Body", "Mid", "Up-mid", "Pres", "Brill", "Air"][r.tone.indexOf(t)]}</span>)}
          </div>
        </div>
      )}

      <div className="mt-4 grid md:grid-cols-2 gap-4">
        <div>
          <p className="text-sm font-bold mb-2">{r.issues.length ? "What's wrong & how to fix it" : "Nothing to fix"}</p>
          <ul className="flex flex-col gap-2">
            {r.issues.map((i, k) => (
              <li key={k} className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--card)", borderLeft: `3px solid ${sev[i.severity]}` }}>
                <b>{i.title}</b>
                <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>{i.detail}</p>
                <p className="text-xs mt-1"><span style={{ color: LIVE }}>Fix:</span> {i.fix}</p>
              </li>
            ))}
          </ul>
        </div>
        <div>
          {r.good.length > 0 && (<><p className="text-sm font-bold mb-2">What&rsquo;s good</p><ul className="flex flex-col gap-1 mb-3">{r.good.map((g, k) => <li key={k} className="text-xs flex gap-1.5"><CheckCircle2 size={13} className="mt-0.5 shrink-0" style={{ color: "#22C55E" }} />{g}</li>)}</ul></>)}
          <p className="text-sm font-bold mb-1">Mixing-engine rules for a {r.def.label.toLowerCase()}</p>
          <ul className="text-xs flex flex-col gap-0.5" style={{ color: "var(--text-muted)" }}>
            <li>High-pass around {r.hints.hpfHz} Hz{r.hints.lpfHz ? `, low-pass around ${r.hints.lpfHz} Hz` : ""}</li>
            <li>{r.hints.centred ? "Keep it centred and mono in the low end" : r.hints.wide ? "Works best wide (130–150%)" : "Pan to make room for the lead"}</li>
            <li>Priority {r.hints.priority}/10 in the balance · usually ≈ {r.levelTarget} dB vs the full mix</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

const MODE_KEY = "nokashi-instrument-mode";

/** Captures per session, kept in localStorage. */
export function useCaptures(session: string): [InstrumentCapture[], (c: InstrumentCapture[]) => void] {
  const [caps, setCaps] = useState<InstrumentCapture[]>(() => loadCaptures(session));
  const [key, setKey] = useState(session);
  if (key !== session) { setKey(session); setCaps(loadCaptures(session)); }
  return [caps, (c: InstrumentCapture[]) => { setCaps(c); saveCaptures(session, c); }];
}
export { instrumentById };

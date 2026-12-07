"use client";
// NOKASHI Sessions — the pieces both pages share: timeline, the session detail (files,
// upload / link, revisions, notes, stage actions) and the "book a session" form.
// `controls` = the Studio Session Admin view (mark stages done, upload as the studio, nudge).
import { useRef, useState } from "react";
import { Check, Star, Upload, Link2, Download, Play, Pause, Loader2, Send, BellRing, CheckCircle2, X, Music2, FileText, CalendarDays, Archive as ArchiveIcon } from "lucide-react";
import { ArchiveDialog, FinishCard } from "./Archive";
import SessionDocs, { refreshDocs } from "@/components/docs/SessionDocs";
import { askPaid, askChoice } from "@/components/docs/askPaid";
import { inr } from "@/lib/studioDocs";
import { supabase } from "@/lib/supabase";
import { api } from "@/lib/music/client";
import {
  STAGES, FREE_REVISIONS, MAX_FILE_MB, SESSION_DAYS, PAYMENT_LABEL, stageOf, progressOf, stageDates, waitingOn, fmtDay, fmtSize,
  type Session, type SessionFile, type Availability,
} from "@/lib/studioSessions";

export const NS = "var(--ns)";          // module colour (lime; darker in the light theme)
export const NS_SOFT = "var(--ns-soft)";
export const ARTIST = "#00B7FF";
export const sessionsCss = `.ns-root{--ns:#A3E635;--ns-soft:rgba(163,230,53,.12);--ns-ink:#10200a}
.theme-light .ns-root{--ns:#4d7c0f;--ns-soft:rgba(101,163,13,.14);--ns-ink:#fff}`;

export { fmtSize };
const when = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export function Pill({ children, color }: { children: React.ReactNode; color: string }) {
  return <span className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full whitespace-nowrap" style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}>{children}</span>;
}
export function Bar({ pct, h = 8 }: { pct: number; h?: number }) {
  return <div className="rounded-full overflow-hidden" style={{ height: h, background: "var(--card)" }}><div className="h-full rounded-full" style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${NS}, color-mix(in srgb, ${NS} 55%, white))` }} /></div>;
}
export function StatusPill({ s }: { s: Session }) {
  const p = progressOf(s), w = waitingOn(s);
  if (s.status === "delivered") return <Pill color="#22C55E">Delivered</Pill>;
  if (s.status === "cancelled") return <Pill color="#6B7280">Cancelled</Pill>;
  if (s.status === "archived") return <Pill color="#9ab3ae">Archived</Pill>;
  if (p.notStarted) return <Pill color="#F0A500">Starts {fmtDay(s.start_at, { day: "numeric", month: "short" })}</Pill>;
  if (p.late) return <Pill color="#EF4444">Overdue</Pill>;
  return w === "artist" ? <Pill color={ARTIST}>Artist&apos;s turn</Pill> : <Pill color={NS}>In production</Pill>;
}

/** Who archived it: the artist (cleared it from their list), the admin (backed up + removed from storage), or both. */
export function ArchivedBy({ s }: { s: Session }) {
  const d = (x: string | null | undefined) => x ? new Date(x).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "";
  const byArtist = !!s.user_closed_at, byAdmin = s.status === "archived";
  if (byArtist && byAdmin) return <Pill color="#9ab3ae">Archived · artist & admin</Pill>;
  if (byArtist) return <span title={`The artist archived it from their list on ${d(s.user_closed_at)} — archive it to back it up and free storage`}><Pill color={ARTIST}>Artist archived · {d(s.user_closed_at)}</Pill></span>;
  if (byAdmin) return <Pill color="#9ab3ae">Admin archived · {d(s.archived_at)}</Pill>;
  return null;
}

export function PaymentPill({ s }: { s: Session }) {
  const pay = s.payment ?? "pending";
  return <Pill color={pay === "paid" ? "#22C55E" : pay === "waived" ? "#9ab3ae" : "#F0A500"}>{PAYMENT_LABEL[pay]}</Pill>;
}

export function Timeline({ s }: { s: Session }) {
  return (
    <div className="mt-4 overflow-x-auto pb-1">
      <div className="grid min-w-[760px]" style={{ gridTemplateColumns: `repeat(${STAGES.length}, minmax(0,1fr))` }}>
        {STAGES.map((st, i) => {
          const done = s.status === "delivered" || st.n < s.stage, now = s.status === "active" && st.n === s.stage;
          const d = stageDates(s, st);
          return (
            <div key={st.n} className="relative text-center px-1">
              {i < STAGES.length - 1 && <span className="absolute top-[15px] h-[2px] left-[calc(50%+15px)] right-[calc(-50%+15px)]" style={{ background: done ? NS : "var(--border)" }} />}
              <span className="relative z-10 mx-auto w-[30px] h-[30px] rounded-full grid place-items-center text-[12px] font-extrabold border-2"
                style={done ? { background: NS, borderColor: NS, color: "var(--ns-ink)" } : now ? { borderColor: NS, color: NS, boxShadow: `0 0 0 5px ${NS_SOFT}`, background: "var(--surface)" } : { borderColor: "var(--border)", color: "var(--text-muted)", background: "var(--surface)" }}>
                {done ? <Check size={14} strokeWidth={3} /> : st.n === 9 ? <Star size={13} /> : st.n}
              </span>
              <p className="text-[11.5px] font-semibold mt-2 leading-tight">{st.title}</p>
              <span className="inline-block mt-1 text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-px rounded" style={st.who === "artist" ? { color: ARTIST, background: "rgba(0,183,255,.12)" } : { color: NS, background: NS_SOFT }}>{st.who === "artist" ? "Artist" : "Studio"}</span>
              <p className="text-[10px] mt-0.5" style={{ color: now ? NS : "var(--text-muted)" }}>
                {st.days[0] === st.days[1] ? `Day ${st.days[0]}` : `Days ${st.days[0]}–${st.days[1]}`}{now ? " · now" : ""}<br />{fmtDay(d.to, { day: "numeric", month: "short" })}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FileRow({ f, s, onPlay, playing }: { f: SessionFile; s: Session; onPlay: (f: SessionFile) => void; playing: boolean }) {
  const [busy, setBusy] = useState(false);
  const audio = /\.(wav|mp3|m4a|aac|flac|ogg|aif|aiff)$/i.test(f.name) && !!f.path && !f.archived;
  const download = async () => {
    setBusy(true);
    try {
      const r = await api<{ url: string; link?: boolean }>("/api/sessions", { method: "POST", body: JSON.stringify({ action: "fileUrl", sessionId: s.id, fileId: f.id, download: true }) });
      if (r.link) window.open(r.url, "_blank", "noopener"); else { const a = document.createElement("a"); a.href = r.url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); }
    } catch (e) { alert((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl border" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
      <span className="w-8 h-8 rounded-lg grid place-items-center shrink-0" style={f.from_studio ? { background: NS_SOFT, color: NS } : { background: "rgba(0,183,255,.12)", color: ARTIST }}>
        {f.url ? <Link2 size={15} /> : audio ? <Music2 size={15} /> : <FileText size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold truncate">{f.name}</p>
        <p className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>Stage {f.stage} · {stageOf(f.stage).title}{f.size ? ` · ${fmtSize(f.size)}` : ""}{f.url ? " · link" : ""} · {when(f.created_at)}</p>
      </div>
      {f.archived && <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full" style={{ color: "#9ab3ae", background: "rgba(154,179,174,.14)" }} title="In the backup ZIP — restore it from Archive">Archived</span>}
      {audio && <button onClick={() => onPlay(f)} className="h-8 px-2.5 rounded-md border text-[12px] font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)" }} aria-label={playing ? "Pause" : "Play"}>{playing ? <Pause size={13} /> : <Play size={13} />}<span className="hidden sm:inline">{playing ? "Pause" : "Play"}</span></button>}
      {!f.archived && <button onClick={download} disabled={busy} className="h-8 px-2.5 rounded-md border text-[12px] font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)" }} aria-label={f.url ? "Open link" : "Download"}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : f.url ? <Link2 size={13} /> : <Download size={13} />}<span className="hidden sm:inline">{f.url ? "Open" : "Download"}</span>
      </button>}
    </div>
  );
}

/** Upload a file (≤ 50 MB, into the artist's folder) or add a link, for a stage. */
function Uploader({ s, stage, asStudio, onDone }: { s: Session; stage: number; asStudio: boolean; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState(""), [busy, setBusy] = useState(""), [err, setErr] = useState(""), [over, setOver] = useState(false);
  const send = async (files: FileList | File[]) => {
    setErr("");
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE_MB * 1024 * 1024) { setErr(`${file.name} is ${fmtSize(file.size)} — files over ${MAX_FILE_MB} MB need a link (Google Drive, WeTransfer or Dropbox).`); continue; }
      setBusy(`Uploading ${file.name}…`);
      const safe = file.name.replace(/[^\w.\- ()]+/g, "_").slice(-120);
      const path = `${s.user_id}/sessions/${s.id}/${asStudio ? "studio-" : ""}${Date.now()}-${safe}`;
      const { error } = await supabase.storage.from("project-files").upload(path, file, { contentType: file.type || undefined });
      if (error) { setErr(`${file.name}: ${error.message}`); continue; }
      try { await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: "file", sessionId: s.id, stage, name: file.name, path, size: file.size, asStudio }) }); }
      catch (e) { setErr((e as Error).message); }
    }
    setBusy(""); onDone();
  };
  const addLink = async () => {
    if (!/^https:\/\//i.test(link.trim())) { setErr("Paste a full https:// link"); return; }
    setBusy("Adding link…"); setErr("");
    try {
      const host = new URL(link.trim()).host.replace(/^www\./, "");
      await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: "file", sessionId: s.id, stage, name: `Link · ${host}`, url: link.trim(), asStudio }) });
      setLink(""); onDone();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };
  return (
    <div className="mt-3">
      <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) void send(e.dataTransfer.files); }}
        onClick={() => input.current?.click()} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter") input.current?.click(); }}
        className="rounded-xl border-[1.5px] border-dashed p-4 text-center cursor-pointer" style={{ borderColor: over ? NS : `color-mix(in srgb, ${NS} 45%, transparent)`, background: over ? NS_SOFT : "color-mix(in srgb, var(--ns) 4%, transparent)" }}>
        <input ref={input} type="file" multiple className="hidden" onChange={e => { if (e.target.files?.length) void send(e.target.files); e.target.value = ""; }} />
        {busy ? <p className="text-sm flex items-center justify-center gap-2"><Loader2 size={15} className="animate-spin" />{busy}</p> : <>
          <p className="text-sm font-semibold flex items-center justify-center gap-2"><Upload size={15} style={{ color: NS }} />Drop files or tap to choose</p>
          <p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>For stage {stage} · {stageOf(stage).title} · up to {MAX_FILE_MB} MB each — bigger files: paste a link below</p>
        </>}
      </div>
      <div className="flex gap-2 mt-2">
        <input value={link} onChange={e => setLink(e.target.value)} placeholder="https://drive.google.com/… or wetransfer.com/…" className="flex-1 min-w-0 h-9 px-3 rounded-md border bg-transparent text-sm" style={{ borderColor: "var(--border)" }} aria-label="File link" />
        <button onClick={addLink} disabled={!link.trim() || !!busy} className="h-9 px-3 rounded-md border text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50" style={{ borderColor: "var(--border)" }}><Link2 size={14} />Add link</button>
      </div>
      {err && <p className="text-xs mt-2" style={{ color: "#EF4444" }}>{err}</p>}
    </div>
  );
}

export function SessionDetail({ s, controls, canArchive, viewerId, onChanged, onGone }: { s: Session; controls: boolean; canArchive?: boolean; viewerId: string | null; onChanged: () => void; onGone?: () => void }) {
  const [archiving, setArchiving] = useState(false);
  const p = progressOf(s), st = stageOf(s.stage), owner = s.user_id === viewerId;
  const artistTurn = s.status === "active" && st.who === "artist";
  const canAct = controls || (owner && artistTurn);
  const [note, setNote] = useState(""), [rev, setRev] = useState(""), [busy, setBusy] = useState(""), [err, setErr] = useState("");
  const [playing, setPlaying] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const studioFiles = s.files.filter(f => f.from_studio), artistFiles = s.files.filter(f => !f.from_studio);

  const post = async (body: Record<string, unknown>, label: string) => {
    setBusy(label); setErr("");
    try { await api("/api/sessions", { method: "POST", body: JSON.stringify({ sessionId: s.id, asStudio: controls, ...body }) }); onChanged(); return true; }
    catch (e) { setErr((e as Error).message); return false; } finally { setBusy(""); }
  };
  // one payment move here → the bill, the client's Billing, Clients and the Ledger all follow (server keeps them in step)
  const setPayment = async (v: "pending" | "paid" | "waived") => {
    if (v === (s.payment ?? "pending") || busy) return;
    setBusy("pay"); setErr("");
    try {
      const { invoices: bills } = await api<{ invoices: { id: string; number: string; status: string; total: number; waived?: boolean }[] }>("/api/sessions", { method: "POST", body: JSON.stringify({ sessionId: s.id, action: "payment", value: v, dryRun: true }) });
      const open = bills.filter(x => x.status === "issued"), paid = bills.filter(x => x.status === "paid");
      const list = (xs: typeof bills) => xs.map(x => `${x.number} (${inr(x.total)})`).join(", ");
      let extra: Record<string, unknown> = {};
      if (v === "paid") {
        if (!bills.length) {
          const c = await askChoice("No invoice for this track yet", `${s.code} · ${s.title} has no bill. Generate the invoice with the actual amount first — once it's marked paid, this track, the client's Billing and the Ledger all update together.`,
            [{ key: "without", label: "Mark paid without a bill" }, { key: "gen", label: "Generate invoice", primary: true }]);
          if (c === "gen") { window.location.assign(`/projects/sessions/clients?user=${encodeURIComponent(s.user_id)}&new=invoice&session=${encodeURIComponent(s.id)}`); return; }
          if (c !== "without") return;
          extra = { withoutInvoice: true };
        } else if (open.length) {
          const p = await askPaid(`${s.code} · ${s.title} — payment received`, `Bill ${list(open)}`);
          if (!p) return;
          extra = p;
        }
      }
      if (v === "waived") {
        const paidReal = paid.filter(x => !(x as { waived?: boolean }).waived);
        if (paidReal.length) { setErr(`${list(paidReal)} is already paid — undo paid on the bill first.`); return; }
        if (open.length) {
          const c = await askChoice("No charge for this track?",
            `${list(open)} is still open. Settle it at ₹0 to keep the same bill number in the sequence (it shows “No charge” to the client and in the Ledger), or void it.`,
            [{ key: "void", label: "Void the bill", danger: true }, { key: "settle", label: "Settle at ₹0", primary: true }]);
          if (c === "settle") extra = { settleInvoices: true };
          else if (c === "void") extra = { voidInvoices: true };
          else return;
        }
      }
      if (v === "pending" && paid.length) {
        const c = await askChoice("Set back to pending?", `${list(paid)} goes back to pending and its income is removed from the Ledger.`, [{ key: "ok", label: "Set pending", danger: true }]);
        if (c !== "ok") return;
      }
      await api("/api/sessions", { method: "POST", body: JSON.stringify({ sessionId: s.id, action: "payment", value: v, ...extra }) });
      refreshDocs(); onChanged();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };
  const play = async (f: SessionFile) => {
    if (playing === f.id) { audioRef.current?.pause(); setPlaying(null); return; }
    try {
      const r = await api<{ url: string }>("/api/sessions", { method: "POST", body: JSON.stringify({ action: "fileUrl", sessionId: s.id, fileId: f.id }) });
      audioRef.current?.pause();
      const a = new Audio(r.url); audioRef.current = a; a.onended = () => setPlaying(null);
      await a.play(); setPlaying(f.id);
    } catch (e) { setErr((e as Error).message); }
  };
  const downloadAll = async () => {
    for (const f of s.files.filter(x => x.path)) {
      try {
        const r = await api<{ url: string }>("/api/sessions", { method: "POST", body: JSON.stringify({ action: "fileUrl", sessionId: s.id, fileId: f.id, download: true }) });
        const a = document.createElement("a"); a.href = r.url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
        await new Promise(res => setTimeout(res, 700));
      } catch { /* next */ }
    }
  };
  const doing = s.status === "delivered" ? "Your final master is delivered. Download it below." : s.status === "cancelled" ? "This session was cancelled." : p.notStarted ? `Your session starts ${fmtDay(s.start_at)} — upload your scratch vocal any time before then.` : st.doing;

  return (
    <div className="flex flex-col gap-4">
      {/* header + progress + timeline */}
      <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl sm:text-2xl font-bold truncate">{s.title}</h2>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded" style={{ background: "var(--card)", color: "var(--text-muted)" }}>{s.code}</span>
              <StatusPill s={s} />
              <PaymentPill s={s} />
              {controls || canArchive ? <ArchivedBy s={s} /> : null}
            </div>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
              {s.artist && <><b style={{ color: "var(--text)" }}>{s.artist.name}</b> · </>}
              Starts {fmtDay(s.start_at)} · <b style={{ color: "var(--text)" }}>Due {fmtDay(s.due_at)}</b>
              {[s.genre, s.bpm ? `${s.bpm} BPM` : null, s.song_key].filter(Boolean).map(x => ` · ${x}`).join("")}
              {s.paused_days > 0 && ` · deadline moved ${s.paused_days} day${s.paused_days > 1 ? "s" : ""} (waiting on artist)`}
            </p>
          </div>
          {(controls || canArchive) && s.status !== "archived" && (
            <button onClick={() => setArchiving(true)} className="h-9 px-3 rounded-md border text-[12.5px] font-semibold flex items-center gap-1.5 self-start" style={{ borderColor: "var(--border)" }} title="Admin: download a ZIP backup, then remove the files from storage">
              <ArchiveIcon size={14} />Archive &amp; back up
            </button>
          )}
          <div className="ml-auto text-right">
            <p className="text-2xl font-extrabold">{s.status === "delivered" ? "100" : p.pct}%</p>
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>{s.status === "active" ? (p.notStarted ? `starts in ${-daysUntil(s.start_at)} days` : `Day ${p.day} of ${SESSION_DAYS} · ${p.late ? `${-p.left} days late` : `${p.left} days left`}`) : s.status}</p>
          </div>
        </div>
        <div className="mt-3"><Bar pct={s.status === "delivered" ? 100 : p.pct} h={10} /></div>
        <Timeline s={s} />
      </section>
      {archiving && <ArchiveDialog s={s} onClose={() => setArchiving(false)} onArchived={() => { setArchiving(false); (onGone ?? onChanged)(); }} />}
      {!controls && owner && (s.status === "delivered" || s.status === "cancelled") && !s.user_closed_at && <FinishCard s={s} asAdmin={!!(controls || canArchive)} onClosed={() => (onGone ?? onChanged)()} />}
      {owner && s.user_closed_at && s.status !== "archived" && (
        <p className="rounded-xl border px-4 py-3 text-sm flex items-center gap-2" style={{ borderColor: "var(--border)", background: "var(--surface)", color: "var(--text-muted)" }}>
          <Check size={15} style={{ color: NS }} />You archived this from your list on {new Date(s.user_closed_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}.
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-4 items-start">
        {/* files */}
        <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
          <div className="flex items-center gap-2 mb-2">
            <h3 className="font-bold">Files</h3>
            {controls && s.files.some(f => f.path) && <button onClick={downloadAll} className="ml-auto h-8 px-3 rounded-md border text-[12px] font-semibold flex items-center gap-1.5" style={{ borderColor: "var(--border)" }}><Download size={13} />Download all</button>}
            {!controls && <span className="ml-auto text-[11px]" style={{ color: "var(--text-muted)" }}>kept 30 days after delivery</span>}
          </div>
          <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] mt-2 mb-1.5" style={{ color: "var(--text-muted)" }}>From the studio</p>
          <div className="flex flex-col gap-1.5">{studioFiles.length ? studioFiles.map(f => <FileRow key={f.id} f={f} s={s} onPlay={play} playing={playing === f.id} />) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>Nothing yet — the guide track and masters will appear here.</p>}</div>
          <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] mt-4 mb-1.5" style={{ color: "var(--text-muted)" }}>From the artist</p>
          <div className="flex flex-col gap-1.5">{artistFiles.length ? artistFiles.map(f => <FileRow key={f.id} f={f} s={s} onPlay={play} playing={playing === f.id} />) : <p className="text-xs" style={{ color: "var(--text-muted)" }}>No files yet.</p>}</div>
          {s.status === "active" && (controls || owner) && <Uploader s={s} stage={s.stage} asStudio={controls} onDone={onChanged} />}
        </section>

        <div className="flex flex-col gap-4">
          {/* what's happening + actions */}
          <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "var(--surface)", borderColor: `color-mix(in srgb, ${artistTurn ? ARTIST : NS} 40%, transparent)` }}>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.16em]" style={{ color: artistTurn ? ARTIST : NS }}>{artistTurn && owner ? "Your turn" : "What's happening"}</p>
            <p className="text-[15px] font-bold mt-1.5">{s.status === "active" ? `Stage ${st.n} · ${st.title}` : s.status === "delivered" ? "Delivered" : "Closed"}</p>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>{artistTurn && (owner || controls) && st.artistTodo ? st.artistTodo : doing}</p>

            {canAct && s.status === "active" && (s.stage === 6 || s.stage === 8) && (owner && !controls) && (
              <textarea value={rev} onChange={e => setRev(e.target.value)} rows={4} placeholder="e.g. 0:45 vocals a little louder · less reverb on the chorus · bass too heavy at 2:10"
                className="w-full mt-3 p-3 rounded-lg border bg-transparent text-sm" style={{ borderColor: "var(--border)" }} aria-label="Revision notes" />
            )}
            {canAct && s.status === "active" && (
              <div className="flex flex-wrap gap-2 mt-3">
                {controls ? (
                  <button onClick={() => post({ action: "advance" }, "advance")} disabled={!!busy} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-60" style={{ background: NS, color: "var(--ns-ink)" }}>
                    {busy === "advance" ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={15} />}{s.stage === 9 ? "Deliver final master & notify" : `Mark “${st.title}” done & notify`}
                  </button>
                ) : (s.stage === 6 || s.stage === 8) ? <>
                  <button onClick={async () => { if (await post({ action: "advance", notes: rev }, "advance")) setRev(""); }} disabled={!!busy || !rev.trim()} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-50" style={{ background: ARTIST, color: "#00131c" }}>
                    {busy === "advance" ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}Send revision {s.stage === 6 ? 1 : 2} notes
                  </button>
                  <button onClick={() => { if (window.confirm("Approve this master as final? The studio will prepare your final master.")) void post({ action: "advance", approve: true }, "approve"); }} disabled={!!busy} className="h-9 px-4 rounded-md border text-sm font-semibold flex items-center gap-1.5" style={{ borderColor: "var(--border)" }}>
                    <Check size={14} />Approve as it is
                  </button>
                </> : (
                  <button onClick={() => post({ action: "advance" }, "advance")} disabled={!!busy} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-60" style={{ background: ARTIST, color: "#00131c" }}>
                    {busy === "advance" ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}Send to studio
                  </button>
                )}
                {controls && artistTurn && <button onClick={() => post({ action: "nudge" }, "nudge")} disabled={!!busy} className="h-9 px-3 rounded-md border text-sm font-semibold flex items-center gap-1.5" style={{ borderColor: "var(--border)" }}><BellRing size={14} />Nudge artist</button>}
              </div>
            )}
            {controls ? (
              <div className="flex items-center gap-2 mt-3 text-[12px]">
                <span style={{ color: "var(--text-muted)" }}>Payment</span>
                {(["pending", "paid", "waived"] as const).map(v => (
                  <button key={v} onClick={() => void setPayment(v)} disabled={!!busy} aria-pressed={(s.payment ?? "pending") === v}
                    className="h-7 px-2.5 rounded-md border text-[11.5px] font-semibold" style={(s.payment ?? "pending") === v ? { borderColor: NS, color: NS, background: NS_SOFT } : { borderColor: "var(--border)", color: "var(--text-muted)" }}>
                    {PAYMENT_LABEL[v]}
                  </button>
                ))}
              </div>
            ) : (s.payment ?? "pending") === "pending" && s.status === "active" ? (
              <p className="text-[11.5px] mt-3" style={{ color: "var(--text-muted)" }}>Studio sessions are charged separately from your plan — the studio will share the price with you.</p>
            ) : null}
            {s.status === "active" && STAGES[s.stage] && <p className="text-[11.5px] mt-3 pt-3 border-t" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>Next: <b style={{ color: "var(--text)" }}>{STAGES[s.stage].title}</b> · by {fmtDay(stageDates(s, STAGES[s.stage]).to)}</p>}
            {err && <p className="text-xs mt-2" style={{ color: "#EF4444" }}>{err}</p>}
          </section>

          {/* this track's agreement and invoice, to download (the admin also sees drafts) */}
          <SessionDocs s={s} admin={!!(controls || canArchive)} />

          {/* revisions */}
          <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
            <div className="flex items-center"><h3 className="font-bold">Revisions</h3><span className="ml-auto text-[11.5px]" style={{ color: "var(--text-muted)" }}>{FREE_REVISIONS} free included</span></div>
            <div className="flex items-center gap-2.5 mt-3">
              {Array.from({ length: FREE_REVISIONS }, (_, i) => (
                <span key={i} className="w-9 h-9 rounded-full grid place-items-center font-extrabold text-sm border-2" style={i < s.revisions_used ? { borderColor: "#F0A500", color: "#F0A500", background: "rgba(240,165,0,.1)" } : { borderColor: "var(--border)", borderStyle: "dashed", color: "var(--text-muted)" }}>{i + 1}</span>
              ))}
              <p className="text-[12px] ml-1.5" style={{ color: "var(--text-muted)" }}>{s.revisions_used} of {FREE_REVISIONS} used<br />Extra revisions on request</p>
            </div>
          </section>

          {/* brief + notes */}
          <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
            <h3 className="font-bold">Brief & notes</h3>
            {(s.brief || s.reference_url) && (
              <div className="rounded-xl border p-3 mt-2 text-[12.5px] whitespace-pre-wrap" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
                {s.brief}{s.reference_url && <><br /><a href={s.reference_url} target="_blank" rel="noreferrer noopener" className="underline" style={{ color: ARTIST }}>Reference song</a></>}
              </div>
            )}
            <div className="flex flex-col gap-1.5 mt-2 max-h-72 overflow-y-auto">
              {s.notes.map(n => (
                <div key={n.id} className="rounded-xl border p-3 text-[12.5px] whitespace-pre-wrap" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
                  <b style={{ color: n.from_studio ? NS : ARTIST }}>{n.from_studio ? "Studio" : s.artist?.name ?? (owner ? "You" : "Artist")}</b> <span style={{ color: "var(--text-muted)" }}>· {when(n.created_at)}</span><br />{n.body}
                </div>
              ))}
            </div>
            {s.status !== "cancelled" && (
              <div className="flex gap-2 mt-2">
                <input value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && note.trim()) void post({ action: "note", body: note }, "note").then(ok => ok && setNote("")); }}
                  placeholder={controls ? "Write to the artist…" : "Write a note to the studio…"} className="flex-1 min-w-0 h-9 px-3 rounded-md border bg-transparent text-sm" style={{ borderColor: "var(--border)" }} aria-label="Note" />
                <button onClick={async () => { if (await post({ action: "note", body: note }, "note")) setNote(""); }} disabled={!note.trim() || !!busy} className="h-9 w-9 grid place-items-center rounded-md disabled:opacity-40" style={{ background: NS, color: "var(--ns-ink)" }} aria-label="Send note"><Send size={14} /></button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
const daysUntil = (d: string) => -Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) + "T00:00:00Z")) / 86400000);

export function BookDialog({ avail, onClose, onBooked }: { avail: Availability | null; onClose: () => void; onBooked: (id: string) => void }) {
  const [f, setF] = useState({ title: "", genre: "", bpm: "", key: "", brief: "", reference_url: "" });
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF(v => ({ ...v, [k]: e.target.value }));
  const book = async () => {
    setBusy(true); setErr("");
    try { const r = await api<{ id: string }>("/api/sessions", { method: "POST", body: JSON.stringify({ action: "book", ...f }) }); onBooked(r.id); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const field = "w-full h-10 px-3 rounded-md border bg-transparent text-sm";
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center p-4" style={{ background: "rgba(0,0,0,.55)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Book a studio session" className="ns-root w-full max-w-lg rounded-2xl border p-5 max-h-[90vh] overflow-y-auto" style={{ background: "var(--surface)", borderColor: "var(--border)" }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center"><h2 className="text-lg font-bold">Book a studio session</h2><button onClick={onClose} className="ml-auto w-8 h-8 grid place-items-center rounded-md border" style={{ borderColor: "var(--border)" }} aria-label="Close"><X size={15} /></button></div>
        {avail && <p className="text-sm mt-2 flex items-center gap-2 rounded-lg p-2.5" style={{ background: NS_SOFT }}><CalendarDays size={15} style={{ color: NS }} />Starts <b>{fmtDay(avail.nextFree)}</b> · final master by <b>{fmtDay(avail.nextDue)}</b></p>}
        <div className="grid gap-3 mt-4">
          <label className="text-xs font-semibold" style={{ color: "var(--text-muted)" }}>Song name *<input value={f.title} onChange={set("title")} className={field + " mt-1"} style={{ borderColor: "var(--border)", color: "var(--text)" }} maxLength={120} /></label>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs font-semibold" style={{ color: "var(--text-muted)" }}>Genre<input value={f.genre} onChange={set("genre")} placeholder="Hindi pop" className={field + " mt-1"} style={{ borderColor: "var(--border)", color: "var(--text)" }} /></label>
            <label className="text-xs font-semibold" style={{ color: "var(--text-muted)" }}>Tempo (BPM)<input value={f.bpm} onChange={set("bpm")} inputMode="numeric" placeholder="98" className={field + " mt-1"} style={{ borderColor: "var(--border)", color: "var(--text)" }} /></label>
            <label className="text-xs font-semibold" style={{ color: "var(--text-muted)" }}>Key<input value={f.key} onChange={set("key")} placeholder="C# minor" className={field + " mt-1"} style={{ borderColor: "var(--border)", color: "var(--text)" }} /></label>
          </div>
          <label className="text-xs font-semibold" style={{ color: "var(--text-muted)" }}>Brief — the feel, the story, lyrics or anything we should know
            <textarea value={f.brief} onChange={set("brief")} rows={4} className="w-full mt-1 p-3 rounded-md border bg-transparent text-sm" style={{ borderColor: "var(--border)", color: "var(--text)" }} maxLength={4000} /></label>
          <label className="text-xs font-semibold" style={{ color: "var(--text-muted)" }}>Reference song link (YouTube / Spotify)<input value={f.reference_url} onChange={set("reference_url")} placeholder="https://…" className={field + " mt-1"} style={{ borderColor: "var(--border)", color: "var(--text)" }} /></label>
        </div>
        <p className="text-[11.5px] mt-3" style={{ color: "var(--text-muted)" }}>{`${SESSION_DAYS} days from start to final master · ${FREE_REVISIONS} free revisions · `}if you&apos;re late on your stage, the deadline moves by those days.
          Open to every plan — studio sessions are charged separately, and the studio will share the price with you.</p>
        {err && <p className="text-xs mt-2" style={{ color: "#EF4444" }}>{err}</p>}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="h-9 px-4 rounded-md border text-sm font-semibold" style={{ borderColor: "var(--border)" }}>Cancel</button>
          <button onClick={book} disabled={busy || !f.title.trim()} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-50" style={{ background: NS, color: "var(--ns-ink)" }}>{busy && <Loader2 size={14} className="animate-spin" />}Book session</button>
        </div>
      </div>
    </div>
  );
}

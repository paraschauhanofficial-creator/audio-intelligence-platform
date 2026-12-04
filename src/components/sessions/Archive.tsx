"use client";
// NOKASHI Sessions · backups.
//  • buildBackup: every file stored on the platform + a "Session info.txt" (brief, links, notes)
//    → one ZIP, with a SHA-256 fingerprint per file (used to recognise the files on unarchive).
//  • ArchiveDialog (admin): download the backup, then archive (files are removed from storage).
//  • FinishCard (artist): download everything (ZIP or one by one), then archive it from their own list.
//    The studio still sees it — marked "Artist archived" — until the admin archives it.
//  • RestoreDialog (admin, Archive page): give the backup ZIP or single files back; matching files
//    are re-uploaded and the session is unarchived.
import { useRef, useState } from "react";
import { Archive as ArchiveIcon, Download, Loader2, X, Check, Upload, PartyPopper, AlertTriangle, RotateCcw } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { api } from "@/lib/music/client";
import { makeZip, readZip, sha256Hex, saveBlob, type ZipInput } from "@/lib/zip";
import { stageOf, safeName, fmtDay, fmtSize, type Session, type SessionFile } from "@/lib/studioSessions";

const NS = "var(--ns)", NS_SOFT = "var(--ns-soft)", ARTIST = "#00B7FF";

const entryName = (f: SessionFile) => `${f.from_studio ? "From the studio" : "From the artist"}/Stage ${f.stage} - ${safeName(f.name)}`;
export const backupName = (s: Session) => `${s.code} ${safeName(s.title)} - NOKASHI backup.zip`;

function infoText(s: Session) {
  const L: string[] = [`${s.title} (${s.code})`, s.artist ? `Artist: ${s.artist.name}${s.artist.email ? ` <${s.artist.email}>` : ""}` : "",
    `Started ${fmtDay(s.start_at)} · due ${fmtDay(s.due_at)} · status ${s.status}${s.delivered_at ? ` · delivered ${new Date(s.delivered_at).toLocaleDateString("en-IN")}` : ""}`,
    [s.genre, s.bpm ? `${s.bpm} BPM` : null, s.song_key].filter(Boolean).join(" · "), `Revisions used: ${s.revisions_used}`, ""];
  if (s.brief) L.push("BRIEF", s.brief, "");
  if (s.reference_url) L.push(`Reference: ${s.reference_url}`, "");
  const links = s.files.filter(f => f.url);
  if (links.length) { L.push("LINKS"); for (const f of links) L.push(`Stage ${f.stage} (${stageOf(f.stage).title}) · ${f.from_studio ? "studio" : "artist"} · ${f.name}: ${f.url}`); L.push(""); }
  if (s.notes.length) { L.push("NOTES"); for (const n of s.notes) L.push(`[${new Date(n.created_at).toLocaleString("en-IN")}] ${n.from_studio ? "Studio" : "Artist"}: ${n.body}`); }
  return L.filter((x, i) => x !== "" || L[i - 1] !== "").join("\r\n");
}

/** Fetch every stored file of the session and pack it into one ZIP (+ fingerprints). */
export async function buildBackup(s: Session, onProgress: (msg: string) => void) {
  const stored = s.files.filter(f => f.path && !f.archived);
  const entries: ZipInput[] = [], hashes: Record<string, string> = {};
  let bytes = 0;
  for (let i = 0; i < stored.length; i++) {
    const f = stored[i];
    onProgress(`Downloading ${i + 1} of ${stored.length}: ${f.name}`);
    const { url } = await api<{ url: string }>("/api/sessions", { method: "POST", body: JSON.stringify({ action: "fileUrl", sessionId: s.id, fileId: f.id }) });
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${f.name}: download failed (${res.status})`);
    const data = new Uint8Array(await res.arrayBuffer());
    hashes[f.id] = await sha256Hex(data);
    entries.push({ name: entryName(f), data }); bytes += data.length;
  }
  entries.push({ name: "Session info.txt", data: new TextEncoder().encode(infoText(s)) });
  onProgress("Packing the ZIP…");
  return { blob: makeZip(entries), hashes, count: stored.length, bytes, name: backupName(s) };
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center p-4" style={{ background: "rgba(0,0,0,.55)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="ns-root w-full max-w-lg rounded-2xl border p-5 max-h-[90vh] overflow-y-auto" style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center"><h2 className="text-lg font-bold">{title}</h2><button onClick={onClose} className="ml-auto w-8 h-8 grid place-items-center rounded-md border" style={{ borderColor: "var(--border)" }} aria-label="Close"><X size={15} /></button></div>
        {children}
      </div>
    </div>
  );
}
const primary = { background: NS, color: "var(--ns-ink)" } as const;

/** Admin: download the backup ZIP, then archive. */
export function ArchiveDialog({ s, onClose, onArchived }: { s: Session; onClose: () => void; onArchived: () => void }) {
  const [step, setStep] = useState<"start" | "working" | "saved" | "archiving">("start");
  const [msg, setMsg] = useState(""), [err, setErr] = useState("");
  const [backup, setBackup] = useState<{ hashes: Record<string, string>; name: string; count: number; bytes: number } | null>(null);
  const stored = s.files.filter(f => f.path && !f.archived), links = s.files.filter(f => f.url);
  const total = stored.reduce((n, f) => n + (f.size ?? 0), 0);
  const download = async () => {
    setStep("working"); setErr("");
    try { const b = await buildBackup(s, setMsg); saveBlob(b.blob, b.name); setBackup(b); setStep("saved"); }
    catch (e) { setErr((e as Error).message); setStep("start"); }
  };
  const archive = async () => {
    if (!backup) return;
    setStep("archiving"); setErr("");
    try { await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: "archive", sessionId: s.id, hashes: backup.hashes, zipName: backup.name }) }); onArchived(); }
    catch (e) { setErr((e as Error).message); setStep("saved"); }
  };
  return (
    <Modal title={`Archive & back up ${s.title}`} onClose={onClose}>
      <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>
        First download the backup — every file on the platform for this session ({stored.length} file{stored.length === 1 ? "" : "s"}, about {fmtSize(total) || "0 KB"}) plus
        a “Session info.txt” with the brief, {links.length} link{links.length === 1 ? "" : "s"} and all notes. Then archive: the files are removed from storage to free space,
        and the session moves to <b style={{ color: "var(--text)" }}>Archive</b>. To bring it back, you&apos;ll give that ZIP (or the single files) again.
      </p>
      {s.user_closed_at && <p className="text-xs mt-3 flex gap-2 rounded-lg p-2.5" style={{ background: "rgba(0,183,255,.1)", color: ARTIST }}><Check size={14} className="shrink-0 mt-0.5" />The artist already archived this from their list on {new Date(s.user_closed_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}.</p>}
      {s.status === "active" && <p className="text-xs mt-3 flex gap-2 rounded-lg p-2.5" style={{ background: "rgba(240,165,0,.1)", color: "#F0A500" }}><AlertTriangle size={14} className="shrink-0 mt-0.5" />This session is still in progress — the artist won&apos;t see it while it&apos;s archived.</p>}
      <ol className="mt-4 flex flex-col gap-2">
        <li className="rounded-xl border p-3 flex items-center gap-3" style={{ borderColor: step === "saved" || step === "archiving" ? NS : "var(--border)" }}>
          <span className="w-7 h-7 rounded-full grid place-items-center text-xs font-bold shrink-0" style={step === "saved" || step === "archiving" ? primary : { background: "var(--card)" }}>{step === "saved" || step === "archiving" ? <Check size={14} /> : 1}</span>
          <div className="min-w-0 flex-1"><p className="text-sm font-semibold">Download the backup (.zip)</p><p className="text-[11.5px] truncate" style={{ color: "var(--text-muted)" }}>{step === "working" ? msg : backup ? `${backup.name} · ${fmtSize(backup.bytes)}` : backupName(s)}</p></div>
          <button onClick={download} disabled={step === "working" || step === "archiving"} className="h-9 px-3 rounded-md text-sm font-semibold flex items-center gap-1.5 disabled:opacity-60 shrink-0" style={backup ? { border: "1px solid var(--border)" } : primary}>
            {step === "working" ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}{backup ? "Again" : "Download"}
          </button>
        </li>
        <li className="rounded-xl border p-3 flex items-center gap-3" style={{ borderColor: "var(--border)", opacity: backup ? 1 : 0.55 }}>
          <span className="w-7 h-7 rounded-full grid place-items-center text-xs font-bold shrink-0" style={{ background: "var(--card)" }}>2</span>
          <div className="min-w-0 flex-1"><p className="text-sm font-semibold">Archive the session</p><p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>Check the ZIP saved in your Downloads first.</p></div>
          <button onClick={archive} disabled={!backup || step === "archiving"} className="h-9 px-3 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-50 shrink-0" style={primary}>
            {step === "archiving" ? <Loader2 size={14} className="animate-spin" /> : <ArchiveIcon size={14} />}Archive &amp; remove files
          </button>
        </li>
      </ol>
      {err && <p className="text-xs mt-3" style={{ color: "#EF4444" }}>{err}</p>}
    </Modal>
  );
}

/** Artist: the track is delivered — download everything (ZIP or file by file), then archive it from their list.
 *  This only clears the artist's list (user_closed_at). The studio still sees it until the admin archives it. */
export function FinishCard({ s, onClosed, asAdmin = false }: { s: Session; onClosed: () => void; asAdmin?: boolean }) {
  // when the admin booked the session themselves, this only takes it off their own list — say so plainly,
  // so it can't be mixed up with "Archive & back up" (which removes the files from storage)
  const act = asAdmin ? "Remove from my list" : "Archive project";
  const [busy, setBusy] = useState(""), [msg, setMsg] = useState(""), [err, setErr] = useState(""), [got, setGot] = useState<Set<string>>(new Set()), [ask, setAsk] = useState(false);
  const stored = s.files.filter(f => f.path && !f.archived), links = s.files.filter(f => f.url);
  const mark = (k: string) => setGot(g => new Set(g).add(k));
  const zip = async () => {
    setBusy("zip"); setErr("");
    try { const b = await buildBackup(s, setMsg); saveBlob(b.blob, `${s.code} ${safeName(s.title)} - all files.zip`); mark("zip"); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); setMsg(""); }
  };
  const one = async (f: SessionFile) => {
    setBusy(f.id); setErr("");
    try {
      const r = await api<{ url: string; link?: boolean }>("/api/sessions", { method: "POST", body: JSON.stringify({ action: "fileUrl", sessionId: s.id, fileId: f.id, download: true }) });
      if (r.link) window.open(r.url, "_blank", "noopener"); else { const a = document.createElement("a"); a.href = r.url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); }
      mark(f.id);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };
  const archive = async () => {
    setBusy("archive"); setErr("");
    try {
      await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: "close", sessionId: s.id }) });
      setBusy(""); setAsk(false); onClosed();          // never leave the pop-up spinning after it worked
    } catch (e) { setErr((e as Error).message); setBusy(""); }
  };
  const saved = got.size > 0;
  return (
    <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "linear-gradient(180deg, var(--ns-soft), var(--surface))", borderColor: `color-mix(in srgb, ${NS} 45%, transparent)` }}>
      <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] flex items-center gap-1.5" style={{ color: NS }}><PartyPopper size={13} />{s.status === "cancelled" ? "This session was cancelled" : "Your track is complete"}</p>
      <p className="text-[15px] font-bold mt-1.5">{asAdmin ? "Your own booking — save your files, then remove it from your list" : "Save your files, then archive the project"}</p>
      <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
        {asAdmin
          ? <>This is the artist-side step: it only takes it off your own list. Files stay in storage — use <b style={{ color: "var(--text)" }}>Archive &amp; back up</b> above for the studio backup.</>
          : <>Archiving clears it from your Studio Session. You&apos;ll be asked to download your files first — all in one ZIP or one by one.</>}
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        <button onClick={() => setAsk(true)} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5" style={primary}><ArchiveIcon size={14} />{act}</button>
      </div>
      {ask && (
        <Modal title={asAdmin ? `Remove ${s.title} from your list?` : `Archive ${s.title}?`} onClose={() => { if (busy !== "archive") setAsk(false); }}>
          <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>
            {asAdmin
              ? <>This only marks <b style={{ color: "var(--text)" }}>{s.title}</b> as archived on the artist side (yours). It stays in your admin lists with its files until you use <b style={{ color: "var(--text)" }}>Archive &amp; back up</b>.</>
              : <>Download what you want to keep first. After archiving, <b style={{ color: "var(--text)" }}>{s.title}</b> leaves your Studio Session and its files are no longer available to you here.</>}
          </p>

          <div className="rounded-xl border p-3 mt-4 flex items-center gap-3" style={{ borderColor: got.has("zip") ? NS : "var(--border)" }}>
            <span className="w-8 h-8 rounded-lg grid place-items-center shrink-0" style={{ background: NS_SOFT, color: NS }}>{got.has("zip") ? <Check size={15} /> : <Download size={15} />}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Everything in one ZIP</p>
              <p className="text-[11.5px] truncate" style={{ color: "var(--text-muted)" }}>{busy === "zip" && msg ? msg : `${stored.length} file${stored.length === 1 ? "" : "s"} + a summary with your links and notes`}</p>
            </div>
            <button onClick={zip} disabled={!!busy} className="h-9 px-3 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-60 shrink-0" style={got.has("zip") ? { border: "1px solid var(--border)" } : primary}>
              {busy === "zip" ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}{got.has("zip") ? "Again" : "Download .zip"}
            </button>
          </div>

          {(stored.length > 0 || links.length > 0) && <>
            <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] mt-4 mb-1.5" style={{ color: "var(--text-muted)" }}>Or one by one</p>
            <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto pr-1">
              {[...stored, ...links].map(f => (
                <div key={f.id} className="flex items-center gap-2.5 rounded-lg border px-2.5 py-2" style={{ borderColor: "var(--border)", background: "var(--card)" }}>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-semibold truncate">{f.name}</p>
                    <p className="text-[10.5px] truncate" style={{ color: "var(--text-muted)" }}>Stage {f.stage} · {f.from_studio ? "from the studio" : "yours"}{f.size ? ` · ${fmtSize(f.size)}` : ""}{f.url ? " · link" : ""}</p>
                  </div>
                  <button onClick={() => one(f)} disabled={!!busy} className="h-8 px-2.5 rounded-md border text-[12px] font-semibold flex items-center gap-1 shrink-0 disabled:opacity-60" style={{ borderColor: got.has(f.id) ? NS : "var(--border)", color: got.has(f.id) ? NS : undefined }}>
                    {busy === f.id ? <Loader2 size={13} className="animate-spin" /> : got.has(f.id) ? <Check size={13} /> : <Download size={13} />}{f.url ? "Open" : got.has(f.id) ? "Saved" : "Download"}
                  </button>
                </div>
              ))}
            </div>
          </>}

          {err && <p className="text-xs mt-3" style={{ color: "#EF4444" }}>{err}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2 mt-4 pt-3" style={{ borderTop: "1px solid var(--border)" }}>
            {!saved && <p className="text-[11.5px] mr-auto" style={{ color: "#F0A500" }}>You haven&apos;t downloaded anything yet.</p>}
            <button onClick={() => setAsk(false)} disabled={busy === "archive"} className="h-9 px-4 rounded-md border text-sm font-semibold" style={{ borderColor: "var(--border)" }}>Not yet</button>
            <button onClick={archive} disabled={!!busy} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-60" style={primary}>
              {busy === "archive" ? <Loader2 size={14} className="animate-spin" /> : <ArchiveIcon size={14} />}{asAdmin ? (saved ? "Remove from my list" : "Remove anyway") : saved ? "Archive" : "Archive anyway"}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

/** Admin (Archive page): give back the backup ZIP or single files → re-upload what matches → unarchive. */
export type RestoreResult = { session: Session; restored: string[]; leftArchived: string[]; status: string };

export function RestoreDialog({ s, onClose, onRestored }: { s: Session; onClose: () => void; onRestored: (r: RestoreResult) => void }) {
  const archived = s.files.filter(f => f.archived && f.path);
  const input = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<Record<string, { data: Uint8Array; from: string }>>({});
  const [busy, setBusy] = useState(""), [err, setErr] = useState(""), [over, setOver] = useState(false);
  // per-file progress while restoring: waiting → uploading → done (or failed)
  const [state, setState] = useState<Record<string, "uploading" | "done" | "failed">>({});
  const [scanNote, setScanNote] = useState("");
  const [result, setResult] = useState<RestoreResult | null>(null);
  // fingerprint → every archived file with it (the same file can be in a session twice)
  const want = new Map<string, SessionFile[]>();
  for (const f of archived) want.set(f.sha256 ?? "", [...(want.get(f.sha256 ?? "") ?? []), f]);
  const sizes = new Set(archived.map(f => f.size ?? -1));

  const scan = async (files: FileList | File[]) => {
    setErr(""); setScanNote(""); const next = { ...found }; let checked = 0;
    const before = Object.keys(next).length;
    const names = Array.from(files).map(f => f.name);
    try {
      for (const file of Array.from(files)) {
        const isZip = /\.zip$/i.test(file.name) || file.type === "application/zip";
        setBusy(isZip ? `Opening ${file.name}…` : `Reading ${file.name}…`);
        const items: { name: string; size: number; read: () => Promise<Uint8Array> }[] = isZip
          ? await readZip(file)
          : [{ name: file.name, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) }];
        for (const it of items) {
          if (!sizes.has(it.size) && archived.some(f => f.size != null)) continue;   // only fingerprint files of a matching size
          setBusy(`Checking ${it.name}…`);
          const data = await it.read(); checked++;
          for (const hit of want.get(await sha256Hex(data)) ?? []) if (!next[hit.id]) next[hit.id] = { data, from: isZip ? `${file.name} → ${it.name}` : file.name };
        }
      }
      setFound(next);
      const added = Object.keys(next).length - before, total = Object.keys(next).length;
      const what = names.length === 1 ? names[0] : `${names.length} files`;
      if (!checked) setErr(`Nothing in ${what} matches this session's archived files (wrong backup?).`);
      else if (added === 0) setScanNote(`Checked ${what} — no new matches (${total} of ${archived.length} found so far).`);
      else setScanNote(`Found ${added} file${added === 1 ? "" : "s"} in ${what} · ${total} of ${archived.length} ready to restore.`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };
  const restore = async () => {
    setErr("");
    const restored: string[] = [];
    try {
      for (const f of archived) {
        const hit = found[f.id]; if (!hit || state[f.id] === "done") { if (state[f.id] === "done") restored.push(f.name); continue; }
        setState(st => ({ ...st, [f.id]: "uploading" }));
        setBusy(`Uploading ${f.name} (${fmtSize(f.size)})…`);
        try {
          const { error } = await supabase.storage.from("project-files").upload(f.path!, new Blob([hit.data as Uint8Array<ArrayBuffer>]), { upsert: true });
          if (error && !/exists/i.test(error.message)) throw new Error(`${f.name}: ${error.message}`);
          await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: "restoreFile", sessionId: s.id, fileId: f.id, sha256: f.sha256 }) });
          setState(st => ({ ...st, [f.id]: "done" })); restored.push(f.name);
        } catch (e) { setState(st => ({ ...st, [f.id]: "failed" })); throw e; }
      }
      setBusy("Unarchiving…");
      const r = await api<{ status?: string }>("/api/sessions", { method: "POST", body: JSON.stringify({ action: "unarchive", sessionId: s.id }) });
      const res: RestoreResult = { session: s, restored, leftArchived: archived.filter(f => !found[f.id]).map(f => f.name), status: r.status ?? s.archived_status ?? "delivered" };
      setResult(res); setBusy("");
    } catch (e) { setErr(`${(e as Error).message} — nothing else was changed; fix it and press Restore again.`); setBusy(""); }
  };
  const n = Object.keys(found).length;
  const doneN = Object.values(state).filter(x => x === "done").length;
  const restoring = busy.startsWith("Uploading") || busy === "Unarchiving…";
  const finish = () => { if (result) onRestored(result); else onClose(); };
  const statusWord = (x: string) => x === "delivered" ? "Delivered" : x === "cancelled" ? "Cancelled" : "Active";

  // ── done: say exactly what happened ──
  if (result) return (
    <Modal title={`${s.title} is back`} onClose={finish}>
      <div className="mt-3 rounded-xl p-3.5 flex gap-3" style={{ background: NS_SOFT, border: `1px solid color-mix(in srgb, ${NS} 45%, transparent)` }}>
        <span className="w-9 h-9 rounded-full grid place-items-center shrink-0" style={primary}><Check size={18} strokeWidth={3} /></span>
        <div className="min-w-0">
          <p className="text-sm font-bold" style={{ color: NS }}>Unarchived · {statusWord(result.status)}</p>
          <p className="text-[12.5px] mt-0.5" style={{ color: "var(--text-muted)" }}>
            {archived.length === 0 ? "No stored files to bring back — the session is in Studio Session again."
              : `${result.restored.length} of ${archived.length} file${archived.length === 1 ? "" : "s"} uploaded back to the platform. ${s.code} is in Studio Session and Studio Session Admin again.`}
          </p>
        </div>
      </div>
      {archived.length > 0 && (
        <div className="flex flex-col gap-1.5 mt-3 max-h-64 overflow-y-auto pr-1">
          {archived.map(f => {
            const ok = state[f.id] === "done";
            return (
              <div key={f.id} className="flex items-center gap-2.5 rounded-lg border px-3 py-2" style={{ borderColor: ok ? `color-mix(in srgb, ${NS} 50%, transparent)` : "var(--border)", background: "var(--card)" }}>
                <span className="w-5 h-5 rounded-full grid place-items-center shrink-0" style={ok ? primary : { border: "1.5px solid var(--border)", color: "var(--text-muted)" }}>{ok ? <Check size={12} strokeWidth={3} /> : <ArchiveIcon size={11} />}</span>
                <p className="text-[12.5px] font-semibold truncate flex-1">{f.name}</p>
                <span className="text-[10.5px] font-bold uppercase tracking-wider shrink-0" style={{ color: ok ? NS : "var(--text-muted)" }}>{ok ? `Uploaded · ${fmtSize(f.size)}` : "Still archived"}</span>
              </div>
            );
          })}
        </div>
      )}
      {result.leftArchived.length > 0 && <p className="text-[11.5px] mt-2" style={{ color: ARTIST }}>The files still archived can be restored later: open the session and give them back, or archive and unarchive again with the full ZIP.</p>}
      <div className="flex flex-wrap justify-end gap-2 mt-4">
        <a href={`/projects/sessions?id=${s.id}`} className="h-9 px-4 rounded-md border text-sm font-semibold flex items-center" style={{ borderColor: "var(--border)" }}>Open session</a>
        <button onClick={finish} className="h-9 px-4 rounded-md text-sm font-bold" style={primary}>Done</button>
      </div>
    </Modal>
  );

  return (
    <Modal title={`Unarchive ${s.title}`} onClose={() => { if (!restoring) onClose(); }}>
      <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>
        Give back the backup <b style={{ color: "var(--text)" }}>{s.archive_name ?? backupName(s)}</b>{" — or just the files you need. "}Each file is recognised by its fingerprint,
        so renamed files still match. Matching files go back to the platform; anything you don&apos;t provide stays archived.
      </p>
      {!restoring && (
        <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) void scan(e.dataTransfer.files); }}
          onClick={() => input.current?.click()} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter") input.current?.click(); }}
          className="mt-4 rounded-xl border-[1.5px] border-dashed p-4 text-center cursor-pointer" style={{ borderColor: over ? NS : `color-mix(in srgb, ${NS} 45%, transparent)`, background: over ? NS_SOFT : "transparent" }}>
          <input ref={input} type="file" multiple className="hidden" onChange={e => { if (e.target.files?.length) void scan(e.target.files); e.target.value = ""; }} />
          <p className="text-sm font-semibold flex items-center justify-center gap-2"><Upload size={15} style={{ color: NS }} />{n ? "Add more files or another ZIP" : "Drop the backup ZIP or single files"}</p>
          <p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>Nothing is uploaded until you press Restore</p>
        </div>
      )}
      {scanNote && !restoring && <p className="text-[12px] mt-2.5 flex items-center gap-1.5 font-semibold" style={{ color: NS }}><Check size={13} strokeWidth={3} />{scanNote}</p>}

      {/* progress while uploading */}
      {restoring && n > 0 && (
        <div className="mt-4">
          <div className="flex justify-between text-[11.5px] font-semibold mb-1.5"><span>Uploading to the platform</span><span style={{ color: NS }}>{doneN} of {n}</span></div>
          <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--card)" }}>
            <div className="h-full rounded-full transition-all duration-300" style={{ width: `${Math.max(4, (doneN / n) * 100)}%`, background: NS }} />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5 mt-3 max-h-72 overflow-y-auto pr-1">
        {archived.length === 0 && <p className="text-xs" style={{ color: "var(--text-muted)" }}>This session had no files stored on the platform (links only) — you can unarchive it straight away.</p>}
        {archived.map(f => {
          const hit = found[f.id], st = state[f.id];
          const label = st === "done" ? "Uploaded" : st === "uploading" ? "Uploading…" : st === "failed" ? "Failed" : hit ? "Ready" : "Not found yet";
          const color = st === "failed" ? "#EF4444" : st === "done" || hit ? NS : "var(--text-muted)";
          return (
            <div key={f.id} className="flex items-center gap-2.5 rounded-lg border px-3 py-2" style={{ borderColor: hit ? `color-mix(in srgb, ${color} 50%, transparent)` : "var(--border)", background: "var(--card)" }}>
              <span className="w-5 h-5 rounded-full grid place-items-center shrink-0" style={st === "done" ? primary : hit ? { border: `1.5px solid ${color}`, color } : { border: "1.5px dashed var(--border)" }}>
                {st === "uploading" ? <Loader2 size={11} className="animate-spin" /> : st === "done" ? <Check size={12} strokeWidth={3} /> : st === "failed" ? <X size={11} /> : hit ? <Check size={11} strokeWidth={3} /> : null}
              </span>
              <div className="min-w-0 flex-1"><p className="text-[12.5px] font-semibold truncate">{f.name}</p>
                <p className="text-[10.5px] truncate" style={{ color: "var(--text-muted)" }}>Stage {f.stage} · {f.from_studio ? "studio" : "artist"} · {fmtSize(f.size)}{hit ? ` · from ${hit.from}` : ""}</p></div>
              <span className="text-[10.5px] font-bold uppercase tracking-wider shrink-0" style={{ color }}>{label}</span>
            </div>
          );
        })}
      </div>
      {busy && <p className="text-[11.5px] mt-3 flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}><Loader2 size={12} className="animate-spin" />{busy}</p>}
      {err && <p className="text-xs mt-3" style={{ color: "#EF4444" }}>{err}</p>}
      <div className="flex flex-wrap justify-end gap-2 mt-4">
        <button onClick={onClose} disabled={restoring} className="h-9 px-4 rounded-md border text-sm font-semibold disabled:opacity-50" style={{ borderColor: "var(--border)" }}>Cancel</button>
        <button onClick={restore} disabled={!!busy || (archived.length > 0 && n === 0)} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-50" style={primary}>
          {restoring ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}{archived.length === 0 ? "Unarchive" : n === archived.length ? `Restore all ${n} & unarchive` : `Restore ${n} of ${archived.length} & unarchive`}
        </button>
      </div>
      {n > 0 && n < archived.length && !restoring && <p className="text-[11px] mt-2 text-right" style={{ color: ARTIST }}>{archived.length - n} file(s) will stay archived (shown as archived in the session).</p>}
    </Modal>
  );
}

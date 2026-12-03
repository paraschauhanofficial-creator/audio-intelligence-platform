"use client";
// NOKASHI Sessions · backups.
//  • buildBackup: every file stored on the platform + a "Session info.txt" (brief, links, notes)
//    → one ZIP, with a SHA-256 fingerprint per file (used to recognise the files on unarchive).
//  • ArchiveDialog (admin): download the backup, then archive (files are removed from storage).
//  • FinishCard (artist): download everything when the track is delivered, then close the project.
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
    <Modal title={`Archive ${s.title}`} onClose={onClose}>
      <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>
        First download the backup — every file on the platform for this session ({stored.length} file{stored.length === 1 ? "" : "s"}, about {fmtSize(total) || "0 KB"}) plus
        a “Session info.txt” with the brief, {links.length} link{links.length === 1 ? "" : "s"} and all notes. Then archive: the files are removed from storage to free space,
        and the session moves to <b style={{ color: "var(--text)" }}>Archive</b>. To bring it back, you&apos;ll give that ZIP (or the single files) again.
      </p>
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
            {step === "archiving" ? <Loader2 size={14} className="animate-spin" /> : <ArchiveIcon size={14} />}Archive
          </button>
        </li>
      </ol>
      {err && <p className="text-xs mt-3" style={{ color: "#EF4444" }}>{err}</p>}
    </Modal>
  );
}

/** Artist: the track is delivered — download everything, then close the project. */
export function FinishCard({ s, onClosed }: { s: Session; onClosed: () => void }) {
  const [busy, setBusy] = useState(""), [msg, setMsg] = useState(""), [err, setErr] = useState(""), [saved, setSaved] = useState(false), [ask, setAsk] = useState(false);
  const stored = s.files.filter(f => f.path && !f.archived);
  const zip = async () => {
    setBusy("zip"); setErr("");
    try { const b = await buildBackup(s, setMsg); saveBlob(b.blob, `${s.code} ${safeName(s.title)} - all files.zip`); setSaved(true); setAsk(true); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); setMsg(""); }
  };
  const close = async () => {
    setBusy("close"); setErr("");
    try { await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: "close", sessionId: s.id }) }); onClosed(); }
    catch (e) { setErr((e as Error).message); setBusy(""); }
  };
  return (
    <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "linear-gradient(180deg, var(--ns-soft), var(--surface))", borderColor: `color-mix(in srgb, ${NS} 45%, transparent)` }}>
      <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] flex items-center gap-1.5" style={{ color: NS }}><PartyPopper size={13} />Your track is complete</p>
      <p className="text-[15px] font-bold mt-1.5">Save your files, then close the project</p>
      <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
        {`Download everything in one ZIP (${stored.length} file${stored.length === 1 ? "" : "s"} + a summary with your links and notes), or file by file below. `}
        When you close the project it leaves your Studio Session — the files aren&apos;t kept here afterwards.
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        <button onClick={zip} disabled={!!busy} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-60" style={primary}>
          {busy === "zip" ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}{saved ? "Download ZIP again" : "Download all (.zip)"}
        </button>
        <button onClick={() => setAsk(true)} disabled={!!busy} className="h-9 px-4 rounded-md border text-sm font-semibold" style={{ borderColor: "var(--border)" }}>I&apos;ve saved my files — close project</button>
      </div>
      {busy === "zip" && msg && <p className="text-[11.5px] mt-2" style={{ color: "var(--text-muted)" }}>{msg}</p>}
      {err && <p className="text-xs mt-2" style={{ color: "#EF4444" }}>{err}</p>}
      {ask && (
        <Modal title="Close this project?" onClose={() => setAsk(false)}>
          <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>
            {saved ? "Your ZIP is downloading — check it's in your Downloads folder." : "Make sure you've downloaded the files you need (the final master especially)."}
            {" "}After closing, <b style={{ color: "var(--text)" }}>{s.title}</b> disappears from your Studio Session.
          </p>
          <div className="flex justify-end gap-2 mt-4">
            <button onClick={() => setAsk(false)} className="h-9 px-4 rounded-md border text-sm font-semibold" style={{ borderColor: "var(--border)" }}>Not yet</button>
            <button onClick={close} disabled={busy === "close"} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5" style={primary}>{busy === "close" && <Loader2 size={14} className="animate-spin" />}Yes, close project</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

/** Admin (Archive page): give back the backup ZIP or single files → re-upload what matches → unarchive. */
export function RestoreDialog({ s, onClose, onRestored }: { s: Session; onClose: () => void; onRestored: () => void }) {
  const archived = s.files.filter(f => f.archived && f.path);
  const input = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<Record<string, { data: Uint8Array; from: string }>>({});
  const [busy, setBusy] = useState(""), [err, setErr] = useState(""), [over, setOver] = useState(false);
  // fingerprint → every archived file with it (the same file can be in a session twice)
  const want = new Map<string, SessionFile[]>();
  for (const f of archived) want.set(f.sha256 ?? "", [...(want.get(f.sha256 ?? "") ?? []), f]);
  const sizes = new Set(archived.map(f => f.size ?? -1));

  const scan = async (files: FileList | File[]) => {
    setErr(""); const next = { ...found }; let checked = 0;
    try {
      for (const file of Array.from(files)) {
        const isZip = /\.zip$/i.test(file.name) || file.type === "application/zip";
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
      if (!checked) setErr("None of those files are the right size to be from this backup.");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };
  const restore = async () => {
    setErr("");
    try {
      for (const f of archived) {
        const hit = found[f.id]; if (!hit) continue;
        setBusy(`Uploading ${f.name}…`);
        const { error } = await supabase.storage.from("project-files").upload(f.path!, new Blob([hit.data as Uint8Array<ArrayBuffer>]), { upsert: true });
        if (error && !/exists/i.test(error.message)) throw new Error(`${f.name}: ${error.message}`);
        await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: "restoreFile", sessionId: s.id, fileId: f.id, sha256: f.sha256 }) });
      }
      setBusy("Unarchiving…");
      await api("/api/sessions", { method: "POST", body: JSON.stringify({ action: "unarchive", sessionId: s.id }) });
      onRestored();
    } catch (e) { setErr((e as Error).message); setBusy(""); }
  };
  const n = Object.keys(found).length;
  return (
    <Modal title={`Unarchive ${s.title}`} onClose={onClose}>
      <p className="text-sm mt-2" style={{ color: "var(--text-muted)" }}>
        Give back the backup <b style={{ color: "var(--text)" }}>{s.archive_name ?? backupName(s)}</b>{" — or just the files you need."} Each file is recognised by its fingerprint,
        so renamed files still match. Matching files go back to the platform; anything you don&apos;t provide stays archived.
      </p>
      <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) void scan(e.dataTransfer.files); }}
        onClick={() => input.current?.click()} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter") input.current?.click(); }}
        className="mt-4 rounded-xl border-[1.5px] border-dashed p-4 text-center cursor-pointer" style={{ borderColor: over ? NS : `color-mix(in srgb, ${NS} 45%, transparent)`, background: over ? NS_SOFT : "transparent" }}>
        <input ref={input} type="file" multiple className="hidden" onChange={e => { if (e.target.files?.length) void scan(e.target.files); e.target.value = ""; }} />
        <p className="text-sm font-semibold flex items-center justify-center gap-2"><Upload size={15} style={{ color: NS }} />Drop the backup ZIP or single files</p>
        <p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>Nothing is uploaded until you press Restore</p>
      </div>
      <div className="flex flex-col gap-1.5 mt-3">
        {archived.length === 0 && <p className="text-xs" style={{ color: "var(--text-muted)" }}>This session had no files stored on the platform (links only) — you can unarchive it straight away.</p>}
        {archived.map(f => {
          const hit = found[f.id];
          return (
            <div key={f.id} className="flex items-center gap-2.5 rounded-lg border px-3 py-2" style={{ borderColor: hit ? `color-mix(in srgb, ${NS} 50%, transparent)` : "var(--border)", background: "var(--card)" }}>
              <span className="w-5 h-5 rounded grid place-items-center shrink-0" style={hit ? primary : { border: "1.5px solid var(--border)" }}>{hit && <Check size={12} strokeWidth={3} />}</span>
              <div className="min-w-0 flex-1"><p className="text-[12.5px] font-semibold truncate">{f.name}</p>
                <p className="text-[10.5px] truncate" style={{ color: "var(--text-muted)" }}>Stage {f.stage} · {f.from_studio ? "studio" : "artist"} · {fmtSize(f.size)}{hit ? ` · from ${hit.from}` : " · not found yet"}</p></div>
            </div>
          );
        })}
      </div>
      {busy && <p className="text-[11.5px] mt-3 flex items-center gap-1.5" style={{ color: "var(--text-muted)" }}><Loader2 size={12} className="animate-spin" />{busy}</p>}
      {err && <p className="text-xs mt-3" style={{ color: "#EF4444" }}>{err}</p>}
      <div className="flex flex-wrap justify-end gap-2 mt-4">
        <button onClick={onClose} className="h-9 px-4 rounded-md border text-sm font-semibold" style={{ borderColor: "var(--border)" }}>Cancel</button>
        <button onClick={restore} disabled={!!busy || (archived.length > 0 && n === 0)} className="h-9 px-4 rounded-md text-sm font-bold flex items-center gap-1.5 disabled:opacity-50" style={primary}>
          <RotateCcw size={14} />{archived.length === 0 ? "Unarchive" : n === archived.length ? `Restore all ${n} & unarchive` : `Restore ${n} of ${archived.length} & unarchive`}
        </button>
      </div>
      {n > 0 && n < archived.length && <p className="text-[11px] mt-2 text-right" style={{ color: ARTIST }}>{archived.length - n} file(s) will stay archived (shown as archived in the session).</p>}
    </Modal>
  );
}

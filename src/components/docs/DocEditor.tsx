"use client";
// src/components/docs/DocEditor.tsx
// Admin generator for a client's contract (agreement) or invoice.
// Starts from the saved defaults (price list + Nokashi terms) and the client's details and Studio Session
// tracks; every field can be typed over. Left: the form. Right: the live A4 preview (phones: Edit / Preview tabs).
// Save draft → Issue to client (gives the number, notifies them) → Mark paid (invoices). Editable any time.

import { useEffect, useMemo, useState } from "react";
import { X, Loader2, Save, Send, Plus, Trash2, FileDown, CheckCircle2, ChevronDown, RotateCcw, BadgeIndianRupee } from "lucide-react";
import { api } from "@/lib/music/client";
import DocView from "./DocView";
import { askPaid } from "./askPaid";
import {
  DEFAULTS, newDoc, itemsFor, inr, invoiceTotals, contractValue, normalizeDefaults, KIND_LABEL, CATEGORY_LABEL, PLATFORM_PLANS,
  type DocData, type DocKind, type StudioDoc, type Defaults, type Pkg, type Party, type DocCategory,
} from "@/lib/studioDocs";

const NS = "var(--ns, #A3E635)";
export type ClientRef = { id: string; name: string; email: string | null };
export type TrackRef = { id: string; title: string; code: string; status: string };

const inputCls = "w-full h-9 rounded-md border px-2.5 text-[13px] bg-transparent outline-none focus:border-[color:var(--ns)]";
const inputStyle = { borderColor: "var(--border)", background: "var(--background)", color: "var(--text)" } as const;

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={`flex flex-col gap-1 min-w-0 ${wide ? "col-span-2" : ""}`}><span className="text-[10.5px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--text-muted)" }}>{label}</span>{children}</label>;
}
function Section({ title, children, open: start = true, right }: { title: string; children: React.ReactNode; open?: boolean; right?: React.ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <section className="rounded-xl border" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
      <div className="flex items-center gap-2 px-3.5 h-11">
        <button type="button" onClick={() => setOpen(o => !o)} className="flex-1 flex items-center gap-2 text-left text-[13px] font-bold" aria-expanded={open}>
          <ChevronDown size={15} style={{ transform: open ? "none" : "rotate(-90deg)", transition: "transform .15s", color: "var(--text-muted)" }} />{title}
        </button>
        {right}
      </div>
      {open && <div className="px-3.5 pb-3.5 flex flex-col gap-3">{children}</div>}
    </section>
  );
}
function PartyFields({ p, set }: { p: Party; set: (p: Party) => void }) {
  const f = (k: keyof Party) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ ...p, [k]: e.target.value });
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <Field label="Name" wide><input className={inputCls} style={inputStyle} value={p.name} onChange={f("name")} /></Field>
      <Field label="Email"><input className={inputCls} style={inputStyle} value={p.email} onChange={f("email")} /></Field>
      <Field label="Phone"><input className={inputCls} style={inputStyle} value={p.phone} onChange={f("phone")} /></Field>
      <Field label="Address" wide><textarea rows={2} className={`${inputCls} h-auto py-2`} style={inputStyle} value={p.address} onChange={f("address")} /></Field>
      <Field label="GSTIN (optional)" wide><input className={inputCls} style={inputStyle} value={p.gstin} onChange={f("gstin")} /></Field>
    </div>
  );
}
function Lines({ list, set, add }: { list: string[]; set: (l: string[]) => void; add: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      {list.map((t, i) => (
        <div key={i} className="flex gap-1.5">
          <textarea rows={2} className={`${inputCls} h-auto py-1.5 flex-1`} style={inputStyle} value={t} onChange={e => set(list.map((x, k) => k === i ? e.target.value : x))} />
          <button type="button" onClick={() => set(list.filter((_, k) => k !== i))} aria-label="Remove" className="w-8 shrink-0 rounded-md border grid place-items-center" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><Trash2 size={13} /></button>
        </div>
      ))}
      <button type="button" onClick={() => set([...list, ""])} className="self-start h-8 px-2.5 rounded-md border text-[12px] font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)" }}><Plus size={13} />{add}</button>
    </div>
  );
}

export default function DocEditor({ kind, client, tracks, existing, pick, onClose, onSaved }: {
  kind: DocKind; client: ClientRef; tracks: TrackRef[]; existing?: StudioDoc | null; pick?: string; onClose: () => void; onSaved: (d: StudioDoc) => void;
}) {
  const [defs, setDefs] = useState<Defaults | null>(existing ? null : null);
  const [d, setD] = useState<DocData | null>(existing?.data ?? null);
  const [doc, setDoc] = useState<StudioDoc | null>(existing ?? null);
  const [busy, setBusy] = useState(""), [err, setErr] = useState(""), [msg, setMsg] = useState("");
  const [pane, setPane] = useState<"edit" | "preview">("edit");
  const [newTrack, setNewTrack] = useState("");

  // defaults (price list, terms, studio details) — for new documents and for the price list section
  useEffect(() => {
    api<{ defaults?: Defaults; error?: string }>("/api/docs?scope=defaults").then(r => {
      const defaults = normalizeDefaults(r.defaults);
      setDefs(defaults);
      if (!existing) {
        // the track it was opened for (Studio Session → "Generate invoice"), else their latest track; tick more below
        const picked = (pick && tracks.some(t => t.id === pick) ? tracks.filter(t => t.id === pick) : tracks.filter(t => t.status !== "cancelled")).slice(0, 1);
        setD(newDoc(kind, defaults, { name: client.name, email: client.email ?? "" }, picked.map(t => ({ id: t.id, title: t.title }))));
      }
    }).catch(() => { setDefs(DEFAULTS); if (!existing) setD(newDoc(kind, DEFAULTS, { name: client.name, email: client.email ?? "" }, [])); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [busy, onClose]);

  const up = (patch: Partial<DocData>) => setD(x => x ? { ...x, ...patch } : x);
  const total = useMemo(() => d ? (kind === "invoice" ? invoiceTotals(d).total : contractValue(d)) : 0, [d, kind]);

  if (!d || !defs) return (
    <div className="fixed inset-0 z-[80] grid place-items-center" style={{ background: "rgba(0,0,0,.6)" }}>
      <p className="text-sm flex items-center gap-2" style={{ color: "#fff" }}><Loader2 size={15} className="animate-spin" />Preparing the {KIND_LABEL[kind].toLowerCase()}…</p>
    </div>
  );

  const pickPkg = (p: Pkg) => {
    const patch: Partial<DocData> = { pkg: { ...p } };
    if (kind === "invoice") patch.items = itemsFor(p, d.months, d.tracks);
    up(patch);
  };
  const toggleTrack = (t: TrackRef) => {
    const on = d.sessionIds.includes(t.id);
    const sessionIds = on ? d.sessionIds.filter(x => x !== t.id) : [...d.sessionIds, t.id];
    const titles = on ? d.tracks.filter(x => x !== t.title) : [...d.tracks, t.title];
    up({ sessionIds, tracks: titles });
  };

  const save = async (then?: "issue" | "paid") => {
    let pay = {};
    if (then === "paid") { const p = await askPaid(`${doc?.number ?? "Invoice"} — payment received`, `${client.name} · ${inr(total)}`); if (!p) return null; pay = p; }
    setBusy(then ?? "save"); setErr(""); setMsg("");
    try {
      const r = await api<{ doc: StudioDoc; error?: string }>("/api/docs", { method: "POST", body: JSON.stringify({ action: "save", id: doc?.id, userId: client.id, kind, data: d }) });
      let saved = r.doc;
      if (then) saved = (await api<{ doc: StudioDoc }>("/api/docs", { method: "POST", body: JSON.stringify({ action: then, id: saved.id, ...(then === "paid" ? pay : {}) }) })).doc;
      setDoc(saved); onSaved(saved);
      setMsg(then === "issue" ? `Issued as ${saved.number} — ${client.name} can now see it on their profile.` : then === "paid" ? `Marked paid · ${saved.number}` : "Saved");
      return saved;
    } catch (e) { setErr((e as Error).message); return null; } finally { setBusy(""); }
  };
  const openPdf = async () => {
    const saved = await save();
    if (saved) window.open(`/projects/docs/${saved.id}?print=1`, "_blank", "noopener");
  };
  const saveDefaults = async () => {
    setBusy("defaults"); setErr("");
    try {
      const next: Defaults = { ...defs, studio: d.studio, revisionPolicy: d.revisionPolicy, paymentTerms: d.paymentTerms, turnaround: d.turnaround,
        paymentDetails: d.paymentDetails || defs.paymentDetails, invoiceNotes: kind === "invoice" ? d.notes : defs.invoiceNotes };
      const r = await api<{ defaults: Defaults }>("/api/docs", { method: "POST", body: JSON.stringify({ action: "saveDefaults", defaults: next }) });
      setDefs(normalizeDefaults(r.defaults)); setMsg("Saved as your defaults for new documents");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };
  const setPkgList = (list: Pkg[]) => setDefs({ ...defs, packages: list });
  const status = doc?.status ?? "draft";

  return (
    <div className="fixed inset-0 z-[80] flex flex-col" style={{ background: "var(--background)", color: "var(--text)" }} role="dialog" aria-modal="true" aria-label={`${KIND_LABEL[kind]} for ${client.name}`}>
      {/* top bar */}
      <div className="flex flex-wrap items-center gap-2 px-3 sm:px-5 py-2.5 border-b" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
        <div className="min-w-0 mr-auto">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.18em]" style={{ color: NS }}>{doc?.number ?? `New ${KIND_LABEL[kind].toLowerCase()}`} · {status}</p>
          <p className="text-[15px] font-bold truncate">{KIND_LABEL[kind]} for {client.name} <span className="font-semibold" style={{ color: "var(--text-muted)" }}>· {inr(total)}</span></p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button onClick={() => save()} disabled={!!busy} className="h-9 px-3 rounded-md border text-[12.5px] font-semibold flex items-center gap-1.5 disabled:opacity-60" style={{ borderColor: "var(--border)" }}>{busy === "save" ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}{status === "draft" ? "Save draft" : "Save changes"}</button>
          <button onClick={openPdf} disabled={!!busy} className="h-9 px-3 rounded-md border text-[12.5px] font-semibold flex items-center gap-1.5 disabled:opacity-60" style={{ borderColor: "var(--border)" }}><FileDown size={14} />PDF</button>
          {status === "draft" && <button onClick={() => save("issue")} disabled={!!busy} className="h-9 px-3 rounded-md text-[12.5px] font-bold flex items-center gap-1.5 disabled:opacity-60" style={{ background: NS, color: "var(--ns-ink, #0b1a06)" }}>{busy === "issue" ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}Issue to client</button>}
          {kind === "invoice" && status === "issued" && <button onClick={() => save("paid")} disabled={!!busy} className="h-9 px-3 rounded-md text-[12.5px] font-bold flex items-center gap-1.5 disabled:opacity-60" style={{ background: "#16a34a", color: "#fff" }}>{busy === "paid" ? <Loader2 size={14} className="animate-spin" /> : <BadgeIndianRupee size={14} />}Mark paid</button>}
          <button onClick={onClose} disabled={!!busy} aria-label="Close" className="h-9 w-9 rounded-md border grid place-items-center" style={{ borderColor: "var(--border)" }}><X size={16} /></button>
        </div>
        {(msg || err) && <p className="basis-full text-[12px] font-semibold flex items-center gap-1.5" style={{ color: err ? "#EF4444" : NS }}>{!err && <CheckCircle2 size={13} />}{err || msg}</p>}
        <div className="basis-full flex lg:hidden rounded-lg border p-1 gap-1" style={{ borderColor: "var(--border)" }}>
          {(["edit", "preview"] as const).map(k => <button key={k} onClick={() => setPane(k)} className="flex-1 h-8 rounded-md text-[12.5px] font-semibold capitalize" style={pane === k ? { background: "var(--ns-soft, rgba(163,230,53,.14))", color: NS } : { color: "var(--text-muted)" }}>{k}</button>)}
        </div>
      </div>

      <div className="flex-1 min-h-0 grid lg:grid-cols-[minmax(360px,460px)_minmax(0,1fr)]">
        {/* form */}
        <div className={`${pane === "edit" ? "flex" : "hidden"} lg:flex flex-col gap-3 overflow-y-auto p-3 sm:p-4 border-r`} style={{ borderColor: "var(--border)" }}>
          <Section title="What is this for?">
            <div className="grid grid-cols-3 gap-1.5">
              {(Object.keys(CATEGORY_LABEL) as DocCategory[]).map(k => (
                <button key={k} type="button" onClick={() => {
                  const patch: Partial<DocData> = { category: k };
                  // a platform plan invoice: start from the client's plan price, one month
                  if (k === "platform" && kind === "invoice") { const p = PLATFORM_PLANS.pro; patch.items = [{ desc: `NOKASHI ${p.name} plan — 1 month`, qty: 1, rate: p.price }]; patch.sessionIds = []; patch.tracks = []; }
                  up(patch);
                }} className="rounded-lg border px-2 py-2 text-[11.5px] font-semibold leading-tight"
                  style={{ borderColor: d.category === k ? NS : "var(--border)", background: d.category === k ? "var(--ns-soft, rgba(163,230,53,.1))" : "transparent" }}>{CATEGORY_LABEL[k]}</button>
              ))}
            </div>
            {d.category === "platform" && kind === "invoice" && (
              <div className="flex flex-wrap gap-1.5">
                {Object.values(PLATFORM_PLANS).filter(p => p.price > 0).map(p => (
                  <button key={p.name} type="button" onClick={() => up({ items: [{ desc: `NOKASHI ${p.name} plan — 1 month`, qty: 1, rate: p.price }] })} className="h-8 px-2.5 rounded-md border text-[12px] font-semibold" style={{ borderColor: "var(--border)" }}>{p.name} · {inr(p.price)}/month</button>
                ))}
                <span className="text-[11px] self-center" style={{ color: "var(--text-muted)" }}>change quantity for more months</span>
              </div>
            )}
          </Section>

          <Section title="Dates">
            <div className="grid grid-cols-2 gap-2.5">
              <Field label={kind === "invoice" ? "Invoice date" : "Agreement date"}><input type="date" className={inputCls} style={inputStyle} value={d.date} onChange={e => up({ date: e.target.value })} /></Field>
              {kind === "invoice"
                ? <Field label="Due date"><input type="date" className={inputCls} style={inputStyle} value={d.dueDate} onChange={e => up({ dueDate: e.target.value })} /></Field>
                : <Field label="Start date"><input type="date" className={inputCls} style={inputStyle} value={d.startDate} onChange={e => up({ startDate: e.target.value })} /></Field>}
            </div>
          </Section>

          <Section title="Client" right={<span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>from their profile · edit freely</span>}>
            <PartyFields p={d.client} set={client => up({ client })} />
          </Section>

          <Section title="Package & price">
            <div className="grid grid-cols-2 gap-1.5">
              {defs.packages.map(p => (
                <button key={p.id} type="button" onClick={() => pickPkg(p)} className="rounded-lg border p-2 text-left"
                  style={{ borderColor: d.pkg.id === p.id ? NS : "var(--border)", background: d.pkg.id === p.id ? "var(--ns-soft, rgba(163,230,53,.1))" : "transparent" }}>
                  <p className="text-[12px] font-bold leading-tight">{p.name}</p>
                  <p className="text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>{inr(p.price)} {p.unit}</p>
                </button>
              ))}
              <button type="button" onClick={() => pickPkg({ id: "custom", name: "Custom package", price: d.pkg.price, unit: d.pkg.unit, tracks: d.pkg.tracks, note: "" })} className="rounded-lg border border-dashed p-2 text-left"
                style={{ borderColor: d.pkg.id === "custom" ? NS : "var(--border)" }}>
                <p className="text-[12px] font-bold leading-tight">Custom</p><p className="text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>your own price</p>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Package name" wide><input className={inputCls} style={inputStyle} value={d.pkg.name} onChange={e => up({ pkg: { ...d.pkg, name: e.target.value } })} /></Field>
              <Field label="Price (₹)"><input type="number" min={0} className={inputCls} style={inputStyle} value={d.pkg.price} onChange={e => up({ pkg: { ...d.pkg, price: Number(e.target.value) } })} /></Field>
              <Field label="Charged">
                <select className={inputCls} style={inputStyle} value={d.pkg.unit} onChange={e => up({ pkg: { ...d.pkg, unit: e.target.value as Pkg["unit"] } })}>
                  <option value="per track">per track</option><option value="per month">per month</option>
                </select>
              </Field>
              {d.pkg.unit === "per month" && <>
                <Field label="Tracks per month"><input type="number" min={1} className={inputCls} style={inputStyle} value={d.pkg.tracks} onChange={e => up({ pkg: { ...d.pkg, tracks: Number(e.target.value) } })} /></Field>
                <Field label="Months"><input type="number" min={1} className={inputCls} style={inputStyle} value={d.months} onChange={e => up({ months: Number(e.target.value) })} /></Field>
              </>}
              <Field label="Package note" wide><textarea rows={2} className={`${inputCls} h-auto py-1.5`} style={inputStyle} value={d.pkg.note} onChange={e => up({ pkg: { ...d.pkg, note: e.target.value } })} /></Field>
            </div>
            {kind === "contract" && <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>Agreed fee: <b style={{ color: "var(--text)" }}>{inr(contractValue(d))}</b></p>}
          </Section>

          <Section title={`Tracks (${d.tracks.length})`}>
            {tracks.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>From their Studio Sessions — ticked tracks show this document on the artist&apos;s track row.</p>
                {tracks.map(t => (
                  <label key={t.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer" style={{ background: d.sessionIds.includes(t.id) ? "var(--ns-soft, rgba(163,230,53,.1))" : "transparent" }}>
                    <input type="checkbox" checked={d.sessionIds.includes(t.id)} onChange={() => toggleTrack(t)} style={{ accentColor: "#A3E635" }} />
                    <span className="text-[12.5px] font-semibold truncate">{t.title}</span>
                    <span className="text-[10.5px] font-mono ml-auto" style={{ color: "var(--text-muted)" }}>{t.code} · {t.status}</span>
                  </label>
                ))}
              </div>
            )}
            {d.tracks.filter(t => !tracks.some(x => x.title === t)).map(t => (
              <div key={t} className="flex items-center gap-2 text-[12.5px]"><span className="flex-1 truncate">{t}</span>
                <button type="button" onClick={() => up({ tracks: d.tracks.filter(x => x !== t) })} aria-label="Remove" style={{ color: "var(--text-muted)" }}><Trash2 size={13} /></button></div>
            ))}
            <div className="flex gap-1.5">
              <input className={inputCls} style={inputStyle} placeholder="Add a track title by hand" value={newTrack} onChange={e => setNewTrack(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter" && newTrack.trim()) { up({ tracks: [...d.tracks, newTrack.trim()] }); setNewTrack(""); } }} />
              <button type="button" onClick={() => { if (newTrack.trim()) { up({ tracks: [...d.tracks, newTrack.trim()] }); setNewTrack(""); } }} className="h-9 px-3 rounded-md border text-[12px] font-semibold shrink-0" style={{ borderColor: "var(--border)" }}>Add</button>
            </div>
          </Section>

          {kind === "invoice" ? <>
            <Section title="Line items" right={<button type="button" onClick={() => up({ items: itemsFor(d.pkg, d.months, d.tracks) })} className="h-7 px-2 rounded-md border text-[11px] font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)" }}><RotateCcw size={12} />From package</button>}>
              {d.items.map((it, i) => (
                <div key={i} className="rounded-lg border p-2 flex flex-col gap-1.5" style={{ borderColor: "var(--border)" }}>
                  <input className={inputCls} style={inputStyle} placeholder="Description" value={it.desc} onChange={e => up({ items: d.items.map((x, k) => k === i ? { ...x, desc: e.target.value } : x) })} />
                  <div className="flex gap-1.5 items-center">
                    <input type="number" min={0} className={`${inputCls} w-20`} style={inputStyle} value={it.qty} onChange={e => up({ items: d.items.map((x, k) => k === i ? { ...x, qty: Number(e.target.value) } : x) })} aria-label="Quantity" />
                    <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>×</span>
                    <input type="number" min={0} className={inputCls} style={inputStyle} value={it.rate} onChange={e => up({ items: d.items.map((x, k) => k === i ? { ...x, rate: Number(e.target.value) } : x) })} aria-label="Rate" />
                    <span className="text-[12px] font-semibold whitespace-nowrap w-24 text-right">{inr((Number(it.qty) || 0) * (Number(it.rate) || 0))}</span>
                    <button type="button" onClick={() => up({ items: d.items.filter((_, k) => k !== i) })} aria-label="Remove line" className="w-8 h-9 shrink-0 rounded-md border grid place-items-center" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><Trash2 size={13} /></button>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => up({ items: [...d.items, { desc: "", qty: 1, rate: 0 }] })} className="h-8 px-2.5 rounded-md border text-[12px] font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)" }}><Plus size={13} />Add line</button>
                <button type="button" onClick={() => up({ items: [...d.items, { desc: "Additional changes after the 2 included revision rounds", qty: 1, rate: defs.extraChangeFee }] })} className="h-8 px-2.5 rounded-md border text-[12px] font-semibold flex items-center gap-1" style={{ borderColor: "var(--border)" }}><Plus size={13} />Extra changes ({inr(defs.extraChangeFee)} each)</button>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <Field label="Discount (₹)"><input type="number" min={0} className={inputCls} style={inputStyle} value={d.discount} onChange={e => up({ discount: Number(e.target.value) })} /></Field>
                <Field label="Tax / GST %"><input type="number" min={0} step="0.5" className={inputCls} style={inputStyle} value={d.taxPct} onChange={e => up({ taxPct: Number(e.target.value) })} /></Field>
                <Field label="Already paid (₹)"><input type="number" min={0} className={inputCls} style={inputStyle} value={d.paid} onChange={e => up({ paid: Number(e.target.value) })} /></Field>
              </div>
              <p className="text-[12.5px]">Total <b>{inr(invoiceTotals(d).total)}</b> · balance due <b style={{ color: NS }}>{inr(invoiceTotals(d).balance)}</b></p>
            </Section>
            <Section title="Payment details & notes">
              <Field label="Bank / UPI details"><textarea rows={3} className={`${inputCls} h-auto py-1.5`} style={inputStyle} placeholder={"Account name, bank, A/C no., IFSC\nUPI ID"} value={d.paymentDetails} onChange={e => up({ paymentDetails: e.target.value })} /></Field>
              <Field label="Notes & terms"><textarea rows={3} className={`${inputCls} h-auto py-1.5`} style={inputStyle} value={d.notes} onChange={e => up({ notes: e.target.value })} /></Field>
            </Section>
          </> : <>
            <Section title="Delivery">
              <textarea rows={2} className={`${inputCls} h-auto py-1.5`} style={inputStyle} value={d.turnaround} onChange={e => up({ turnaround: e.target.value })} />
            </Section>
            <Section title="Revision policy"><Lines list={d.revisionPolicy} set={revisionPolicy => up({ revisionPolicy })} add="Add a revision point" /></Section>
            <Section title="Payment terms"><Lines list={d.paymentTerms} set={paymentTerms => up({ paymentTerms })} add="Add a payment term" /></Section>
            <Section title="Additional terms" open={!!d.extraTerms}>
              <textarea rows={3} className={`${inputCls} h-auto py-1.5`} style={inputStyle} placeholder="Anything specific to this client (credits, deadlines, ownership…)" value={d.extraTerms} onChange={e => up({ extraTerms: e.target.value })} />
            </Section>
          </>}

          <Section title="Studio details" open={!d.studio.email && !d.studio.phone}>
            <PartyFields p={d.studio} set={studio => up({ studio })} />
          </Section>

          <Section title="Price list & defaults" open={false}>
            <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>Change prices any time. These are used to start new documents; this document keeps what you set above.</p>
            {defs.packages.map((p, i) => (
              <div key={p.id} className="rounded-lg border p-2 grid grid-cols-[1fr_110px] gap-1.5" style={{ borderColor: "var(--border)" }}>
                <input className={inputCls} style={inputStyle} value={p.name} onChange={e => setPkgList(defs.packages.map((x, k) => k === i ? { ...x, name: e.target.value } : x))} aria-label="Package name" />
                <input type="number" min={0} className={inputCls} style={inputStyle} value={p.price} onChange={e => setPkgList(defs.packages.map((x, k) => k === i ? { ...x, price: Number(e.target.value) } : x))} aria-label="Price" />
              </div>
            ))}
            <Field label="Extra change fee (₹)"><input type="number" min={0} className={inputCls} style={inputStyle} value={defs.extraChangeFee} onChange={e => setDefs({ ...defs, extraChangeFee: Number(e.target.value) })} /></Field>
            <button type="button" onClick={saveDefaults} disabled={!!busy} className="h-9 px-3 rounded-md text-[12.5px] font-bold flex items-center justify-center gap-1.5 disabled:opacity-60" style={{ background: NS, color: "var(--ns-ink, #0b1a06)" }}>
              {busy === "defaults" ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}Save prices, studio details &amp; terms as default
            </button>
          </Section>
        </div>

        {/* live preview */}
        <div className={`${pane === "preview" ? "block" : "hidden"} lg:block overflow-auto p-3 sm:p-6`} style={{ background: "color-mix(in srgb, var(--background) 70%, #000)" }}>
          <DocView kind={kind} d={d} number={doc?.number ?? null} status={status} />
        </div>
      </div>
    </div>
  );
}

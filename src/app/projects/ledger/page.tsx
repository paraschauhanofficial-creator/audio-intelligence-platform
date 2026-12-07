"use client";
// Ledger (admins only) — the Nokashi Studios account book, financial year April → March.
// Income from paid invoices arrives by itself; add expenses (and any other income) by hand.
// Year end: Download Excel (Ledger · Monthly · By category) and the printable PDF ledger book.
import { askPaid } from "@/components/docs/askPaid";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, Plus, Loader2, Search, ArrowDownLeft, ArrowUpRight, Scale, ListOrdered, FileSpreadsheet, FileDown, Pencil, Trash2, X, ReceiptText } from "lucide-react";
import Navbar from "@/components/Navbar";
import { api } from "@/lib/music/client";
import { saveBlob } from "@/lib/zip";
import { inr, type StudioDoc } from "@/lib/studioDocs";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, METHODS, fyLabel, fyRange, istToday, ledgerWorkbook, registerRows, registerTotals, summarize, type LedgerEntry, type LedgerType } from "@/lib/ledger";

const AMBER = "#F0A500", IN = "#22C55E", OUT = "#F43F5E";
type Resp = { fy: number; years: number[]; entries: LedgerEntry[]; setupRequired?: boolean; error?: string };

export default function LedgerPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}

function Inner() {
  const router = useRouter();
  const [fy, setFy] = useState<number | null>(null);
  const [d, setD] = useState<Resp | null>(null), [err, setErr] = useState("");
  const [type, setType] = useState<"all" | LedgerType | "pending">("all"), [cat, setCat] = useState(""), [q, setQ] = useState("");
  const [paying, setPaying] = useState("");
  const [edit, setEdit] = useState<Partial<LedgerEntry> | null>(null);
  // Invoice register: every numbered invoice of the year (Studio Session, platform subscription, other) — paid, pending or void
  const [view, setView] = useState<"book" | "register">("book");
  const [invoices, setInvoices] = useState<StudioDoc[]>([]);
  const [rStatus, setRStatus] = useState<"all" | "Pending" | "Paid" | "Void">("all");

  const load = useCallback((y?: number) => {
    api<Resp>(`/api/ledger${y ? `?fy=${y}` : ""}`).then(r => {
      setD(r); setFy(r.fy); setErr("");
      api<{ invoices?: StudioDoc[] }>(`/api/docs?scope=register&fy=${r.fy}`).then(x => setInvoices(x.invoices ?? [])).catch(() => setInvoices([]));
    })
      .catch(e => { if (/admins only/i.test((e as Error).message)) router.replace("/projects"); else setErr((e as Error).message); });
  }, [router]);
  useEffect(() => { load(); }, [load]);

  const entries = useMemo(() => d?.entries ?? [], [d]);
  const sum = useMemo(() => summarize(entries, fy ?? 0), [entries, fy]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return entries.filter(e => (type === "all" || e.type === type) && (!cat || e.category === cat) &&
      (!t || `${e.description} ${e.party} ${e.category} ${e.doc_number ?? ""} ${e.reference} ${e.notes}`.toLowerCase().includes(t)));
  }, [entries, type, cat, q]);
  const cats = [...new Set(entries.map(e => e.category))].sort();
  const peak = Math.max(1, ...sum.months.map(m => Math.max(m.income, m.expense)));

  const excel = () => { if (fy == null) return; saveBlob(ledgerWorkbook(entries, fy, invoices), `Nokashi Studios - Ledger ${fyLabel(fy)}.xlsx`); };
  const reg = useMemo(() => registerRows(invoices), [invoices]);
  const rt = useMemo(() => registerTotals(reg), [reg]);
  // bills issued but not yet paid — shown in the account book too (not counted as income until paid)
  const pendingBills = useMemo(() => {
    const t = q.trim().toLowerCase();
    return reg.filter(r => r.status === "Pending" && (type === "all" || type === "pending" || type === "income") && !cat && (!t || `${r.number} ${r.client} ${r.what} ${r.for}`.toLowerCase().includes(t))).reverse();
  }, [reg, type, cat, q]);
  const markPaid = async (id: string, number: string, amount: number, client: string) => {
    const p = await askPaid(`${number} — payment received`, `${client} · ${inr(amount)}`);
    if (!p) return;
    setPaying(id);
    try { await api("/api/docs", { method: "POST", body: JSON.stringify({ action: "paid", id, ...p }) }); load(fy ?? undefined); }
    catch (x) { window.alert((x as Error).message); } finally { setPaying(""); }
  };
  const regList = useMemo(() => {
    const t = q.trim().toLowerCase();
    return [...reg].reverse().filter(r => (rStatus === "all" || r.status === rStatus) && (!t || `${r.number} ${r.client} ${r.what} ${r.for}`.toLowerCase().includes(t)));
  }, [reg, rStatus, q]);
  const remove = async (e: LedgerEntry) => {
    if (!window.confirm(`Delete this ${e.type} of ${inr(e.amount)}?`)) return;
    try { await api("/api/ledger", { method: "POST", body: JSON.stringify({ action: "delete", id: e.id }) }); load(fy ?? undefined); }
    catch (x) { window.alert((x as Error).message); }
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <Navbar accentColor={AMBER} />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-24 pb-16">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 mr-auto">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: AMBER }}>FY Accounts · admin</p>
            <h1 className="text-3xl font-extrabold tracking-tight mt-1 flex items-center gap-2"><BookOpen size={26} style={{ color: AMBER }} />Ledger</h1>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>Every rupee in and out. Paid invoices come in by themselves — add expenses by hand. Financial year April → March.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select value={fy ?? ""} onChange={e => { const y = Number(e.target.value); setFy(y); load(y); }} aria-label="Financial year"
              className="h-10 rounded-lg border px-3 text-sm font-semibold" style={{ borderColor: "var(--border)", background: "var(--surface)", color: "var(--text)" }}>
              {(d?.years ?? (fy ? [fy] : [])).map(y => <option key={y} value={y}>{fyLabel(y)}</option>)}
            </select>
            <button onClick={() => setEdit({ type: "expense", entry_date: istToday(), category: EXPENSE_CATEGORIES[0], method: "UPI" })} disabled={!!d?.setupRequired}
              className="h-10 px-3.5 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 disabled:opacity-50" style={{ background: AMBER, color: "#1a1200" }}><Plus size={15} />Add entry</button>
            <button onClick={excel} disabled={!d || !!d.setupRequired} className="h-10 px-3 rounded-lg border text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50" style={{ borderColor: "var(--border)", background: "var(--surface)" }}><FileSpreadsheet size={15} style={{ color: IN }} />Excel</button>
            <a href={fy != null ? `/projects/ledger/book?fy=${fy}` : "#"} className="h-10 px-3 rounded-lg border text-sm font-semibold inline-flex items-center gap-1.5" style={{ borderColor: "var(--border)", background: "var(--surface)" }}><FileDown size={15} style={{ color: AMBER }} />Ledger book (PDF)</a>
          </div>
        </div>

        {err && <p className="mt-6 text-sm" style={{ color: "#EF4444" }}>{err}</p>}
        {!d && !err && <p className="mt-16 text-center text-sm flex items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Opening the ledger…</p>}
        {d?.setupRequired && <div className="mt-6 rounded-xl border p-4 text-sm" style={{ borderColor: "#F0A50066", background: "#F0A50012" }}>Run <b>supabase/ledger.sql</b> once in Supabase → SQL Editor, then reload.</div>}

        {d && !d.setupRequired && fy != null && <>
          <div role="tablist" aria-label="Ledger views" className="inline-flex rounded-xl border p-1 gap-1 mt-5" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
            {([["book", "Account book", entries.length], ["register", "Invoice register", reg.length]] as const).map(([k, l, n]) => (
              <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)} className="h-9 px-3.5 rounded-lg text-[13px] font-semibold flex items-center gap-1.5"
                style={view === k ? { background: `${AMBER}22`, color: AMBER } : { color: "var(--text-muted)" }}>{l}<span className="text-[11px] opacity-70">{n}</span>{k === "register" && rt.pendingCount > 0 && <span className="text-[10px] font-bold px-1.5 rounded-full" style={{ background: AMBER, color: "#1a1200" }}>{rt.pendingCount} pending</span>}</button>
            ))}
          </div>
          <p className="text-[12px] mt-3" style={{ color: "var(--text-muted)" }}>{fyLabel(fy)} · {new Date(fyRange(fy).from).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} – {new Date(fyRange(fy).to).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</p>
          {view === "register" && <Register rows={regList} totals={rt} status={rStatus} setStatus={setRStatus} q={q} setQ={setQ} onPaid={markPaid} paying={paying} />}
          {view === "book" && <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
            {[{ l: "Income", v: inr(sum.income), I: ArrowDownLeft, c: IN }, { l: "Expenses", v: inr(sum.expense), I: ArrowUpRight, c: OUT }, { l: sum.net >= 0 ? "Net profit" : "Net loss", v: inr(Math.abs(sum.net)), I: Scale, c: sum.net >= 0 ? AMBER : OUT }, { l: `Pending bills · ${rt.pendingCount}`, v: inr(rt.pending), I: ListOrdered, c: AMBER }].map(k => (
              <div key={k.l} className="rounded-2xl border p-3 sm:p-4 flex items-center gap-2.5 sm:gap-3 min-w-0" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
                <span className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg grid place-items-center shrink-0" style={{ background: `${k.c}1f`, color: k.c }}><k.I size={17} /></span>
                <div className="min-w-0"><p className="text-[17px] sm:text-2xl font-extrabold leading-none whitespace-nowrap">{k.v}</p><p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{k.l}</p></div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 mt-4">
            {/* month by month */}
            <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Month by month">
              <div className="flex items-center gap-3"><h3 className="text-[15px] font-semibold mr-auto">Month by month</h3>
                <span className="text-[11px] flex items-center gap-1" style={{ color: "var(--text-muted)" }}><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: IN }} />In</span>
                <span className="text-[11px] flex items-center gap-1" style={{ color: "var(--text-muted)" }}><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: OUT }} />Out</span></div>
              <div className="grid grid-cols-12 gap-1 sm:gap-2 mt-4 h-40 items-end">
                {sum.months.map(m => (
                  <div key={m.key} className="flex flex-col items-center gap-1 h-full justify-end" title={`${m.label}: in ${inr(m.income)}, out ${inr(m.expense)}, net ${inr(m.net)}`}>
                    <div className="flex items-end gap-[2px] w-full justify-center flex-1">
                      <div className="w-1/2 max-w-[14px] rounded-t" style={{ height: `${(m.income / peak) * 100}%`, minHeight: m.income ? 3 : 0, background: IN }} />
                      <div className="w-1/2 max-w-[14px] rounded-t" style={{ height: `${(m.expense / peak) * 100}%`, minHeight: m.expense ? 3 : 0, background: OUT }} />
                    </div>
                    <span className="text-[9.5px] sm:text-[10.5px]" style={{ color: "var(--text-muted)" }}>{m.label.slice(0, 3)}</span>
                  </div>
                ))}
              </div>
            </section>
            {/* by category */}
            <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="By category">
              <h3 className="text-[15px] font-semibold">By category</h3>
              {[{ t: "Income", list: sum.incomeByCat, c: IN, total: sum.income }, { t: "Expenses", list: sum.expenseByCat, c: OUT, total: sum.expense }].map(g => (
                <div key={g.t} className="mt-3">
                  <p className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: g.c }}>{g.t}</p>
                  {g.list.length === 0 && <p className="text-[12px] mt-1" style={{ color: "var(--text-muted)" }}>Nothing yet</p>}
                  {g.list.slice(0, 6).map(c => (
                    <div key={c.category} className="mt-1.5">
                      <div className="flex text-[12px]"><span className="truncate mr-auto">{c.category}</span><b>{inr(c.amount)}</b></div>
                      <div className="h-1.5 rounded-full mt-1" style={{ background: "var(--background)" }}><div className="h-full rounded-full" style={{ width: `${g.total ? (c.amount / g.total) * 100 : 0}%`, background: g.c }} /></div>
                    </div>
                  ))}
                </div>
              ))}
            </section>
          </div>

          {/* entries */}
          <section className="rounded-2xl border mt-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Entries">
            <div className="flex flex-wrap gap-2 p-3 sm:p-4 border-b" style={{ borderColor: "var(--border)" }}>
              <div className="inline-flex rounded-lg border p-1 gap-1" style={{ borderColor: "var(--border)" }}>
                {(["all", "income", "expense", "pending"] as const).map(k => <button key={k} onClick={() => setType(k)} className="h-8 px-3 rounded-md text-[12px] font-semibold capitalize" style={type === k ? { background: `${AMBER}22`, color: AMBER } : { color: "var(--text-muted)" }}>{k}</button>)}
              </div>
              <select value={cat} onChange={e => setCat(e.target.value)} className="h-10 rounded-lg border px-2.5 text-[13px]" style={{ borderColor: "var(--border)", background: "var(--background)", color: "var(--text)" }} aria-label="Category">
                <option value="">All categories</option>{cats.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <div className="flex-1 min-w-[180px] h-10 rounded-lg border flex items-center gap-2 px-3" style={{ borderColor: "var(--border)", background: "var(--background)" }}>
                <Search size={15} style={{ color: "var(--text-muted)" }} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search party, invoice, note…" className="flex-1 bg-transparent outline-none text-sm min-w-0" />
              </div>
            </div>
            {pendingBills.length > 0 && (
              <div className="divide-y" style={{ borderColor: "var(--border)" }}>
                {pendingBills.map(r => (
                  <div key={r.id} className="px-3 sm:px-4 py-3 flex items-center gap-3" style={{ borderColor: "var(--border)", background: `${AMBER}0d` }}>
                    <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: `${AMBER}1f`, color: AMBER }}><ReceiptText size={16} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold truncate"><a href={`/projects/docs/${r.id}`} className="font-mono hover:underline">{r.number}</a><span className="font-normal" style={{ color: "var(--text-muted)" }}> · {r.client}</span></p>
                      <p className="text-[11.5px] truncate" style={{ color: "var(--text-muted)" }}>Billed {new Date(r.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {r.for} · <b style={{ color: AMBER }}>pending — not yet received</b></p>
                    </div>
                    <p className="text-[14px] font-bold whitespace-nowrap" style={{ color: AMBER }}>{inr(r.due || r.amount)}</p>
                    <button onClick={() => markPaid(r.id, r.number, r.due || r.amount, r.client)} disabled={!!paying} className="h-8 px-2.5 rounded-md text-[11.5px] font-bold shrink-0 inline-flex items-center gap-1 disabled:opacity-60" style={{ background: IN, color: "#04210f" }}>
                      {paying === r.id ? <Loader2 size={12} className="animate-spin" /> : null}Mark paid
                    </button>
                  </div>
                ))}
              </div>
            )}
            {type !== "pending" && list.length === 0 && pendingBills.length === 0 && <p className="p-8 text-center text-sm" style={{ color: "var(--text-muted)" }}>{entries.length ? "No entries match." : `No entries in ${fyLabel(fy)} yet. Paid invoices appear here by themselves; add expenses with “Add entry”.`}</p>}
            <div className="divide-y" style={{ borderColor: "var(--border)" }}>
              {type !== "pending" && list.map(e => (
                <div key={e.id} className="px-3 sm:px-4 py-3 flex items-center gap-3" style={{ borderColor: "var(--border)" }}>
                  <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: `${e.type === "income" ? IN : OUT}1f`, color: e.type === "income" ? IN : OUT }}>{e.type === "income" ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold truncate">{e.description || e.category}{e.party && <span className="font-normal" style={{ color: "var(--text-muted)" }}> · {e.party}</span>}</p>
                    <p className="text-[11.5px] truncate" style={{ color: "var(--text-muted)" }}>
                      {new Date(e.entry_date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {e.category}{e.method ? ` · ${e.method}` : ""}{e.reference ? ` · ref ${e.reference}` : ""}
                      {e.doc_id && <> · <a href={`/projects/docs/${e.doc_id}`} className="underline inline-flex items-center gap-0.5"><ReceiptText size={11} />{e.doc_number ?? "invoice"}</a></>}
                    </p>
                  </div>
                  <p className="text-[14px] font-bold whitespace-nowrap" style={{ color: e.type === "income" ? IN : OUT }}>{e.type === "income" ? "+" : "−"}{inr(e.amount)}</p>
                  <div className="flex gap-1 shrink-0">
                    <button onClick={() => setEdit(e)} aria-label="Edit" className="w-8 h-8 rounded-md border grid place-items-center" style={{ borderColor: "var(--border)" }}><Pencil size={13} /></button>
                    {!e.doc_id && <button onClick={() => remove(e)} aria-label="Delete" className="w-8 h-8 rounded-md border grid place-items-center" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}><Trash2 size={13} /></button>}
                  </div>
                </div>
              ))}
            </div>
          </section>
          </>}
        </>}
      </main>
      {edit && <EntryDialog e={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(fy ?? undefined); }} />}
    </div>
  );
}

function EntryDialog({ e: start, onClose, onSaved }: { e: Partial<LedgerEntry>; onClose: () => void; onSaved: () => void }) {
  const [e, setE] = useState<Partial<LedgerEntry>>(start);
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const fromInvoice = !!e.doc_id;
  const up = (p: Partial<LedgerEntry>) => setE(x => ({ ...x, ...p }));
  const cats = e.type === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const inp = "w-full h-10 rounded-lg border px-3 text-[13px] bg-transparent outline-none disabled:opacity-60";
  const st = { borderColor: "var(--border)", background: "var(--background)", color: "var(--text)" } as const;
  const save = async () => {
    setBusy(true); setErr("");
    try { await api("/api/ledger", { method: "POST", body: JSON.stringify(e.id ? { action: "update", id: e.id, entry: e } : { action: "add", entry: e }) }); onSaved(); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  useEffect(() => { const k = (ev: KeyboardEvent) => { if (ev.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const L = ({ t, children }: { t: string; children: React.ReactNode }) => <label className="flex flex-col gap-1"><span className="text-[10.5px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--text-muted)" }}>{t}</span>{children}</label>;
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center p-3" style={{ background: "rgba(0,0,0,.6)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={e.id ? "Edit entry" : "Add entry"} onClick={ev => ev.stopPropagation()} className="w-full max-w-lg rounded-2xl border p-4 sm:p-5 max-h-[92vh] overflow-y-auto" style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}>
        <div className="flex items-center"><h3 className="text-[16px] font-bold mr-auto">{e.id ? "Edit entry" : "Add entry"}</h3><button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-md border grid place-items-center" style={{ borderColor: "var(--border)" }}><X size={15} /></button></div>
        {fromInvoice && <p className="text-[12px] mt-2 rounded-lg p-2.5" style={{ background: `${AMBER}14`, color: AMBER }}>This comes from invoice {e.doc_number}. Amount and date follow the invoice — change them there. You can add the payment method, reference and notes here.</p>}
        <div className="grid grid-cols-2 gap-3 mt-4">
          <div className="col-span-2 inline-flex rounded-lg border p-1 gap-1" style={{ borderColor: "var(--border)" }}>
            {(["expense", "income"] as const).map(t => <button key={t} disabled={fromInvoice} onClick={() => up({ type: t, category: (t === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES)[0] })} className="flex-1 h-9 rounded-md text-[13px] font-semibold capitalize disabled:opacity-60" style={e.type === t ? { background: `${t === "income" ? IN : OUT}22`, color: t === "income" ? IN : OUT } : { color: "var(--text-muted)" }}>{t === "income" ? "Money in" : "Money out"}</button>)}
          </div>
          <L t="Date"><input type="date" disabled={fromInvoice} className={inp} style={st} value={e.entry_date ?? ""} onChange={x => up({ entry_date: x.target.value })} /></L>
          <L t="Amount (₹)"><input type="number" min={0} step="0.01" disabled={fromInvoice} className={inp} style={st} value={e.amount ?? ""} onChange={x => up({ amount: Number(x.target.value) })} /></L>
          <div className="col-span-2"><L t="Category">
            <select disabled={fromInvoice} className={inp} style={st} value={e.category ?? ""} onChange={x => up({ category: x.target.value })}>
              {[...new Set([...(e.category ? [e.category] : []), ...cats])].map(c => <option key={c} value={c}>{c}</option>)}
            </select></L></div>
          <div className="col-span-2"><L t={e.type === "income" ? "Received from" : "Paid to"}><input disabled={fromInvoice} className={inp} style={st} value={e.party ?? ""} onChange={x => up({ party: x.target.value })} placeholder={e.type === "income" ? "Client name" : "Vendor, shop, person"} /></L></div>
          <div className="col-span-2"><L t="Description"><input disabled={fromInvoice} className={inp} style={st} value={e.description ?? ""} onChange={x => up({ description: x.target.value })} placeholder="What it was for" /></L></div>
          <L t="Method"><select className={inp} style={st} value={e.method ?? ""} onChange={x => up({ method: x.target.value })}><option value="">—</option>{METHODS.map(m => <option key={m} value={m}>{m}</option>)}</select></L>
          <L t="Reference"><input className={inp} style={st} value={e.reference ?? ""} onChange={x => up({ reference: x.target.value })} placeholder="UTR / bill no." /></L>
          <div className="col-span-2"><L t="Notes"><textarea rows={2} className={`${inp} h-auto py-2`} style={st} value={e.notes ?? ""} onChange={x => up({ notes: x.target.value })} /></L></div>
        </div>
        {err && <p className="text-xs mt-3" style={{ color: "#EF4444" }}>{err}</p>}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="h-10 px-4 rounded-lg border text-sm font-semibold" style={{ borderColor: "var(--border)" }}>Cancel</button>
          <button onClick={save} disabled={busy} className="h-10 px-4 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 disabled:opacity-60" style={{ background: AMBER, color: "#1a1200" }}>{busy && <Loader2 size={14} className="animate-spin" />}{e.id ? "Save" : "Add to ledger"}</button>
        </div>
      </div>
    </div>
  );
}

type RegRow = ReturnType<typeof registerRows>[number];
function Register({ rows, totals, status, setStatus, q, setQ, onPaid, paying }: { rows: RegRow[]; totals: ReturnType<typeof registerTotals>; status: "all" | "Pending" | "Paid" | "Void"; setStatus: (s: "all" | "Pending" | "Paid" | "Void") => void; q: string; setQ: (s: string) => void; onPaid: (id: string, number: string, amount: number, client: string) => void; paying: string }) {
  const tone = (s: string) => s === "Paid" ? IN : s === "Pending" ? AMBER : "#9ab3ae";
  return (
    <>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
        {[{ l: "Billed (excl. void)", v: inr(totals.billed), c: "#00B7FF" }, { l: "Received", v: inr(totals.received), c: IN }, { l: `Pending · ${totals.pendingCount} bill${totals.pendingCount === 1 ? "" : "s"}`, v: inr(totals.pending), c: AMBER }, { l: "Invoices numbered", v: String(totals.count), c: "#9ab3ae" }].map(k => (
          <div key={k.l} className="rounded-2xl border p-3 sm:p-4 min-w-0" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
            <p className="text-[17px] sm:text-2xl font-extrabold leading-none whitespace-nowrap" style={{ color: k.c }}>{k.v}</p><p className="text-[11px] mt-1.5" style={{ color: "var(--text-muted)" }}>{k.l}</p>
          </div>
        ))}
      </div>
      <p className="text-[11.5px] mt-3" style={{ color: "var(--text-muted)" }}>One running number for every invoice — Studio Session, platform subscription or other — in issue order. Paid bills are in the account book as income; pending ones are money still owed.</p>
      <section className="rounded-2xl border mt-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Invoice register">
        <div className="flex flex-wrap gap-2 p-3 sm:p-4 border-b" style={{ borderColor: "var(--border)" }}>
          <div className="inline-flex rounded-lg border p-1 gap-1 overflow-x-auto max-w-full" style={{ borderColor: "var(--border)" }}>
            {(["all", "Pending", "Paid", "Void"] as const).map(k => <button key={k} onClick={() => setStatus(k)} className="h-8 px-3 rounded-md text-[12px] font-semibold capitalize whitespace-nowrap" style={status === k ? { background: `${AMBER}22`, color: AMBER } : { color: "var(--text-muted)" }}>{k}</button>)}
          </div>
          <div className="flex-1 min-w-[180px] h-10 rounded-lg border flex items-center gap-2 px-3" style={{ borderColor: "var(--border)", background: "var(--background)" }}>
            <Search size={15} style={{ color: "var(--text-muted)" }} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search number, client…" className="flex-1 bg-transparent outline-none text-sm min-w-0" />
          </div>
        </div>
        {rows.length === 0 && <p className="p-8 text-center text-sm" style={{ color: "var(--text-muted)" }}>No invoices here. Invoices get their number when you issue them from Clients.</p>}
        <div className="divide-y" style={{ borderColor: "var(--border)" }}>
          {rows.map(r => (
            <div key={r.id} className="px-3 sm:px-4 py-3 flex items-center gap-3" style={{ borderColor: "var(--border)" }}>
              <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: `${tone(r.status)}1f`, color: tone(r.status) }}><ReceiptText size={16} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold truncate"><a href={`/projects/docs/${r.id}`} className="font-mono hover:underline">{r.number}</a> <span className="font-normal" style={{ color: "var(--text-muted)" }}>· {r.client}</span></p>
                <p className="text-[11.5px] truncate" style={{ color: "var(--text-muted)" }}>{new Date(r.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {r.for} · {r.what}</p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-[14px] font-bold" style={{ textDecoration: r.status === "Void" ? "line-through" : "none" }}>{inr(r.amount)}</p>
                <p className="text-[11px] font-bold" style={{ color: tone(r.status) }}>{r.status === "Pending" ? `Pending ${inr(r.due)}` : r.status === "Paid" ? r.waived ? `No charge · ${inr(r.waivedAmount)} waived` : `Paid${r.paidOn ? ` · ${new Date(r.paidOn).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}` : "Void"}</p>
              </div>
              {r.status === "Pending" && (
                <button onClick={() => onPaid(r.id, r.number, r.due || r.amount, r.client)} disabled={!!paying} className="h-8 px-2.5 rounded-md text-[11.5px] font-bold shrink-0 inline-flex items-center gap-1 disabled:opacity-60" style={{ background: IN, color: "#04210f" }}>
                  {paying === r.id ? <Loader2 size={12} className="animate-spin" /> : null}Mark paid
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

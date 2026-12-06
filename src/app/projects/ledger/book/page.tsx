"use client";
// The year-end ledger book (admins only): cover, summary, month by month, by category, and the full
// journal with a running balance — white A4, saved with the browser's "Save as PDF".
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, FileDown, Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import { api } from "@/lib/music/client";
import { inr, type StudioDoc } from "@/lib/studioDocs";
import { fyLabel, registerRows, registerTotals, summarize, type LedgerEntry } from "@/lib/ledger";

const INK = "#111827", MUTED = "#4b5563", LINE = "#e5e7eb", ACC = "#b45309";
const css = `
.lg-book{background:#fff;color:${INK};font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:12px;line-height:1.5;max-width:900px;margin:0 auto;padding:40px 44px;box-shadow:0 10px 40px -12px rgba(0,0,0,.45);border-radius:4px}
.lg-book h2{font-size:15px;font-weight:800;margin:26px 0 8px;color:${INK}}
.lg-book table{border-collapse:collapse;width:100%}
.lg-book th{font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:${MUTED};text-align:left;font-weight:700;padding:6px 8px;border-bottom:1.5px solid ${INK}}
.lg-book td{padding:6px 8px;border-bottom:1px solid ${LINE};vertical-align:top}
.lg-book .n{text-align:right;white-space:nowrap}
.lg-book tfoot td{font-weight:800;border-top:1.5px solid ${INK};border-bottom:none}
@media print{
  @page{size:A4;margin:12mm}
  html,body{background:#fff !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body *{visibility:hidden !important}
  canvas,video{display:none !important}
  .lg-book,.lg-book *{visibility:visible !important}
  .lg-book{position:absolute !important;left:0 !important;top:0 !important;max-width:none !important;box-shadow:none !important;padding:0 !important;border-radius:0 !important;font-size:10.5px}
  .lg-book tr{break-inside:avoid}
  .lg-break{break-before:page}
}`;

export default function LedgerBookPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}

function Inner() {
  const params = useSearchParams(), router = useRouter();
  const fy = Number(params.get("fy")) || undefined;
  const [d, setD] = useState<{ fy: number; entries: LedgerEntry[] } | null>(null), [err, setErr] = useState("");
  const [invoices, setInvoices] = useState<StudioDoc[]>([]);
  useEffect(() => {
    api<{ fy: number; entries: LedgerEntry[] }>(`/api/ledger${fy ? `?fy=${fy}` : ""}`).then(r => {
      setD(r);
      api<{ invoices?: StudioDoc[] }>(`/api/docs?scope=register&fy=${r.fy}`).then(x => setInvoices(x.invoices ?? [])).catch(() => setInvoices([]));
    })
      .catch(e => { if (/admins only/i.test((e as Error).message)) router.replace("/projects"); else setErr((e as Error).message); });
  }, [fy, router]);
  useEffect(() => {
    if (!d) return;
    const prev = document.title; document.title = `Nokashi Studios - Ledger book ${fyLabel(d.fy)}`;
    return () => { document.title = prev; };
  }, [d]);

  const book = useMemo(() => {
    if (!d) return null;
    const s = summarize(d.entries, d.fy);
    const sorted = [...d.entries].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.created_at.localeCompare(b.created_at));
    let bal = 0;
    const journal = sorted.map(e => { bal += e.type === "income" ? Number(e.amount) : -Number(e.amount); return { e, bal }; });
    const reg = registerRows(invoices);
    return { s, journal, reg, rt: registerTotals(reg) };
  }, [d, invoices]);
  const day = (x: string) => new Date(x).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <style>{css}</style>
      <div className="print:hidden"><Navbar accentColor="#F0A500" /></div>
      <main className="max-w-5xl mx-auto px-3 sm:px-6 pt-24 pb-16">
        <div className="print:hidden flex flex-wrap items-center gap-2 mb-5">
          <button onClick={() => router.push(`/projects/ledger${d ? `?fy=${d.fy}` : ""}`)} className="h-9 px-3 rounded-lg border text-[12.5px] font-semibold inline-flex items-center gap-1.5" style={{ borderColor: "var(--border)", background: "var(--surface)" }}><ArrowLeft size={14} />Ledger</button>
          <p className="text-[15px] font-bold mr-auto">{d ? `Ledger book · ${fyLabel(d.fy)}` : "Ledger book"}</p>
          {d && <button onClick={() => window.print()} className="h-9 px-3.5 rounded-lg text-[12.5px] font-bold inline-flex items-center gap-1.5" style={{ background: "#F0A500", color: "#1a1200" }}><FileDown size={14} />Download PDF</button>}
        </div>
        {d && <p className="print:hidden text-[11.5px] mb-4" style={{ color: "var(--text-muted)" }}>In the print window, choose <b>Save as PDF</b>.</p>}
        {err && <p className="text-sm" style={{ color: "#EF4444" }}>{err}</p>}
        {!d && !err && <p className="mt-16 text-center text-sm flex items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Preparing the ledger book…</p>}
        {d && book && (
          <div className="overflow-x-auto"><div className="lg-book" style={{ minWidth: 680 }}>
            <div style={{ borderBottom: `3px solid ${ACC}`, paddingBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 20 }}>
              <div><p style={{ fontSize: 20, fontWeight: 800, letterSpacing: ".18em" }}>NOKASHI STUDIOS</p><p style={{ color: MUTED }}>Ledger book · account of income and expenses</p></div>
              <div style={{ textAlign: "right" }}><p style={{ fontSize: 20, fontWeight: 800, color: ACC }}>{fyLabel(d.fy)}</p><p style={{ color: MUTED }}>1 April {d.fy} – 31 March {d.fy + 1}</p><p style={{ color: MUTED }}>Generated {new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</p></div>
            </div>

            <h2>Summary</h2>
            <table><tbody>
              <tr><td>Total income</td><td className="n">{inr(book.s.income)}</td></tr>
              <tr><td>Total expenses</td><td className="n">{inr(book.s.expense)}</td></tr>
              <tr><td style={{ fontWeight: 800 }}>{book.s.net >= 0 ? "Net profit" : "Net loss"}</td><td className="n" style={{ fontWeight: 800, color: ACC }}>{inr(Math.abs(book.s.net))}</td></tr>
              <tr><td>Entries</td><td className="n">{d.entries.length}</td></tr>
            </tbody></table>
            <p style={{ color: MUTED, fontSize: 10.5, marginTop: 6 }}>Amounts in Indian rupees. GST is not split out in this book.</p>

            <h2>Month by month</h2>
            <table><thead><tr><th>Month</th><th className="n">Income</th><th className="n">Expenses</th><th className="n">Net</th><th className="n">Entries</th></tr></thead>
              <tbody>{book.s.months.map(m => <tr key={m.key}><td>{m.label}</td><td className="n">{inr(m.income)}</td><td className="n">{inr(m.expense)}</td><td className="n">{inr(m.net)}</td><td className="n">{m.count}</td></tr>)}</tbody>
              <tfoot><tr><td>Total</td><td className="n">{inr(book.s.income)}</td><td className="n">{inr(book.s.expense)}</td><td className="n">{inr(book.s.net)}</td><td className="n">{d.entries.length}</td></tr></tfoot></table>

            <h2>By category</h2>
            <table><thead><tr><th>Type</th><th>Category</th><th className="n">Amount</th></tr></thead>
              <tbody>
                {book.s.incomeByCat.map(c => <tr key={"i" + c.category}><td>Income</td><td>{c.category}</td><td className="n">{inr(c.amount)}</td></tr>)}
                {book.s.expenseByCat.map(c => <tr key={"e" + c.category}><td>Expense</td><td>{c.category}</td><td className="n">{inr(c.amount)}</td></tr>)}
                {!book.s.incomeByCat.length && !book.s.expenseByCat.length && <tr><td colSpan={3} style={{ color: MUTED }}>No entries</td></tr>}
              </tbody></table>

            <h2>Invoice register</h2>
            <table><thead><tr><th>Invoice no.</th><th>Date</th><th>Client</th><th>For</th><th className="n">Amount</th><th>Status</th></tr></thead>
              <tbody>
                {book.reg.length === 0 && <tr><td colSpan={6} style={{ color: MUTED }}>No invoices issued in this year.</td></tr>}
                {book.reg.map(r => <tr key={r.id}><td style={{ whiteSpace: "nowrap" }}>{r.number}</td><td style={{ whiteSpace: "nowrap" }}>{day(r.date)}</td><td>{r.client}</td><td>{r.for}</td><td className="n" style={{ textDecoration: r.status === "Void" ? "line-through" : "none" }}>{inr(r.amount)}</td><td>{r.status === "Pending" ? `Pending ${inr(r.due)}` : r.status === "Paid" ? `Paid ${r.paidOn ? day(r.paidOn) : ""}` : "Void"}</td></tr>)}
              </tbody>
              <tfoot><tr><td colSpan={4}>Billed {inr(book.rt.billed)} · received {inr(book.rt.received)}</td><td className="n">{inr(book.rt.billed)}</td><td>Pending {inr(book.rt.pending)}</td></tr></tfoot></table>

            <h2 className="lg-break">Journal</h2>
            <table><thead><tr><th>Date</th><th>Particulars</th><th>Category</th><th className="n">In</th><th className="n">Out</th><th className="n">Balance</th></tr></thead>
              <tbody>
                {book.journal.length === 0 && <tr><td colSpan={6} style={{ color: MUTED }}>No entries in this year.</td></tr>}
                {book.journal.map(({ e, bal }) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{day(e.entry_date)}</td>
                    <td><b>{e.description || e.category}</b>{e.party && <div style={{ color: MUTED }}>{e.type === "income" ? "From" : "To"} {e.party}{e.method ? ` · ${e.method}` : ""}{e.reference ? ` · ${e.reference}` : ""}</div>}</td>
                    <td>{e.category}</td>
                    <td className="n">{e.type === "income" ? inr(Number(e.amount)) : ""}</td>
                    <td className="n">{e.type === "expense" ? inr(Number(e.amount)) : ""}</td>
                    <td className="n">{inr(bal)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={3}>Closing balance · {fyLabel(d.fy)}</td><td className="n">{inr(book.s.income)}</td><td className="n">{inr(book.s.expense)}</td><td className="n">{inr(book.s.net)}</td></tr></tfoot></table>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 40, marginTop: 48 }}>
              {["Prepared by", "Checked by"].map(t => <div key={t} style={{ borderTop: `1px solid ${INK}`, paddingTop: 6 }}><p style={{ fontWeight: 700 }}>{t}</p><p style={{ color: MUTED, fontSize: 10.5 }}>Signature &amp; date</p></div>)}
            </div>
          </div></div>
        )}
      </main>
    </div>
  );
}

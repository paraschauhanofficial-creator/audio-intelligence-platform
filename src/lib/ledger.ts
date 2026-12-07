// src/lib/ledger.ts
// Admin ledger (account book) for Nokashi Studios.
//   • Financial year April → March (FY 2026-27 = 1 Apr 2026 – 31 Mar 2027).
//   • Income comes in automatically when an invoice is marked paid (and leaves if it's un-paid or voided);
//     expenses — and any other income — are added by hand.
//   • GST is not split out yet: amounts are recorded in full.
//   • Year end: an Excel workbook (built here, no library) and a printable PDF ledger book.

import { makeZip } from "@/lib/zip";
import { CATEGORY_LABEL, invoiceTotals, type StudioDoc } from "@/lib/studioDocs";

/** Invoice register: every numbered invoice of the year with where it stands (paid / pending / void). */
export function registerRows(invoices: StudioDoc[]) {
  return [...invoices].sort((a, b) => String(a.number).localeCompare(String(b.number), "en", { numeric: true })).map(d => {
    const t = invoiceTotals(d.data);
    const due = d.status === "issued" ? Math.max(0, t.balance) : 0;
    return {
      id: d.id, number: d.number ?? "", date: (d.issued_at ?? d.created_at).slice(0, 10), client: d.data.client.name,
      for: CATEGORY_LABEL[d.data.category] ?? "Studio Session", what: d.data.items.map(i => i.desc).filter(Boolean)[0] ?? d.data.pkg.name,
      amount: Number(d.total), status: d.status === "paid" ? "Paid" : d.status === "void" ? "Void" : "Pending", due, paidOn: d.paid_at ? d.paid_at.slice(0, 10) : "",
      waived: !!d.data?.waived, waivedAmount: Number(d.data?.waived?.amount) || 0,
    };
  });
}
export function registerTotals(rows: ReturnType<typeof registerRows>) {
  const live = rows.filter(r => r.status !== "Void");
  return { billed: live.reduce((n, r) => n + r.amount, 0), received: live.filter(r => r.status === "Paid").reduce((n, r) => n + r.amount, 0),
    pending: live.reduce((n, r) => n + r.due, 0), count: rows.length, pendingCount: rows.filter(r => r.status === "Pending").length, voidCount: rows.length - live.length };
}

export type LedgerType = "income" | "expense";
export type LedgerEntry = {
  id: string; entry_date: string; type: LedgerType; category: string; description: string; party: string;
  client_id: string | null; doc_id: string | null; doc_number: string | null; amount: number; method: string; reference: string; notes: string;
  created_at: string; updated_at: string;
};

export const INCOME_CATEGORIES = ["Studio Session", "Platform subscription", "Other income"];
export const EXPENSE_CATEGORIES = [
  "Equipment & instruments", "Software & plugins", "Studio rent", "Electricity, internet & phone", "Session musicians & freelancers",
  "Marketing & promotion", "Travel", "Hosting & web services", "Bank & payment charges", "Repairs & maintenance", "Salaries", "Other expense",
];
export const METHODS = ["UPI", "Bank transfer", "Cash", "Card", "Cheque", "Other"];

/** FY start year for a date: Apr 2026 → 2026, Feb 2027 → 2026 */
export const fyOf = (iso: string) => { const [y, m] = iso.slice(0, 7).split("-").map(Number); return m >= 4 ? y : y - 1; };
export const fyLabel = (y: number) => `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`;
export const fyRange = (y: number) => ({ from: `${y}-04-01`, to: `${y + 1}-03-31` });
export const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
/** the 12 months of a FY, April first: [{ key: "2026-04", label: "Apr 2026" }, …] */
export function fyMonths(y: number) {
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((3 + i) % 12) + 1, yr = i < 9 ? y : y + 1;
    return { key: `${yr}-${String(m).padStart(2, "0")}`, label: new Date(yr, m - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) };
  });
}

export function summarize(entries: LedgerEntry[], y: number) {
  const income = entries.filter(e => e.type === "income").reduce((n, e) => n + Number(e.amount), 0);
  const expense = entries.filter(e => e.type === "expense").reduce((n, e) => n + Number(e.amount), 0);
  const months = fyMonths(y).map(mo => {
    const list = entries.filter(e => e.entry_date.startsWith(mo.key));
    const inc = list.filter(e => e.type === "income").reduce((n, e) => n + Number(e.amount), 0);
    const exp = list.filter(e => e.type === "expense").reduce((n, e) => n + Number(e.amount), 0);
    return { ...mo, income: inc, expense: exp, net: inc - exp, count: list.length };
  });
  const byCat = (t: LedgerType) => {
    const m = new Map<string, number>();
    for (const e of entries.filter(x => x.type === t)) m.set(e.category, (m.get(e.category) ?? 0) + Number(e.amount));
    return [...m.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
  };
  return { income, expense, net: income - expense, months, incomeByCat: byCat("income"), expenseByCat: byCat("expense") };
}

// ── Excel (.xlsx) — a minimal Office Open XML workbook, zipped with our own writer ──
type Cell = string | number | null;
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const colName = (i: number) => { let s = ""; i++; while (i) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };
function sheetXml(rows: Cell[][], widths: number[], money: Set<number>) {
  const cols = `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = `${colName(ci)}${ri + 1}`;
    if (v === null || v === "") return "";
    const head = ri === 0 ? ' s="1"' : "";
    if (typeof v === "number") return `<c r="${ref}"${ri === 0 ? head : money.has(ci) ? ' s="2"' : ""}><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${head}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }).join("")}</row>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${body}</sheetData></worksheet>`;
}
export function buildXlsx(sheets: { name: string; rows: Cell[][]; widths: number[]; money: number[] }[]): Blob {
  const enc = new TextEncoder();
  const f = (name: string, s: string) => ({ name, data: enc.encode(s) });
  const files = [
    f("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    f("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    f("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    f("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    f("xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8F5D0"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
    ...sheets.map((s, i) => f(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows, s.widths, new Set(s.money)))),
  ];
  return new Blob([makeZip(files)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

/** the year-end workbook: Ledger (every entry with a running balance), Monthly, By category */
export function ledgerWorkbook(entries: LedgerEntry[], y: number, invoices: StudioDoc[] = [], studio = "Nokashi Studios") {
  const sorted = [...entries].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.created_at.localeCompare(b.created_at));
  let bal = 0;
  const ledger: Cell[][] = [["Date", "Type", "Category", "Party", "Description", "Invoice", "Method", "Reference", "Income (₹)", "Expense (₹)", "Balance (₹)", "Notes"]];
  for (const e of sorted) {
    const amt = Number(e.amount); bal += e.type === "income" ? amt : -amt;
    ledger.push([e.entry_date, e.type === "income" ? "Income" : "Expense", e.category ?? "", e.party ?? "", e.description ?? "", e.doc_number ?? "", e.method ?? "", e.reference ?? "", e.type === "income" ? amt : null, e.type === "expense" ? amt : null, Math.round(bal * 100) / 100, e.notes ?? ""]);
  }
  const s = summarize(entries, y);
  ledger.push([], ["", "", "", "", `Totals · ${fyLabel(y)}`, "", "", "", s.income, s.expense, s.net, ""]);
  const monthly: Cell[][] = [["Month", "Income (₹)", "Expense (₹)", "Net (₹)", "Entries"], ...s.months.map(m => [m.label, m.income, m.expense, m.net, m.count] as Cell[]), [], ["Total", s.income, s.expense, s.net, entries.length]];
  const cats: Cell[][] = [["Type", "Category", "Amount (₹)"], ...s.incomeByCat.map(c => ["Income", c.category, c.amount] as Cell[]), ...s.expenseByCat.map(c => ["Expense", c.category, c.amount] as Cell[]), [], ["", "Net for the year", s.net]];
  const reg = registerRows(invoices), rt = registerTotals(reg);
  const register: Cell[][] = [["Invoice no.", "Date", "Client", "For", "Description", "Amount (₹)", "Status", "Paid on", "Pending (₹)"],
    ...reg.map(r => [r.number, r.date, r.client, r.for, r.what, r.amount, r.status, r.paidOn, r.due || null] as Cell[]),
    [], ["", "", "", "", `Billed (excl. void) · ${fyLabel(y)}`, rt.billed, `Received ${rt.received}`, "", rt.pending]];
  const about: Cell[][] = [["Ledger book"], [studio], [fyLabel(y)], [`1 April ${y} – 31 March ${y + 1}`], [`Generated ${new Date().toLocaleString("en-IN")}`], ["Amounts in Indian rupees, GST not split out."]];
  return buildXlsx([
    { name: "Ledger", rows: ledger, widths: [12, 9, 26, 24, 42, 18, 14, 18, 14, 14, 14, 30], money: [8, 9, 10] },
    { name: "Monthly", rows: monthly, widths: [14, 16, 16, 16, 9], money: [1, 2, 3] },
    { name: "By category", rows: cats, widths: [10, 34, 16], money: [2] },
    { name: "Invoices", rows: register, widths: [22, 12, 24, 22, 42, 14, 10, 12, 14], money: [5, 8] },
    { name: "About", rows: about, widths: [60], money: [] },
  ]);
}

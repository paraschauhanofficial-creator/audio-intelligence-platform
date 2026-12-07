"use client";
// src/components/docs/DocView.tsx
// The printed look of a contract (agreement) or an invoice — an A4 sheet, always black on white so the
// PDF looks the same in dark and light mode. Used by the live preview in the generator and by the
// document page (/projects/docs/[id]) that the client downloads from.

import { contractValue, fmtDate, inr, invoiceTotals, type DocData, type DocKind, type DocStatus } from "@/lib/studioDocs";

const INK = "#111827", MUTED = "#4b5563", LINE = "#e5e7eb", ACCENT = "#4d7c0f";

export const docPrintCss = `
.nk-sheet{background:#fff;color:${INK};font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:12.5px;line-height:1.55;}
.nk-sheet h1,.nk-sheet h2,.nk-sheet h3{color:${INK};margin:0;font-weight:700}
.nk-sheet table{border-collapse:collapse;width:100%}
.nk-sheet th{font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:${MUTED};text-align:left;font-weight:700;padding:8px 10px;border-bottom:1.5px solid ${INK}}
.nk-sheet td{padding:9px 10px;border-bottom:1px solid ${LINE};vertical-align:top}
.nk-sheet .num{text-align:right;white-space:nowrap}
.nk-sheet ol,.nk-sheet ul{margin:6px 0 0;padding-left:20px}
.nk-sheet ol{list-style:decimal}.nk-sheet ul{list-style:disc}
.nk-sheet li{margin:3px 0}
@media print{
  @page{size:A4;margin:14mm}
  html,body{background:#fff !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body *{visibility:hidden !important}
  canvas,video{display:none !important}
  .nk-sheet,.nk-sheet *{visibility:visible !important}
  .nk-sheet{position:absolute !important;left:0 !important;top:0 !important;width:100% !important;max-width:none !important;box-shadow:none !important;border:none !important;border-radius:0 !important;padding:0 !important;margin:0 !important}
  .nk-sheet tr,.nk-sheet li,.nk-sign{break-inside:avoid}
  .nk-sheet{font-size:11.5px !important;line-height:1.45 !important}
}`;

function PartyBlock({ label, p }: { label: string; p: DocData["client"] }) {
  return (
    <div style={{ minWidth: 0 }}>
      <p style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: MUTED }}>{label}</p>
      <p style={{ fontWeight: 700, fontSize: 14, marginTop: 4 }}>{p.name || "—"}</p>
      {p.address && <p style={{ whiteSpace: "pre-line", color: MUTED }}>{p.address}</p>}
      {p.email && <p style={{ color: MUTED }}>{p.email}</p>}
      {p.phone && <p style={{ color: MUTED }}>{p.phone}</p>}
      {p.gstin && <p style={{ color: MUTED }}>GSTIN: {p.gstin}</p>}
    </div>
  );
}

function Head({ title, number, status, d, kind }: { title: string; number: string | null; status: DocStatus; d: DocData; kind: DocKind }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 24, alignItems: "flex-start", borderBottom: `3px solid ${ACCENT}`, paddingBottom: 16 }}>
      <div>
        <p style={{ fontSize: 20, fontWeight: 800, letterSpacing: ".18em" }}>{(d.studio.name || "Nokashi Studios").toUpperCase()}</p>
        <p style={{ color: MUTED, fontSize: 11.5, marginTop: 2 }}>Music production · mixing · mastering</p>
      </div>
      <div style={{ textAlign: "right" }}>
        <p style={{ fontSize: 22, fontWeight: 800, color: ACCENT }}>{title}</p>
        <p style={{ color: MUTED, marginTop: 2 }}>{number ?? (status === "draft" ? "Not issued yet" : "")}</p>
        <p style={{ color: MUTED }}>{kind === "invoice" ? "Invoice date" : "Date"}: {fmtDate(d.date)}</p>
        {kind === "invoice" && <p style={{ color: MUTED }}>Due: {fmtDate(d.dueDate)}</p>}
        <Badge status={status} waived={!!d.waived} />
      </div>
    </div>
  );
}

function Badge({ status, waived }: { status: DocStatus; waived?: boolean }) {
  if (status === "issued") return null;
  const c = status === "paid" ? "#15803d" : status === "void" ? "#b91c1c" : "#6b7280";
  return (
    <span style={{ display: "inline-block", marginTop: 6, border: `2px solid ${c}`, color: c, padding: "1px 10px", fontWeight: 800, fontSize: 11, letterSpacing: ".18em", borderRadius: 4 }}>
      {status === "draft" ? "DRAFT" : waived ? "NO CHARGE" : status.toUpperCase()}
    </span>
  );
}

export default function DocView({ kind, d, number, status, className = "" }: { kind: DocKind; d: DocData; number: string | null; status: DocStatus; className?: string }) {
  return (
    <div className={`nk-sheet ${className}`} style={{ position: "relative", width: "100%", maxWidth: 794, margin: "0 auto", padding: "40px 44px", boxShadow: "0 10px 40px -12px rgba(0,0,0,.45)", borderRadius: 4 }}>
      <style>{docPrintCss}</style>
      {kind === "contract" ? <Contract d={d} number={number} status={status} /> : <Invoice d={d} number={number} status={status} />}
      <p className="nk-foot" style={{ marginTop: 22, paddingTop: 8, borderTop: `1px solid ${LINE}`, fontSize: 10.5, color: MUTED, textAlign: "center" }}>
        {d.studio.name || "Nokashi Studios"}{d.studio.email ? ` · ${d.studio.email}` : ""}{d.studio.phone ? ` · ${d.studio.phone}` : ""}
      </p>
    </div>
  );
}

function Contract({ d, number, status }: { d: DocData; number: string | null; status: DocStatus }) {
  const monthly = d.pkg.unit === "per month";
  const value = contractValue(d);
  return (
    <>
      <Head title="Production Agreement" number={number} status={status} d={d} kind="contract" />
      <p style={{ marginTop: 18 }}>
        This agreement is made on <b>{fmtDate(d.date)}</b> between <b>{d.studio.name || "Nokashi Studios"}</b> (“the Studio”) and <b>{d.client.name || "the Client"}</b> (“the Client”)
        for the music production services described below.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, marginTop: 18 }}>
        <PartyBlock label="The Studio" p={d.studio} />
        <PartyBlock label="The Client" p={d.client} />
      </div>

      <h3 style={{ fontSize: 13, marginTop: 24 }}>1. Package</h3>
      <table style={{ marginTop: 8 }}>
        <thead><tr><th>Package</th><th>Includes</th><th className="num">Fee</th></tr></thead>
        <tbody>
          <tr>
            <td><b>{d.pkg.name}</b>{d.pkg.note && <div style={{ color: MUTED, fontSize: 11.5, marginTop: 2 }}>{d.pkg.note}</div>}</td>
            <td>{monthly ? `Up to ${d.pkg.tracks} track${d.pkg.tracks === 1 ? "" : "s"} per month · ${d.months} month${d.months === 1 ? "" : "s"} from ${fmtDate(d.startDate)}` : `${Math.max(1, d.tracks.length)} track${d.tracks.length > 1 ? "s" : ""}`}</td>
            <td className="num">{inr(d.pkg.price)} {d.pkg.unit}</td>
          </tr>
          <tr><td colSpan={2} style={{ fontWeight: 700 }}>Agreed fee</td><td className="num" style={{ fontWeight: 800 }}>{inr(value)}</td></tr>
        </tbody>
      </table>

      {d.tracks.length > 0 && <>
        <h3 style={{ fontSize: 13, marginTop: 20 }}>2. Tracks</h3>
        <ol>{d.tracks.map((t, i) => <li key={i}>{t}</li>)}</ol>
      </>}

      <h3 style={{ fontSize: 13, marginTop: 20 }}>{d.tracks.length ? 3 : 2}. Delivery</h3>
      <p style={{ marginTop: 6 }}>{d.turnaround}</p>

      <h3 style={{ fontSize: 13, marginTop: 20 }}>{d.tracks.length ? 4 : 3}. Revision policy</h3>
      <ul>{d.revisionPolicy.filter(Boolean).map((t, i) => <li key={i}>{t}</li>)}</ul>

      <h3 style={{ fontSize: 13, marginTop: 20 }}>{d.tracks.length ? 5 : 4}. Payment terms</h3>
      <ul>{d.paymentTerms.filter(Boolean).map((t, i) => <li key={i}>{t}</li>)}</ul>

      {d.extraTerms.trim() && <>
        <h3 style={{ fontSize: 13, marginTop: 20 }}>{d.tracks.length ? 6 : 5}. Additional terms</h3>
        <p style={{ marginTop: 6, whiteSpace: "pre-line" }}>{d.extraTerms}</p>
      </>}

      <p style={{ marginTop: 22 }}>By signing below, both parties agree to the terms of this agreement.</p>
      <div className="nk-sign" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 40, marginTop: 36 }}>
        {[d.studio.name || "Nokashi Studios", d.client.name || "Client"].map((n, i) => (
          <div key={i}>
            <div style={{ borderTop: `1px solid ${INK}`, paddingTop: 6 }}>
              <p style={{ fontWeight: 700 }}>{n}</p>
              <p style={{ color: MUTED, fontSize: 11.5 }}>{i === 0 ? "For the Studio" : "The Client"} · Signature &amp; date</p>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Invoice({ d, number, status }: { d: DocData; number: string | null; status: DocStatus }) {
  const t = invoiceTotals(d);
  return (
    <>
      <Head title="Invoice" number={number} status={status} d={d} kind="invoice" />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, marginTop: 18 }}>
        <PartyBlock label="Bill to" p={d.client} />
        <PartyBlock label="From" p={d.studio} />
      </div>
      <table style={{ marginTop: 22 }}>
        <thead><tr><th style={{ width: "55%" }}>Description</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {d.items.length === 0 && <tr><td colSpan={4} style={{ color: MUTED }}>No items</td></tr>}
          {d.items.map((i, k) => (
            <tr key={k}><td>{i.desc || "—"}</td><td className="num">{i.qty}</td><td className="num">{inr(Number(i.rate) || 0)}</td><td className="num">{inr((Number(i.qty) || 0) * (Number(i.rate) || 0))}</td></tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
        <table style={{ width: 300 }}>
          <tbody>
            <tr><td>Subtotal</td><td className="num">{inr(t.subtotal)}</td></tr>
            {d.waived ? <>
              {Number(d.waived.prevDiscount) > 0 && <tr><td>Discount</td><td className="num">− {inr(Number(d.waived.prevDiscount))}</td></tr>}
              <tr><td>Waived — no charge</td><td className="num">− {inr(Math.max(0, Number(d.discount) - (Number(d.waived.prevDiscount) || 0)))}</td></tr>
            </> : Number(d.discount) > 0 && <tr><td>Discount</td><td className="num">− {inr(Number(d.discount))}</td></tr>}
            {Number(d.taxPct) > 0 && <tr><td>Tax ({d.taxPct}%)</td><td className="num">{inr(t.tax)}</td></tr>}
            <tr><td style={{ fontWeight: 800, borderBottom: `1.5px solid ${INK}` }}>Total</td><td className="num" style={{ fontWeight: 800, borderBottom: `1.5px solid ${INK}` }}>{inr(t.total)}</td></tr>
            {Number(d.paid) > 0 && <tr><td>Paid</td><td className="num">− {inr(Number(d.paid))}</td></tr>}
            <tr><td style={{ fontWeight: 800, color: ACCENT }}>Balance due</td><td className="num" style={{ fontWeight: 800, color: ACCENT }}>{inr(status === "paid" ? 0 : t.balance)}</td></tr>
          </tbody>
        </table>
      </div>
      {d.paymentDetails.trim() && <>
        <h3 style={{ fontSize: 12, marginTop: 20, textTransform: "uppercase", letterSpacing: ".08em", color: MUTED }}>Payment details</h3>
        <p style={{ marginTop: 4, whiteSpace: "pre-line" }}>{d.paymentDetails}</p>
      </>}
      {d.notes.trim() && <>
        <h3 style={{ fontSize: 12, marginTop: 16, textTransform: "uppercase", letterSpacing: ".08em", color: MUTED }}>Notes &amp; terms</h3>
        <p style={{ marginTop: 4, whiteSpace: "pre-line" }}>{d.notes}</p>
      </>}
    </>
  );
}

"use client";
// src/components/docs/Billing.tsx
// Profile → "Billing" tab (each user sees only their own; the server never sends anyone else's or any draft):
//   • NOKASHI platform plan — current plan, its monthly price, change plan
//   • money summary — billed, paid, still due (all issued invoices)
//   • invoices grouped: Studio Session · Platform subscription · Other — each to download
//   • agreements (contracts)
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Crown, ReceiptText, FileSignature, Download, Wallet, CheckCircle2, Clock3, ArrowRight } from "lucide-react";
import { api } from "@/lib/music/client";
import { CATEGORY_LABEL, PLATFORM_PLANS, STATUS_LABEL, fmtDate, inr, invoiceTotals, type DocCategory, type StudioDoc } from "@/lib/studioDocs";

export default function Billing({ plan, role, dark }: { plan: string | null; role: string | null; dark: boolean }) {
  const router = useRouter();
  const [docs, setDocs] = useState<StudioDoc[] | null>(null);
  useEffect(() => { api<{ docs?: StudioDoc[] }>("/api/docs").then(r => setDocs(r.docs ?? [])).catch(() => setDocs([])); }, []);

  const card = { backgroundColor: dark ? "rgba(14,39,43,0.8)" : "rgba(248,251,252,0.85)", borderColor: "var(--border)" };
  const unlimited = role === "admin" || role === "super_user";
  const p = PLATFORM_PLANS[plan ?? "free"] ?? PLATFORM_PLANS.free;

  const m = useMemo(() => {
    const live = (docs ?? []).filter(d => d.status !== "void");
    const inv = live.filter(d => d.kind === "invoice");
    const billed = inv.reduce((n, d) => n + Number(d.total || 0), 0);
    const due = inv.filter(d => d.status === "issued").reduce((n, d) => n + Math.max(0, invoiceTotals(d.data).balance), 0);
    const groups = (["studio_session", "platform", "other"] as DocCategory[]).map(c => ({ c, list: inv.filter(d => d.data.category === c) })).filter(g => g.list.length);
    return { inv, billed, due, paid: billed - due, groups, contracts: live.filter(d => d.kind === "contract"), voided: (docs ?? []).filter(d => d.status === "void") };
  }, [docs]);

  const Row = ({ d }: { d: StudioDoc }) => {
    const due = d.kind === "invoice" && d.status === "issued" ? invoiceTotals(d.data).balance : 0;
    const c = d.status === "paid" ? "#16a34a" : d.status === "void" ? "#9ab3ae" : due > 0 ? "#F0A500" : "var(--text-muted)";
    const what = d.kind === "contract" ? d.data.pkg?.name : d.data.items.map(i => i.desc).filter(Boolean)[0] ?? d.data.pkg?.name;
    return (
      <a href={`/projects/docs/${d.id}`} className="rounded-xl p-3 flex items-center gap-3 transition-colors hover:brightness-110" style={{ backgroundColor: "var(--background)" }}>
        <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: "rgba(163,230,53,.12)", color: dark ? "#A3E635" : "#4d7c0f" }}>{d.kind === "contract" ? <FileSignature size={16} /> : <ReceiptText size={16} />}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold truncate">{d.number} <span className="font-normal" style={{ color: "var(--text-muted)" }}>· {what}</span></p>
          <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>{fmtDate(d.data.date)}{d.kind === "invoice" && d.status === "issued" ? ` · due ${fmtDate(d.data.dueDate)}` : ""}{d.data.tracks.length ? ` · ${d.data.tracks.join(", ")}` : ""}</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[13px] font-bold">{inr(Number(d.total))}</p>
          <p className="text-[11px] font-semibold" style={{ color: c }}>{d.status === "issued" && d.kind === "invoice" ? `Due ${inr(due)}` : d.data?.waived ? "No charge" : STATUS_LABEL[d.status]}</p>
        </div>
        <Download size={15} className="shrink-0" style={{ color: dark ? "#A3E635" : "#4d7c0f" }} />
      </a>
    );
  };

  return (
    <div className="flex flex-col gap-6 mb-6">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] gap-6">
        {/* platform plan */}
        <section className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border flex flex-col" style={card} aria-label="Platform plan">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.18em]" style={{ color: "#00B7FF" }}>NOKASHI platform</p>
          <h3 className="text-lg font-semibold mt-0.5">Your plan</h3>
          <div className="mt-4 rounded-xl p-4 flex items-center gap-3" style={{ backgroundColor: "var(--background)" }}>
            <span className="w-10 h-10 rounded-lg grid place-items-center shrink-0" style={{ background: "rgba(240,165,0,.14)", color: "#F0A500" }}><Crown size={18} /></span>
            <div className="min-w-0">
              <p className="text-[15px] font-bold">{unlimited ? (role === "admin" ? "Administrator" : "Studio team") : p.name}</p>
              <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>{unlimited ? "Full access — no subscription charged" : p.price ? `${inr(p.price)} per month` : "Free forever"}</p>
            </div>
          </div>
          <p className="text-[11.5px] mt-3" style={{ color: "var(--text-muted)" }}>Plan invoices from the studio appear under “Platform subscription”. Usage and storage are on the Overview tab.</p>
          {!unlimited && (
            <button onClick={() => router.push("/projects/upgrade")} className="mt-4 self-start h-9 px-3.5 rounded-lg text-[12.5px] font-bold inline-flex items-center gap-1.5" style={{ background: "#00B7FF", color: "#00141c" }}>
              {plan === "studio" ? "See plans" : "Upgrade plan"}<ArrowRight size={13} />
            </button>
          )}
        </section>

        {/* money summary */}
        <section className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border" style={card} aria-label="Billing summary">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.18em]" style={{ color: dark ? "#A3E635" : "#4d7c0f" }}>Billing</p>
          <h3 className="text-lg font-semibold mt-0.5">Payments with Nokashi Studios</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
            {[{ l: "Total billed", v: m.billed, I: Wallet, c: "#00B7FF" }, { l: "Paid", v: m.paid, I: CheckCircle2, c: "#16a34a" }, { l: "Due now", v: m.due, I: Clock3, c: m.due > 0 ? "#F0A500" : "#9ab3ae" }].map(t => (
              <div key={t.l} className="rounded-xl p-3.5 flex items-center gap-3" style={{ backgroundColor: "var(--background)" }}>
                <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: `${t.c}1f`, color: t.c }}><t.I size={17} /></span>
                <div><p className="text-xl font-bold leading-none">{docs ? inr(t.v) : "–"}</p><p className="text-[11px] mt-1" style={{ color: "var(--text-muted)" }}>{t.l}</p></div>
              </div>
            ))}
          </div>
          {m.due > 0 && <p className="text-[12px] mt-3" style={{ color: "#F0A500" }}>Payment details are on each invoice. Production starts once payment is received.</p>}
        </section>
      </div>

      {/* invoices */}
      <section className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border" style={card} aria-label="Invoices">
        <h3 className="text-[15px] font-semibold">Invoices</h3>
        {docs === null && <div className="h-16 rounded-xl animate-pulse mt-3" style={{ backgroundColor: "var(--background)" }} />}
        {docs && m.inv.length === 0 && <p className="text-[12.5px] rounded-xl p-4 text-center mt-3" style={{ backgroundColor: "var(--background)", color: "var(--text-muted)" }}>No invoices yet. When the studio sends you one, it appears here to download.</p>}
        {m.groups.map(g => (
          <div key={g.c} className="mt-4">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] mb-2" style={{ color: "var(--text-muted)" }}>{CATEGORY_LABEL[g.c]}</p>
            <div className="flex flex-col gap-2">{g.list.map(d => <Row key={d.id} d={d} />)}</div>
          </div>
        ))}
      </section>

      {/* agreements */}
      <section className="backdrop-blur-sm rounded-2xl p-4 sm:p-6 border" style={card} aria-label="Agreements">
        <h3 className="text-[15px] font-semibold">Agreements</h3>
        {docs && m.contracts.length === 0 && <p className="text-[12.5px] rounded-xl p-4 text-center mt-3" style={{ backgroundColor: "var(--background)", color: "var(--text-muted)" }}>No agreements yet.</p>}
        <div className="flex flex-col gap-2 mt-3">{m.contracts.map(d => <Row key={d.id} d={d} />)}</div>
        {m.voided.length > 0 && <p className="text-[11px] mt-3" style={{ color: "var(--text-muted)" }}>{m.voided.length} cancelled document{m.voided.length === 1 ? "" : "s"} not counted above.</p>}
      </section>
    </div>
  );
}

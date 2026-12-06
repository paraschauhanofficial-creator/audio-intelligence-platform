"use client";
// src/components/docs/SessionDocs.tsx
// Studio Session page → "Contract & bill" card for one session (track): the agreement and the invoice
// that cover this track, ready to download. Clients see only issued ones (the server never sends drafts);
// the admin also sees drafts and gets shortcuts to make them in Clients.

import { useEffect, useState } from "react";
import { FileSignature, ReceiptText, Download, Plus } from "lucide-react";
import { api } from "@/lib/music/client";
import { STATUS_LABEL, inr, invoiceTotals, type StudioDoc } from "@/lib/studioDocs";
import type { Session } from "@/lib/studioSessions";

// one request per list, shared by every session card on the page (10 s)
const memo = new Map<string, { at: number; p: Promise<StudioDoc[]> }>();
function load(url: string, force = false) {
  const m = memo.get(url);
  if (!force && m && Date.now() - m.at < 10_000) return m.p;
  const p = api<{ docs?: StudioDoc[] }>(url).then(r => r.docs ?? []).catch(() => [] as StudioDoc[]);
  memo.set(url, { at: Date.now(), p });
  return p;
}

/** a payment or bill changed: the next render fetches fresh documents */
export function refreshDocs() { memo.clear(); }

export default function SessionDocs({ s, admin }: { s: Session; admin: boolean }) {
  const [docs, setDocs] = useState<StudioDoc[] | null>(null);
  useEffect(() => {
    let on = true;
    load(admin ? `/api/docs?userId=${encodeURIComponent(s.user_id)}` : "/api/docs").then(d => { if (on) setDocs(d); });
    return () => { on = false; };
  }, [s.user_id, admin, s.payment, s.updated_at]);   // payment changed → status here follows

  const mine = (docs ?? []).filter(d => d.status !== "void" && d.data.sessionIds.includes(s.id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const rows = [
    { kind: "contract" as const, label: "Contract", Icon: FileSignature, doc: mine.find(d => d.kind === "contract") },
    { kind: "invoice" as const, label: "Bill", Icon: ReceiptText, doc: mine.find(d => d.kind === "invoice") },
  ];
  const NS = "var(--ns)";

  return (
    <section className="rounded-2xl border p-4 sm:p-5" style={{ background: "var(--surface)", borderColor: "var(--border)" }} aria-label="Contract and bill">
      <div className="flex items-center"><h3 className="font-bold">Contract &amp; bill</h3>
        {mine.length > 1 && <a href="/projects/profile?tab=billing" className="ml-auto text-[11.5px] font-semibold hover:underline" style={{ color: "var(--text-muted)" }}>All documents</a>}
      </div>
      <div className="flex flex-col gap-2 mt-3">
        {rows.map(r => {
          const d = r.doc;
          if (!d) return (
            <div key={r.kind} className="h-11 px-3 rounded-lg border border-dashed flex items-center gap-2 text-[12.5px]" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
              <r.Icon size={15} className="shrink-0" /><span className="font-semibold">{r.label}</span>
              {admin
                ? <a href={`/projects/sessions/clients?user=${s.user_id}&new=${r.kind}`} className="ml-auto inline-flex items-center gap-1 text-[11.5px] font-semibold hover:underline" style={{ color: NS }}><Plus size={12} />Make one</a>
                : <span className="ml-auto text-[11px]">{docs === null ? "…" : "Not issued yet"}</span>}
            </div>
          );
          const paid = d.status === "paid", draft = d.status === "draft";
          const due = d.kind === "invoice" && d.status === "issued" ? invoiceTotals(d.data).balance : 0;
          return (
            <a key={r.kind} href={`/projects/docs/${d.id}`} className="min-h-11 px-3 py-2 rounded-lg border flex items-center gap-2 text-[12.5px] transition-colors hover:border-[color:var(--ns)]"
              style={{ borderColor: draft ? "var(--border)" : `color-mix(in srgb, ${paid ? "#16a34a" : "#A3E635"} 45%, transparent)` }}>
              <r.Icon size={15} className="shrink-0" style={{ color: NS }} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold truncate">{r.label} <span className="font-mono text-[10.5px]" style={{ color: "var(--text-muted)" }}>{d.number ?? "draft"}</span></p>
                <p className="text-[11px]" style={{ color: paid ? "#16a34a" : due > 0 ? "#F0A500" : "var(--text-muted)" }}>
                  {draft ? "Draft — not sent to the artist" : paid ? `Paid · ${inr(Number(d.total))}` : d.kind === "invoice" ? `Due ${inr(due)}` : `${STATUS_LABEL[d.status]} · ${inr(Number(d.total))}`}
                </p>
              </div>
              <Download size={15} className="shrink-0" style={{ color: NS }} />
            </a>
          );
        })}
      </div>
    </section>
  );
}

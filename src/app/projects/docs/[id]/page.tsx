"use client";
// One contract or invoice, ready to download. The admin can open any; a client only their own issued ones
// (the server checks). "Download PDF" uses the browser's own Save as PDF — no extra library, nothing uploaded.
import { Suspense, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, FileDown, Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import DocView from "@/components/docs/DocView";
import { api } from "@/lib/music/client";
import { KIND_LABEL, STATUS_LABEL, inr, type StudioDoc } from "@/lib/studioDocs";

export default function DocPage() {
  return <Suspense fallback={null}><Inner /></Suspense>;
}

function Inner() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const [doc, setDoc] = useState<StudioDoc | null>(null), [admin, setAdmin] = useState(false), [err, setErr] = useState("");

  useEffect(() => {
    api<{ doc: StudioDoc; admin: boolean }>(`/api/docs?id=${encodeURIComponent(id)}`)
      .then(r => { setDoc(r.doc); setAdmin(r.admin); })
      .catch(e => setErr((e as Error).message));
  }, [id]);

  // the saved PDF takes its file name from the page title
  useEffect(() => {
    if (!doc) return;
    const prev = document.title;
    document.title = `${doc.number ?? KIND_LABEL[doc.kind]} - ${doc.data.client.name || "client"} - Nokashi Studios`;
    if (params.get("print") === "1") setTimeout(() => window.print(), 400);
    return () => { document.title = prev; };
  }, [doc, params]);

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)", color: "var(--text)" }}>
      <div className="print:hidden"><Navbar accentColor="#A3E635" /></div>
      <main className="max-w-5xl mx-auto px-3 sm:px-6 pt-24 pb-16">
        <div className="print:hidden flex flex-wrap items-center gap-2 mb-5">
          <button onClick={() => (window.history.length > 1 ? router.back() : router.push(admin ? "/projects/sessions/clients" : "/projects/profile?tab=journey"))}
            className="h-9 px-3 rounded-lg border text-[12.5px] font-semibold inline-flex items-center gap-1.5" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
            <ArrowLeft size={14} />Back
          </button>
          {doc && <div className="min-w-0 mr-auto">
            <p className="text-[15px] font-bold truncate">{KIND_LABEL[doc.kind]} {doc.number ?? ""}</p>
            <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>{doc.data.waived ? "No charge" : STATUS_LABEL[doc.status]} · {inr(Number(doc.total))} · {doc.data.client.name}</p>
          </div>}
          {doc && <button onClick={() => window.print()} className="h-9 px-3.5 rounded-lg text-[12.5px] font-bold inline-flex items-center gap-1.5" style={{ background: "#A3E635", color: "#0b1a06" }}>
            <FileDown size={14} />Download PDF
          </button>}
        </div>
        {doc && <p className="print:hidden text-[11.5px] mb-4" style={{ color: "var(--text-muted)" }}>In the print window, choose <b>Save as PDF</b> as the destination.</p>}
        {err && <p className="text-sm" style={{ color: "#EF4444" }}>{/not found/i.test(err) ? "This document isn't available." : err}</p>}
        {!doc && !err && <p className="mt-16 text-center text-sm flex items-center justify-center gap-2" style={{ color: "var(--text-muted)" }}><Loader2 size={15} className="animate-spin" />Opening the document…</p>}
        {doc && <div className="overflow-x-auto"><div style={{ minWidth: 640 }}><DocView kind={doc.kind} d={doc.data} number={doc.number} status={doc.status} /></div></div>}
      </main>
    </div>
  );
}

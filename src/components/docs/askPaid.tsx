"use client";
// src/components/docs/askPaid.tsx
// One small popup used everywhere a bill is marked paid (Studio Session page, Clients, invoice editor, Ledger):
// date received (defaults to today, never in the future), how it was paid, and an optional reference.
// askPaid() resolves with the details, or null if cancelled. askChoice() is the same popup style for a question.

import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BadgeIndianRupee, X } from "lucide-react";
import { METHODS, istToday } from "@/lib/ledger";

export type PaidInfo = { paidOn: string; method: string; reference: string };

function mount<T>(render: (done: (v: T | null) => void) => React.ReactNode): Promise<T | null> {
  return new Promise(resolve => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (v: T | null) => { resolve(v); setTimeout(() => { root.unmount(); host.remove(); }, 0); };
    root.render(<Shell onClose={() => done(null)}>{render(done)}</Shell>);
  });
}

function Shell({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[120] grid place-items-center p-4" style={{ background: "rgba(0,0,0,.6)" }} onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={e => { if (e.key === "Escape") onClose(); }} role="dialog" aria-modal="true">
      <div className="w-full max-w-[400px] rounded-2xl border p-5 relative" style={{ background: "var(--surface, #10201f)", borderColor: "var(--border, #24403c)", color: "var(--text, #e6f2ef)" }}>
        <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 w-8 h-8 grid place-items-center rounded-md" style={{ color: "var(--text-muted, #9ab3ae)" }}><X size={16} /></button>
        {children}
      </div>
    </div>
  );
}

const inputCls = "w-full h-10 rounded-lg border px-3 text-[13.5px] bg-transparent outline-none";
const inputStyle = { borderColor: "var(--border, #24403c)", background: "var(--background, #0b1716)", color: "var(--text, #e6f2ef)" } as const;
const label = "text-[10.5px] font-bold uppercase tracking-[0.12em]";

function PaidForm({ title, detail, done }: { title: string; detail?: string; done: (v: PaidInfo | null) => void }) {
  const today = istToday();
  const [paidOn, setPaidOn] = useState(today), [method, setMethod] = useState("UPI"), [reference, setReference] = useState("");
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(paidOn) && paidOn <= today;
  return (
    <form onSubmit={e => { e.preventDefault(); if (ok) done({ paidOn, method, reference: reference.trim() }); }}>
      <div className="flex items-center gap-2.5 pr-8">
        <span className="w-9 h-9 rounded-lg grid place-items-center shrink-0" style={{ background: "#16a34a22", color: "#22c55e" }}><BadgeIndianRupee size={18} /></span>
        <div className="min-w-0"><h2 className="font-bold text-[15px] leading-tight">{title}</h2>{detail && <p className="text-[12px] mt-0.5" style={{ color: "var(--text-muted, #9ab3ae)" }}>{detail}</p>}</div>
      </div>
      <div className="grid grid-cols-2 gap-3 mt-4">
        <label className="flex flex-col gap-1"><span className={label} style={{ color: "var(--text-muted, #9ab3ae)" }}>Received on</span>
          <input type="date" autoFocus className={inputCls} style={inputStyle} value={paidOn} max={today} onChange={e => setPaidOn(e.target.value)} /></label>
        <label className="flex flex-col gap-1"><span className={label} style={{ color: "var(--text-muted, #9ab3ae)" }}>Paid by</span>
          <select className={inputCls} style={inputStyle} value={method} onChange={e => setMethod(e.target.value)}>{METHODS.map(m => <option key={m}>{m}</option>)}</select></label>
        <label className="flex flex-col gap-1 col-span-2"><span className={label} style={{ color: "var(--text-muted, #9ab3ae)" }}>Reference <span className="normal-case tracking-normal font-normal">(UTR / txn id — optional)</span></span>
          <input className={inputCls} style={inputStyle} value={reference} maxLength={80} onChange={e => setReference(e.target.value)} placeholder="e.g. 4321 0987 6543" /></label>
      </div>
      {!ok && <p className="text-[11.5px] mt-2" style={{ color: "#EF4444" }}>Pick a date up to today.</p>}
      <p className="text-[11.5px] mt-3" style={{ color: "var(--text-muted, #9ab3ae)" }}>Updates the bill, the track&apos;s payment badge, the client&apos;s Billing page and the Ledger (income on this date).</p>
      <div className="flex justify-end gap-2 mt-4">
        <button type="button" onClick={() => done(null)} className="h-10 px-4 rounded-lg border text-[13px] font-semibold" style={{ borderColor: "var(--border, #24403c)" }}>Cancel</button>
        <button type="submit" disabled={!ok} className="h-10 px-4 rounded-lg text-[13px] font-bold disabled:opacity-50" style={{ background: "#22c55e", color: "#04210f" }}>Mark paid</button>
      </div>
    </form>
  );
}

export const askPaid = (title: string, detail?: string) => mount<PaidInfo>(done => <PaidForm title={title} detail={detail} done={done} />);

/** A question with up to three buttons; resolves with the picked key, or null when closed. */
export function askChoice(title: string, body: string, choices: { key: string; label: string; primary?: boolean; danger?: boolean }[]) {
  return mount<string>(done => (
    <div>
      <h2 className="font-bold text-[15px] pr-8">{title}</h2>
      <p className="text-[13px] mt-2 leading-relaxed" style={{ color: "var(--text-muted, #9ab3ae)" }}>{body}</p>
      <div className="flex flex-wrap justify-end gap-2 mt-5">
        <button type="button" onClick={() => done(null)} className="h-10 px-4 rounded-lg border text-[13px] font-semibold" style={{ borderColor: "var(--border, #24403c)" }}>Cancel</button>
        {choices.map(c => (
          <button key={c.key} type="button" onClick={() => done(c.key)} className="h-10 px-4 rounded-lg text-[13px] font-bold border"
            style={c.primary ? { background: "#A3E635", color: "#132004", borderColor: "#A3E635" } : c.danger ? { borderColor: "#EF4444", color: "#EF4444" } : { borderColor: "var(--border, #24403c)" }}>{c.label}</button>
        ))}
      </div>
    </div>
  ));
}

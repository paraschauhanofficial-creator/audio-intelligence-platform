// src/lib/invoiceSync.ts — server only. Keeps invoices, Studio Session payment badges and the ledger in step,
// whichever side the admin changes first:
//   • invoice marked paid / unpaid          → its sessions' payment badge (in /api/docs)
//   • session payment set to paid / pending → the invoice(s) covering it, and the ledger income entry
//   • reconcileInvoices()                   → catches anything set before this existed (run when the ledger opens)
import { adminClient } from "@/lib/delete-user";
import { normalize, CATEGORY_LABEL, type StudioDoc } from "@/lib/studioDocs";
import { istToday } from "@/lib/ledger";

type Db = ReturnType<typeof adminClient>;
const COLS = "id, user_id, kind, status, number, title, data, total, issued_at, paid_at, created_at, updated_at";

/** Paid invoice → one income entry (doc_id = invoice); anything else → none. Never throws. */
export async function syncLedger(db: Db, doc: StudioDoc, paidOn?: string) {
  try {
    if (doc.kind !== "invoice") return;
    const { data: cur } = await db.from("ledger_entries").select("id").eq("doc_id", doc.id).maybeSingle();
    if (doc.status !== "paid" || !(Number(doc.total) > 0)) { if (cur) await db.from("ledger_entries").delete().eq("doc_id", doc.id); return; }
    const d = normalize(doc.data);
    const income = d.category === "platform" ? "Platform subscription" : d.category === "other" ? "Other income" : CATEGORY_LABEL.studio_session;
    const row = { type: "income", category: income, amount: Number(doc.total), party: d.client.name.slice(0, 120), client_id: doc.user_id, doc_number: doc.number,
      description: `${doc.number ?? "Invoice"} · ${d.items.map(i => i.desc).filter(Boolean)[0] ?? d.pkg.name}`.slice(0, 200), updated_at: new Date().toISOString() };
    if (cur) await db.from("ledger_entries").update(row).eq("doc_id", doc.id);
    else await db.from("ledger_entries").insert({ ...row, doc_id: doc.id, entry_date: paidOn ?? istToday() });
  } catch { /* ledger not set up yet */ }
}

const ids = (d: StudioDoc) => (normalize(d.data).sessionIds ?? []) as string[];
const istDay = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString().slice(0, 10);

async function setPaid(db: Db, doc: StudioDoc, paid: boolean, at: string) {
  const { data } = await db.from("studio_documents")
    .update(paid ? { status: "paid", paid_at: at, updated_at: new Date().toISOString() } : { status: "issued", paid_at: null, updated_at: new Date().toISOString() })
    .eq("id", doc.id).select(COLS).single();
  if (data) await syncLedger(db, data as StudioDoc, paid ? istDay(at) : undefined);
}

/** The admin changed a session's payment badge: the issued invoice(s) covering that session follow. Never throws. */
export async function syncInvoicesFromSession(db: Db, sessionId: string, userId: string, payment: string) {
  try {
    const { data } = await db.from("studio_documents").select(COLS).eq("kind", "invoice").eq("user_id", userId).in("status", ["issued", "paid"]).limit(500);
    const docs = ((data ?? []) as StudioDoc[]).filter(d => d.number && ids(d).includes(sessionId));
    if (!docs.length) return;
    const { data: sess } = await db.from("studio_sessions").select("id, payment").eq("user_id", userId).limit(500);
    const pay = new Map(((sess ?? []) as { id: string; payment: string | null }[]).map(s => [s.id, s.payment]));
    const now = new Date().toISOString();
    for (const d of docs) {
      // an invoice is paid once every session it covers is paid; any of them back to pending → invoice pending again
      const allPaid = ids(d).every(id => (id === sessionId ? payment : pay.get(id)) === "paid");
      if (d.status === "issued" && allPaid) await setPaid(db, d, true, now);
      else if (d.status === "paid" && payment === "pending") await setPaid(db, d, false, now);
    }
  } catch { /* never block the session action */ }
}

/** Issued invoices whose sessions are all already marked paid (e.g. set before this sync existed) → paid. Never throws. */
export async function reconcileInvoices(db: Db) {
  try {
    const { data } = await db.from("studio_documents").select(COLS).eq("kind", "invoice").eq("status", "issued").limit(2000);
    const docs = ((data ?? []) as StudioDoc[]).filter(d => d.number && ids(d).length);
    if (!docs.length) return;
    const all = [...new Set(docs.flatMap(ids))];
    const { data: sess } = await db.from("studio_sessions").select("id, payment, updated_at").in("id", all);
    const by = new Map(((sess ?? []) as { id: string; payment: string | null; updated_at: string }[]).map(s => [s.id, s]));
    for (const d of docs) {
      const ss = ids(d).map(id => by.get(id));
      if (ss.every(s => s?.payment === "paid")) await setPaid(db, d, true, ss.map(s => s!.updated_at).sort().pop() ?? new Date().toISOString());
    }
  } catch { /* ledger or docs not set up yet */ }
}

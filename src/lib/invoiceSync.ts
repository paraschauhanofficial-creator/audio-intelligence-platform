// src/lib/invoiceSync.ts — server only. Keeps invoices, Studio Session payment badges and the ledger in step,
// whichever side the admin changes first:
//   • invoice marked paid / unpaid          → its sessions' payment badge (in /api/docs)
//   • session payment set to paid / pending → the invoice(s) covering it, and the ledger income entry
//   • reconcileInvoices()                   → catches anything set before this existed (run when the ledger opens)
import { adminClient } from "@/lib/delete-user";
import { normalize, normalizeDefaults, newDoc, docTotal, waiveData, unwaiveData, CATEGORY_LABEL, PLATFORM_PLANS, type StudioDoc } from "@/lib/studioDocs";
import { istToday, METHODS } from "@/lib/ledger";

type Db = ReturnType<typeof adminClient>;
export const COLS = "id, user_id, kind, status, number, title, data, total, issued_at, paid_at, created_at, updated_at";

/** How a bill was paid — from the "Mark paid" popup. Bad or missing values fall back safely. */
export type PayInfo = { paidOn: string; method: string; reference: string };
export function readPay(b: Record<string, unknown>): PayInfo {
  const today = istToday();
  const d = typeof b.paidOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.paidOn) && b.paidOn <= today && b.paidOn >= "2020-01-01" ? b.paidOn : today;
  const m = typeof b.method === "string" && METHODS.includes(b.method) ? b.method : "";
  const r = typeof b.reference === "string" ? b.reference.trim().slice(0, 80) : "";
  return { paidOn: d, method: m, reference: r };
}
/** paid_at for a date received: noon IST that day (so every page shows the same calendar day) */
export const paidAtFor = (paidOn: string) => `${paidOn}T06:30:00.000Z`;

/** Paid invoice → one income entry (doc_id = invoice); anything else → none. Never throws. */
export async function syncLedger(db: Db, doc: StudioDoc, pay?: Partial<PayInfo>) {
  try {
    if (doc.kind !== "invoice") return;
    const { data: cur } = await db.from("ledger_entries").select("id").eq("doc_id", doc.id).maybeSingle();
    if (doc.status !== "paid" || !(Number(doc.total) > 0)) { if (cur) await db.from("ledger_entries").delete().eq("doc_id", doc.id); return; }
    const d = normalize(doc.data);
    const income = d.category === "platform" ? "Platform subscription" : d.category === "other" ? "Other income" : CATEGORY_LABEL.studio_session;
    const row = { type: "income", category: income, amount: Number(doc.total), party: d.client.name.slice(0, 120), client_id: doc.user_id, doc_number: doc.number,
      description: `${doc.number ?? "Invoice"} · ${d.items.map(i => i.desc).filter(Boolean)[0] ?? d.pkg.name}`.slice(0, 200), updated_at: new Date().toISOString() };
    const extra = { ...(pay?.paidOn ? { entry_date: pay.paidOn } : {}), ...(pay?.method ? { method: pay.method } : {}), ...(pay?.reference ? { reference: pay.reference } : {}) };
    if (cur) await db.from("ledger_entries").update({ ...row, ...extra }).eq("doc_id", doc.id);
    else await db.from("ledger_entries").insert({ ...row, entry_date: istToday(), ...extra, doc_id: doc.id });
  } catch { /* ledger not set up yet */ }
}

const ids = (d: StudioDoc) => (normalize(d.data).sessionIds ?? []) as string[];
const istDay = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString().slice(0, 10);

async function setPaid(db: Db, doc: StudioDoc, paid: boolean, pay?: PayInfo) {
  const { data } = await db.from("studio_documents")
    .update(paid ? { status: "paid", paid_at: paidAtFor(pay?.paidOn ?? istToday()), updated_at: new Date().toISOString() } : { status: "issued", paid_at: null, updated_at: new Date().toISOString() })
    .eq("id", doc.id).select(COLS).single();
  if (data) await syncLedger(db, data as StudioDoc, paid ? pay : undefined);
}

/** Issued or paid invoices that cover this Studio Session (track). */
export async function invoicesFor(db: Db, sessionId: string, userId: string) {
  const { data } = await db.from("studio_documents").select(COLS).eq("kind", "invoice").eq("user_id", userId).in("status", ["issued", "paid"]).limit(500);
  return ((data ?? []) as StudioDoc[]).filter(d => d.number && ids(d).includes(sessionId));
}

/** "No charge": settle the given invoices at what was received (₹0 if nothing) — same number, status paid, marked waived.
 *  The ledger keeps only money actually received (nothing for ₹0). */
export async function waiveInvoices(db: Db, docs: StudioDoc[]) {
  const on = istToday();
  for (const d of docs) {
    const data = waiveData(normalize(d.data), on);
    const { data: row } = await db.from("studio_documents")
      .update({ data, total: docTotal("invoice", data), status: "paid", paid_at: paidAtFor(on), updated_at: new Date().toISOString() })
      .eq("id", d.id).select(COLS).single();
    if (row) await syncLedger(db, row as StudioDoc, { paidOn: on });
  }
}
/** Undo "No charge" on invoices that were waived (the track went back to payment pending): due again. */
export async function unwaiveInvoices(db: Db, docs: StudioDoc[]) {
  for (const d of docs) {
    const cur = normalize(d.data);
    if (!cur.waived) continue;
    const data = unwaiveData(cur);
    const { data: row } = await db.from("studio_documents")
      .update({ data, total: docTotal("invoice", data), status: "issued", paid_at: null, updated_at: new Date().toISOString() })
      .eq("id", d.id).select(COLS).single();
    if (row) await syncLedger(db, row as StudioDoc);
  }
}

/** Void the given invoices (a waived track has no bill). Ledger entries go with them. */
export async function voidInvoices(db: Db, docs: StudioDoc[]) {
  for (const d of docs) {
    const { data } = await db.from("studio_documents").update({ status: "void", paid_at: null, updated_at: new Date().toISOString() }).eq("id", d.id).select(COLS).single();
    if (data) await syncLedger(db, data as StudioDoc);
  }
}

/** The admin changed a session's payment badge: the issued invoice(s) covering that session follow. Never throws. */
export async function syncInvoicesFromSession(db: Db, sessionId: string, userId: string, payment: string, pay?: PayInfo) {
  try {
    const docs = await invoicesFor(db, sessionId, userId);
    if (!docs.length) return;
    const { data: sess } = await db.from("studio_sessions").select("id, payment").eq("user_id", userId).limit(500);
    const status = new Map(((sess ?? []) as { id: string; payment: string | null }[]).map(s => [s.id, s.payment]));
    for (const d of docs) {
      // an invoice is paid once every session it covers is paid; any of them back to pending → invoice pending again
      const allPaid = ids(d).every(id => (id === sessionId ? payment : status.get(id)) === "paid");
      if (d.status === "issued" && allPaid) await setPaid(db, d, true, pay);
      else if (d.status === "paid" && payment === "pending") { if (normalize(d.data).waived) await unwaiveInvoices(db, [d]); else await setPaid(db, d, false); }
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
      if (ss.every(s => s?.payment === "paid")) await setPaid(db, d, true, { paidOn: istDay(ss.map(s => s!.updated_at).sort().pop() ?? new Date().toISOString()), method: "", reference: "" });
    }
  } catch { /* ledger or docs not set up yet */ }
}

/** The admin moved a user to a paid platform plan: a draft "Platform subscription" invoice (one month at the plan
 *  price) waits in Clients for them to check, issue (it takes the next running number) and mark paid. Never throws. */
export async function draftPlanInvoice(db: Db, userId: string, plan: string, createdBy: string): Promise<string | null> {
  try {
    const p = PLATFORM_PLANS[plan];
    if (!p || !(p.price > 0)) return null;
    const [{ data: prof }, { data: set }] = await Promise.all([
      db.from("profiles").select("full_name, email").eq("id", userId).maybeSingle(),
      db.from("studio_doc_settings").select("data").eq("id", "default").maybeSingle(),
    ]);
    const pr = (prof ?? {}) as { full_name?: string | null; email?: string | null };
    const data = newDoc("invoice", normalizeDefaults((set as { data?: unknown } | null)?.data as never), { name: pr.full_name || pr.email || "Client", email: pr.email ?? "" }, []);
    data.category = "platform";
    data.items = [{ desc: `NOKASHI ${p.name} plan — 1 month`, qty: 1, rate: p.price }];
    data.pkg = { ...data.pkg, id: `plan-${plan}`, name: `NOKASHI ${p.name} plan`, price: p.price, unit: "per month", tracks: 0, note: "" };
    data.notes = `Platform subscription — NOKASHI ${p.name} plan.${data.notes ? " " + data.notes : ""}`;
    const { data: row, error } = await db.from("studio_documents")
      .insert({ user_id: userId, kind: "invoice", status: "draft", title: `Invoice — ${data.client.name}`.slice(0, 160), data, total: docTotal("invoice", data), created_by: createdBy })
      .select("id").single();
    if (error) return null;
    return (row as { id: string }).id;
  } catch { return null; }
}

// src/app/api/docs/route.ts
// Contracts and invoices for Studio Session clients (table studio_documents, defaults in studio_doc_settings).
//   GET                    → your own issued documents (artists: never drafts)
//   GET ?id=…              → one document: the admin, or its client once issued
//   GET ?userId=…          → admin: every document of that client, drafts included
//   GET ?scope=defaults    → admin: studio details, price list and terms used to start new documents
//   POST (admin only)      → save · issue · paid · unpaid · void · delete (drafts) · saveDefaults
// Everything stays editable after issuing ("prices and other things can be changed any time").

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { adminClient } from "@/lib/delete-user";
import { logAdminProbe } from "@/lib/security-log";
import { docTotal, normalize, normalizeDefaults, inr, KIND_LABEL, type DocKind, type StudioDoc } from "@/lib/studioDocs";
import { fyOf, istToday } from "@/lib/ledger";
import { syncLedger, reconcileInvoices, readPay, paidAtFor, waiveInvoices, unwaiveInvoices, type PayInfo } from "@/lib/invoiceSync";

type Db = ReturnType<typeof adminClient>;
const COLS = "id, user_id, kind, status, number, title, data, total, issued_at, paid_at, created_at, updated_at";
const KINDS: DocKind[] = ["contract", "invoice"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const setupError = (e: unknown) => /studio_doc|relation .* does not exist|schema cache|Could not find the table/i.test(String((e as Error)?.message ?? e));
const isAdmin = async (db: Db, id: string) => (await db.from("profiles").select("role").eq("id", id).maybeSingle()).data?.role === "admin";

/** One running sequence per kind and financial year (April–March), shared by every category —
 *  Studio Session, platform subscription and other invoices all follow on: NOK-INV-2026-27-001, -002, -003…
 *  Numbers are only given when a document is issued, so deleted drafts never leave gaps. */
async function nextNumber(db: Db, kind: DocKind) {
  const fy = fyOf(istToday());
  const prefix = `NOK-${kind === "invoice" ? "INV" : "AG"}-${fy}-${String((fy + 1) % 100).padStart(2, "0")}-`;
  // continue from every number already given this financial year — whatever its style (earlier bills were
  // numbered NOK-INV-2026-001…), so the sequence never restarts: …-002 is followed by NOK-INV-2026-27-003
  const { data } = await db.from("studio_documents").select("number, issued_at, created_at").eq("kind", kind).neq("status", "draft").limit(10000);
  const max = ((data ?? []) as { number: string | null; issued_at: string | null; created_at: string }[])
    .filter(r => r.number && fyOf(new Date(Date.parse(r.issued_at ?? r.created_at) + 5.5 * 3600_000).toISOString().slice(0, 10)) === fy)
    .reduce((m, r) => Math.max(m, parseInt(String(r.number).match(/(\d+)$/)?.[1] ?? "0", 10) || 0), 0);
  return prefix + String(max + 1).padStart(3, "0");
}

async function notify(db: Db, userId: string, title: string, message: string) {
  try { await db.from("notifications").insert({ user_id: userId, type: "studio_session", title: title.slice(0, 120), message: message.slice(0, 400), read: false }); }
  catch { /* never block the action */ }
}

const clean = (d: StudioDoc) => ({ ...d, data: normalize(d.data) });

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const db = adminClient();
  const q = new URL(req.url).searchParams;
  try {
    const admin = await isAdmin(db, u.id);
    if (q.get("scope") === "defaults") {
      if (!admin) { void logAdminProbe(req, "/api/docs?scope=defaults"); return NextResponse.json({ error: "Admins only" }, { status: 403 }); }
      const { data } = await db.from("studio_doc_settings").select("data").eq("id", "default").maybeSingle();
      return NextResponse.json({ defaults: normalizeDefaults(data?.data) });
    }
    // admin → Ledger → Invoice register: every invoice given a number (issued, paid, void) in a financial year
    if (q.get("scope") === "register") {
      if (!admin) { void logAdminProbe(req, "/api/docs?scope=register"); return NextResponse.json({ error: "Admins only" }, { status: 403 }); }
      const fy = Number(q.get("fy")) || fyOf(istToday());
      await reconcileInvoices(db);   // sessions already marked paid → their invoices paid (and in the book)
      const { data, error } = await db.from("studio_documents").select(COLS).eq("kind", "invoice").neq("status", "draft").order("issued_at", { ascending: false }).limit(10000);
      if (error) throw new Error(error.message);
      const inYear = ((data ?? []) as StudioDoc[]).filter(d => d.number && fyOf(new Date(Date.parse(d.issued_at ?? d.created_at) + 5.5 * 3600_000).toISOString().slice(0, 10)) === fy);
      return NextResponse.json({ fy, invoices: inYear.map(clean) });
    }
    const id = q.get("id");
    if (id) {
      if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
      const { data, error } = await db.from("studio_documents").select(COLS).eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      const doc = data as StudioDoc | null;
      if (!doc || (!admin && (doc.user_id !== u.id || doc.status === "draft"))) {
        if (doc && !admin) void logAdminProbe(req, `/api/docs?id=${id}:foreign`);
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      }
      return NextResponse.json({ admin, doc: clean(doc) });
    }
    const userId = q.get("userId");
    if (userId && userId !== u.id && !admin) { void logAdminProbe(req, "/api/docs?userId"); return NextResponse.json({ error: "Admins only" }, { status: 403 }); }
    let sq = db.from("studio_documents").select(COLS).eq("user_id", userId ?? u.id).order("created_at", { ascending: false }).limit(300);
    if (!admin || !userId) sq = sq.neq("status", "draft");          // your own list: issued / paid / void only
    const { data, error } = await sq;
    if (error) throw new Error(error.message);
    return NextResponse.json({ admin, docs: ((data ?? []) as StudioDoc[]).map(clean) });
  } catch (e) {
    if (setupError(e)) return NextResponse.json({ setupRequired: true, docs: [] });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const db = adminClient();
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");
  const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });
  try {
    if (!(await isAdmin(db, u.id))) { void logAdminProbe(req, `/api/docs:${action}`); return fail("Admins only", 403); }
    const now = new Date().toISOString();

    if (action === "saveDefaults") {
      const defs = normalizeDefaults(body.defaults);
      const { error } = await db.from("studio_doc_settings").upsert({ id: "default", data: defs, updated_at: now });
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, defaults: defs });
    }

    if (action === "save") {
      const kind = body.kind as DocKind;
      if (!KINDS.includes(kind)) return fail("Unknown document type");
      const data = normalize(body.data);
      if (!data.client.name.trim()) return fail("Add the client's name");
      const title = String(body.title || `${KIND_LABEL[kind]} — ${data.client.name}`).slice(0, 160);
      const row = { kind, data, title, total: docTotal(kind, data), updated_at: now };
      if (body.id) {
        if (!UUID.test(String(body.id))) return fail("Not found", 404);
        const { data: d, error } = await db.from("studio_documents").update(row).eq("id", body.id).select(COLS).single();
        if (error) throw new Error(error.message);
        await syncLedger(db, d as StudioDoc);   // a paid invoice edited later: the ledger amount follows
        return NextResponse.json({ ok: true, doc: clean(d as StudioDoc) });
      }
      const userId = String(body.userId ?? "");
      if (!userId) return fail("Pick a client");
      const { data: d, error } = await db.from("studio_documents").insert({ ...row, user_id: userId, status: "draft", created_by: u.id }).select(COLS).single();
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, doc: clean(d as StudioDoc) });
    }

    const id = String(body.id ?? "");
    if (!UUID.test(id)) return fail("Not found", 404);
    const { data: cur } = await db.from("studio_documents").select(COLS).eq("id", id).maybeSingle();
    const doc = cur as StudioDoc | null;
    if (!doc) return fail("Not found", 404);
    const set = async (patch: Record<string, unknown>, pay?: PayInfo) => {
      let { data: d, error } = await db.from("studio_documents").update({ ...patch, updated_at: now }).eq("id", id).select(COLS).single();
      // two documents issued at the same moment can pick the same number: take the next free one (unique index)
      for (let tries = 0; error && /duplicate|unique/i.test(error.message) && !doc.number && "number" in patch && tries < 6; tries++) {
        ({ data: d, error } = await db.from("studio_documents").update({ ...patch, number: await nextNumber(db, doc.kind), updated_at: now }).eq("id", id).select(COLS).single());
      }
      if (error) throw new Error(error.message);
      await syncLedger(db, d as StudioDoc, pay);
      return NextResponse.json({ ok: true, doc: clean(d as StudioDoc) });
    };

    if (action === "issue") {
      const number = doc.number ?? await nextNumber(db, doc.kind);
      const label = KIND_LABEL[doc.kind].toLowerCase();
      void notify(db, doc.user_id, `Your ${label} is ready`, `${number} from Nokashi Studios is ready — open Profile → Billing (or the track in Studio Session) to view and download it.`);
      return set({ status: doc.status === "paid" ? "paid" : "issued", number, issued_at: doc.issued_at ?? now });
    }
    // an invoice paid / unpaid also sets the payment badge on the Studio Sessions (tracks) it covers
    const syncSessions = async (payment: "paid" | "pending") => {
      const ids = (normalize(doc.data).sessionIds ?? []).filter(x => UUID.test(x));
      if (doc.kind === "invoice" && ids.length) { try { await db.from("studio_sessions").update({ payment, updated_at: now }).in("id", ids).eq("user_id", doc.user_id); } catch { /* never block */ } }
    };
    if (action === "paid") {
      if (doc.kind !== "invoice") return fail("Only invoices can be paid");
      const pay = readPay(body), wasPaid = doc.status === "paid";
      await syncSessions("paid");
      const res = await set({ status: "paid", number: doc.number ?? await nextNumber(db, doc.kind), issued_at: doc.issued_at ?? now, paid_at: paidAtFor(pay.paidOn) }, pay);
      if (!wasPaid) await notify(db, doc.user_id, "Payment received — thank you", `${doc.number ?? "Your invoice"} (${inr(Number(doc.total))}) is marked paid. The receipt is in Profile → Billing.`);
      return res;
    }
    if (action === "unpaid") {
      await syncSessions("pending");
      if (normalize(doc.data).waived) {   // undo "No charge": the original amount is due again
        await unwaiveInvoices(db, [doc as StudioDoc]);
        const { data: fresh } = await db.from("studio_documents").select(COLS).eq("id", doc.id).single();
        return NextResponse.json({ ok: true, doc: clean(fresh as StudioDoc) });
      }
      return set({ status: doc.number ? "issued" : "draft", paid_at: null });
    }
    if (action === "waive") {   // "No charge": the balance is waived, same number, settled at what was received (₹0 if nothing)
      if (doc.kind !== "invoice" || doc.status !== "issued") return NextResponse.json({ error: "Only an issued invoice can be settled at ₹0" }, { status: 400 });
      await waiveInvoices(db, [doc as StudioDoc]);
      for (const sid of (normalize(doc.data).sessionIds ?? []) as string[]) await db.from("studio_sessions").update({ payment: "waived", updated_at: now }).eq("id", sid).eq("user_id", doc.user_id);
      const { data: fresh } = await db.from("studio_documents").select(COLS).eq("id", doc.id).single();
      return NextResponse.json({ ok: true, doc: clean(fresh as StudioDoc) });
    }
    if (action === "void") { if (doc.status === "paid") await syncSessions("pending"); return set({ status: "void", paid_at: null }); }
    if (action === "delete") {
      if (doc.status !== "draft") return fail("Issued documents can't be deleted — void them instead");
      const { error } = await db.from("studio_documents").delete().eq("id", id);
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true });
    }
    return fail("Unknown action");
  } catch (e) {
    if (setupError(e)) return NextResponse.json({ setupRequired: true, error: "Run supabase/studio-docs.sql once in Supabase → SQL Editor" }, { status: 503 });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

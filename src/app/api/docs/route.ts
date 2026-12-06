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
import { docTotal, normalize, normalizeDefaults, KIND_LABEL, CATEGORY_LABEL, type DocKind, type StudioDoc } from "@/lib/studioDocs";
import { fyOf, istToday } from "@/lib/ledger";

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
  const { data } = await db.from("studio_documents").select("number").eq("kind", kind).like("number", `${prefix}%`).limit(5000);
  const max = (data ?? []).reduce((m: number, r: { number: string | null }) => Math.max(m, parseInt(String(r.number ?? "").slice(prefix.length), 10) || 0), 0);
  return prefix + String(max + 1).padStart(3, "0");
}

async function notify(db: Db, userId: string, title: string, message: string) {
  try { await db.from("notifications").insert({ user_id: userId, type: "studio_session", title: title.slice(0, 120), message: message.slice(0, 400), read: false }); }
  catch { /* never block the action */ }
}

const clean = (d: StudioDoc) => ({ ...d, data: normalize(d.data) });

/** Keep the admin ledger in step with an invoice: paid → one income entry (doc_id = invoice), anything else → none.
 *  Never blocks the document action (the ledger table may not exist yet). */
async function syncLedger(db: Db, doc: StudioDoc) {
  try {
    if (doc.kind !== "invoice") return;
    const { data: cur } = await db.from("ledger_entries").select("id").eq("doc_id", doc.id).maybeSingle();
    if (doc.status !== "paid") { if (cur) await db.from("ledger_entries").delete().eq("doc_id", doc.id); return; }
    const d = normalize(doc.data);
    const income = d.category === "platform" ? "Platform subscription" : d.category === "other" ? "Other income" : CATEGORY_LABEL.studio_session;
    const row = { type: "income", category: income, amount: Number(doc.total), party: d.client.name.slice(0, 120), client_id: doc.user_id, doc_number: doc.number,
      description: `${doc.number ?? "Invoice"} · ${d.items.map(i => i.desc).filter(Boolean)[0] ?? d.pkg.name}`.slice(0, 200), updated_at: new Date().toISOString() };
    if (!(Number(doc.total) > 0)) { if (cur) await db.from("ledger_entries").delete().eq("doc_id", doc.id); return; }
    if (cur) await db.from("ledger_entries").update(row).eq("doc_id", doc.id);
    else await db.from("ledger_entries").insert({ ...row, doc_id: doc.id, entry_date: istToday() });
  } catch { /* ledger not set up yet */ }
}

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
    const set = async (patch: Record<string, unknown>) => {
      let { data: d, error } = await db.from("studio_documents").update({ ...patch, updated_at: now }).eq("id", id).select(COLS).single();
      // two documents issued at the same moment can pick the same number: take the next free one (unique index)
      for (let tries = 0; error && /duplicate|unique/i.test(error.message) && !doc.number && "number" in patch && tries < 6; tries++) {
        ({ data: d, error } = await db.from("studio_documents").update({ ...patch, number: await nextNumber(db, doc.kind), updated_at: now }).eq("id", id).select(COLS).single());
      }
      if (error) throw new Error(error.message);
      await syncLedger(db, d as StudioDoc);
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
      await syncSessions("paid");
      return set({ status: "paid", number: doc.number ?? await nextNumber(db, doc.kind), issued_at: doc.issued_at ?? now, paid_at: now });
    }
    if (action === "unpaid") { await syncSessions("pending"); return set({ status: doc.number ? "issued" : "draft", paid_at: null }); }
    if (action === "void") return set({ status: "void" });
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

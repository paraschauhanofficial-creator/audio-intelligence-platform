// src/app/api/ledger/route.ts — the admin account book (table ledger_entries). Admins only.
//   GET ?fy=2026          → entries of FY 2026-27 (1 Apr 2026 – 31 Mar 2027) + which years have entries
//   POST add | update | delete
// Entries made from paid invoices (doc_id set) are kept in step by /api/docs; here only their
// payment method, reference and notes can be changed.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { adminClient } from "@/lib/delete-user";
import { logAdminProbe } from "@/lib/security-log";
import { fyOf, fyRange, istToday, type LedgerEntry } from "@/lib/ledger";
import { reconcileInvoices } from "@/lib/invoiceSync";

const COLS = "id, entry_date, type, category, description, party, client_id, doc_id, doc_number, amount, method, reference, notes, created_at, updated_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const setupError = (e: unknown) => /ledger_entries|relation .* does not exist|schema cache|Could not find the table/i.test(String((e as Error)?.message ?? e));
const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);

async function guard(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const db = adminClient();
  const { data } = await db.from("profiles").select("role").eq("id", u.id).maybeSingle();
  if (data?.role !== "admin") { void logAdminProbe(req, "/api/ledger"); return NextResponse.json({ error: "Admins only" }, { status: 403 }); }
  return { u, db };
}

export async function GET(req: Request) {
  const g = await guard(req);
  if (g instanceof Response) return g;
  const fy = Number(new URL(req.url).searchParams.get("fy")) || fyOf(istToday());
  const { from, to } = fyRange(fy);
  try {
    await reconcileInvoices(g.db);   // sessions already marked paid → their invoices paid → income entries
    const [{ data, error }, { data: span }] = await Promise.all([
      g.db.from("ledger_entries").select(COLS).gte("entry_date", from).lte("entry_date", to).order("entry_date", { ascending: false }).limit(20000),
      g.db.from("ledger_entries").select("entry_date").order("entry_date", { ascending: true }).limit(1),
    ]);
    if (error) throw new Error(error.message);
    const first = (span?.[0] as { entry_date?: string } | undefined)?.entry_date;
    const now = fyOf(istToday());
    const years: number[] = []; for (let y = Math.min(first ? fyOf(first) : now, fy); y <= Math.max(now, fy); y++) years.push(y);
    return NextResponse.json({ fy, years: years.reverse(), entries: ((data ?? []) as LedgerEntry[]).map(e => ({ ...e, amount: Number(e.amount), description: e.description ?? "", party: e.party ?? "", method: e.method ?? "", reference: e.reference ?? "", notes: e.notes ?? "", doc_number: e.doc_number ?? null, doc_id: e.doc_id ?? null })) });
  } catch (e) {
    if (setupError(e)) return NextResponse.json({ setupRequired: true, fy, years: [fy], entries: [] });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const g = await guard(req);
  if (g instanceof Response) return g;
  const body = await req.json().catch(() => ({}));
  const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });
  const now = new Date().toISOString();
  try {
    if (body.action === "add" || body.action === "update") {
      const e = body.entry ?? {};
      const fields = { method: str(e.method, 40), reference: str(e.reference, 120), notes: str(e.notes, 1000), updated_at: now };
      if (body.action === "update") {
        if (!UUID.test(String(body.id))) return fail("Not found", 404);
        const { data: cur } = await g.db.from("ledger_entries").select("doc_id").eq("id", body.id).maybeSingle();
        if (!cur) return fail("Not found", 404);
        const full = cur.doc_id ? fields : { ...fields, ...core(e) };   // invoice entries: amount & date follow the invoice
        if ("error" in full) return fail(String(full.error));
        const { data, error } = await g.db.from("ledger_entries").update(full).eq("id", body.id).select(COLS).single();
        if (error) throw new Error(error.message);
        return NextResponse.json({ ok: true, entry: data });
      }
      const c = core(e);
      if ("error" in c) return fail(String(c.error));
      const { data, error } = await g.db.from("ledger_entries").insert({ ...c, ...fields, created_by: g.u.id }).select(COLS).single();
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, entry: data });
    }
    if (body.action === "delete") {
      if (!UUID.test(String(body.id))) return fail("Not found", 404);
      const { data: cur } = await g.db.from("ledger_entries").select("doc_id").eq("id", body.id).maybeSingle();
      if (!cur) return fail("Not found", 404);
      if (cur.doc_id) return fail("This entry comes from a paid invoice — mark the invoice unpaid or void it instead");
      const { error } = await g.db.from("ledger_entries").delete().eq("id", body.id);
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true });
    }
    return fail("Unknown action");
  } catch (e) {
    if (setupError(e)) return fail("Run supabase/ledger.sql once in Supabase → SQL Editor", 503);
    return fail((e as Error).message, 500);
  }
}

function core(e: Record<string, unknown>): Record<string, unknown> | { error: string } {
  const type = e.type === "income" ? "income" : e.type === "expense" ? "expense" : null;
  const amount = Math.round(Number(e.amount) * 100) / 100;
  const date = String(e.entry_date ?? "");
  if (!type) return { error: "Pick income or expense" };
  if (!DATE.test(date)) return { error: "Pick a date" };
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter an amount above zero" };
  if (!String(e.category ?? "").trim()) return { error: "Pick a category" };
  return { type, amount, entry_date: date, category: str(e.category, 60), description: str(e.description, 200), party: str(e.party, 120) };
}

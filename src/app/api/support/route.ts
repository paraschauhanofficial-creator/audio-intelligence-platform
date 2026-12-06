// /api/support — support chats. Users: their own requests only. Admins: every request (support desk).
//   GET                    → my requests (with the last message)          · ?scope=admin → every request (admins)
//   GET ?id=…              → one request with its messages (owner or admin)
//   POST create            → { category, subject, message }  new request (admins are notified)
//   POST reply             → { id, body }  user or admin message (the other side is notified)
//   POST status            → { id, status }  admin: open · in_progress · resolved · closed; the user may close or reopen their own
//   POST read              → { id }  clears the unread count for your side
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { adminClient } from "@/lib/delete-user";
import { logAdminProbe } from "@/lib/security-log";
import { CATEGORIES, STATUS, type SupportStatus, type SupportTicket, type SupportMessage } from "@/lib/support";

type Db = ReturnType<typeof adminClient>;
const COLS = "id, user_id, email, category, subject, status, created_at, last_message_at, user_unread, admin_unread";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });
const setupError = (e: unknown) => /support_messages|last_message_at|user_unread|admin_unread|does not exist|schema cache/i.test(String((e as Error)?.message ?? e));

async function who(db: Db, id: string) {
  const { data } = await db.from("profiles").select("role, full_name, email").eq("id", id).maybeSingle();
  const p = (data ?? {}) as { role?: string; full_name?: string | null; email?: string | null };
  return { admin: p.role === "admin", name: p.full_name || p.email || "Someone" };
}
async function adminIds(db: Db): Promise<string[]> {
  const { data } = await db.from("profiles").select("id").eq("role", "admin");
  return ((data ?? []) as { id: string }[]).map(p => p.id);
}
async function notify(db: Db, userIds: string[], title: string, message: string) {
  if (!userIds.length) return;
  try { await db.from("notifications").insert(userIds.map(user_id => ({ user_id, type: "support", title: title.slice(0, 120), message: message.slice(0, 400), read: false }))); }
  catch { /* the 'support' type may not be allowed yet: never block */ }
}
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

async function withLast(db: Db, tickets: SupportTicket[]) {
  if (!tickets.length) return tickets;
  const { data } = await db.from("support_messages").select("ticket_id, body, from_admin, created_at").in("ticket_id", tickets.map(t => t.id)).order("created_at", { ascending: false }).limit(2000);
  const last = new Map<string, { body: string; from_admin: boolean }>();
  for (const m of (data ?? []) as { ticket_id: string; body: string; from_admin: boolean; created_at: string }[]) if (!last.has(m.ticket_id)) last.set(m.ticket_id, m);
  return tickets.map(t => ({ ...t, lastText: last.get(t.id)?.body ?? null, lastFromAdmin: last.get(t.id)?.from_admin ?? false }));
}

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const db = adminClient();
  const q = new URL(req.url).searchParams;
  try {
    const me = await who(db, u.id);
    const id = q.get("id");
    if (id) {
      if (!UUID.test(id)) return fail("Not found", 404);
      const { data: t } = await db.from("support_tickets").select(COLS).eq("id", id).maybeSingle();
      const ticket = t as SupportTicket | null;
      if (!ticket || (ticket.user_id !== u.id && !me.admin)) return fail("Not found", 404);
      const { data: msgs, error } = await db.from("support_messages").select("id, ticket_id, from_admin, body, created_at").eq("ticket_id", id).order("created_at", { ascending: true }).limit(1000);
      if (error) throw new Error(error.message);
      let extra = {};
      if (me.admin) { const { data: p } = await db.from("profiles").select("full_name, email, plan").eq("id", ticket.user_id).maybeSingle(); const pr = (p ?? {}) as { full_name?: string; email?: string; plan?: string }; extra = { name: pr.full_name || pr.email || ticket.email, plan: pr.plan ?? "free" }; }
      return NextResponse.json({ ticket: { ...ticket, ...extra, messages: (msgs ?? []) as SupportMessage[] }, admin: me.admin });
    }
    if (q.get("scope") === "admin") {
      if (!me.admin) { void logAdminProbe(req, "/api/support?scope=admin"); return fail("Admins only", 403); }
      const { data, error } = await db.from("support_tickets").select(COLS).order("last_message_at", { ascending: false }).limit(1000);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as SupportTicket[];
      const ids = [...new Set(rows.map(r => r.user_id))];
      const { data: profs } = ids.length ? await db.from("profiles").select("id, full_name, email, plan").in("id", ids) : { data: [] };
      const pm = new Map(((profs ?? []) as { id: string; full_name?: string; email?: string; plan?: string }[]).map(p => [p.id, p]));
      const out = rows.map(r => ({ ...r, name: pm.get(r.user_id)?.full_name || pm.get(r.user_id)?.email || r.email, plan: pm.get(r.user_id)?.plan ?? "free" }));
      return NextResponse.json({ tickets: await withLast(db, out) });
    }
    const { data, error } = await db.from("support_tickets").select(COLS).eq("user_id", u.id).order("last_message_at", { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    return NextResponse.json({ tickets: await withLast(db, (data ?? []) as SupportTicket[]) });
  } catch (e) {
    if (setupError(e)) return NextResponse.json({ setupRequired: true, tickets: [] });
    return fail((e as Error).message, 500);
  }
}

export async function POST(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const db = adminClient();
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(b.action ?? "");
  const now = new Date().toISOString();
  try {
    const me = await who(db, u.id);

    if (action === "create") {
      const category = String(b.category ?? "other");
      const subject = String(b.subject ?? "").trim().slice(0, 160), message = String(b.message ?? "").trim().slice(0, 5000);
      if (!CATEGORIES.includes(category as never)) return fail("Pick a topic");
      if (subject.length < 3) return fail("Give your request a short subject (at least 3 characters).");
      if (message.length < 10) return fail("Tell us a bit more — at least 10 characters helps us help you.");
      const { data: t, error } = await db.from("support_tickets").insert({ user_id: u.id, email: u.email ?? null, category, subject, message, status: "open", last_message_at: now, user_unread: 0, admin_unread: 1 }).select(COLS).single();
      if (error) throw new Error(error.message);
      const ticket = t as SupportTicket;
      const { error: me1 } = await db.from("support_messages").insert({ ticket_id: ticket.id, author_id: u.id, from_admin: false, body: message });
      if (me1) throw new Error(me1.message);
      await notify(db, (await adminIds(db)).filter(x => x !== u.id), `Support: ${clip(subject, 60)}`, `${me.name} · ${clip(message, 200)}`);
      return NextResponse.json({ ok: true, ticket });
    }

    const id = String(b.id ?? "");
    if (!UUID.test(id)) return fail("Not found", 404);
    const { data: t } = await db.from("support_tickets").select(COLS).eq("id", id).maybeSingle();
    const ticket = t as SupportTicket | null;
    const owner = !!ticket && ticket.user_id === u.id;
    if (!ticket || (!owner && !me.admin)) return fail("Not found", 404);
    const asAdmin = me.admin && !owner;   // an admin answering their own test request still counts as the user

    if (action === "reply") {
      const body = String(b.body ?? "").trim().slice(0, 5000);
      if (!body) return fail("Write a message first");
      const { error } = await db.from("support_messages").insert({ ticket_id: id, author_id: u.id, from_admin: asAdmin, body });
      if (error) throw new Error(error.message);
      const status: SupportStatus = asAdmin ? (ticket.status === "open" ? "in_progress" : ticket.status) : (ticket.status === "resolved" || ticket.status === "closed" ? "open" : ticket.status);
      await db.from("support_tickets").update({
        status, last_message_at: now, updated_at: now,
        ...(asAdmin ? { user_unread: (ticket.user_unread ?? 0) + 1, admin_unread: 0, admin_reply: body } : { admin_unread: (ticket.admin_unread ?? 0) + 1, user_unread: 0 }),
      }).eq("id", id);
      if (asAdmin) await notify(db, [ticket.user_id], `NOKASHI support replied: ${clip(ticket.subject, 50)}`, clip(body, 300));
      else await notify(db, (await adminIds(db)).filter(x => x !== u.id), `Support reply: ${clip(ticket.subject, 55)}`, `${me.name} · ${clip(body, 200)}`);
      return NextResponse.json({ ok: true, status });
    }

    if (action === "status") {
      const s = String(b.status ?? "") as SupportStatus;
      if (!STATUS[s]) return fail("Unknown status");
      if (!me.admin && !(owner && (s === "closed" || s === "open"))) return fail("Only support can change that", 403);
      await db.from("support_tickets").update({ status: s, updated_at: now, ...(asAdmin && s !== ticket.status ? { user_unread: (ticket.user_unread ?? 0) + (s === "resolved" ? 1 : 0) } : {}) }).eq("id", id);
      if (asAdmin && s === "resolved") await notify(db, [ticket.user_id], `Resolved: ${clip(ticket.subject, 60)}`, "Support marked your request as resolved. Reply if anything is still not right — it reopens.");
      return NextResponse.json({ ok: true, status: s });
    }

    if (action === "read") {
      await db.from("support_tickets").update(asAdmin ? { admin_unread: 0 } : { user_unread: 0 }).eq("id", id);
      return NextResponse.json({ ok: true });
    }
    return fail("Unknown action");
  } catch (e) {
    if (setupError(e)) return fail("Support chats need a one-time database update (supabase/support-chat.sql).", 503);
    return fail((e as Error).message, 500);
  }
}

/**
 * NOKASHI Sessions API — /api/sessions
 *  GET                → your sessions (+ files, notes) and the studio's next free start.
 *  GET ?scope=all     → admins: every artist's sessions (+ artist names), month availability, blocked days.
 *  POST { action }    → book · file · advance · note · fileUrl · nudge · block · unblock · cancel
 *
 * Every write is checked here (service role): artists can touch only their own sessions and
 * only their own stages; admins can do everything. Non-admins asking for admin data are logged
 * to Studio watch → Security.
 */
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { adminClient } from "@/lib/delete-user";
import { logAdminProbe } from "@/lib/security-log";
import { syncInvoicesFromSession, invoicesFor, voidInvoices, waiveInvoices, readPay } from "@/lib/invoiceSync";
import {
  SESSION_DAYS, STUDIO_CAPACITY, FREE_REVISIONS, stageOf, today, addDays, fmtDay,
  type Session, type Availability,
} from "@/lib/studioSessions";

const SESSION_COLS = "id,code,user_id,title,genre,bpm,song_key,brief,reference_url,status,stage,stage_started_at,start_at,due_at,paused_days,revisions_used,delivered_at,created_at,updated_at,payment,archived_at,archived_status,archive_name,user_closed_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const httpsUrl = (v: unknown) => { const s = str(v, 1000); try { const u = new URL(s); return u.protocol === "https:" ? u.toString() : null; } catch { return null; } };

type Db = ReturnType<typeof adminClient>;

async function roleOf(db: Db, id: string): Promise<{ role: string | null; name: string | null; email: string | null; plan: string | null }> {
  const { data } = await db.from("profiles").select("role, full_name, email, plan").eq("id", id).maybeSingle();
  return { role: data?.role ?? null, name: data?.full_name ?? null, email: data?.email ?? null, plan: data?.plan ?? null };
}

async function notify(db: Db, userIds: string[], title: string, message: string) {
  if (!userIds.length) return;
  try { await db.from("notifications").insert(userIds.map(user_id => ({ user_id, type: "studio_session", title: title.slice(0, 120), message: message.slice(0, 400), read: false }))); }
  catch { /* the type check may not allow studio_session yet: never block the action */ }
}
async function adminIds(db: Db): Promise<string[]> {
  const { data } = await db.from("profiles").select("id").eq("role", "admin");
  return (data ?? []).map((p: { id: string }) => p.id);
}

/** Load (tracks being worked on) per day and the next free start, from active sessions and blocked days. */
async function availability(db: Db, withDays: boolean): Promise<Availability> {
  const t = today();
  const [{ data: act }, { data: blocks }] = await Promise.all([
    db.from("studio_sessions").select("start_at, due_at, stage").eq("status", "active").gte("due_at", t).limit(500),
    db.from("studio_blocks").select("day, reason").gte("day", addDays(t, -40)).lte("day", addDays(t, 120)),
  ]);
  const blocked = new Map<string, string>((blocks ?? []).map((b: { day: string; reason: string | null }) => [b.day, b.reason || "Blocked"]));
  const loadOn = (d: string) => (act ?? []).filter((s: { start_at: string; due_at: string }) => s.start_at <= d && d <= s.due_at).length;
  let nextFree = t;
  for (let i = 0; i < 180; i++) { const d = addDays(t, i); if (!blocked.has(d) && loadOn(d) < STUDIO_CAPACITY) { nextFree = d; break; } }
  const out: Availability = { capacity: STUDIO_CAPACITY, nextFree, nextDue: dueFor(nextFree, blocked) };
  if (withDays) {
    const first = t.slice(0, 8) + "01";
    const len = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0)).getUTCDate();   // days in this month
    out.days = Array.from({ length: len }, (_, i) => {
      const d = addDays(first, i);
      const on = (act ?? []).filter((s: { start_at: string; due_at: string }) => s.start_at <= d && d <= s.due_at);
      return { day: d, load: on.length, waiting: on.filter((s: { stage: number }) => stageOf(s.stage).who === "artist").length, blocked: blocked.get(d) ?? null };
    });
  }
  return out;
}
/** Due date: 15 working days from the start, skipping blocked days. */
function dueFor(start: string, blocked: Map<string, string>) {
  let d = start, worked = 1;
  if (blocked.has(d)) worked = 0;
  while (worked < SESSION_DAYS) { d = addDays(d, 1); if (!blocked.has(d)) worked++; }
  return d;
}

async function loadSessions(db: Db, q: { userId?: string; all?: boolean; archived?: boolean; everything?: boolean }): Promise<Session[]> {
  if (!q.all && q.archived && !q.everything) return loadMyArchived(db, String(q.userId));
  let sq = db.from("studio_sessions").select(SESSION_COLS).order(q.archived ? "archived_at" : "created_at", { ascending: false }).limit(q.all ? 300 : 50);
  if (q.everything) sq = sq.eq("user_id", q.userId);   // admin → one client: every session, archived or not
  else if (!q.all) sq = sq.eq("user_id", q.userId).is("user_closed_at", null).neq("status", "archived");   // artists: closed / archived ones disappear
  else sq = q.archived ? sq.eq("status", "archived") : sq.neq("status", "archived");
  const { data: sessions, error } = await sq;
  if (error) throw new Error(error.message);
  const ids = (sessions ?? []).map((s: { id: string }) => s.id);
  if (!ids.length) return [];
  const [{ data: files }, { data: notes }] = await Promise.all([
    db.from("studio_session_files").select("id,session_id,from_studio,stage,name,path,url,size,created_at,archived,sha256").in("session_id", ids).order("created_at", { ascending: true }),
    db.from("studio_session_notes").select("id,session_id,from_studio,body,created_at").in("session_id", ids).order("created_at", { ascending: true }).limit(2000),
  ]);
  let artists: Record<string, Session["artist"]> = {};
  if (q.all) {
    const uids = [...new Set((sessions ?? []).map((s: { user_id: string }) => s.user_id))];
    const { data: ps } = await db.from("profiles").select("id, full_name, email, plan, role").in("id", uids);
    artists = Object.fromEntries((ps ?? []).map((p: { id: string; full_name: string | null; email: string | null; plan: string | null; role: string | null }) =>
      [p.id, { name: p.full_name || (p.email ? p.email.split("@")[0] : "Artist"), email: p.email, plan: p.plan, role: p.role }]));
  }
  return ((sessions ?? []) as unknown as Session[]).map(s => ({
    ...s,
    files: (files ?? []).filter((f: { session_id: string }) => f.session_id === s.id),
    notes: (notes ?? []).filter((n: { session_id: string }) => n.session_id === s.id),
    ...(q.all ? { artist: artists[s.user_id] ?? { name: "Artist", email: null, plan: null, role: null } } : {}),
  }));
}

/** An artist's own archived projects (they archived it, or the studio did) — a read-only summary:
 *  no files, links or notes are sent, only how many files there were. */
async function loadMyArchived(db: Db, userId: string): Promise<Session[]> {
  const { data, error } = await db.from("studio_sessions").select(SESSION_COLS).eq("user_id", userId).order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as unknown as Session[]).filter(s => s.user_closed_at || s.status === "archived");
  if (!rows.length) return [];
  const { data: files } = await db.from("studio_session_files").select("session_id").in("session_id", rows.map(s => s.id));
  return rows.map(s => ({ ...s, brief: null, reference_url: null, archive_name: null, files: [], notes: [],
    file_count: (files ?? []).filter((f: { session_id: string }) => f.session_id === s.id).length }));
}

/** Admin → Clients: every account, with its relationship with the studio in numbers. */
type ClientRow = {
  id: string; name: string; email: string | null; role: string | null; plan: string | null; joined: string | null;
  lastSeen: string | null; projects: number; tracksDone: number; inStudio: number; sessions: number; paymentPending: number; lastTrackAt: string | null;
  /** what really exists for this client (from studio_documents): counts by kind and status, and what is still owed */
  docs: { contracts: { draft: number; issued: number }; invoices: { draft: number; due: number; paid: number; dueAmount: number } };
};
async function loadClients(db: Db): Promise<ClientRow[]> {
  const [{ data: ps }, { data: ss }, { data: pr }, { data: pres }] = await Promise.all([
    db.from("profiles").select("id, full_name, email, role, plan, created_at").limit(2000),
    db.from("studio_sessions").select("user_id, status, archived_status, delivered_at, created_at, payment").limit(5000),
    db.from("projects").select("user_id").limit(20000),
    db.from("user_presence").select("user_id, last_seen").limit(2000),
  ]);
  // documents: the table may not exist yet (studio-docs.sql not run) — then everyone simply has none
  type D = { user_id: string; kind: string; status: string; total: number | string | null; data: { paid?: number } | null };
  let docRows: D[] = [];
  try { const { data, error } = await db.from("studio_documents").select("user_id, kind, status, total, data").neq("status", "void").limit(10000); if (!error) docRows = (data ?? []) as D[]; } catch { /* no table yet */ }
  const docsOf = (id: string): ClientRow["docs"] => {
    const mine = docRows.filter(d => d.user_id === id);
    const inv = mine.filter(d => d.kind === "invoice"), con = mine.filter(d => d.kind === "contract");
    const due = inv.filter(d => d.status === "issued");
    return {
      contracts: { draft: con.filter(d => d.status === "draft").length, issued: con.filter(d => d.status === "issued" || d.status === "paid").length },
      invoices: { draft: inv.filter(d => d.status === "draft").length, due: due.length, paid: inv.filter(d => d.status === "paid").length,
        dueAmount: due.reduce((n, d) => n + Math.max(0, Number(d.total ?? 0) - Number(d.data?.paid ?? 0)), 0) },
    };
  };
  const seen = new Map((pres ?? []).map((r: { user_id: string; last_seen: string }) => [r.user_id, r.last_seen]));
  const projects = new Map<string, number>();
  for (const r of (pr ?? []) as { user_id: string }[]) projects.set(r.user_id, (projects.get(r.user_id) ?? 0) + 1);
  type S = { user_id: string; status: string; archived_status: string | null; delivered_at: string | null; created_at: string; payment: string | null };
  const by = new Map<string, S[]>();
  for (const r of (ss ?? []) as S[]) by.set(r.user_id, [...(by.get(r.user_id) ?? []), r]);
  return ((ps ?? []) as { id: string; full_name: string | null; email: string | null; role: string | null; plan: string | null; created_at: string | null }[]).map(p => {
    const list = by.get(p.id) ?? [];
    const done = list.filter(x => x.delivered_at && (x.status === "delivered" || (x.status === "archived" && x.archived_status !== "cancelled")));
    return {
      id: p.id, name: p.full_name || (p.email ? p.email.split("@")[0] : "Artist"), email: p.email, role: p.role, plan: p.plan, joined: p.created_at,
      lastSeen: (seen.get(p.id) as string | undefined) ?? null, projects: projects.get(p.id) ?? 0,
      tracksDone: done.length, inStudio: list.filter(x => x.status === "active").length, sessions: list.length,
      paymentPending: list.filter(x => x.payment === "pending" && x.status !== "cancelled").length,
      lastTrackAt: list.map(x => x.delivered_at ?? x.created_at).sort().reverse()[0] ?? null,
      docs: docsOf(p.id),
    };
  });
}

/** Admin → one client: their profile, platform numbers and every Studio Session (with files and notes). */
async function loadClient(db: Db, userId: string) {
  const [{ data: p }, { data: pr }, { data: pres }, sessions] = await Promise.all([
    db.from("profiles").select("id, full_name, email, role, plan, created_at").eq("id", userId).maybeSingle(),
    db.from("projects").select("created_at").eq("user_id", userId).order("created_at", { ascending: true }).limit(5000),
    db.from("user_presence").select("last_seen, device").eq("user_id", userId).maybeSingle(),
    loadSessions(db, { userId, archived: true, everything: true }),
  ]);
  if (!p) return null;
  const projects = (pr ?? []) as { created_at: string }[];
  return {
    profile: { id: p.id, name: p.full_name || (p.email ? p.email.split("@")[0] : "Artist"), email: p.email, role: p.role, plan: p.plan, joined: p.created_at,
      lastSeen: pres?.last_seen ?? null, device: pres?.device ?? null },
    platformProjects: projects.length, firstProjectAt: projects[0]?.created_at ?? null, sessions,
  };
}

const setupError = (e: unknown) => /relation|does not exist|schema cache/i.test(String((e as Error)?.message ?? e));

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const db = adminClient();
  const me = await roleOf(db, u.id);
  const scope = new URL(req.url).searchParams.get("scope");
  const wantAll = scope === "all" || scope === "archived";
  const clientScope = scope === "clients" || scope === "client";
  const mineArchived = scope === "mine-archived";   // any signed-in user: their own archived projects
  const admin = me.role === "admin";
  if ((wantAll || clientScope) && !admin) { void logAdminProbe(req, `/api/sessions?scope=${scope}`); return NextResponse.json({ error: "Admins only" }, { status: 403 }); }
  try {
    if (scope === "clients") return NextResponse.json({ me: { id: u.id, role: me.role, admin }, clients: await loadClients(db) });
    if (scope === "client") {
      const id = new URL(req.url).searchParams.get("userId") ?? "";
      const c = id ? await loadClient(db, id) : null;
      return c ? NextResponse.json({ me: { id: u.id, role: me.role, admin }, ...c }) : NextResponse.json({ error: "Client not found" }, { status: 404 });
    }
    const [sessions, avail, blocks] = await Promise.all([
      loadSessions(db, wantAll ? { all: true, archived: scope === "archived" } : { userId: u.id, archived: mineArchived }),
      mineArchived ? Promise.resolve(null) : availability(db, wantAll),
      wantAll ? db.from("studio_blocks").select("day, reason").gte("day", addDays(today(), -1)).order("day").limit(200).then((r: { data: unknown }) => r.data ?? []) : Promise.resolve([]),
    ]);
    return NextResponse.json({ me: { id: u.id, role: me.role, admin }, sessions, availability: avail, blocks });
  } catch (e) {
    if (setupError(e)) return NextResponse.json({ setupRequired: true, me: { id: u.id, role: me.role, admin }, sessions: [], availability: null });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const db = adminClient();
  const me = await roleOf(db, u.id);
  const admin = me.role === "admin";
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = str(b.action, 20);
  const fail = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
  const adminOnly = () => { void logAdminProbe(req, `/api/sessions:${action}`); return fail("Admins only", 403); };

  // ── availability (admin) ──
  if (action === "block" || action === "unblock") {
    if (!admin) return adminOnly();
    const day = str(b.day, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail("Pick a day");
    const r = action === "block"
      ? await db.from("studio_blocks").upsert({ day, reason: str(b.reason, 40) || "Blocked" })
      : await db.from("studio_blocks").delete().eq("day", day);
    return r.error ? fail(r.error.message, 500) : NextResponse.json({ ok: true });
  }

  // ── book a new session ──
  if (action === "book") {
    const title = str(b.title, 120);
    if (!title) return fail("Give the song a name");
    const { count } = await db.from("studio_sessions").select("id", { count: "exact", head: true }).eq("user_id", u.id).eq("status", "active");
    if ((count ?? 0) >= 3 && !admin) return fail("You already have 3 active sessions — finish one before booking another.");
    const t = today();
    const { data: blocks } = await db.from("studio_blocks").select("day, reason").gte("day", t).lte("day", addDays(t, 200));
    const blocked = new Map<string, string>((blocks ?? []).map((x: { day: string; reason: string | null }) => [x.day, x.reason ?? ""]));
    const av = await availability(db, false);
    const bpm = Number(b.bpm);
    const row = {
      user_id: u.id, title, genre: str(b.genre, 40) || null, bpm: Number.isFinite(bpm) && bpm >= 40 && bpm <= 260 ? Math.round(bpm) : null,
      song_key: str(b.key, 12) || null, brief: str(b.brief, 4000) || null, reference_url: httpsUrl(b.reference_url),
      start_at: av.nextFree, due_at: dueFor(av.nextFree, blocked), stage: 1, stage_started_at: new Date().toISOString(),
    };
    const { data, error } = await db.from("studio_sessions").insert(row).select("id, code").single();
    if (error) return fail(setupError(error) ? "Studio sessions aren't set up yet — the admin needs to run supabase/studio-sessions.sql" : error.message, 500);
    await notify(db, await adminIds(db), `New studio session · ${title}`, `${me.name || me.email || "An artist"} booked ${data.code} — starts ${fmtDay(row.start_at)}, due ${fmtDay(row.due_at)}.`);
    return NextResponse.json({ ok: true, id: data.id, code: data.code });
  }

  // everything else works on one session
  const id = str(b.sessionId, 40);
  if (!UUID.test(id)) return fail("Unknown session");
  const { data: s, error: se } = await db.from("studio_sessions").select(SESSION_COLS).eq("id", id).maybeSingle();
  if (se || !s) return fail("Session not found", 404);
  const owner = s.user_id === u.id;
  if (!owner && !admin) { void logAdminProbe(req, `/api/sessions:${action}:foreign`); return fail("Not your session", 403); }
  if (!admin && (s.status === "archived" || s.user_closed_at)) return fail("This session is archived", 404);
  const asStudio = admin && (b.asStudio === true || !owner);
  const st = stageOf(s.stage);

  if (action === "fileUrl") {
    const fid = str(b.fileId, 40);
    const { data: f } = await db.from("studio_session_files").select("path, url, name, archived").eq("id", fid).eq("session_id", id).maybeSingle();
    if (!f) return fail("File not found", 404);
    if (f.archived) return fail("This file is archived — it's in the backup ZIP", 410);
    if (f.url) return NextResponse.json({ url: f.url, link: true });
    const { data: sig, error } = await db.storage.from("project-files").createSignedUrl(f.path, 900, { download: b.download === true ? f.name : undefined });
    return error ? fail(error.message, 500) : NextResponse.json({ url: sig.signedUrl });
  }

  if (action === "file") {
    if (s.status !== "active" && !admin) return fail("This session is closed");
    const name = str(b.name, 200);
    const path = str(b.path, 500), url = httpsUrl(b.url);
    if (!name) return fail("Name the file");
    if (path) {
      // files live in the artist's own folder, inside this session
      if (!path.startsWith(`${s.user_id}/sessions/${id}/`) || path.includes("..") || path.includes("//")) return fail("Bad file path");
    } else if (!url) return fail("Upload a file or paste an https link");
    const stage = Math.min(9, Math.max(1, Number(b.stage) || s.stage));
    const size = Number(b.size);
    const { error } = await db.from("studio_session_files").insert({ session_id: id, from_studio: asStudio, stage, name, path: path || null, url: path ? null : url, size: Number.isFinite(size) ? size : null });
    if (error) return fail(error.message, 500);
    if (asStudio) await notify(db, [s.user_id], `${s.title}: new file from the studio`, `${name} is ready in your Studio Session (${s.code}).`);
    else await notify(db, await adminIds(db), `${s.title}: artist uploaded a file`, `${me.name || me.email || "Artist"} uploaded ${name} to ${s.code} · stage ${stage}.`);
    return NextResponse.json({ ok: true });
  }

  if (action === "note") {
    const body = str(b.body, 2000);
    if (!body) return fail("Write something first");
    const { error } = await db.from("studio_session_notes").insert({ session_id: id, author_id: u.id, from_studio: asStudio, body });
    if (error) return fail(error.message, 500);
    if (asStudio) await notify(db, [s.user_id], `${s.title}: note from the studio`, body.slice(0, 160));
    else await notify(db, await adminIds(db), `${s.title}: note from ${me.name || "the artist"}`, body.slice(0, 160));
    return NextResponse.json({ ok: true });
  }

  if (action === "nudge") {
    if (!admin) return adminOnly();
    await notify(db, [s.user_id], `${s.title}: the studio is waiting for you`, st.artistTodo ?? `Open your Studio Session (${s.code}) to keep your track moving.`);
    return NextResponse.json({ ok: true });
  }

  if (action === "payment") {
    if (!admin) return adminOnly();
    const v = str(b.value, 10);
    if (!["pending", "paid", "waived"].includes(v)) return fail("Pick pending, paid or waived");
    const was = s.payment;
    const bills = await invoicesFor(db, id, s.user_id);
    const open = bills.filter(d => d.status === "issued"), paidBills = bills.filter(d => d.status === "paid");
    // look before changing: the page asks the admin what to do with the bill(s) first
    if (b.dryRun) return NextResponse.json({ ok: true, invoices: bills.map(d => ({ id: d.id, number: d.number, status: d.status, total: Number(d.total), waived: !!(d.data as { waived?: unknown } | null)?.waived })) });
    if (v === "paid" && !bills.length && !b.withoutInvoice) return NextResponse.json({ error: "This track has no invoice yet — generate one first", needInvoice: true }, { status: 409 });
    const paidReal = paidBills.filter(d => !(d.data as { waived?: unknown } | null)?.waived);
    if (v === "waived" && paidReal.length) return fail(`${paidReal.map(d => d.number).join(", ")} is already paid — undo paid on the bill first`, 409);
    // "No charge" with an open bill: settle it at ₹0 under the same number (settleInvoices) or void it (voidInvoices)
    if (v === "waived" && open.length && !b.voidInvoices && !b.settleInvoices) return NextResponse.json({ error: "This track has an open bill", openInvoices: open.map(d => d.number) }, { status: 409 });
    const { error } = await db.from("studio_sessions").update({ payment: v, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) return fail(error.message, 500);
    if (v === "waived") { if (b.settleInvoices) await waiveInvoices(db, open); else await voidInvoices(db, open); }   // no charge: settle at ₹0 or void
    else await syncInvoicesFromSession(db, id, s.user_id, v, readPay(b));         // the bill covering this track follows → ledger
    if (v === "paid" && was !== "paid") await notify(db, [s.user_id], `${s.title}: payment received`, `Thank you — ${s.code} is confirmed.${bills.length ? " The paid bill is in Profile → Billing." : ""}`);
    return NextResponse.json({ ok: true });
  }

  // ── the artist saved their files and closes the finished project (it disappears for them) ──
  if (action === "close") {
    if (!owner) return fail("Only the artist can archive their project");
    if (s.status !== "delivered" && s.status !== "cancelled") return fail("You can archive the project once the final master is delivered");
    const { error } = await db.from("studio_sessions").update({ user_closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", id);
    if (error) return fail(error.message, 500);
    await notify(db, await adminIds(db), `${s.title}: artist archived it`, `${me.name || me.email || "The artist"} archived ${s.code} from their list. It stays in your Studio Session until you archive it.`);
    return NextResponse.json({ ok: true });
  }

  // ── archive: the studio downloaded the backup ZIP; remove the files from storage ──
  if (action === "archive") {
    if (!admin) return adminOnly();
    if (s.status === "archived") return fail("Already archived");
    const hashes = (b.hashes && typeof b.hashes === "object" ? b.hashes : {}) as Record<string, unknown>;
    const { data: files } = await db.from("studio_session_files").select("id, path, archived").eq("session_id", id);
    const stored = (files ?? []).filter((f: { path: string | null; archived: boolean }) => f.path && !f.archived);
    const missing = stored.filter((f: { id: string }) => !/^[0-9a-f]{64}$/.test(String(hashes[f.id] ?? "")));
    if (missing.length) return fail(`The backup is missing ${missing.length} file(s) — download the ZIP again before archiving`);
    for (const f of stored) await db.from("studio_session_files").update({ archived: true, sha256: String(hashes[f.id]) }).eq("id", f.id);
    if (stored.length) {
      const paths = stored.map((f: { path: string }) => f.path);
      for (let i = 0; i < paths.length; i += 100) await db.storage.from("project-files").remove(paths.slice(i, i + 100));
    }
    const { error } = await db.from("studio_sessions").update({
      status: "archived", archived_status: s.status, archived_at: new Date().toISOString(), archive_name: str(b.zipName, 160) || null, updated_at: new Date().toISOString(),
    }).eq("id", id);
    return error ? fail(error.message, 500) : NextResponse.json({ ok: true, removed: stored.length });
  }

  // ── unarchive, file by file: the admin's browser re-uploads a file from the backup; we check its fingerprint ──
  if (action === "restoreFile") {
    if (!admin) return adminOnly();
    const fid = str(b.fileId, 40), sha = str(b.sha256, 64);
    const { data: f } = await db.from("studio_session_files").select("id, path, archived, sha256").eq("id", fid).eq("session_id", id).maybeSingle();
    if (!f || !f.archived) return fail("Nothing to restore for that file");
    if (!f.sha256 || f.sha256 !== sha) return fail("That isn't the same file that was archived");
    const { error } = await db.from("studio_session_files").update({ archived: false }).eq("id", fid);
    return error ? fail(error.message, 500) : NextResponse.json({ ok: true });
  }
  if (action === "unarchive") {
    if (!admin) return adminOnly();
    if (s.status !== "archived") return fail("This session isn't archived");
    const back = ["active", "delivered", "cancelled"].includes(String(s.archived_status)) ? s.archived_status : "delivered";
    const { error } = await db.from("studio_sessions").update({ status: back, archived_at: null, updated_at: new Date().toISOString() }).eq("id", id);
    return error ? fail(error.message, 500) : NextResponse.json({ ok: true, status: back });
  }

  if (action === "cancel") {
    if (!admin) return adminOnly();
    const { error } = await db.from("studio_sessions").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", id);
    return error ? fail(error.message, 500) : NextResponse.json({ ok: true });
  }

  if (action === "advance") {
    if (s.status !== "active") return fail("This session is already closed");
    // artists finish only their own stages; the studio (admin) can finish any stage
    if (!asStudio && st.who !== "artist") return fail("This stage is the studio's — you'll be notified when it's done");
    const approve = b.approve === true && (s.stage === 6 || s.stage === 8);
    const notes = str(b.notes, 2000);
    if (!asStudio && (s.stage === 6 || s.stage === 8) && !approve && !notes) return fail("Write your revision notes, or approve the master as it is");
    if (!asStudio && s.stage === 3 && !(await db.from("studio_session_files").select("id", { count: "exact", head: true }).eq("session_id", id).eq("stage", 3).eq("from_studio", false)).count)
      return fail("Upload your final vocals (or paste a link) first");

    const now = new Date();
    const patch: Record<string, unknown> = { updated_at: now.toISOString(), stage_started_at: now.toISOString() };
    // the artist was late on their stage → the deadline moves by the late days (clock pause)
    if (st.who === "artist") {
      const planned = st.days[1] - st.days[0] + 1;
      const took = Math.max(0, Math.floor((now.getTime() - Date.parse(s.stage_started_at)) / 86400000));
      const late = Math.max(0, took - planned);
      if (late > 0) { patch.paused_days = (s.paused_days || 0) + late; patch.due_at = addDays(s.due_at, late); }
    }
    let next = s.stage + 1;
    if (s.stage === 6 || s.stage === 8) {
      if (approve) next = 9;
      else patch.revisions_used = Math.min(FREE_REVISIONS, (s.revisions_used || 0) + 1);
    }
    if (s.stage === 9) { patch.status = "delivered"; patch.delivered_at = now.toISOString(); next = 9; }
    patch.stage = Math.min(9, next);
    const { error } = await db.from("studio_sessions").update(patch).eq("id", id);
    if (error) return fail(error.message, 500);
    if (notes) await db.from("studio_session_notes").insert({ session_id: id, author_id: u.id, from_studio: asStudio, body: `Revision ${s.stage === 6 ? 1 : 2} notes:\n${notes}` });

    const nextDef = stageOf(Number(patch.stage));
    if (s.stage === 9) await notify(db, [s.user_id], `${s.title}: your final master is ready 🎉`, `Download it from your Studio Session (${s.code}). Thank you for making music with NOKASHI.`);
    else if (asStudio) await notify(db, [s.user_id], `${s.title}: ${st.title} done`, nextDef.who === "artist" ? `Your turn — ${nextDef.title}. ${nextDef.artistTodo ?? ""}` : `Next: ${nextDef.title}.`);
    else await notify(db, await adminIds(db), `${s.title}: ${approve ? "master approved" : `${st.title} sent`}`, `${me.name || me.email || "The artist"} · ${s.code} → ${nextDef.title}.`);
    return NextResponse.json({ ok: true, stage: patch.stage, status: patch.status ?? "active" });
  }

  return fail("Unknown action");
}

export const dynamic = "force-dynamic";

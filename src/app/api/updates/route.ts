// /api/updates — "What's new".
//   GET            → the releases this user may see (admin-only entries are left out for everyone else) + latest id
//   POST {sync}    → one notification per release the user hasn't been told about yet ("What's new · …").
//                    Only releases from after they joined; admin-only releases reach admins only. Never throws.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { adminClient } from "@/lib/delete-user";
import { releasesFor, latestFor } from "@/lib/updates";

async function whoIs(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const db = adminClient();
  const { data } = await db.from("profiles").select("role, created_at").eq("id", u.id).maybeSingle();
  const p = (data ?? {}) as { role?: string; created_at?: string };
  return { u, db, admin: p.role === "admin", joined: p.created_at ?? null };
}

export async function GET(req: Request) {
  const w = await whoIs(req);
  if (w instanceof Response) return w;
  return NextResponse.json({ latest: latestFor(w.admin), releases: releasesFor(w.admin) });
}

export async function POST(req: Request) {
  const w = await whoIs(req);
  if (w instanceof Response) return w;
  const { u, db, admin, joined } = w;
  try {
    // releases this person should hear about: the newest few, not older than their account (a week of grace)
    const since = joined ? new Date(Date.parse(joined) - 7 * 86400_000).toISOString().slice(0, 10) : "0000";
    const due = releasesFor(admin).filter(r => r.id >= since).slice(0, 3);
    if (!due.length) return NextResponse.json({ ok: true, added: 0, latest: latestFor(admin) });
    const titles = due.map(r => `What's new · ${r.title}`.slice(0, 120));
    const { data: have } = await db.from("notifications").select("title").eq("user_id", u.id).eq("type", "platform_update").limit(200);
    const known = new Set(((have ?? []) as { title: string }[]).map(n => n.title));
    const rows = due.filter((r, i) => !known.has(titles[i])).map(r => {
      const userEntries = r.entries.filter(e => admin || e.audience !== "admin");
      return {
        user_id: u.id, type: "platform_update", read: false,
        title: `What's new · ${r.title}`.slice(0, 120),
        message: `${userEntries.map(e => e.title).slice(0, 4).join(" · ")}${userEntries.length > 4 ? " and more" : ""}. Open Help → What's new to see everything.`.slice(0, 400),
      };
    });
    if (rows.length) {
      const { error } = await db.from("notifications").insert(rows);
      if (error) return NextResponse.json({ ok: false, added: 0, latest: latestFor(admin), setupRequired: /check|constraint/i.test(error.message) });
    }
    return NextResponse.json({ ok: true, added: rows.length, latest: latestFor(admin) });
  } catch { return NextResponse.json({ ok: false, added: 0, latest: latestFor(admin) }); }
}

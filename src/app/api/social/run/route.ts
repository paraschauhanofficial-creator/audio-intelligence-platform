// POST /api/social/run — publish this user's Instagram posts that are due.
// Called by the app every minute while it is open (only when something is due),
// and right away for "Post now". With the header x-cron-secret: $CRON_SECRET it runs
// for every user (for a scheduler on a deployed server).
import crypto from "crypto";
import { NextResponse } from "next/server";

function sameSecret(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
import { requireUser } from "@/lib/social/server";
import { logEvent } from "@/lib/security-log";
import { runDuePosts } from "@/lib/social/publish";

export const maxDuration = 60;

export async function POST(req: Request) {
  const cron = req.headers.get("x-cron-secret");
  let userId: string | null = null;
  if (cron && process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 16 && sameSecret(cron, process.env.CRON_SECRET)) userId = null;
  else {
    if (cron) void logEvent(req, { kind: "cron_guess", severity: "medium", path: "/api/social/run" }); // someone guessing the scheduler secret
    const u = await requireUser(req);
    if (u instanceof Response) return u;
    userId = u.id;
  }
  const body = await req.json().catch(() => ({}));
  if (body.id !== undefined && !(typeof body.id === "string" && /^[0-9a-f-]{36}$/i.test(body.id))) return NextResponse.json({ error: "bad id" }, { status: 400 });
  try { return NextResponse.json(await runDuePosts(userId, typeof body.id === "string" ? body.id : undefined)); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
}

// POST /api/social/run — publish this user's Instagram posts that are due.
// Called by the app every minute while it is open (only when something is due),
// and right away for "Post now". With the header x-cron-secret: $CRON_SECRET it runs
// for every user (for a scheduler on a deployed server).
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { runDuePosts } from "@/lib/social/publish";

export const maxDuration = 60;

export async function POST(req: Request) {
  const cron = req.headers.get("x-cron-secret");
  let userId: string | null = null;
  if (cron && process.env.CRON_SECRET && cron === process.env.CRON_SECRET) userId = null;
  else {
    const u = await requireUser(req);
    if (u instanceof Response) return u;
    userId = u.id;
  }
  const body = await req.json().catch(() => ({}));
  try { return NextResponse.json(await runDuePosts(userId, typeof body.id === "string" ? body.id : undefined)); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
}

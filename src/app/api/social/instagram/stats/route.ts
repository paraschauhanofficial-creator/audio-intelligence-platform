// GET /api/social/instagram/stats → your own followers, posts and engagement.
import { NextResponse } from "next/server";
import { requireUser, igToken, igStats } from "@/lib/social/server";

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  try { const { token } = await igToken(u.id); return NextResponse.json(await igStats(token)); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
}

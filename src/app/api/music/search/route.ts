// GET /api/music/search?q=name → artist matches (Deezer + Apple), no key needed.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { searchArtists } from "@/lib/music/sources";

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2) return NextResponse.json({ hits: [] });
  try { return NextResponse.json({ hits: await searchArtists(q) }); }
  catch (e) { return NextResponse.json({ hits: [], error: (e as Error).message }, { status: 502 }); }
}

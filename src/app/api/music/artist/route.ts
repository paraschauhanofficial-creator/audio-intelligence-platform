// GET /api/music/artist?name=…&deezer=…&spotify=…&yt=…&lastfm=…&itunes=…&ig=…[&me=1]
// Metrics, releases and links for one artist — public pages first (no keys).
// With me=1 and a connected Instagram login, exact numbers + engagement are added.
import { NextResponse } from "next/server";
import { requireUser, igToken, igStats } from "@/lib/social/server";
import { artistMetrics } from "@/lib/music/sources";

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const sp = new URL(req.url).searchParams;
  const name = (sp.get("name") ?? "").trim();
  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  const num = (k: string) => (sp.get(k) && /^\d+$/.test(sp.get(k)!) ? Number(sp.get(k)) : null);
  const m = await artistMetrics(name, {
    deezerId: num("deezer"), itunesId: num("itunes"),
    spotifyId: sp.get("spotify") || null, youtubeChannelId: sp.get("yt") || null, lastfmName: sp.get("lastfm") || null,
    instagramUsername: sp.get("ig") || null,
  });
  if (sp.get("me") === "1") {
    try { const { token } = await igToken(u.id); m.instagram = await igStats(token); }
    catch (e) { const msg = (e as Error).message; if (!/not connected/.test(msg)) m.notes.push(`Instagram: ${msg}`); m.instagram = null; }
  }
  return NextResponse.json(m);
}

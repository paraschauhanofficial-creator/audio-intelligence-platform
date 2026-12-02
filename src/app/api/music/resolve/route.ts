// GET /api/music/resolve?yt=<channel url | @handle | UC id | name>&spotify=<artist url>
// Turns what the user pasted into ids we can store.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { youtubeChannelFrom, spotifyIdFrom, spotifyFindArtist, hasKey } from "@/lib/music/sources";

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const sp = new URL(req.url).searchParams;
  const out: { youtube?: { id: string; title: string } | null; spotifyId?: string | null; error?: string } = {};
  try {
    if (sp.get("yt")) out.youtube = await youtubeChannelFrom(sp.get("yt")!);
    if (sp.get("spotify")) {
      const s = sp.get("spotify")!;
      out.spotifyId = spotifyIdFrom(s) ?? (hasKey.spotify() ? await spotifyFindArtist(s) : null);
    }
  } catch (e) { out.error = (e as Error).message; }
  return NextResponse.json(out);
}

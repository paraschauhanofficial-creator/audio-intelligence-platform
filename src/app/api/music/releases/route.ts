// GET /api/music/releases?genre=bollywood&region=in|world&days=60
// Latest releases in a genre, from the free iTunes genre feeds (no key, no Supabase egress).
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/social/server";
import { latestReleases } from "@/lib/music/sources";
import { GENRES, REGIONS, WORLD_REGIONS } from "@/lib/music/types";

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const sp = new URL(req.url).searchParams;
  const genre = GENRES.find(g => g.id === sp.get("genre")) ?? GENRES[0];
  const region = REGIONS.some(r => r.code === sp.get("region")) ? sp.get("region")! : "world";
  const days = Math.min(120, Math.max(7, Number(sp.get("days") ?? 60) || 60));
  if (genre.id !== "all" && !genre.apple) return NextResponse.json({ releases: [], note: `No free release feed for ${genre.label} yet` });
  // Indian genres live mostly in the Indian store; the world view uses a few big stores
  const countries = region !== "world" ? [region] : genre.apple && genre.apple >= 1262 && genre.apple <= 1269 ? ["in", "us", "gb", "ae"] : WORLD_REGIONS.slice(0, 6);
  try { return NextResponse.json({ releases: await latestReleases(genre.apple, countries, { days, label: genre.appleLabel }), days }); }
  catch (e) { return NextResponse.json({ releases: [], note: (e as Error).message }, { status: 502 }); }
}

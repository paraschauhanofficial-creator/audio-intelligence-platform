// GET /api/social/youtube/channel → the connected channel's live numbers (needs no API key).
import { NextResponse } from "next/server";
import { requireUser, googleAccessToken } from "@/lib/social/server";

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  try {
    const t = await googleAccessToken(u.id);
    const j = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true", { headers: { Authorization: `Bearer ${t}` }, cache: "no-store" }).then(r => r.json());
    const c = j.items?.[0];
    if (!c) return NextResponse.json({ error: "No channel" }, { status: 404 });
    return NextResponse.json({
      id: c.id, title: c.snippet?.title, handle: c.snippet?.customUrl, thumb: c.snippet?.thumbnails?.default?.url,
      subscribers: c.statistics?.hiddenSubscriberCount ? null : Number(c.statistics?.subscriberCount ?? 0),
      views: Number(c.statistics?.viewCount ?? 0), videos: Number(c.statistics?.videoCount ?? 0),
    });
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
}

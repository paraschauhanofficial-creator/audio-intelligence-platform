// GET /api/social/youtube/token → { access_token, channelId } for an upload made straight
// from the browser to YouTube (the video never passes through our server or Supabase:
// no egress). The refresh token never leaves the server.
import { NextResponse } from "next/server";
import { requireUser, googleAccessToken, getAccount } from "@/lib/social/server";

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  try {
    const access_token = await googleAccessToken(u.id);
    const acc = await getAccount(u.id, "youtube");
    return NextResponse.json({ access_token, channelId: acc?.account_id });
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
}

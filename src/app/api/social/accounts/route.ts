// GET    /api/social/accounts → what's connected (never returns tokens)
// DELETE /api/social/accounts?provider=youtube|instagram → disconnect
import { NextResponse } from "next/server";
import { requireUser, getAccount, removeAccount, googleConfigured, isAdmin, type Provider } from "@/lib/social/server";
import { hasKey } from "@/lib/music/sources";

export async function GET(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  let tableMissing = false;
  const admin = await isAdmin(u.id).catch(() => false);
  const [yt, ig] = await Promise.all([
    getAccount(u.id, "youtube").catch(() => { tableMissing = true; return null; }),
    getAccount(u.id, "instagram").catch(() => { tableMissing = true; return null; }),
  ]);
  return NextResponse.json({
    tableMissing,
    keys: {
      youtubeApi: hasKey.youtube(), lastfm: hasKey.lastfm(), spotify: hasKey.spotify(),
      googleOAuth: googleConfigured(), instagramEnv: !!process.env.INSTAGRAM_ACCESS_TOKEN && admin,
      instagramLogin: !!(process.env.INSTAGRAM_APP_ID && process.env.INSTAGRAM_APP_SECRET),
    },
    youtube: yt ? { connected: true, id: yt.account_id, name: yt.account_name, meta: yt.meta } : { connected: false },
    instagram: ig ? { connected: true, id: ig.account_id, name: ig.account_name, meta: ig.meta, expires_at: ig.expires_at } : { connected: false },
  });
}

export async function DELETE(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const p = new URL(req.url).searchParams.get("provider") as Provider;
  if (p !== "youtube" && p !== "instagram") return NextResponse.json({ error: "provider?" }, { status: 400 });
  await removeAccount(u.id, p);
  return NextResponse.json({ ok: true });
}

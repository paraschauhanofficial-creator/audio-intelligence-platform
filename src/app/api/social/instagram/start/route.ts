// POST /api/social/instagram/start → { url } — "Log in with Instagram" for THIS user.
// Each person links their own Instagram (Creator/Business, no Facebook Page needed).
// Needs INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET (Meta app → Instagram → API setup with
// Instagram login) and the callback URL added there as a valid OAuth redirect URI.
// Meta only accepts https redirect URIs, so this works once the app runs on https;
// on plain http://localhost use the token option instead.
import { NextResponse } from "next/server";
import { requireUser, signState } from "@/lib/social/server";

export async function POST(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  if (!process.env.INSTAGRAM_APP_ID || !process.env.INSTAGRAM_APP_SECRET)
    return NextResponse.json({ error: "Add INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET to .env.local, then restart npm run dev" }, { status: 400 });
  const origin = new URL(req.url).origin;
  const q = new URLSearchParams({
    client_id: process.env.INSTAGRAM_APP_ID,
    redirect_uri: `${origin}/api/social/instagram/callback`,
    response_type: "code",
    scope: "instagram_business_basic,instagram_business_content_publish",
    state: signState({ uid: u.id, origin }),
  });
  return NextResponse.json({ url: `https://www.instagram.com/oauth/authorize?${q}`, https: origin.startsWith("https://") });
}

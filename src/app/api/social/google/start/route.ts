// POST /api/social/google/start → { url } — the Google consent page for YouTube upload.
// The signed `state` carries the user id, so the callback (a plain browser redirect
// with no auth header) knows whose account to store.
import { NextResponse } from "next/server";
import { requireUser, signState, googleConfigured, googleRedirect, GOOGLE_SCOPES } from "@/lib/social/server";

export async function POST(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  if (!googleConfigured()) return NextResponse.json({ error: "Add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET to .env.local, then restart npm run dev" }, { status: 400 });
  const origin = new URL(req.url).origin;
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!,
    redirect_uri: googleRedirect(origin),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "select_account consent",   // every person picks their own Google account / channel
    include_granted_scopes: "true",
    state: signState({ uid: u.id, origin }),
  });
  return NextResponse.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${q}` });
}

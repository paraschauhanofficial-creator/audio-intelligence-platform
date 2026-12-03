// GET /api/social/google/callback?code&state — Google sends the browser here after consent.
// Exchanges the code, reads the channel, stores the tokens server-side, then returns to Publish.
import { NextResponse } from "next/server";
import { logEvent } from "@/lib/security-log";
import { verifyState, isForgedState, saveAccount, googleRedirect } from "@/lib/social/server";

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const st = verifyState<{ uid: string; origin: string }>(sp.get("state") ?? "");
  const origin = st?.origin ?? new URL(req.url).origin;
  const back = (q: string) => NextResponse.redirect(`${origin}/projects/grow?${q}#publish`);
  if (!st && isForgedState(sp.get("state") ?? "")) void logEvent(req, { kind: "bad_oauth_state", severity: "medium", path: "/api/social/google/callback" });
  if (!st) return back("error=" + encodeURIComponent("The sign-in link expired. Try Connect YouTube again."));
  if (sp.get("error")) return back("error=" + encodeURIComponent(`Google: ${sp.get("error")}`));

  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: sp.get("code") ?? "", client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
      redirect_uri: googleRedirect(origin), grant_type: "authorization_code",
    }),
  });
  const tok = await r.json();
  if (!r.ok) return back("error=" + encodeURIComponent(`Google: ${tok.error_description ?? tok.error}`));
  if (!tok.refresh_token) return back("error=" + encodeURIComponent("Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again."));

  const ch = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true", {
    headers: { Authorization: `Bearer ${tok.access_token}` }, cache: "no-store",
  }).then(x => x.json()).catch(() => ({}));
  const c = ch.items?.[0];
  if (!c) return back("error=" + encodeURIComponent("This Google account has no YouTube channel. Create one at youtube.com first."));

  try {
    await saveAccount({
      user_id: st.uid, provider: "youtube", account_id: c.id, account_name: c.snippet?.title ?? null,
      access_token: tok.access_token, refresh_token: tok.refresh_token,
      expires_at: new Date(Date.now() + tok.expires_in * 1000).toISOString(),
      meta: { handle: c.snippet?.customUrl ?? null, thumb: c.snippet?.thumbnails?.default?.url ?? null, scope: tok.scope },
    });
  } catch (e) { return back("error=" + encodeURIComponent((e as Error).message)); }
  return back("connected=youtube");
}

// GET /api/social/instagram/callback?code&state — Instagram sends the browser here after login.
// code → short-lived token → 60-day token (renewed automatically), stored server-side.
import { NextResponse } from "next/server";
import { logEvent } from "@/lib/security-log";
import { verifyState, isForgedState, saveAccount, igProfile } from "@/lib/social/server";

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const st = verifyState<{ uid: string; origin: string }>(sp.get("state") ?? "");
  const origin = st?.origin ?? new URL(req.url).origin;
  const back = (q: string) => NextResponse.redirect(`${origin}/projects/grow?${q}#publish`);
  if (!st && isForgedState(sp.get("state") ?? "")) void logEvent(req, { kind: "bad_oauth_state", severity: "medium", path: "/api/social/instagram/callback" });
  if (!st) return back("error=" + encodeURIComponent("The Instagram login expired. Try Connect again."));
  if (sp.get("error")) return back("error=" + encodeURIComponent(`Instagram: ${sp.get("error_description") ?? sp.get("error")}`));

  try {
    const r = await fetch("https://api.instagram.com/oauth/access_token", {
      method: "POST", cache: "no-store",
      body: new URLSearchParams({
        client_id: process.env.INSTAGRAM_APP_ID!, client_secret: process.env.INSTAGRAM_APP_SECRET!,
        grant_type: "authorization_code", redirect_uri: `${origin}/api/social/instagram/callback`,
        code: (sp.get("code") ?? "").replace(/#_$/, ""),
      }),
    });
    const short = await r.json();
    if (!r.ok || !short.access_token) throw new Error(short.error_message ?? short.error?.message ?? "Login failed");
    const l = await fetch(`https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${process.env.INSTAGRAM_APP_SECRET}&access_token=${short.access_token}`, { cache: "no-store" });
    const long = await l.json();
    if (!l.ok || !long.access_token) throw new Error(long.error?.message ?? "Couldn't get a long-lived token");
    const p = await igProfile(long.access_token);
    if (p.account_type && !/BUSINESS|CREATOR|MEDIA_CREATOR/i.test(p.account_type))
      throw new Error(`@${p.username} is a ${p.account_type} account — switch it to Creator in Instagram settings`);
    await saveAccount({
      user_id: st.uid, provider: "instagram", account_id: p.user_id ?? String(short.user_id ?? p.id), account_name: p.username,
      access_token: long.access_token, refresh_token: null,
      expires_at: new Date(Date.now() + (long.expires_in ?? 5184000) * 1000).toISOString(),
      meta: { picture: p.profile_picture_url ?? null, account_type: p.account_type ?? null },
    });
  } catch (e) { return back("error=" + encodeURIComponent(`Instagram: ${(e as Error).message}`)); }
  return back("connected=instagram");
}

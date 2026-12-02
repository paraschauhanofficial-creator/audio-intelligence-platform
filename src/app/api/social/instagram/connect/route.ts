// POST /api/social/instagram/connect  { token? }
// Stores a long-lived Instagram token (Instagram API with Instagram Login — no Facebook
// Page needed). The token is either pasted by the user on the Publish page or read
// (admins only) from INSTAGRAM_ACCESS_TOKEN in .env.local. It's checked against Instagram first.
// Most people use "Log in with Instagram" instead (/api/social/instagram/start).
import { NextResponse } from "next/server";
import { requireUser, igProfile, saveAccount, isAdmin } from "@/lib/social/server";

export async function POST(req: Request) {
  const u = await requireUser(req);
  if (u instanceof Response) return u;
  const body = await req.json().catch(() => ({}));
  const pasted = typeof body.token === "string" ? body.token.trim() : "";
  const token = pasted || (process.env.INSTAGRAM_ACCESS_TOKEN && await isAdmin(u.id) ? process.env.INSTAGRAM_ACCESS_TOKEN : "");
  if (!token) return NextResponse.json({ error: "Paste your Instagram access token, or add INSTAGRAM_ACCESS_TOKEN to .env.local" }, { status: 400 });
  try {
    const p = await igProfile(token);
    if (p.account_type && !/BUSINESS|CREATOR|MEDIA_CREATOR/i.test(p.account_type))
      return NextResponse.json({ error: `@${p.username} is a ${p.account_type} account. Switch it to Creator (Instagram → Settings → Account type and tools) and try again.` }, { status: 400 });
    await saveAccount({
      user_id: u.id, provider: "instagram", account_id: p.user_id ?? p.id, account_name: p.username,
      access_token: token, refresh_token: null,
      expires_at: new Date(Date.now() + 59 * 86400_000).toISOString(),
      meta: { picture: p.profile_picture_url ?? null, account_type: p.account_type ?? null },
    });
    return NextResponse.json({ ok: true, username: p.username, followers: p.followers_count ?? null });
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
}

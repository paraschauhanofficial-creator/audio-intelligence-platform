// DEV ONLY — shows what the server receives from the public pages we read.
// GET /api/music/debug?spotify=<artistId>&ig=<username>&yt=<@handle|UC…>
// Returns 404 in production. Only fixed hosts, nothing is stored.
import { NextResponse } from "next/server";

const UAS: Record<string, Record<string, string>> = {
  chrome: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9", Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
  plain: { "User-Agent": "Mozilla/5.0", Accept: "*/*" },
};

async function probe(url: string, ua: string) {
  try {
    const r = await fetch(url, { headers: UAS[ua], cache: "no-store", redirect: "follow" });
    const h = await r.text();
    const meta = (p: string) => h.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']*)["']`, "i"))?.[1]
      ?? h.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${p}["']`, "i"))?.[1];
    return {
      url, ua, status: r.status, finalUrl: r.url, len: h.length,
      title: h.match(/<title[^>]*>([^<]*)/)?.[1]?.slice(0, 120),
      ogTitle: meta("og:title"), ogDesc: meta("og:description")?.slice(0, 200), desc: meta("description")?.slice(0, 200),
      nextData: /__NEXT_DATA__/.test(h), monthly: h.match(/.{0,60}monthly listeners.{0,20}/i)?.[0],
      spotifyMeta: h.match(/.{0,80}listeners.{0,30}/i)?.[0],
      followers: h.match(/.{0,40}[Ff]ollowers.{0,40}/)?.[0],
      login: /accounts\/login|loginForm|Log in to Instagram/i.test(h),
      head: h.slice(0, 300).replace(/\s+/g, " "),
    };
  } catch (e) { return { url, ua, error: String((e as Error).message ?? e) }; }
}

export async function GET(req: Request) {
  if (process.env.NODE_ENV === "production") return NextResponse.json({ error: "not found" }, { status: 404 });
  const sp = new URL(req.url).searchParams;
  const jobs: (() => Promise<unknown>)[] = [];
  const s = sp.get("spotify"), ig = sp.get("ig"), yt = sp.get("yt");
  for (const ua of Object.keys(UAS)) {
    if (s && /^[A-Za-z0-9]{22}$/.test(s)) jobs.push(() => probe(`https://open.spotify.com/artist/${s}`, ua), () => probe(`https://open.spotify.com/embed/artist/${s}`, ua));
    if (ig && /^[A-Za-z0-9._]{1,30}$/.test(ig)) jobs.push(() => probe(`https://www.instagram.com/${ig}/`, ua), () => probe(`https://www.instagram.com/${ig}/embed/`, ua));
    if (yt && /^[@A-Za-z0-9._-]{2,40}$/.test(yt)) jobs.push(() => probe(`https://www.youtube.com/${yt.startsWith("UC") ? `channel/${yt}` : yt.startsWith("@") ? yt : "@" + yt}`, ua));
  }
  const out: unknown[] = [];
  for (const j of jobs) out.push(await j());   // one at a time
  return NextResponse.json(out);
}
